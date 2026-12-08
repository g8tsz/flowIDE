// Claude and ChatGPT as connected agents: each runs as its own agent program (the open-source
// adapters for Claude Code and Codex) and this file talks to it over the Agent Client Protocol, which is
// JSON messages on the program's input and output. No web page is driven, so there is nothing for a
// site's bot check to block, and you sign in once with the agent's own login.
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');

// Tool servers listed in the project's .mcp.json (the standard file Unreal's own MCP plugin writes).
// Only servers on this PC are used, and only while they answer, so a closed editor never breaks a chat.
function localMcp(root) {
  let conf = null;
  try { conf = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8').replace(/^\uFEFF/, '')); } catch { return Promise.resolve([]); }
  const list = [];
  for (const [name, s] of Object.entries((conf && conf.mcpServers) || {})) {
    const m = /^http:\/\/(127\.0\.0\.1|localhost)(?::(\d+))?(\/[^\s]*)?$/i.exec(String((s && s.url) || ''));
    if (m && /^[\w .-]{1,60}$/.test(name)) list.push({ name, url: s.url, host: '127.0.0.1', port: Number(m[2] || 80) });
  }
  return Promise.all(list.map((s) => new Promise((resolve) => {
    const sock = net.connect({ host: s.host, port: s.port });
    const done = (up) => { try { sock.destroy(); } catch {} resolve({ name: s.name, url: s.url, up }); };
    sock.setTimeout(700, () => done(false)); sock.once('connect', () => done(true)); sock.once('error', () => done(false));
  })));
}

// Real Node when it is installed (the Codex adapter needs it); otherwise Electron acting as Node.
function nodeExe() {
  const cands = [path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'nodejs', 'node.exe'), ...(process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, process.platform === 'win32' ? 'node.exe' : 'node'))];
  return cands.find((c) => { try { return fs.existsSync(c); } catch { return false; } }) || '';
}
// Claude's own program, which ships with the adapter for this kind of PC. It handles sign-in and reports the account.
function claudeBin() {
  const pkg = `claude-agent-sdk-${process.platform}-${process.arch}`, exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const places = [path.join(__dirname, 'node_modules', '@anthropic-ai', pkg, exe), path.join(__dirname, 'node_modules', '@agentclientprotocol', 'claude-agent-acp', 'node_modules', '@anthropic-ai', pkg, exe)];
  return places.find((p) => fs.existsSync(p)) || places[0];
}
const AGENTS = {
  claude: {
    name: 'Claude',
    // The adapter is a Node script; Electron runs it as plain Node.
    start: () => [process.execPath, [path.join(__dirname, 'node_modules', '@agentclientprotocol', 'claude-agent-acp', 'dist', 'index.js')], { ELECTRON_RUN_AS_NODE: '1' }],
    creds: () => fs.existsSync(path.join(os.homedir(), '.claude', '.credentials.json')) || !!process.env.ANTHROPIC_API_KEY,
    // Sign-in is Claude Code's own: it opens your browser and stores the result itself.
    loginCmd: () => `& "${claudeBin()}" auth login`,
    loginEnv: {},
  },
  chatgpt: {
    name: 'ChatGPT',
    // The Codex adapter lives in the IDE's data folder (a short path: its files do not fit under deep folders on Windows).
    start: (dir) => { const n = nodeExe(); return [n || process.execPath, [path.join(dir, 'node_modules', '@agentclientprotocol', 'codex-acp', 'dist', 'index.js')], n ? {} : { ELECTRON_RUN_AS_NODE: '1' }]; },
    install: (dir) => `npm install --prefix "${dir}" @agentclientprotocol/codex-acp@2.13.0 --no-audit --no-fund`,
    creds: () => fs.existsSync(path.join(os.homedir(), '.codex', 'auth.json')) || !!process.env.OPENAI_API_KEY,
    authMethod: 'chat-gpt',
  },
};

module.exports = function registerAcp(ipcMain, send, opts = {}) {
  const live = {}; // key -> { proc, buf, seq, wait, init, sessions, streams, perms }
  const tests = new Map();
  const emit = (stream, part) => {
    const t = tests.get(stream);
    if (!t) return send('acp:event', stream, part);
    if (part.text) t.text += part.text;
    if (part.permission) { const a = live[String(part.permission.id).split(':')[0]]; const fn = a && a.perms.get(part.permission.id); if (fn) { a.perms.delete(part.permission.id); fn(''); } }
    if (part.done) { tests.delete(stream); t.resolve({ ok: !part.error && !!t.text.trim(), reply: t.text.trim().slice(0, 200), error: part.error || '', ms: Date.now() - t.at, usage: part.usage || null }); }
  };
  // Claude Code reports its own sign-in: whether it is a claude.ai subscription and which plan.
  function claudeAccount() {
    return new Promise((resolve) => {
      const env = { ...process.env };
      for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) delete env[k];
      execFile(claudeBin(), ['auth', 'status'], { env, timeout: 20000, windowsHide: true }, (_err, out) => {
        try { const j = JSON.parse(String(out)); resolve({ signedIn: !!j.loggedIn, plan: j.authMethod === 'claude.ai' ? 'Claude ' + String(j.subscriptionType || 'subscription').replace(/^./, (c) => c.toUpperCase()) : (j.authMethod || ''), email: j.email || '', sub: j.authMethod === 'claude.ai' }); } catch { resolve(null); }
      });
    });
  }

  function stop(key) {
    const a = live[key];
    if (!a) return;
    delete live[key];
    try { a.proc.kill(); } catch {}
    for (const w of a.wait.values()) w({ error: { message: 'The agent stopped.' } });
    for (const s of a.streams.values()) emit(s, { error: `${AGENTS[key].name} stopped unexpectedly. Ask again and it restarts.`, done: true });
  }
  function start(key) {
    if (live[key]) return live[key];
    const def = AGENTS[key];
    const [cmd, args, env] = def.start(opts.agentsDir || __dirname);
    if (!fs.existsSync(args[0] || cmd)) { const e = new Error(`The ${def.name} agent is not installed yet.`); e.install = def.install ? def.install(opts.agentsDir || __dirname) : ''; throw e; }
    const clean = { ...process.env, ...env };
    // Subscription sign-in only: API keys in the environment are never handed to the agents.
    for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY']) delete clean[k];
    const proc = spawn(cmd, args, { cwd: os.homedir(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: clean });
    const a = live[key] = { proc, buf: '', seq: 0, wait: new Map(), init: null, sessions: new Map(), streams: new Map(), perms: new Map(), log: '' };
    proc.stderr.on('data', (d) => { a.log = (a.log + d).slice(-4000); });
    proc.on('exit', () => { if (live[key] === a) stop(key); });
    proc.on('error', () => { if (live[key] === a) stop(key); });
    proc.stdout.on('data', (d) => {
      a.buf += d;
      let nl;
      while ((nl = a.buf.indexOf('\n')) >= 0) {
        const line = a.buf.slice(0, nl); a.buf = a.buf.slice(nl + 1);
        if (!line.trim()) continue;
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.method) incoming(key, a, m).catch(() => {});
        else if (m.id != null && a.wait.has(m.id)) { const w = a.wait.get(m.id); a.wait.delete(m.id); w(m); }
      }
    });
    return a;
  }
  const write = (a, msg) => { try { a.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n'); } catch {} };
  function call(a, method, params, timeout = 60000) {
    return new Promise((resolve) => {
      const id = ++a.seq;
      a.wait.set(id, resolve);
      write(a, { id, method, params });
      if (timeout) setTimeout(() => { if (a.wait.delete(id)) resolve({ error: { message: 'No answer from the agent.' } }); }, timeout);
    });
  }
  const inside = (root, file) => { const r = path.relative(root, file); return !!root && !r.startsWith('..') && !path.isAbsolute(r); };

  // Messages the agent sends us: progress, permission questions, and file reads/writes.
  async function incoming(key, a, m) {
    const p = m.params || {};
    const stream = a.streams.get(p.sessionId);
    const reply = (result, error) => { if (m.id != null) write(a, error ? { id: m.id, error } : { id: m.id, result }); };
    // Codex says who is signed in, and on which plan.
    if (m.method === 'auth/status_update') { const acc = (p.accounts || []).find((x) => x.active) || (p.accounts || [])[0]; a.account = { signedIn: p.state === 'authenticated', plan: acc ? acc.label : '', email: acc ? acc.email : '' }; return; }
    if (m.method === 'session/update') {
      const u = p.update || {};
      if (!stream) return;
      if (u.sessionUpdate === 'agent_message_chunk' && u.content && u.content.type === 'text') emit(stream, { text: u.content.text });
      else if (u.sessionUpdate === 'tool_call') emit(stream, { tool: { id: u.toolCallId, title: u.title || u.kind || 'Working', kind: u.kind || '', status: u.status || 'pending', files: (u.locations || []).map((l) => l.path).filter(Boolean), cmd: (u.rawInput && typeof u.rawInput.command === 'string' && u.rawInput.command) || '', desc: (u.rawInput && typeof u.rawInput.description === 'string' && u.rawInput.description) || '' } });
      else if (u.sessionUpdate === 'tool_call_update') emit(stream, { tool: { id: u.toolCallId, title: u.title || '', status: u.status || '', update: true } });
      else if (u.sessionUpdate === 'usage_update' || u.usage) emit(stream, { usage: u.usage || u });
      return;
    }
    if (m.method === 'session/request_permission') {
      if (!stream) return reply({ outcome: { outcome: 'cancelled' } });
      const pid = key + ':' + m.id;
      a.perms.set(pid, (optionId) => reply({ outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } }));
      const tc = p.toolCall || {};
      const detail = tc.rawInput && (tc.rawInput.command || tc.rawInput.file_path || tc.rawInput.path) ? String(tc.rawInput.command || tc.rawInput.file_path || tc.rawInput.path) : '';
      const ri = tc.rawInput || {};
      return emit(stream, { permission: { id: pid, title: tc.title || 'Allow this action?', detail, kind: tc.kind || '', cmd: typeof ri.command === 'string' ? ri.command : '', desc: typeof ri.description === 'string' ? ri.description : '', options: (p.options || []).map((o) => ({ id: o.optionId, name: o.name, kind: o.kind })) } });
    }
    const root = a.roots && a.roots.get(p.sessionId);
    if (m.method === 'fs/read_text_file') {
      try {
        if (!inside(root, p.path)) throw new Error('That file is outside the project.');
        let text = await fs.promises.readFile(p.path, 'utf8');
        if (p.line || p.limit) { const lines = text.split('\n'); text = lines.slice((p.line || 1) - 1, p.limit ? (p.line || 1) - 1 + p.limit : undefined).join('\n'); }
        return reply({ content: text });
      } catch (e) { return reply(null, { code: -32002, message: e.message }); }
    }
    if (m.method === 'fs/write_text_file') {
      try {
        if (!inside(root, p.path)) throw new Error('That file is outside the project.');
        let before = null;
        try { before = await fs.promises.readFile(p.path, 'utf8'); } catch {}
        await fs.promises.mkdir(path.dirname(p.path), { recursive: true });
        await fs.promises.writeFile(p.path, p.content, 'utf8');
        if (stream) emit(stream, { wrote: { path: p.path, before, after: p.content } });
        return reply({});
      } catch (e) { return reply(null, { code: -32002, message: e.message }); }
    }
    reply(null, { code: -32601, message: 'Not supported by this editor: ' + m.method });
  }

  async function ready(key) {
    const a = start(key);
    if (!a.init) {
      a.init = call(a, 'initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false }, clientInfo: { name: 'flowide', title: 'FlowIDE', version: '1.0.0' } }, 30000);
      a.roots = new Map();
    }
    const r = await a.init;
    if (r.error) { stop(key); throw new Error(r.error.message || 'The agent did not start.'); }
    return { a, info: r.result };
  }
  const authError = (e) => !!e && (e.code === -32000 || /auth|login|log in|credential|api key|unauthor/i.test(e.message || '') || /auth/i.test(JSON.stringify(e.data || '')));

  ipcMain.handle('acp:status', async (_e, key) => {
    const def = AGENTS[key];
    if (!def) return { ok: false, error: 'Unknown agent' };
    try {
      const { info } = await ready(key);
      const { a } = await ready(key);
      let acct = null;
      if (key === 'claude') acct = await claudeAccount();
      else { for (let i = 0; i < 30 && !a.account; i++) await new Promise((r) => setTimeout(r, 100)); acct = a.account ? { ...a.account, sub: /chatgpt/i.test(a.account.plan || '') } : null; }
      return { ok: true, name: def.name, agent: (info.agentInfo && (info.agentInfo.title || info.agentInfo.name)) || def.name, version: info.agentInfo && info.agentInfo.version, signedIn: acct ? !!acct.signedIn : def.creds(), plan: acct ? acct.plan : '', email: acct ? acct.email : '', sub: acct ? !!acct.sub : false, images: !!(info.agentCapabilities && info.agentCapabilities.promptCapabilities && info.agentCapabilities.promptCapabilities.image) };
    } catch (e) { return { ok: false, name: def.name, error: e.message, install: e.install || '', signedIn: false }; }
  });
  // Sign in. Codex opens the ChatGPT sign-in in your browser itself; Claude Code's sign-in runs in the terminal.
  ipcMain.handle('acp:login', async (_e, key) => {
    const def = AGENTS[key];
    try {
      if (def.authMethod) {
        const { a } = await ready(key);
        const r = await call(a, 'authenticate', { methodId: def.authMethod }, 300000);
        if (r.error) return { ok: false, error: r.error.message || 'Sign-in did not finish.' };
        return { ok: true };
      }
      return { ok: true, terminal: def.loginCmd(), env: def.loginEnv || {} };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  // One question. Replies arrive as acp:event messages for this stream until { done }.
  ipcMain.handle('acp:prompt', (_e, ...args) => prompt(...args));
  // The models each agent offers (from its own list), so the picker can show them one by one.
  function noteModels(a, r) {
    const m = r && r.models;
    // Newer agents list models as a setting called "model"; older ones as a models list.
    const opt = r && Array.isArray(r.configOptions) ? r.configOptions.find((o) => o.id === 'model' && Array.isArray(o.options) && o.options.length) : null;
    if (opt) { a.modelVia = 'config'; a.modelList = { list: opt.options.map((x) => ({ id: x.value, name: x.name || x.value, desc: x.description || '' })), current: opt.currentValue || '' }; return; }
    if (m && Array.isArray(m.availableModels) && m.availableModels.length) a.modelList = { list: m.availableModels.map((x) => ({ id: x.modelId, name: x.name || x.modelId, desc: x.description || '' })), current: m.currentModelId || '' };
  }
  ipcMain.handle('acp:mcp', (_e, cwd) => (cwd && fs.existsSync(cwd) ? localMcp(cwd) : []));
  ipcMain.handle('acp:models', async (_e, key) => {
    try {
      const { a } = await ready(key);
      if (!a.modelList) { const s = await call(a, 'session/new', { cwd: os.homedir(), mcpServers: [] }, 60000); if (!s.error) noteModels(a, s.result); }
      return a.modelList || { list: [], current: '' };
    } catch { return { list: [], current: '' }; }
  });
  async function prompt(stream, key, chatId, cwd, text, images, mode, model) {
    const def = AGENTS[key];
    let a;
    try { ({ a } = await ready(key)); } catch (e) { emit(stream, { error: e.message, done: true }); return false; }
    const root = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
    const tools = (await localMcp(root)).filter((s) => s.up);
    // A chat gets a fresh session when a tool server appears or goes away, so the agent always sees what is really there.
    const sk = chatId + '|' + root + '|' + tools.map((s) => s.name + '=' + s.url).join(',');
    let sessionId = a.sessions.get(sk);
    if (!sessionId) {
      const s = await call(a, 'session/new', { cwd: root, mcpServers: tools.map((t) => ({ type: 'http', name: t.name, url: t.url, headers: [] })) }, 60000);
      if (s.error) { emit(stream, authError(s.error) ? { needLogin: true, error: `You are not signed in to ${def.name}. Open Settings and press Connect under Accounts.`, done: true } : { error: `${def.name}: ${s.error.message || 'could not start a session'}`, done: true }); return false; }
      sessionId = s.result.sessionId;
      a.sessions.set(sk, sessionId);
      a.roots.set(sessionId, root);
      const modes = s.result.modes && s.result.modes.availableModes ? s.result.modes.availableModes.map((x) => x.id) : [];
      a.modes = modes;
      noteModels(a, s.result);
    }
    // "ask": every edit and command is a question to you. "edits": file edits are allowed, commands still ask.
    const want = mode === 'edits' ? ['acceptEdits', 'workspace-write', 'auto'] : ['default', 'read-only'];
    const pick = (a.modes || []).find((x) => want.includes(x));
    if (pick && a.modeOf !== sessionId + pick) { await call(a, 'session/set_mode', { sessionId, modeId: pick }, 15000); a.modeOf = sessionId + pick; }
    // The model picked for this chat. Empty means the agent's own default.
    if (!a.modelSet) a.modelSet = new Map();
    const wantModel = model && (!a.modelList || a.modelList.list.some((m) => m.id === model)) ? model : '';
    if (wantModel && a.modelSet.get(sessionId) !== wantModel) { const r = a.modelVia === 'config' ? await call(a, 'session/set_config_option', { sessionId, configId: 'model', value: wantModel }, 15000) : await call(a, 'session/set_model', { sessionId, modelId: wantModel }, 15000); if (!r.error) a.modelSet.set(sessionId, wantModel); }
    a.streams.set(sessionId, stream);
    const prompt = [{ type: 'text', text: String(text) }];
    for (const im of images || []) prompt.push({ type: 'image', data: im.b64, mimeType: im.type });
    call(a, 'session/prompt', { sessionId, prompt }, 0).then((r) => {
      if (a.streams.get(sessionId) === stream) a.streams.delete(sessionId);
      if (r.error) {
        if (authError(r.error)) { a.sessions.delete(sk); return emit(stream, { needLogin: true, error: `You are not signed in to ${def.name}. Open Settings and press Connect under Accounts.`, done: true }); }
        return emit(stream, { error: `${def.name}: ${r.error.message || 'the request failed'}${r.error.data && typeof r.error.data === 'string' ? ' (' + r.error.data.slice(0, 300) + ')' : ''}`, done: true });
      }
      emit(stream, { done: true, stop: r.result && r.result.stopReason, usage: r.result && (r.result.usage || (r.result._meta && r.result._meta.usage)) });
    });
    return true;
  }
  ipcMain.on('acp:cancel', (_e, key, stream) => {
    const a = live[key];
    if (!a) return;
    for (const [sessionId, s] of a.streams) if (s === stream) write(a, { method: 'session/cancel', params: { sessionId } });
    for (const [pid, fn] of a.perms) { fn(''); a.perms.delete(pid); }
  });
  ipcMain.on('acp:permission', (_e, pid, optionId) => {
    const a = live[String(pid).split(':')[0]];
    const fn = a && a.perms.get(pid);
    if (fn) { a.perms.delete(pid); fn(optionId || ''); }
  });
  // Proof that it works: one tiny real question, answered through the agent.
  ipcMain.handle('acp:test', async (_e, key) => {
    const stream = 'test:' + key + ':' + Date.now();
    const done = new Promise((resolve) => tests.set(stream, { text: '', at: Date.now(), resolve }));
    setTimeout(() => { const t = tests.get(stream); if (t) { tests.delete(stream); t.resolve({ ok: false, error: 'No answer after 90 seconds.' }); } }, 90000);
    await prompt(stream, key, 'test-' + Date.now(), os.homedir(), 'Reply with exactly the single word: pong', [], 'ask');
    return done;
  });
  ipcMain.handle('acp:forget', (_e, key, chatId) => { const a = live[key]; if (a) for (const k of [...a.sessions.keys()]) if (k.startsWith(chatId + '|')) a.sessions.delete(k); return true; });
  ipcMain.handle('acp:log', (_e, key) => (live[key] ? live[key].log : ''));
  return { stopAll: () => { for (const k of Object.keys(live)) stop(k); } };
};
