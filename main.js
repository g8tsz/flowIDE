// FlowIDE main process: window, files, search, terminals, local model.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, session, protocol, utilityProcess, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const http = require('http');
const { spawn } = require('child_process');

let pty = null;
let ptyError = '';
try { pty = require('@lydell/node-pty'); } catch (e) { ptyError = String(e.message || e); }

const SMOKE = process.argv.includes('--smoke');
// Its own taskbar identity, so Windows shows the diamond instead of the Electron logo.
app.setAppUserModelId('com.flowide.app');
// The app used to be called Nexus IDE. If that folder of saved settings, sign-ins and models exists, keep using it.
try { const old = path.join(app.getPath('appData'), 'Nexus IDE'); if (fs.existsSync(path.join(old, 'settings.json')) || fs.existsSync(path.join(old, 'agents'))) app.setPath('userData', old); } catch {}
// One IDE at a time: a second copy would share (and close) the same Chrome window and settings file.
if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); } });
// The window is served from app://nexus/ by Node, so it also works from folders with very long paths.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.map': 'application/json', '.wasm': 'application/wasm', '.mjs': 'text/javascript', '.wav': 'audio/wav' };
const voiceDir = () => path.join(app.getPath('userData'), 'voice-models');
function serveApp() {
  protocol.handle('app', async (req) => {
    const pathname = decodeURIComponent(new URL(req.url).pathname);
    // /models/... is the speech model, kept in the app's data folder (downloaded once).
    const root = pathname.startsWith('/models/') ? voiceDir() : __dirname;
    const file = path.normalize(path.join(root, pathname.startsWith('/models/') ? pathname.slice(8) : pathname));
    if (!file.startsWith(root + path.sep)) return new Response('forbidden', { status: 403 });
    try { return new Response(await fsp.readFile(file), { headers: { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' } }); }
    catch { return new Response('not found', { status: 404 }); }
  });
}
const SKIP = new Set(['node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'target', '.next', '.cache', '__pycache__', '.venv', 'venv']);
const OLLAMA = { host: '127.0.0.1', port: 11434 };
let win = null;
let settingsFile = '';
let settings = { folder: '', nexusDir: '', nexusModel: 'nexus-ai', recent: [] };
const terms = new Map();
const chats = new Map();
let nexusProc = null;

function loadSettings() {
  settingsFile = path.join(app.getPath('userData'), 'settings.json');
  try { settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) }; } catch {}
  const sibling = path.join(__dirname, '..', 'igaming-model');
  if (!settings.nexusDir && fs.existsSync(path.join(sibling, 'app.py'))) settings.nexusDir = sibling;
}
function saveSettings() {
  try { fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); } catch {}
}
const send = (channel, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args); };

function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 950, minWidth: 900, minHeight: 600,
    backgroundColor: '#0e0e0e', title: 'FlowIDE', show: !SMOKE, icon: path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // sandbox off only so the preload can use Node's path module; the page itself has no Node access.
      contextIsolation: true, nodeIntegration: false, sandbox: false, webviewTag: true, spellcheck: false,
    },
  });
  // No File / Edit / Go strip: the top bar has the buttons, and every menu shortcut still works.
  // Pinning: tell Windows which icon and start command belong to this window. Without this a pinned
  // button points at the bare electron.exe and falls back to its icon (or none).
  if (process.platform === 'win32' && !SMOKE) {
    try { win.setAppDetails({ appId: 'com.flowide.app', appIconPath: path.join(__dirname, 'icon.ico'), appIconIndex: 0, relaunchCommand: `"${process.execPath}" "${__dirname}"`, relaunchDisplayName: 'FlowIDE' }); } catch {}
  }
  win.setMenuBarVisibility(false);
  win.loadURL('app://nexus/renderer/index.html');
  win.on('closed', () => { win = null; });
  // The editor window itself never navigates away or opens windows.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  if (SMOKE) {
    const out = [];
    win.webContents.on('console-message', (_e, level, message) => { if (level >= 2) out.push(message); });
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      const state = await win.webContents.executeJavaScript(`window.__smoke ? window.__smoke(${JSON.stringify(__dirname)}) : {missing:true}`).catch((e) => ({ error: String(e) }));
      try { fs.writeFileSync(path.join(__dirname, '.smoke-usage.png'), (await win.webContents.capturePage()).toPNG()); } catch {}
      try {
        await win.webContents.executeJavaScript(`(async () => { document.querySelector('#usage').hidden = true; if (window.__pvSite) { await setFolder(window.__pvSite); await openPreview(); } await new Promise((r) => setTimeout(r, 2500)); })()`);
        fs.writeFileSync(path.join(__dirname, '.smoke-main.png'), (await win.webContents.capturePage()).toPNG());
      } catch {}
      console.log('SMOKE ' + JSON.stringify({ state, errors: out.filter((m) => !m.includes('Electron Security Warning')), pty: !!pty, ptyError }));
      app.exit(0);
    }, 3000));
  }
}

function buildMenu() {
  const cmd = (label, accelerator, id) => ({ label, accelerator, click: () => send('command', id) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [
      cmd('Open Folder…', 'CmdOrCtrl+O', 'openFolder'), cmd('New File', 'CmdOrCtrl+N', 'newFile'),
      cmd('Save', 'CmdOrCtrl+S', 'save'), cmd('Save All', 'CmdOrCtrl+Alt+S', 'saveAll'),
      cmd('Close Tab', 'CmdOrCtrl+W', 'closeTab'), { type: 'separator' }, { role: 'quit' } ] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'Go', submenu: [
      cmd('Go to File…', 'CmdOrCtrl+P', 'quickOpen'), cmd('Command Palette…', 'CmdOrCtrl+Shift+P', 'palette'),
      cmd('Find in Files', 'CmdOrCtrl+Shift+F', 'search'), cmd('Source Control', 'CmdOrCtrl+Shift+G', 'git'), cmd('Next Tab', 'Ctrl+Tab', 'nextTab'), cmd('Previous Tab', 'Ctrl+Shift+Tab', 'prevTab') ] },
    { label: 'View', submenu: [
      cmd('Toggle Sidebar', 'CmdOrCtrl+B', 'toggleSidebar'), cmd('Toggle Terminal', 'Ctrl+`', 'toggleTerminal'),
      cmd('Toggle AI Panel', 'CmdOrCtrl+Shift+A', 'toggleAI'), cmd('New Terminal', 'Ctrl+Shift+`', 'newTerminal'),
      { type: 'separator' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'togglefullscreen' },
      { type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' } ] },
    { label: 'AI', submenu: [
      cmd('Ask All About Selection', 'CmdOrCtrl+Shift+L', 'askSelection'), cmd('Focus Ask Box', 'CmdOrCtrl+L', 'focusAsk'),
      { type: 'separator' }, cmd('Accounts: Log In to ChatGPT or Claude', 'Alt+1', 'ai:chatgpt'), cmd('Settings', 'Ctrl+Alt+S', 'settings'), cmd('Usage', 'Alt+3', 'usage'),
      { type: 'separator' }, cmd('Project Tools (preset actions)…', 'CmdOrCtrl+Shift+T', 'presetTools'), cmd('Change Preset…', undefined, 'presetPick'), cmd('Toggle Tab Autocomplete', undefined, 'toggleFim'), cmd('Voice Typing: Start / Stop', 'CmdOrCtrl+Shift+Space', 'voice'), cmd('Preview', 'F5', 'preview') ] },
  ]));
}

// ---------- files ----------
async function listDir(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  return entries
    .map((e) => ({ name: e.name, path: path.join(dir, e.name), dir: e.isDirectory() }))
    .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : a.dir ? -1 : 1));
}
async function walk(root, limit = 20000) {
  const files = [];
  const stack = [root];
  while (stack.length && files.length < limit) {
    const dir = stack.pop();
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP.has(e.name)) stack.push(path.join(dir, e.name)); }
      else if (e.isFile()) files.push(path.join(dir, e.name));
      if (files.length >= limit) break;
    }
  }
  return files;
}
const looksBinary = (buf) => buf.subarray(0, 8000).includes(0);

async function searchFiles(root, query, { caseSensitive = false, regex = false } = {}) {
  if (!root || !query) return { results: [], truncated: false };
  let re;
  try { re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? '' : 'i'); }
  catch (e) { return { results: [], error: 'Bad pattern: ' + e.message }; }
  const results = [];
  let count = 0;
  for (const file of await walk(root)) {
    let buf;
    try { const st = await fsp.stat(file); if (st.size > 1_500_000) continue; buf = await fsp.readFile(file); } catch { continue; }
    if (looksBinary(buf)) continue;
    const lines = buf.toString('utf8').split(/\r?\n/);
    const hits = [];
    for (let i = 0; i < lines.length; i++) {
      const m = re.exec(lines[i]);
      if (m) { hits.push({ line: i + 1, col: m.index + 1, text: lines[i].slice(0, 300) }); if (++count >= 1000) break; }
    }
    if (hits.length) results.push({ file, hits });
    if (count >= 1000) return { results, truncated: true };
  }
  return { results, truncated: false };
}

function registerFiles() {
  const publicSettings = () => { const { serverKeyEnc, ...rest } = settings; return { ...rest, hasServerKey: !!serverKeyEnc }; };
  ipcMain.handle('settings:get', () => publicSettings());
  ipcMain.handle('settings:set', (_e, patch) => {
    patch = { ...patch };
    delete patch.hasServerKey; delete patch.serverKeyEnc;
    if ('serverKey' in patch) {
      const k = String(patch.serverKey || '');
      delete patch.serverKey;
      try { settings.serverKeyEnc = k && safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(k).toString('base64') : ''; } catch { settings.serverKeyEnc = ''; }
    }
    settings = { ...settings, ...patch };
    saveSettings();
    if (['server', 'proxy', 'embedModel'].some((k) => k in patch)) applyNetwork();
    return publicSettings();
  });
  ipcMain.handle('app:dataDir', () => app.getPath('userData'));
  ipcMain.handle('app:openDataDir', () => shell.openPath(app.getPath('userData')));
  ipcMain.handle('settings:keySaved', () => { applyNetwork(); return true; });
  ipcMain.handle('dialog:openFolder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    settings.folder = r.filePaths[0];
    settings.recent = [settings.folder, ...settings.recent.filter((f) => f !== settings.folder)].slice(0, 8);
    saveSettings();
    return settings.folder;
  });
  ipcMain.handle('dialog:confirm', async (_e, message, detail, buttons) => {
    const r = await dialog.showMessageBox(win, { type: 'question', message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true });
    return r.response;
  });
  ipcMain.handle('fs:list', (_e, dir) => listDir(dir));
  ipcMain.handle('fs:exists', async (_e, p) => { try { const s = await fsp.stat(p); return s.isDirectory() ? 'dir' : 'file'; } catch { return ''; } });
  ipcMain.handle('fs:read', async (_e, file) => {
    const st = await fsp.stat(file);
    if (st.size > 8_000_000) return { error: 'File is larger than 8 MB.' };
    const buf = await fsp.readFile(file);
    if (looksBinary(buf)) return { error: 'This is a binary file.' };
    return { text: buf.toString('utf8') };
  });
  ipcMain.handle('fs:write', async (_e, file, text) => { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, text, 'utf8'); return true; });
  ipcMain.handle('fs:create', async (_e, target, isDir) => {
    if (fs.existsSync(target)) throw new Error('Already exists');
    if (isDir) await fsp.mkdir(target, { recursive: true });
    else { await fsp.mkdir(path.dirname(target), { recursive: true }); await fsp.writeFile(target, '', { flag: 'wx' }); }
    return true;
  });
  ipcMain.handle('fs:rename', async (_e, from, to) => { if (fs.existsSync(to)) throw new Error('Already exists'); await fsp.rename(from, to); return true; });
  ipcMain.handle('fs:trash', async (_e, target) => { await shell.trashItem(target); return true; });
  ipcMain.handle('fs:walk', (_e, root) => walk(root));
  ipcMain.handle('fs:search', (_e, root, query, opts) => searchFiles(root, query, opts));
  ipcMain.handle('shell:reveal', (_e, target) => shell.showItemInFolder(target));
  ipcMain.handle('shell:openExternal', (_e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
}

// ---------- source control ----------
const { execFile } = require('child_process');
function gitExe() {
  const known = path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Git', 'cmd', 'git.exe');
  return fs.existsSync(known) ? known : 'git';
}
function git(cwd, args) {
  return new Promise((resolve) => execFile(gitExe(), ['-c', 'core.longpaths=true', ...args], { cwd, maxBuffer: 30e6, windowsHide: true }, (err, stdout, stderr) =>
    resolve({ ok: !err, out: stdout || '', err: (stderr || '').trim() || (err ? err.message : '') })));
}
// Network operations: longer time limit, and never wait on a hidden terminal prompt.
function gitNet(cwd, args) {
  return new Promise((resolve) => execFile(gitExe(), ['-c', 'core.longpaths=true', ...args], { cwd, maxBuffer: 30e6, windowsHide: true, timeout: 180000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) =>
    resolve({ ok: !err, out: stdout || '', err: (stderr || '').trim() || (err ? err.message : '') })));
}
// The sign-in must be allowed to open a window or the browser, even if FlowIDE was started from a tool that switched prompts off.
function signInEnv() { const e = { ...process.env, GCM_INTERACTIVE: 'always' }; delete e.GIT_TERMINAL_PROMPT; delete e.GIT_ASKPASS; return e; }
function registerGit() {
  // GitHub sign-in is handled by Git's own credential manager: it opens the browser, and this app never sees a password.
  const gcm = (args, timeout) => new Promise((resolve) => execFile(gitExe(), ['credential-manager', 'github', ...args], { maxBuffer: 1e6, windowsHide: true, timeout, env: signInEnv() }, (err, stdout, stderr) =>
    resolve({ ok: !err, out: stdout || '', err: (stderr || '').trim() || (err ? err.message : '') })));
  const ghAccounts = async () => { const r = await gcm(['list'], 20000); return { git: r.ok || !/ENOENT|not recognized|is not a git command/i.test(r.err), accounts: r.ok ? (r.out + '\n' + r.err).split(/\r?\n/).map((x) => x.trim()).filter((x) => /^[\w.-]+$/.test(x)) : [], err: r.ok ? '' : r.err }; };
  ipcMain.handle('github:status', ghAccounts);
  ipcMain.handle('github:login', async () => { const r = await gcm(['login', '--browser'], 300000); const st = await ghAccounts();
    // Bring FlowIDE back in front of the browser so the result is seen.
    try { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); win.flashFrame(true); setTimeout(() => { try { win.flashFrame(false); } catch {} }, 3000); } } catch {} return { ...st, ok: r.ok && st.accounts.length > 0, err: r.ok ? '' : r.err }; });
  ipcMain.handle('github:logout', async (_e, account) => { if (!/^[\w.-]+$/.test(String(account || ''))) return ghAccounts(); await gcm(['logout', String(account)], 20000); return ghAccounts(); });
  ipcMain.handle('git:clone', async (_e, url) => {
    url = String(url || '').trim();
    if (!/^(https:\/\/|git@)[\w.@:\/~-]+$/.test(url)) return { ok: false, err: 'That does not look like a repository address.' };
    const r = await dialog.showOpenDialog(win, { title: 'Choose where to put the project', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, err: '' };
    const name = url.replace(/\.git$/, '').split(/[\/:]/).pop() || 'repo';
    const dest = path.join(r.filePaths[0], name);
    if (fs.existsSync(dest)) return { ok: false, err: 'There is already a folder named ' + name + ' there.' };
    const x = await gitNet(r.filePaths[0], ['clone', '--progress', url, name]);
    return { ...x, dest };
  });
  // Only these fixed operations; the window cannot run arbitrary git commands.
  ipcMain.handle('git:run', async (_e, cwd, op, arg) => {
    if (!cwd || !fs.existsSync(cwd)) return { ok: false, out: '', err: 'No folder' };
    if (op === 'status') return git(cwd, ['status', '--porcelain=v1', '-b', '-uall']);
    if (op === 'head') return git(cwd, ['show', 'HEAD:' + String(arg).replace(/\\/g, '/')]);
    if (op === 'init') return git(cwd, ['init']);
    if (op === 'commit') {
      const add = await git(cwd, ['add', '-A']);
      const m = arg && typeof arg === 'object' ? arg : { msg: arg };
      return add.ok ? git(cwd, ['commit', '-m', String(m.msg), ...(m.body ? ['-m', String(m.body)] : [])]) : add;
    }
    // GitHub (or any remote). Sign-in is handled by Git's own credential window, never by this app.
    if (op === 'remote') return git(cwd, ['remote', 'get-url', 'origin']);
    if (op === 'setRemote') {
      const url = String(arg || '').trim();
      if (!/^(https:\/\/|git@)[\w.@:\/~-]+$/.test(url)) return { ok: false, out: '', err: 'That does not look like a repository address.' };
      const has = await git(cwd, ['remote', 'get-url', 'origin']);
      return git(cwd, has.ok ? ['remote', 'set-url', 'origin', url] : ['remote', 'add', 'origin', url]);
    }
    if (op === 'last') return git(cwd, ['log', '-1', '--pretty=format:%h%x1f%s%x1f%b']);
    if (op === 'ahead') return git(cwd, ['rev-list', '--left-right', '--count', '@{u}...HEAD']);
    if (op === 'fetch') return gitNet(cwd, ['fetch', '--prune']);
    if (op === 'pull') return gitNet(cwd, ['pull', '--ff-only']);
    if (op === 'push') {
      const up = await git(cwd, ['rev-parse', '--abbrev-ref', '@{u}']);
      return gitNet(cwd, up.ok ? ['push'] : ['push', '-u', 'origin', 'HEAD']);
    }
    return { ok: false, out: '', err: 'Unknown operation' };
  });
}

// ---------- agent: run a command in the project ----------
// Node and Git may have been installed after this app's parent started; make sure terminals and the agent find them.
for (const dir of [path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'nodejs'), path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Git', 'cmd')]) {
  if (process.platform === 'win32' && fs.existsSync(dir) && !(process.env.PATH || '').toLowerCase().includes(dir.toLowerCase())) process.env.PATH = dir + ';' + (process.env.PATH || '');
}
// ---------- creative tools: where Unreal, Blender, FL Studio and Unity are installed ----------
function regQuery(key) {
  return new Promise((resolve) => execFile('reg', ['query', key, '/s'], { windowsHide: true }, (err, out) => resolve(err ? '' : String(out))));
}
async function detectTools() {
  const has = (p) => { try { return fs.existsSync(p); } catch { return false; } };
  const dirs = (p) => { try { return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
  const num = (s) => (String(s).match(/\d+(\.\d+)*/) || ['0'])[0].split('.').reduce((n, part, i) => n + Number(part) / Math.pow(1000, i), 0);
  const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
  const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const home = app.getPath('home');
  const documents = app.getPath('documents');

  const engines = new Map();
  const addEngine = (id, dir) => {
    if (!dir) return;
    dir = path.normalize(String(dir).trim()).replace(/[\\/]+$/, '');
    const build = path.join(dir, 'Engine', 'Build', 'BatchFiles', 'Build.bat');
    if (!has(build)) return;
    const key = dir.toLowerCase();
    let e = engines.get(key);
    if (!e) {
      let version = '';
      try { const v = JSON.parse(fs.readFileSync(path.join(dir, 'Engine', 'Build', 'Build.version'), 'utf8')); version = `${v.MajorVersion}.${v.MinorVersion}`; } catch {}
      const bin = path.join(dir, 'Engine', 'Binaries', 'Win64');
      const ue5 = has(path.join(bin, 'UnrealEditor.exe'));
      e = {
        ids: [], version, dir, build, uat: path.join(dir, 'Engine', 'Build', 'BatchFiles', 'RunUAT.bat'),
        editor: path.join(bin, ue5 ? 'UnrealEditor.exe' : 'UE4Editor.exe'), editorCmd: path.join(bin, ue5 ? 'UnrealEditor-Cmd.exe' : 'UE4Editor-Cmd.exe'),
        installed: has(path.join(dir, 'Engine', 'Build', 'InstalledBuild.txt')),
      };
      engines.set(key, e);
    }
    if (id && !e.ids.includes(id)) e.ids.push(id);
  };
  try {
    const dat = JSON.parse(fs.readFileSync(path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat'), 'utf8'));
    for (const it of dat.InstallationList || []) if (/^UE_/.test(it.AppName || '')) addEngine(it.AppName.slice(3), it.InstallLocation);
  } catch {}
  let key = '';
  for (const line of (await regQuery('HKLM\\SOFTWARE\\EpicGames\\Unreal Engine')).split(/\r?\n/)) {
    if (/^HKEY_/.test(line)) key = line.trim().split('\\').pop();
    const m = line.match(/^\s+InstalledDirectory\s+REG_SZ\s+(.+)$/);
    if (m) addEngine(key, m[1]);
  }
  for (const line of (await regQuery('HKCU\\SOFTWARE\\Epic Games\\Unreal Engine\\Builds')).split(/\r?\n/)) {
    const m = line.match(/^\s+(.+?)\s+REG_SZ\s+(.+)$/);
    if (m) addEngine(m[1], m[2]);
  }
  for (const base of [path.join(pf, 'Epic Games'), path.join(home, 'Epic Games')]) for (const d of dirs(base)) if (/^UE_/.test(d)) addEngine(d.slice(3), path.join(base, d));

  const blender = [];
  for (const d of dirs(path.join(pf, 'Blender Foundation'))) { const exe = path.join(pf, 'Blender Foundation', d, 'blender.exe'); if (has(exe)) blender.push({ version: (d.match(/\d+(\.\d+)*/) || [''])[0], exe }); }
  const steam = path.join(pf86, 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe');
  if (has(steam)) blender.push({ version: 'Steam', exe: steam });
  blender.sort((a, b) => num(b.version) - num(a.version));

  const fl = [];
  for (const base of [path.join(pf, 'Image-Line'), path.join(pf86, 'Image-Line')]) for (const d of dirs(base)) {
    if (!/^FL Studio/i.test(d)) continue;
    const exe = [path.join(base, d, 'FL64.exe'), path.join(base, d, 'FL.exe')].find(has);
    if (exe) fl.push({ version: d.replace(/^FL Studio\s*/i, ''), exe });
  }
  fl.sort((a, b) => num(b.version) - num(a.version));

  const unity = [];
  for (const d of dirs(path.join(pf, 'Unity', 'Hub', 'Editor'))) { const exe = path.join(pf, 'Unity', 'Hub', 'Editor', d, 'Editor', 'Unity.exe'); if (has(exe)) unity.push({ version: d, exe }); }

  return { documents, unreal: [...engines.values()].sort((a, b) => num(b.version) - num(a.version)), blender, fl, flData: path.join(documents, 'Image-Line', 'FL Studio'), unity };
}

// ---------- project code index: finds the few relevant pieces of a project instead of sending whole files ----------
// ---------- background AI process ----------
// The code index and every call to the model server run in ai-worker.js, a separate process, so the
// window and this process stay free while files are indexed or a reply streams in.
let acpHub = null;
let aiProc = null, aiSeq = 0;
const aiWait = new Map();
const aiChats = new Set();
function serverKey() {
  try { return settings.serverKeyEnc && safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(settings.serverKeyEnc, 'base64')) : ''; } catch { return ''; }
}
function aiStart() {
  aiProc = utilityProcess.fork(path.join(__dirname, 'ai-worker.js'), [], { serviceName: 'Nexus AI worker' });
  const proc = aiProc;
  proc.on('message', (m) => {
    if (m.chunk) { if (m.chunk[1].done) aiChats.delete(m.chunk[0]); return send('nexus:chunk', ...m.chunk); }
    const w = aiWait.get(m.id);
    if (w) { aiWait.delete(m.id); w.resolve(m.result); }
  });
  proc.on('exit', () => {
    if (aiProc === proc) aiProc = null;
    for (const [id, w] of aiWait) { aiWait.delete(id); w.resolve(w.fallback); }
    for (const id of aiChats) send('nexus:chunk', id, { error: 'The background AI process stopped. Ask again and it restarts by itself.', done: true });
    aiChats.clear();
  });
  proc.postMessage({ type: 'init', args: [{ data: app.getPath('userData'), git: gitExe(), server: settings.server || '', key: serverKey(), embed: settings.embedModel || '' }] });
}
function ai(type, fallback, ...args) {
  if (!aiProc) aiStart();
  return new Promise((resolve) => { const id = ++aiSeq; aiWait.set(id, { resolve, fallback }); aiProc.postMessage({ id, type, args }); });
}
// Proxy for the app's own web traffic (downloads, the preview window) and for the Chrome window.
async function applyNetwork() {
  try { await session.defaultSession.setProxy(settings.proxy ? { proxyRules: settings.proxy, proxyBypassRules: '<local>' } : { mode: 'system' }); } catch {}
  ai('config', true, { server: settings.server || '', key: serverKey(), embed: settings.embedModel || '' });
}

function registerTools() {
  // Preview: a small web server on this PC only (127.0.0.1) that serves the project's files to the preview window.
  const PV_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain', '.xml': 'application/xml', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.htm': 'text/html', '.otf': 'font/otf', '.atlas': 'text/plain', '.md': 'text/plain' };
  let previewSrv = null;
  ipcMain.handle('preview:serve', (_e, root) => new Promise((resolve) => {
    if (!root || !fs.existsSync(root)) return resolve({ error: 'Folder not found.' });
    root = path.normalize(root).replace(/[\\/]+$/, '');
    if (previewSrv && previewSrv.root === root) return resolve({ url: `http://127.0.0.1:${previewSrv.port}/` });
    if (previewSrv) { try { previewSrv.server.close(); } catch {} previewSrv = null; }
    const server = http.createServer(async (req, res) => {
      try {
        const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
        let file = path.normalize(path.join(root, p));
        if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return res.end('forbidden'); }
        let st = await fsp.stat(file).catch(() => null);
        if (st && st.isDirectory()) { file = path.join(file, 'index.html'); st = await fsp.stat(file).catch(() => null); }
        if (!st) {
          // Single-page apps: unknown routes without a file extension get index.html.
          const index = path.join(root, 'index.html');
          if (!path.extname(p) && fs.existsSync(index)) { file = index; st = await fsp.stat(file); }
          else { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found: ' + p); }
        }
        const ext = path.extname(file).toLowerCase();
        const type = MIME[ext] || PV_MIME[ext] || 'application/octet-stream';
        const head = { 'Content-Type': /^text\/|javascript|json/.test(type) ? type + '; charset=utf-8' : type, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        if (range && st.size) {
          const start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
          const end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
          if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
          res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
          return fs.createReadStream(file, { start, end }).pipe(res);
        }
        res.writeHead(200, { ...head, 'Content-Length': st.size });
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(file).pipe(res);
      } catch { try { res.writeHead(500); res.end('error'); } catch {} }
    });
    server.on('error', (e) => resolve({ error: e.message }));
    server.listen(0, '127.0.0.1', () => { previewSrv = { root, port: server.address().port, server }; resolve({ url: `http://127.0.0.1:${previewSrv.port}/` }); });
  }));
  ipcMain.handle('preview:probe', (_e, url) => new Promise((resolve) => {
    let u; try { u = new URL(url); } catch { return resolve(false); }
    if (u.protocol !== 'http:' || !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return resolve(false);
    const req = http.get({ host: u.hostname.replace(/[[\]]/g, ''), port: u.port || 80, path: '/', timeout: 1500 }, (res) => { res.resume(); resolve(true); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  }));
  // Voice typing: the Whisper speech model is fetched once from Hugging Face and then runs on this PC.
  const voiceFiles = (model) => ['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'].map((f) => ({ f, to: path.join(voiceDir(), ...model.split('/'), ...f.split('/')) }));
  const okModel = (model) => /^Xenova\/whisper-(tiny|base|small)(\.en)?$/.test(model);
  ipcMain.handle('voice:status', (_e, model) => ({ ready: okModel(model) && voiceFiles(model).every((x) => fs.existsSync(x.to)) }));
  let voiceBusy = false;
  ipcMain.handle('voice:download', async (_e, model) => {
    if (!okModel(model)) return { error: 'Unknown speech model.' };
    if (voiceBusy) return { error: 'Already downloading.' };
    voiceBusy = true;
    try {
      const { net } = require('electron');
      let done = 0;
      for (const x of voiceFiles(model)) {
        if (!fs.existsSync(x.to)) {
          const res = await net.fetch(`https://huggingface.co/${model}/resolve/main/${x.f}`);
          if (!res.ok) throw new Error(`${x.f}: HTTP ${res.status}`);
          await fsp.mkdir(path.dirname(x.to), { recursive: true });
          const out = fs.createWriteStream(x.to + '.part');
          const reader = res.body.getReader();
          for (;;) {
            const { done: end, value } = await reader.read();
            if (end) break;
            done += value.length;
            if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
            send('voice:progress', Math.round(done / 1e6));
          }
          await new Promise((r) => out.end(r));
          await fsp.rename(x.to + '.part', x.to);
        }
      }
      return { ok: true, mb: Math.round(done / 1e6) };
    } catch (e) { return { error: 'Could not download the speech model: ' + (e.message || e) }; }
    finally { voiceBusy = false; }
  });
  ipcMain.handle('tools:detect', () => detectTools());
  ipcMain.handle('clipboard:write', (_e, text) => { require('electron').clipboard.writeText(String(text || '')); return true; });
  ipcMain.handle('index:query', (_e, root, query, k, opts) => ai('index.query', { files: 0, chunks: 0, hits: [], commits: [], graph: [] }, root, String(query || ''), k, opts || {}));
  ipcMain.handle('index:drop', () => ai('index.drop', true));
  ipcMain.handle('index:ignored', (_e, root, file) => ai('index.ignored', { ignored: false }, root, file));
  ipcMain.handle('index:status', (_e, root) => ai('index.status', null, root));
  ipcMain.handle('index:settle', () => ai('index.settle', null));
  ipcMain.handle('ai:config', (_e, o) => ai('config', true, o || {}));
  // Tab autocomplete: fill-in-the-middle from the local model. A new request cancels the one before it.
  ipcMain.handle('nexus:fim', (_e, model, prefix, suffix, lines) => ai('fim', { text: '' }, model, prefix, suffix, lines));
  ipcMain.on('nexus:fimCancel', () => { if (aiProc) ai('fimCancel', true); });
}

function registerAgent() {
  // The window only calls this after you approve the command in the chat.
  ipcMain.handle('agent:run', (_e, cwd, command) => new Promise((resolve) => {
    if (!cwd || !fs.existsSync(cwd)) return resolve({ code: -1, out: 'No project folder.' });
    const shellPath = process.platform === 'win32' ? 'powershell.exe' : 'bash';
    const args = process.platform === 'win32' ? ['-NoProfile', '-NonInteractive', '-Command', String(command)] : ['-lc', String(command)];
    execFile(shellPath, args, { cwd, timeout: 120000, maxBuffer: 10e6, windowsHide: true }, (err, stdout, stderr) => {
      let out = ((stdout || '') + (stderr ? '\n' + stderr : '')).trim();
      if (err && err.killed) out += '\n(stopped after 2 minutes)';
      if (out.length > 8000) out = out.slice(0, 4000) + '\n… (cut) …\n' + out.slice(-4000);
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out });
    });
  }));
}

// ---------- terminals ----------
function registerTerminals() {
  ipcMain.handle('pty:available', () => ({ ok: !!pty, error: ptyError }));
  ipcMain.handle('pty:spawn', (_e, id, cwd, cols, rows) => {
    if (!pty) throw new Error('Terminal support did not load: ' + ptyError);
    const shellPath = process.platform === 'win32' ? 'powershell.exe' : (process.env.SHELL || 'bash');
    const startDir = cwd && fs.existsSync(cwd) ? cwd : app.getPath('home');
    const p = pty.spawn(shellPath, process.platform === 'win32' ? ['-NoLogo'] : [], { name: 'xterm-256color', cols: cols || 80, rows: rows || 24, cwd: startDir, env: process.env });
    terms.set(id, p);
    p.onData((d) => send('pty:data', id, d));
    p.onExit(() => { terms.delete(id); send('pty:exit', id); });
    return true;
  });
  ipcMain.on('pty:write', (_e, id, data) => { const p = terms.get(id); if (p) p.write(data); });
  ipcMain.on('pty:resize', (_e, id, cols, rows) => { const p = terms.get(id); if (p && cols > 0 && rows > 0) { try { p.resize(cols, rows); } catch {} } });
  ipcMain.on('pty:kill', (_e, id) => { const p = terms.get(id); if (p) { try { p.kill(); } catch {} terms.delete(id); } });
}

// ---------- local model (Ollama) and the Nexus AI app ----------
function getJson(port, pathname, timeout = 2500) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathname, timeout }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(body) }); } catch { resolve({ status: res.statusCode, json: null }); } });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}
function registerNexus() {
  ipcMain.handle('nexus:status', async () => {
    const j = await ai('tags', null);
    const tags = j ? { json: j } : null;
    // Embedding models only power search; they cannot chat, so they stay out of the model list.
    const models = (tags && tags.json && Array.isArray(tags.json.models) ? tags.json.models.map((m) => m.name) : []).filter((n) => !/embed|bge|minilm|gte-|e5-/i.test(n));
    const appUp = !!(await getJson(7790, '/', 1500));
    return { ollama: !!tags, models, app: appUp, model: settings.nexusModel, nexusDir: settings.nexusDir, server: settings.server || '' };
  });
  ipcMain.handle('nexus:chat', (_e, id, model, messages) => { aiChats.add(id); return ai('chat', true, id, model, messages); });
  // Agent turns with the local model: one whole reply at a time, with a larger context window.
  ipcMain.handle('nexus:complete', (_e, model, messages, opts) => ai('complete', { error: 'The background AI process stopped. Try again.' }, model, messages, opts));
  // Auto chats: when the keyword rules do not settle it, the local model picks between the two sites.
  ipcMain.handle('nexus:classify', (_e, model, question) => ai('classify', null, model, question));
  ipcMain.on('nexus:stop', (_e, id) => { if (aiProc) ai('stop', true, id); });
  ipcMain.handle('nexus:startApp', async () => {
    if (nexusProc) return { ok: true };
    const dir = settings.nexusDir;
    if (!dir || !fs.existsSync(path.join(dir, 'app.py'))) return { ok: false, error: 'Set the Nexus AI folder first (the folder that holds app.py).' };
    if (!fs.existsSync(path.join(dir, 'library.db'))) return { ok: false, error: 'library.db is missing in ' + dir + '. Build it with build_library.py or copy it from the studio PC.' };
    return new Promise((resolve) => {
      let err = '';
      nexusProc = spawn('python', ['app.py'], { cwd: dir, windowsHide: true });
      nexusProc.stderr.on('data', (d) => { err += d; });
      nexusProc.on('error', (e) => { nexusProc = null; resolve({ ok: false, error: e.message }); });
      nexusProc.on('exit', () => { nexusProc = null; resolve({ ok: false, error: err.trim().split('\n').pop() || 'The Nexus AI app stopped.' }); });
      setTimeout(() => resolve({ ok: !!nexusProc }), 2500);
    });
  });
  ipcMain.handle('nexus:pickDir', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Folder that holds the Nexus AI app.py' });
    if (r.canceled || !r.filePaths[0]) return null;
    settings.nexusDir = r.filePaths[0];
    saveSettings();
    return settings.nexusDir;
  });
}

// ---------- ChatGPT and Claude through Google Chrome ----------
// The IDE starts Chrome with a profile of its own and talks to its two tabs over Chrome's local
// debugging link. You sign in inside that real Chrome window; afterwards it stays minimized.
// Note: while it runs, other programs on this PC could use the same local link to that profile.
const WebSocket = require('ws');
const CHROME = { port: 0, conns: new Map(), seq: 0 };
const CHROME_SITES = { chatgpt: { host: 'chatgpt.com', home: 'https://chatgpt.com/' }, claude: { host: 'claude.ai', home: 'https://claude.ai/new' } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chromeProfile = () => path.join(app.getPath('userData'), SMOKE ? 'chrome-profile-test' : 'chrome-profile');
function findChrome() {
  const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  for (const root of roots) { const exe = path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'); if (fs.existsSync(exe)) return exe; }
  for (const exe of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome']) if (fs.existsSync(exe)) return exe;
  return '';
}
function cdpHttp(port, pathname, method = 'GET') {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, timeout: 3000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch { resolve(null); } });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
    req.end();
  });
}
async function chromePort() {
  if (CHROME.port && (await cdpHttp(CHROME.port, '/json/version'))) return CHROME.port;
  CHROME.port = 0;
  try {
    const port = Number(fs.readFileSync(path.join(chromeProfile(), 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    if (port && (await cdpHttp(port, '/json/version'))) CHROME.port = port;
  } catch {}
  return CHROME.port;
}
async function ensureChrome(startUrl) {
  if (await chromePort()) return CHROME.port;
  const exe = findChrome();
  if (!exe) throw new Error('Google Chrome was not found on this PC.');
  fs.mkdirSync(chromeProfile(), { recursive: true });
  try { fs.unlinkSync(path.join(chromeProfile(), 'DevToolsActivePort')); } catch {}
  spawn(exe, [
    `--user-data-dir=${chromeProfile()}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    // Keep the pages working while the window is minimized.
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    ...(settings.proxy ? ['--proxy-server=' + settings.proxy] : []),
    startUrl || 'about:blank',
  ], { detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 60; i++) { await sleep(250); if (await chromePort()) return CHROME.port; }
  throw new Error('Chrome did not start.');
}
function cdp(conn, method, params = {}) {
  return new Promise((resolve) => {
    if (conn.ws.readyState !== 1) return resolve({ error: { message: 'closed' } });
    const id = ++CHROME.seq;
    conn.pending.set(id, resolve);
    conn.ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (conn.pending.delete(id)) resolve({ error: { message: 'timeout' } }); }, 20000);
  });
}
async function siteConn(key, create) {
  const have = CHROME.conns.get(key);
  if (have && have.ws.readyState === 1) return have;
  if (have && have.opening) return have.opening;
  const port = await chromePort();
  if (!port) return null;
  const site = CHROME_SITES[key];
  const list = (await cdpHttp(port, '/json/list')) || [];
  const onSite = (t) => { try { const h = new URL(t.url).hostname; return h === site.host || h.endsWith('.' + site.host); } catch { return false; } };
  let target = list.find((t) => t.type === 'page' && onSite(t));
  if (!target && create) target = await cdpHttp(port, '/json/new?' + site.home, 'PUT');
  if (!target || !target.webSocketDebuggerUrl) return null;
  const conn = { ws: new WebSocket(target.webSocketDebuggerUrl), id: target.id, pending: new Map() };
  conn.opening = new Promise((resolve) => {
    conn.ws.once('open', () => { conn.opening = null; resolve(conn); });
    conn.ws.once('error', () => { conn.opening = null; CHROME.conns.delete(key); resolve(null); });
  });
  conn.ws.on('message', (data) => {
    let m; try { m = JSON.parse(data); } catch { return; }
    const done = conn.pending.get(m.id);
    if (done) { conn.pending.delete(m.id); done(m); }
  });
  conn.ws.on('close', () => { if (CHROME.conns.get(key) === conn) CHROME.conns.delete(key); for (const done of conn.pending.values()) done({ error: { message: 'closed' } }); conn.pending.clear(); });
  CHROME.conns.set(key, conn);
  return conn.opening;
}
async function chromeWindow(conn, windowState) {
  const w = await cdp(conn, 'Browser.getWindowForTarget');
  if (!w.result) return false;
  if (windowState !== 'minimized') await cdp(conn, 'Browser.setWindowBounds', { windowId: w.result.windowId, bounds: { windowState: 'normal' } });
  else await cdp(conn, 'Browser.setWindowBounds', { windowId: w.result.windowId, bounds: { windowState: 'minimized' } });
  return true;
}
function registerChrome() {
  ipcMain.handle('chrome:eval', async (_e, key, code) => {
    const conn = await siteConn(key, false);
    if (!conn) return null;
    const r = await cdp(conn, 'Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true });
    return r.result && r.result.result && !r.result.exceptionDetails ? r.result.result.value ?? null : null;
  });
  ipcMain.handle('chrome:navigate', async (_e, key, url) => {
    if (!/^https:\/\/(chatgpt\.com|claude\.ai)\//.test(url)) return false;
    const conn = await siteConn(key, true);
    if (!conn) return false;
    const at = await cdp(conn, 'Runtime.evaluate', { expression: 'location.href', returnByValue: true });
    if (at.result && at.result.result && at.result.result.value === url) return true;
    await cdp(conn, 'Page.navigate', { url });
    return true;
  });
  // Log in: start Chrome if needed and bring that site's tab to the front.
  ipcMain.handle('chrome:login', async (_e, key) => {
    try {
      await ensureChrome(CHROME_SITES[key].home);
      const conn = await siteConn(key, true);
      if (!conn) return { ok: false, error: 'Could not reach the Chrome tab.' };
      await chromeWindow(conn, 'normal');
      await cdp(conn, 'Page.bringToFront');
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  // Start in the background (used once you have signed in before).
  ipcMain.handle('chrome:start', async () => {
    try {
      await ensureChrome(CHROME_SITES.chatgpt.home);
      let any = null;
      for (const key of Object.keys(CHROME_SITES)) any = (await siteConn(key, true)) || any;
      if (any) await chromeWindow(any, 'minimized');
      return { ok: !!any };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('chrome:background', async () => {
    for (const conn of CHROME.conns.values()) if (conn.ws.readyState === 1) return chromeWindow(conn, 'minimized');
    return false;
  });
  ipcMain.handle('chrome:quit', () => closeChrome());
}
async function closeChrome() {
  for (const conn of CHROME.conns.values()) if (conn.ws.readyState === 1) { await Promise.race([cdp(conn, 'Browser.close'), sleep(1500)]); break; }
  CHROME.conns.clear(); CHROME.port = 0;
  return true;
}

// ---------- embedded sites ----------
function hardenWebviews() {
  // Sites that refuse embedded browsers look at the user agent: present as plain Chrome.
  const ua = app.userAgentFallback.replace(/\s(Electron|nexus-ide|Nexus IDE|flowide|FlowIDE)\/\S+/gi, '');
  app.userAgentFallback = ua;
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (event, prefs, params) => {
      delete prefs.preload;
      prefs.nodeIntegration = false;
      prefs.contextIsolation = true;
      // https sites, the Nexus studio app, and local servers on this PC (the preview window).
      if (params.src && !/^(https:\/\/|about:blank$|http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$))/.test(params.src)) event.preventDefault();
    });
    if (contents.getType() === 'webview') {
      // Sign-in popups (Google, Apple, Microsoft) open as real child windows so the login can finish.
      contents.setWindowOpenHandler(({ url }) => {
        if (!/^https:\/\//.test(url)) return { action: 'deny' };
        return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true, backgroundColor: '#0e0e0e', webPreferences: { nodeIntegration: false, contextIsolation: true } } };
      });
    }
  });
}

app.whenReady().then(() => {
  loadSettings();
  serveApp();
  hardenWebviews();
  registerFiles();
  registerTerminals();
  registerNexus();
  registerChrome();
  registerGit();
  registerAgent();
  registerTools();
  acpHub = require('./acp')(ipcMain, send, { agentsDir: path.join(app.getPath('userData'), 'agents') });
  applyNetwork();
  buildMenu();
  // The only permission the IDE window gets is the microphone, for built-in voice typing.
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => cb(perm === 'media' && !!win && wc === win.webContents && !(details && details.mediaTypes && details.mediaTypes.includes('video'))));
  session.fromPartition('persist:preview').setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'fullscreen' || perm === 'pointerLock'));
  session.fromPartition('persist:ai').setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'clipboard-sanitized-write' || perm === 'clipboard-read'));
  createWindow();
});
app.on('window-all-closed', () => {
  for (const p of terms.values()) { try { p.kill(); } catch {} }
  if (nexusProc) { try { nexusProc.kill(); } catch {} }
  if (aiProc) { try { aiProc.kill(); } catch {} }
  if (acpHub) acpHub.stopAll();
  // Close the background Chrome too, so it does not stay open after the IDE.
  closeChrome().catch(() => {}).then(() => app.quit());
});
