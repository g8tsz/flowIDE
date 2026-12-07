// The background AI process. Everything slow lives here so the window never waits on it:
//   - every call to the local model (chat streaming, agent turns, autocomplete, routing, embeddings)
//   - the code index: reading files, syntax-aware chunking (Tree-sitter), keyword + vector search,
//     commit history, ignore rules, and change detection by content hash.
// It is started by main.js with utilityProcess.fork and talks to it with plain messages.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { execFile } = require('child_process');

// Where the model server is. This PC by default; Settings can point it at your own server or VPS.
let SERVER = { url: 'http://127.0.0.1:11434', key: '' };
function serverReq(pathname, method, body, timeout, onRes) {
  let u;
  try { u = new URL(SERVER.url); } catch { u = new URL('http://127.0.0.1:11434'); }
  const headers = body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {};
  if (SERVER.key) headers.Authorization = 'Bearer ' + SERVER.key;
  const base = u.pathname.replace(/\/+$/, '');
  return (u.protocol === 'https:' ? https : http).request({ host: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: base + pathname, method, timeout, headers }, onRes);
}
let DATA = '';
let GIT = 'git';
let FORCE_EMBED = ''; // tests only: use this model for embeddings
const post = (m) => process.parentPort.postMessage(m);
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');

// ---------- local model ----------
function ollama(pathname, payload, timeout, hold) {
  return new Promise((resolve) => {
    const body = payload ? JSON.stringify(payload) : '';
    const req = serverReq(pathname, payload ? 'POST' : 'GET', body, timeout, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { try { resolve({ json: JSON.parse(text) }); } catch { resolve({ error: 'unreadable' }); } });
    });
    req.on('timeout', () => { req.destroy(); resolve({ error: 'timeout' }); });
    req.on('error', (e) => resolve({ error: e.message }));
    if (hold) hold(req);
    req.end(body);
  });
}
const usageOf = (j) => ({ in: j.prompt_eval_count || 0, out: j.eval_count || 0, ms: Math.round((j.total_duration || 0) / 1e6) });

// Streaming chat. Text is handed to the window in small batches (about 25 a second) instead of one
// message per token, so a fast model cannot flood the window while you type.
const chats = new Map();
function chat(id, model, messages) {
  let pend = '', timer = null, stopped = false;
  const flush = () => { timer = null; if (pend) { post({ chunk: [id, { text: pend }] }); pend = ''; } };
  const emit = (part) => { clearTimeout(timer); flush(); post({ chunk: [id, part] }); };
  const body = JSON.stringify({ model, messages, stream: true, keep_alive: '10m' });
  const req = serverReq('/api/chat', 'POST', body, 0, (res) => {
    let buffer = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        try {
          const j = JSON.parse(line);
          if (j.error) emit({ error: j.error });
          else if (j.message && j.message.content) { pend += j.message.content; if (!timer) timer = setTimeout(flush, 40); }
          if (j.done && j.eval_count != null) emit({ usage: usageOf(j) });
        } catch {}
      }
    });
    res.on('end', () => { if (stopped) return; chats.delete(id); emit({ done: true }); });
  });
  req.on('error', (e) => { if (stopped) return; chats.delete(id); emit({ error: 'Cannot reach the model server (' + SERVER.url + '). ' + e.message, done: true }); });
  chats.set(id, { stop: () => { stopped = true; req.destroy(); chats.delete(id); emit({ done: true }); } });
  req.end(body);
  return true;
}
async function complete(model, messages, opts) {
  const r = await ollama('/api/chat', { model, messages, stream: false, keep_alive: '10m', options: { temperature: 0.1, num_ctx: 16384, ...(opts || {}) } }, 300000);
  if (r.error === 'timeout') return { error: 'The local model took longer than 5 minutes.' };
  if (r.error === 'unreadable') return { error: 'The local model sent an unreadable reply.' };
  if (r.error) return { error: 'Cannot reach the local model. ' + r.error };
  if (r.json.error) return { error: r.json.error };
  if (!r.json.message) return { error: 'The local model sent an unreadable reply.' };
  return { text: r.json.message.content, usage: usageOf(r.json) };
}
async function classify(model, question) {
  const r = await ollama('/api/chat', {
    model, stream: false, keep_alive: '10m', options: { temperature: 0, num_predict: 20 },
    format: { type: 'object', required: ['best'], properties: { best: { type: 'string', enum: ['claude', 'chatgpt'] } } },
    messages: [
      { role: 'system', content: 'Pick which assistant should answer the question. claude: programming, debugging, careful long writing and analysis. chatgpt: general knowledge, everyday questions, brainstorming, images, current events. Reply as JSON.' },
      { role: 'user', content: question },
    ],
  }, 8000);
  try { return JSON.parse(r.json.message.content).best || null; } catch { return null; }
}
// Tab autocomplete. A new request cancels the one still running, so typing never queues up work.
let fimReq = null;
async function fim(model, prefix, suffix, lines) {
  if (fimReq) { try { fimReq.destroy(); } catch {} }
  const started = Date.now();
  const multi = lines > 1;
  const r = await ollama('/api/generate', { model, prompt: prefix, suffix, stream: false, keep_alive: '15m', options: { temperature: 0.1, num_predict: multi ? 160 : 48, num_ctx: 4096, stop: ['\n\n', '<|endoftext|>', '<|fim_pad|>', '<|file_sep|>'] } }, 20000, (req) => { fimReq = req; });
  if (r.error) return { text: '' };
  return { text: r.json.response || '', error: r.json.error || '', ms: Date.now() - started };
}
function fimCancel() { if (fimReq) { try { fimReq.destroy(); } catch {} fimReq = null; } return true; }

// ---------- ignore rules: .gitignore, .aiignore, and files that look like secrets ----------
const SKIP_DIR = new Set(['node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'target', '.next', '.cache', '__pycache__', '.venv', 'venv', 'Intermediate', 'Saved', 'DerivedDataCache', 'Binaries', 'Library', 'Temp', 'obj', 'bin', '.vs', '.idea', '.godot', 'Packaged', 'Logs']);
const SECRET = [/^\.env(\..*)?$/i, /\.(pem|key|pfx|p12|keystore|jks|kdbx)$/i, /^id_(rsa|dsa|ecdsa|ed25519)/i, /^(secrets?|credentials?)(\.|$)/i, /\.secrets?$/i, /^\.(npmrc|netrc|pypirc)$/i, /^service-?account.*\.json$/i];
const isSecret = (name) => SECRET.some((re) => re.test(name));
function globRule(line, base, source) {
  let p = line, neg = false, dirOnly = false;
  if (p.startsWith('!')) { neg = true; p = p.slice(1); }
  if (p.endsWith('/')) { dirOnly = true; p = p.slice(0, -1); }
  if (!p) return null;
  const anchored = p.includes('/');
  if (p.startsWith('/')) p = p.slice(1);
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*') {
      if (p[i + 1] === '*') { if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i++; } } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '[') { const j = p.indexOf(']', i); if (j > i) { re += p.slice(i, j + 1); i = j; } else re += '\\['; }
    else re += c.replace(/[.+^${}()|\\\]]/g, '\\$&');
  }
  try { return { re: new RegExp((anchored ? '^' : '(?:^|/)') + re + '$'), neg, dirOnly, base, source }; } catch { return null; }
}
async function rulesIn(dir, base) {
  const out = [];
  for (const name of ['.gitignore', '.aiignore']) {
    let text;
    try { text = await fsp.readFile(path.join(dir, name), 'utf8'); } catch { continue; }
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const rule = globRule(line, base, name);
      if (rule) out.push(rule);
    }
  }
  return out;
}
// Last matching rule wins, like git. rel uses forward slashes and is relative to the project root.
function ignoredBy(rules, rel, isDir) {
  let why = '';
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue;
    if (r.base && !rel.startsWith(r.base + '/')) continue;
    if (r.re.test(r.base ? rel.slice(r.base.length + 1) : rel)) why = r.neg ? '' : r.source;
  }
  return why;
}
// One file, asked from the window before it is put into a prompt.
async function ignored(root, file) {
  if (!root || !file) return { ignored: false };
  const rel = path.relative(root, file).replace(/\\/g, '/');
  if (rel.startsWith('..') || path.isAbsolute(rel)) return { ignored: false };
  const parts = rel.split('/');
  if (isSecret(parts[parts.length - 1])) return { ignored: true, why: 'it looks like a secrets file' };
  let rules = [], dir = root;
  for (let i = 0; i < parts.length; i++) {
    rules = rules.concat(await rulesIn(dir, parts.slice(0, i).join('/')));
    const sub = parts.slice(0, i + 1).join('/');
    const why = ignoredBy(rules, sub, i < parts.length - 1);
    if (why) return { ignored: true, why: 'it is listed in ' + why };
    dir = path.join(dir, parts[i]);
  }
  return { ignored: false };
}

// ---------- syntax-aware chunking (Tree-sitter) ----------
const GRAMMAR = { js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'tsx', py: 'python', pyscript: 'python', cpp: 'cpp', cc: 'cpp', h: 'cpp', hpp: 'cpp', ino: 'cpp', c: 'c', cs: 'c_sharp', java: 'java', kt: 'kotlin', go: 'go', rs: 'rust', rb: 'ruby', php: 'php', lua: 'lua', luau: 'lua', swift: 'swift', sh: 'bash' };
let Parser = null, parserReady = null;
const parsers = new Map();
async function parserFor(ext) {
  const g = GRAMMAR[ext];
  if (!g) return null;
  if (parsers.has(g)) return parsers.get(g);
  let p = null;
  try {
    if (!parserReady) { Parser = require('web-tree-sitter'); parserReady = Parser.init(); }
    await parserReady;
    const lang = await Parser.Language.load(path.join(__dirname, 'node_modules', 'tree-sitter-wasms', 'out', `tree-sitter-${g}.wasm`));
    p = new Parser();
    p.setLanguage(lang);
  } catch { p = null; }
  parsers.set(g, p);
  return p;
}
const DEF_TYPE = /(function|method|class|struct|enum|interface|trait|impl|namespace|module|constructor|type_alias|protocol|object)(_(definition|declaration|item|specifier|statement))?$/;
const VAR_TYPE = /^(lexical_declaration|variable_declaration|const_item|static_item|assignment|const_declaration|var_declaration|type_declaration)$/;
const WRAP_TYPE = /^(export_statement|decorated_definition|template_declaration|expression_statement|declaration)$/;
function nameOf(node, depth = 0) {
  if (!node || depth > 4) return '';
  const n = node.childForFieldName('name');
  if (n) return n.text.length < 80 ? n.text : '';
  for (const f of ['declarator', 'declaration', 'definition', 'left']) {
    const c = node.childForFieldName(f);
    if (c) { const r = nameOf(c, depth + 1); if (r) return r; }
  }
  if (/identifier$/.test(node.type)) return node.text.length < 80 ? node.text : '';
  if (VAR_TYPE.test(node.type) || WRAP_TYPE.test(node.type) || /declarator|spec$/.test(node.type)) {
    for (const c of node.namedChildren) { const r = nameOf(c, depth + 1); if (r) return r; }
  }
  return '';
}
const shortName = (n) => n.split(/::|\./).pop();
function astUnits(root) {
  const units = [], defs = [];
  const noteDefs = (node, depth) => {
    for (const c of node.namedChildren) {
      const isDef = DEF_TYPE.test(c.type), isVar = depth <= 1 && VAR_TYPE.test(c.type);
      if (isDef || isVar) { const name = nameOf(c); if (name) defs.push({ name: shortName(name), line: c.startPosition.row }); }
      if (depth < 5 && c.endPosition.row > c.startPosition.row && (isDef || WRAP_TYPE.test(c.type) || /body|block|list|suite|section|clause/.test(c.type))) noteDefs(c, depth + 1);
    }
  };
  const cut = (node, depth) => {
    for (const c of node.namedChildren) {
      const s = c.startPosition.row, e = c.endPosition.row;
      const name = (DEF_TYPE.test(c.type) || VAR_TYPE.test(c.type) || WRAP_TYPE.test(c.type)) ? nameOf(c) : '';
      if (e - s + 1 > 60 && depth < 4 && c.namedChildCount > 0) {
        const before = units.length;
        cut(c, depth + 1);
        if (units.length > before) {
          units[before].s = Math.min(units[before].s, s);
          if (name) units[before].name = name + (units[before].name && units[before].name !== name ? ' ' + units[before].name : '');
          units[units.length - 1].e = Math.max(units[units.length - 1].e, e);
        } else units.push({ s, e, name });
      } else units.push({ s, e, name });
    }
  };
  noteDefs(root, 0);
  cut(root, 0);
  return { units, defs };
}
// Turn syntax units into chunks: small neighbours are merged, oversized ones are split, nothing is lost.
function packUnits(units, lineCount) {
  units.sort((a, b) => a.s - b.s);
  const out = [];
  let cur = null;
  for (const u of units) {
    if (!cur) { cur = { s: 0, e: u.e, names: u.name ? [u.name] : [] }; continue; }
    const span = Math.max(u.e, cur.e) - cur.s + 1, curLen = cur.e - cur.s + 1, uLen = u.e - u.s + 1;
    if (u.s <= cur.e || (span <= 45 && (curLen < 14 || uLen < 14))) { cur.e = Math.max(cur.e, u.e); if (u.name) cur.names.push(u.name); } else { out.push(cur); cur = { s: cur.e + 1, e: u.e, names: u.name ? [u.name] : [] }; }
  }
  if (cur) { cur.e = Math.max(cur.e, lineCount - 1); out.push(cur); }
  const chunks = [];
  for (const c of out) {
    const name = [...new Set(c.names)].slice(0, 4).join(', ');
    if (c.e - c.s + 1 <= 90) { chunks.push({ start: c.s, end: c.e + 1, name }); continue; }
    for (let s = c.s; s <= c.e; s += 50) { chunks.push({ start: s, end: Math.min(c.e + 1, s + 60), name }); if (s + 60 > c.e) break; }
  }
  return chunks;
}
function lineChunks(lineCount) {
  const out = [];
  for (let start = 0; start < lineCount; start += 30) { out.push({ start, end: Math.min(lineCount, start + 40), name: '' }); if (start + 40 >= lineCount) break; }
  return out;
}

// ---------- the index ----------
const INDEX_EXT = /\.(js|jsx|ts|tsx|mjs|cjs|py|pyscript|cpp|cc|c|h|hpp|cs|java|kt|go|rs|rb|php|lua|luau|gd|swift|svelte|vue|html|css|scss|toml|yaml|yml|ini|md|txt|sh|ps1|bat|sql|usf|ush|glsl|hlsl|ino|uproject|uplugin|json)$/i;
const STOP = new Set('the and for with that this from are was were what when where which who why how can could would should does did has have had not but you your our its their there here into about than then them they will just also any all some one two use used using get set make made new add need want like file files code function class method line lines please tell show give me my is it in on of to a an be do if or as at by we so no up out'.split(' '));
const IX = { root: '', files: new Map(), commits: [], head: '', dirty: true, df: new Map(), avg: 1, all: [], syms: new Map(), stale: true, at: 0, syncing: null, rootHash: '', last: null, vec: new Map(), vecModel: '', vecDirty: false, embedding: false, embedState: 'off' };

function words(text, ids) {
  const out = [];
  for (const id of text.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []) {
    if (ids && id.length > 3) ids.set(id, (ids.get(id) || 0) + 1);
    const low = id.toLowerCase();
    if (low.length > 1 && low.length < 40) out.push(low);
    const parts = id.split(/_|(?<=[a-z0-9])(?=[A-Z])/);
    if (parts.length > 1) for (const p of parts) if (p.length > 2) out.push(p.toLowerCase());
  }
  return out;
}
function weigh(chunk, text) {
  const tf = new Map();
  for (const w of words(text)) tf.set(w, (tf.get(w) || 0) + 1);
  let len = 0;
  for (const n of tf.values()) len += n;
  chunk.tf = tf; chunk.len = len; chunk.h = sha(text).slice(0, 20);
  return chunk;
}
async function indexFile(full, name, text) {
  const lines = text.split(/\r?\n/);
  const ext = (name.split('.').pop() || '').toLowerCase();
  let spans = null, defs = [], ast = false;
  const parser = await parserFor(ext);
  if (parser) {
    let tree = null;
    try {
      tree = parser.parse(text);
      const r = astUnits(tree.rootNode);
      if (r.units.length) { spans = packUnits(r.units, lines.length); defs = r.defs; ast = true; }
    } catch {} finally { if (tree) tree.delete(); }
  }
  if (!spans) spans = lineChunks(lines.length);
  const ids = new Map();
  words(text, ids);
  // Which other files this one pulls in (require / import / #include), by bare name.
  const imports = new Set();
  const IMP = /require\(\s*['"]([^'"]+)['"]\s*\)|from\s+['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]|#include\s+"([^"]+)"|^\s*(?:from|import)\s+([A-Za-z_][\w.]*)/gm;
  for (let m; (m = IMP.exec(text));) {
    const spec = m[1] || m[2] || m[3] || m[4] || m[5] || '';
    const base = spec.split(/[\\/]/).pop().replace(/\.[A-Za-z0-9]+$/, '').split('.').pop().toLowerCase();
    if (base) imports.add(base);
  }
  const chunks = [];
  for (const sp of spans) {
    const body = lines.slice(sp.start, sp.end).join('\n');
    if (!body.trim()) continue;
    const c = weigh({ file: full, start: sp.start, end: sp.end, name: sp.name }, body + ' ' + name + ' ' + sp.name);
    if (c.len) chunks.push(c);
  }
  return { chunks, defs, ids, ast, imports, ext };
}
// Walks the project. A file is only read again when its size or time changed, and only chunked again
// when its content hash changed. Folder hashes are built from their children (a hash tree), so one
// root hash says whether anything in the project moved since the last pass.
async function walk(root, dir, rel, rules, seen, st) {
  let entries = [];
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return ''; }
  rules = rules.concat(await rulesIn(dir, rel));
  entries.sort((a, b) => (a.name < b.name ? -1 : 1));
  const parts = [];
  for (const e of entries) {
    const full = path.join(dir, e.name), sub = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) {
      if (SKIP_DIR.has(e.name) || e.name.startsWith('.')) continue;
      if (ignoredBy(rules, sub, true)) { st.ignored++; continue; }
      const h = await walk(root, full, sub, rules, seen, st);
      if (h) parts.push(e.name + '/' + h);
      continue;
    }
    if (!INDEX_EXT.test(e.name) || /(\.min\.|-lock\.|\.lock$)/.test(e.name)) continue;
    if (isSecret(e.name) || ignoredBy(rules, sub, false)) { st.ignored++; continue; }
    if (seen.size >= 4000) continue;
    let stat;
    try { stat = await fsp.stat(full); } catch { continue; }
    if (stat.size > 300000) continue;
    let rec = IX.files.get(full);
    if (!rec || rec.mtime !== stat.mtimeMs || rec.size !== stat.size) {
      let text;
      try { text = await fsp.readFile(full, 'utf8'); } catch { continue; }
      const hash = sha(text);
      if (rec && rec.hash === hash) { rec.mtime = stat.mtimeMs; rec.size = stat.size; } else {
        rec = { mtime: stat.mtimeMs, size: stat.size, hash, ...(await indexFile(full, e.name, text)) };
        IX.files.set(full, rec);
        st.changed++;
      }
    }
    seen.add(full);
    parts.push(e.name + ':' + rec.hash);
  }
  return parts.length ? sha(parts.join('\n')) : '';
}
function git(cwd, args) {
  return new Promise((resolve) => execFile(GIT, ['-c', 'core.longpaths=true', ...args], { cwd, maxBuffer: 30e6, windowsHide: true, timeout: 20000 }, (err, stdout) => resolve(err ? null : stdout || '')));
}
// Past commits (and merge messages, which is where pull-request descriptions end up) become searchable too.
async function loadCommits(root) {
  const head = ((await git(root, ['rev-parse', 'HEAD'])) || '').trim();
  if (!head) { if (IX.commits.length) { IX.commits = []; IX.dirty = true; } IX.head = ''; return; }
  if (head === IX.head) return;
  IX.head = head;
  const out = (await git(root, ['log', '-n', '400', '--date=short', '--name-only', '--pretty=format:%x1e%h%x1f%ad%x1f%an%x1f%s%x1f%b%x1f'])) || '';
  IX.commits = [];
  for (const rec of out.split('\x1e')) {
    const f = rec.split('\x1f');
    if (f.length < 6) continue;
    const c = { kind: 'commit', hash: f[0].trim(), date: f[1], author: f[2], subject: f[3].trim(), body: f[4].trim().slice(0, 1500), files: f[5].split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 12) };
    IX.commits.push(weigh(c, c.subject + '\n' + c.body + '\n' + c.files.join(' ')));
  }
  IX.dirty = true;
}
async function sync(root) {
  if (IX.root !== root) {
    saveVectors();
    Object.assign(IX, { root, files: new Map(), commits: [], head: '', dirty: true, vec: new Map(), vecModel: '', vecDirty: false, rootHash: '' });
    loadVectors();
  }
  const seen = new Set(), st = { changed: 0, removed: 0, ignored: 0 };
  const started = Date.now();
  const rootHash = await walk(root, root, '', [], seen, st);
  if (IX.root !== root) return;
  for (const f of [...IX.files.keys()]) if (!seen.has(f)) { IX.files.delete(f); st.removed++; }
  await loadCommits(root);
  if (st.changed || st.removed) IX.dirty = true;
  IX.last = { ...st, same: rootHash === IX.rootHash, ms: Date.now() - started };
  IX.rootHash = rootHash;
  IX.at = Date.now();
  IX.stale = false;
  if (IX.dirty) rebuild();
  embedLoop();
}
function rebuild() {
  const all = [], df = new Map(), syms = new Map();
  let total = 0;
  for (const [file, rec] of IX.files) {
    for (const c of rec.chunks) all.push(c);
    for (const d of rec.defs) { let a = syms.get(d.name); if (!a) syms.set(d.name, a = []); a.push({ file, line: d.line }); }
  }
  for (const c of IX.commits) all.push(c);
  for (const c of all) { total += c.len; for (const w of c.tf.keys()) df.set(w, (df.get(w) || 0) + 1); }
  Object.assign(IX, { all, df, syms, avg: all.length ? total / all.length : 1, dirty: false });
}
async function ensure(root) {
  if (IX.root === root && !IX.stale && Date.now() - IX.at < 60000) return;
  if (!IX.syncing) IX.syncing = sync(root).catch(() => {}).finally(() => { IX.syncing = null; });
  await IX.syncing;
  if (IX.root !== root) return ensure(root);
}

// ---------- vectors: stored in one small local file per project, searched in memory ----------
const vecFile = () => path.join(DATA, 'index', sha(IX.root.toLowerCase()).slice(0, 16));
function loadVectors() {
  if (!DATA || !IX.root) return;
  try {
    const meta = JSON.parse(fs.readFileSync(vecFile() + '.json', 'utf8'));
    const buf = fs.readFileSync(vecFile() + '.bin');
    const all = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    if (meta.keys.length * meta.dim !== all.length) return;
    IX.vecModel = meta.model;
    meta.keys.forEach((k, i) => IX.vec.set(k, all.slice(i * meta.dim, (i + 1) * meta.dim)));
  } catch {}
}
function saveVectors() {
  if (!DATA || !IX.root || !IX.vecDirty) return;
  try {
    const live = new Set(IX.all.map((c) => c.h));
    const keys = [...IX.vec.keys()].filter((k) => live.has(k));
    if (!keys.length) return;
    const dim = IX.vec.get(keys[0]).length;
    const all = new Float32Array(keys.length * dim);
    keys.forEach((k, i) => all.set(IX.vec.get(k), i * dim));
    fs.mkdirSync(path.join(DATA, 'index'), { recursive: true });
    fs.writeFileSync(vecFile() + '.bin', Buffer.from(all.buffer));
    fs.writeFileSync(vecFile() + '.json', JSON.stringify({ model: IX.vecModel, dim, root: IX.root, keys }));
    IX.vecDirty = false;
  } catch {}
}
let embedPick = { at: 0, model: '' };
async function embedModel() {
  if (FORCE_EMBED) return FORCE_EMBED;
  if (Date.now() - embedPick.at < 30000) return embedPick.model;
  const r = await ollama('/api/tags', null, 2500);
  const names = r.json && Array.isArray(r.json.models) ? r.json.models.map((m) => m.name) : [];
  embedPick = { at: Date.now(), model: names.find((n) => /embed|bge|minilm|gte-|e5-/i.test(n)) || '' };
  return embedPick.model;
}
function unit(arr) {
  const v = Float32Array.from(arr);
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}
async function embed(model, texts, kind) {
  const pre = /nomic/i.test(model) ? (kind === 'q' ? 'search_query: ' : 'search_document: ') : '';
  const r = await ollama('/api/embed', { model, input: texts.map((t) => pre + t.slice(0, 2000)), truncate: true, keep_alive: '10m' }, 120000);
  const e = r.json && r.json.embeddings;
  return Array.isArray(e) && e.length === texts.length ? e.map(unit) : null;
}
async function chunkText(c) {
  if (c.kind === 'commit') return c.subject + '\n' + c.body;
  try { return (c.name ? c.name + '\n' : '') + (await fsp.readFile(c.file, 'utf8')).split(/\r?\n/).slice(c.start, c.end).join('\n'); } catch { return ''; }
}
// Runs after every sync, a few chunks at a time. Chunks are keyed by content hash, so only code that
// actually changed is embedded again, including after a restart.
async function embedLoop() {
  if (IX.embedding) return;
  IX.embedding = true;
  const model = await embedModel().catch(() => '');
  if (!model) { IX.embedState = 'off'; IX.embedding = false; return; }
  if (IX.vecModel !== model) { IX.vec = new Map(); IX.vecModel = model; }
  const root = IX.root;
  try {
    for (;;) {
      if (IX.root !== root) break;
      const todo = [];
      for (const c of IX.all) { if (!IX.vec.has(c.h)) { todo.push(c); if (todo.length >= 16) break; } }
      if (!todo.length) { IX.embedState = 'ready'; break; }
      IX.embedState = 'working';
      const texts = await Promise.all(todo.map(chunkText));
      const vecs = await embed(model, texts.map((t) => t || ' '), 'd');
      if (!vecs) { IX.embedState = 'error'; break; }
      if (IX.root !== root) break;
      todo.forEach((c, i) => IX.vec.set(c.h, vecs[i]));
      IX.vecDirty = true;
    }
  } finally { IX.embedding = false; if (IX.root === root) saveVectors(); }
}

// ---------- search: keywords + meaning + exact symbol names, merged into one ranking ----------
async function query(root, text, k = 5, opts = {}) {
  if (!root || !fs.existsSync(root)) return { files: 0, chunks: 0, hits: [], commits: [], graph: [] };
  await ensure(root);
  const terms = [...new Set(words(text))].filter((t) => !STOP.has(t));
  const N = IX.all.length;
  const info = new Map();
  const slot = (c) => { let s = info.get(c); if (!s) info.set(c, s = { c, score: 0, matched: 0, sem: 0, sym: false, rrf: 0 }); return s; };
  // 1. keywords (BM25)
  const lex = [];
  for (const c of IX.all) {
    let s = 0, matched = 0;
    for (const t of terms) {
      const f = c.tf.get(t);
      if (!f) continue;
      matched++;
      const d = IX.df.get(t) || 1;
      s += Math.log(1 + (N - d + 0.5) / (d + 0.5)) * (f * 2.4) / (f + 1.4 * (0.25 + 0.75 * c.len / IX.avg));
    }
    if (s > 0) lex.push([s, c, matched]);
  }
  lex.sort((a, b) => b[0] - a[0]);
  lex.slice(0, 40).forEach(([s, c, m], i) => { const x = slot(c); x.score = s; x.matched = m; x.rrf += 1 / (60 + i); });
  // 2. meaning (vectors), when an embedding model is installed
  let semUsed = false;
  if (IX.vec.size && IX.vecModel && text.trim().length > 2) {
    const qv = await embed(IX.vecModel, [text], 'q');
    if (qv) {
      semUsed = true;
      const q = qv[0], sem = [];
      for (const c of IX.all) {
        const v = IX.vec.get(c.h);
        if (!v || v.length !== q.length) continue;
        let dot = 0;
        for (let i = 0; i < q.length; i++) dot += q[i] * v[i];
        sem.push([dot, c]);
      }
      sem.sort((a, b) => b[0] - a[0]);
      sem.slice(0, 40).forEach(([d, c], i) => { const x = slot(c); x.sem = d; x.rrf += 1 / (60 + i); });
    }
  }
  // 3. exact names: a function or class named in the question goes straight to where it is defined
  for (const id of new Set(text.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) || [])) {
    const defs = IX.syms.get(id);
    if (!defs || defs.length > 4) continue;
    for (const d of defs) {
      const rec = IX.files.get(d.file);
      const c = rec && rec.chunks.find((ch) => d.line >= ch.start && d.line < ch.end);
      if (c) { const x = slot(c); x.sym = true; x.rrf += 1 / 20; }
    }
  }
  const ranked = [...info.values()].sort((a, b) => b.rrf - a.rrf);
  const hits = [], commits = [], perFile = new Map();
  const round = (n) => Math.round(n * 100) / 100;
  for (const x of ranked) {
    const c = x.c;
    if (c.kind === 'commit') {
      if (commits.length < 3 && (x.matched >= 2 || x.sem >= 0.6 || (terms.length === 1 && x.matched))) commits.push({ hash: c.hash, date: c.date, author: c.author, subject: c.subject, body: c.body, files: c.files, score: round(x.score), matched: x.matched, sem: round(x.sem) });
      continue;
    }
    if (hits.length >= k) continue;
    const n = perFile.get(c.file) || 0;
    if (n >= 2 || hits.some((h) => h.file === c.file && h.start - 1 < c.end && c.start < h.end)) continue;
    let body = '';
    try { body = (await fsp.readFile(c.file, 'utf8')).split(/\r?\n/).slice(c.start, c.end).join('\n'); } catch { continue; }
    perFile.set(c.file, n + 1);
    hits.push({ file: c.file, start: c.start + 1, end: c.end, name: c.name, text: body, score: round(x.score), matched: x.matched, sem: round(x.sem), sym: x.sym, rrf: round(x.rrf * 1000) });
  }
  const graph = opts.file ? await connected(opts.file, opts.graphK || 3) : [];
  return { files: IX.files.size, chunks: N, terms: terms.length, hits, commits, graph, sem: semUsed };
}
// Code the given file leans on: names it uses that are defined in other files of the project.
const NO_IMPORT = /^(cs|go|java|kt|swift|rs|gd|php|rb)$/;
async function connected(file, k) {
  const rec = IX.files.get(file);
  if (!rec) return [];
  const own = new Set(rec.defs.map((d) => d.name));
  const cand = [];
  for (const [id, count] of rec.ids) {
    if (id.length < 5 || own.has(id) || STOP.has(id.toLowerCase())) continue;
    const defs = IX.syms.get(id);
    if (!defs || defs.length > 2) continue;
    for (const d of defs) {
      if (d.file === file) continue;
      const base = path.basename(d.file).replace(/\.[A-Za-z0-9]+$/, '').toLowerCase();
      // Trust a link when this file imports that one; languages that share names without imports need a longer name.
      if (rec.imports.has(base) || (NO_IMPORT.test(rec.ext) && id.length >= 6) || (!rec.imports.size && id.length >= 8)) cand.push({ id, count, d });
    }
  }
  cand.sort((a, b) => b.count - a.count);
  const out = [], seen = new Set();
  for (const { id, count, d } of cand) {
    if (out.length >= k) break;
    const r = IX.files.get(d.file);
    const c = r && r.chunks.find((ch) => d.line >= ch.start && d.line < ch.end);
    if (!c || seen.has(c.h)) continue;
    seen.add(c.h);
    let body = '';
    try { body = (await fsp.readFile(c.file, 'utf8')).split(/\r?\n/).slice(c.start, Math.min(c.end, c.start + 60)).join('\n'); } catch { continue; }
    out.push({ symbol: id, uses: count, file: c.file, start: c.start + 1, end: Math.min(c.end, c.start + 60), text: body });
  }
  return out;
}
async function status(root) {
  if (root) await ensure(root);
  let ast = 0, withVec = 0;
  for (const rec of IX.files.values()) if (rec.ast) ast++;
  for (const c of IX.all) if (IX.vec.has(c.h)) withVec++;
  return { root: IX.root, files: IX.files.size, astFiles: ast, chunks: IX.all.length, symbols: IX.syms.size, commits: IX.commits.length, vectors: withVec, embedModel: IX.vecModel || (await embedModel()), embedState: IX.embedState, rootHash: IX.rootHash.slice(0, 12), last: IX.last };
}
// Tests: wait until every chunk has a vector (or embedding stopped).
async function settle() {
  for (let i = 0; i < 600 && (IX.embedding || IX.syncing); i++) await new Promise((r) => setTimeout(r, 100));
  return status();
}

const API = {
  init: (o) => { DATA = o.data || ''; GIT = o.git || 'git'; FORCE_EMBED = o.embed || ''; if (o.server) SERVER = { url: o.server, key: o.key || '' }; return true; },
  config: (o) => { if ('embed' in o) { FORCE_EMBED = o.embed || ''; embedPick.at = 0; } if ('server' in o) { SERVER = { url: o.server || 'http://127.0.0.1:11434', key: o.key || '' }; embedPick.at = 0; } return true; },
  tags: async () => { const r = await ollama('/api/tags', null, 4000); return r.json || null; },
  chat, complete, classify, fim, fimCancel,
  stop: (id) => { const c = chats.get(id); if (c) c.stop(); return true; },
  'index.query': query,
  'index.drop': () => { IX.stale = true; return true; },
  'index.ignored': ignored,
  'index.status': status,
  'index.settle': settle,
};
process.parentPort.on('message', async (e) => {
  const { id, type, args } = e.data || {};
  let result;
  try { result = await API[type](...(args || [])); } catch (err) { result = { error: String((err && err.message) || err) }; }
  if (id) post({ id, result });
});
process.on('uncaughtException', () => {});
process.on('unhandledRejection', () => {});
