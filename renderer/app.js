'use strict';
/* global ide, monaco, Terminal, FitAddon */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

const state = {
  folder: '', tabs: new Map(), active: null, files: null, expanded: new Set(),
  aiMode: 'chatgpt', terms: new Map(), activeTerm: null, termSeq: 0,
  nexus: { messages: [], busy: null, status: null, studio: false },
  sessions: [], session: null, projects: [], noPersist: false,
};
let editor = null;

// ---------- small helpers ----------
let flashTimer = 0;
function flash(text, bad) {
  const m = $('#stMsg');
  m.textContent = text; m.style.color = bad ? 'var(--red)' : '';
  clearTimeout(flashTimer); flashTimer = setTimeout(() => { m.textContent = ''; }, 5000);
}
const rel = (file) => (state.folder && file.startsWith(state.folder) ? ide.relative(state.folder, file) : file);

// ---------- editor ----------
addEventListener('error', (e) => { const t = e.target; if (t && (t.src || t.href)) console.error('Failed to load ' + (t.src || t.href)); }, true);
// Language workers: started from a blob so they load under file://.
window.MonacoEnvironment = {
  getWorkerUrl: () => URL.createObjectURL(new Blob(
    [`self.MonacoEnvironment = { baseUrl: ${JSON.stringify(ide.monacoBase + '/')} }; importScripts(${JSON.stringify(ide.monacoBase + '/vs/base/worker/workerMain.js')});`],
    { type: 'text/javascript' })),
};
const monacoReady = new Promise((resolve) => {
  window.require.config({ paths: { vs: ide.monacoBase + '/vs' } });
  window.require(['vs/editor/editor.main'], () => {
    monaco.editor.defineTheme('nexus', {
      base: 'vs-dark', inherit: true,
      rules: [
        { token: 'comment', foreground: '5f7a8f', fontStyle: 'italic' }, { token: 'keyword', foreground: '00e701' },
        { token: 'string', foreground: 'ffc800' }, { token: 'number', foreground: 'ff9d00' }, { token: 'regexp', foreground: 'ff7ab2' },
        { token: 'type', foreground: '4cc2ff' }, { token: 'tag', foreground: '4cc2ff' }, { token: 'attribute.name', foreground: '7dffa0' },
        { token: 'attribute.value', foreground: 'ffc800' }, { token: 'delimiter', foreground: 'b1bad3' },
      ],
      colors: {
        'editor.background': '#0f212e', 'editor.foreground': '#d5dceb', 'editorGutter.background': '#0f212e',
        'editorLineNumber.foreground': '#3d5566', 'editorLineNumber.activeForeground': '#b1bad3',
        'editor.lineHighlightBackground': '#1a2c3899', 'editor.lineHighlightBorder': '#00000000',
        'editor.selectionBackground': '#1475e166', 'editor.inactiveSelectionBackground': '#1475e133',
        'editor.findMatchBackground': '#ffc80066', 'editor.findMatchHighlightBackground': '#ffc80033',
        'editorCursor.foreground': '#00e701', 'editorWidget.background': '#1a2c38', 'editorWidget.border': '#2f4553',
        'editorSuggestWidget.background': '#1a2c38', 'editorSuggestWidget.border': '#2f4553', 'editorSuggestWidget.selectedBackground': '#2f4553',
        'editorHoverWidget.background': '#1a2c38', 'editorHoverWidget.border': '#2f4553',
        'input.background': '#071824', 'input.border': '#2f4553', focusBorder: '#1475e1',
        'scrollbarSlider.background': '#2f455380', 'scrollbarSlider.hoverBackground': '#557086aa', 'scrollbarSlider.activeBackground': '#557086',
        'editorIndentGuide.background1': '#1a2c38', 'editorIndentGuide.activeBackground1': '#2f4553', 'minimap.background': '#0f212e',
        'list.hoverBackground': '#213743', 'list.activeSelectionBackground': '#2f4553', 'menu.background': '#213743', 'menu.foreground': '#d5dceb',
        'menu.selectionBackground': '#2f4553', 'editorBracketMatch.background': '#00e70122', 'editorBracketMatch.border': '#00e70166',
      },
    });
    // Black and grey: no inherited colours, every token is a shade of grey.
    monaco.editor.defineTheme('nexus-mono', {
      base: 'vs-dark', inherit: false,
      rules: [
        { token: '', foreground: 'cfcfcf' }, { token: 'comment', foreground: '666666', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'ffffff', fontStyle: 'bold' }, { token: 'string', foreground: '9a9a9a' },
        { token: 'number', foreground: 'e6e6e6' }, { token: 'regexp', foreground: '9a9a9a' }, { token: 'type', foreground: 'f2f2f2' },
        { token: 'tag', foreground: 'f2f2f2' }, { token: 'attribute.name', foreground: 'bdbdbd' }, { token: 'attribute.value', foreground: '9a9a9a' },
        { token: 'delimiter', foreground: '8c8c8c' }, { token: 'invalid', foreground: 'c96a6a' },
      ],
      colors: {
        'editor.background': '#0e0e0e', 'editor.foreground': '#cfcfcf', 'editorGutter.background': '#0e0e0e',
        'editorLineNumber.foreground': '#444444', 'editorLineNumber.activeForeground': '#b4b4b4',
        'editor.lineHighlightBackground': '#1a1a1a', 'editor.lineHighlightBorder': '#00000000',
        'editor.selectionBackground': '#ffffff2e', 'editor.inactiveSelectionBackground': '#ffffff18',
        'editor.findMatchBackground': '#ffffff55', 'editor.findMatchHighlightBackground': '#ffffff22',
        'editorCursor.foreground': '#ffffff', 'editorWidget.background': '#161616', 'editorWidget.border': '#333333',
        'editorSuggestWidget.background': '#161616', 'editorSuggestWidget.border': '#333333', 'editorSuggestWidget.selectedBackground': '#2c2c2c',
        'editorHoverWidget.background': '#161616', 'editorHoverWidget.border': '#333333',
        'input.background': '#000000', 'input.border': '#333333', focusBorder: '#8c8c8c',
        'scrollbarSlider.background': '#33333380', 'scrollbarSlider.hoverBackground': '#5a5a5aaa', 'scrollbarSlider.activeBackground': '#5a5a5a',
        'editorIndentGuide.background1': '#1c1c1c', 'editorIndentGuide.activeBackground1': '#3a3a3a', 'minimap.background': '#0e0e0e',
        'list.hoverBackground': '#222222', 'list.activeSelectionBackground': '#2c2c2c', 'menu.background': '#1c1c1c', 'menu.foreground': '#cfcfcf',
        'menu.selectionBackground': '#2c2c2c', 'editorBracketMatch.background': '#ffffff18', 'editorBracketMatch.border': '#777777',
        'editorBracketHighlight.foreground1': '#cfcfcf', 'editorBracketHighlight.foreground2': '#9a9a9a', 'editorBracketHighlight.foreground3': '#f2f2f2',
        'editorLink.activeForeground': '#ffffff', 'editorOverviewRuler.border': '#00000000',
      },
    });
    editor = monaco.editor.create($('#editor'), {
      model: null, theme: 'nexus-mono', automaticLayout: true, fontFamily: '"Cascadia Code", Consolas, monospace', fontSize: 14,
      fontLigatures: true, smoothScrolling: true, cursorBlinking: 'smooth', renderWhitespace: 'selection', padding: { top: 8 },
      minimap: { enabled: true, renderCharacters: false }, bracketPairColorization: { enabled: true }, scrollBeyondLastLine: false,
    });
    editor.onDidChangeCursorPosition((e) => { $('#stPos').textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}`; });
    const K = monaco.KeyMod, C = monaco.KeyCode;
    // Keys Monaco would otherwise keep for itself.
    editor.addCommand(K.CtrlCmd | C.KeyS, () => run('save'));
    editor.addCommand(K.CtrlCmd | C.KeyP, () => run('quickOpen'));
    editor.addCommand(K.CtrlCmd | C.KeyL, () => run('focusAsk'));
    editor.addCommand(K.CtrlCmd | K.Shift | C.KeyL, () => run('askSelection'));
    editor.addCommand(K.CtrlCmd | K.Shift | C.KeyP, () => run('palette'));
    editor.addAction({ id: 'nexus.ask', label: 'Ask All AIs About Selection', contextMenuGroupId: 'navigation', contextMenuOrder: 0, run: () => run('askSelection') });
    resolve();
  });
});

const isDirty = (tab) => tab.model.getAlternativeVersionId() !== tab.saved;

async function openFile(file, pos) {
  await monacoReady;
  let tab = state.tabs.get(file);
  if (!tab) {
    let r;
    try { r = await ide.fs.read(file); } catch (e) { r = { error: e.message }; }
    if (r.error) return flash(`${ide.basename(file)}: ${r.error}`, true);
    const uri = monaco.Uri.file(file);
    const model = monaco.editor.getModel(uri) || monaco.editor.createModel(r.text, undefined, uri);
    tab = { file, model, view: null, saved: model.getAlternativeVersionId(), wasDirty: false };
    model.onDidChangeContent(() => { const d = isDirty(tab); if (d !== tab.wasDirty) { tab.wasDirty = d; renderTabs(); } });
    state.tabs.set(file, tab);
  }
  activate(file);
  setChatFocus(false);
  if (pos) { editor.setPosition({ lineNumber: pos.line, column: pos.col || 1 }); editor.revealLineInCenter(pos.line); }
  editor.focus();
}

function activate(file) {
  const prev = state.tabs.get(state.active);
  if (prev && editor.getModel() === prev.model) prev.view = editor.saveViewState();
  state.active = file;
  const tab = state.tabs.get(file);
  if (tab) {
    editor.setModel(tab.model);
    if (tab.view) editor.restoreViewState(tab.view);
    $('#stLang').textContent = tab.model.getLanguageId();
  } else {
    if (editor) editor.setModel(null);
    $('#stLang').textContent = ''; $('#stPos').textContent = '';
  }
  $('#welcome').hidden = !!tab;
  document.title = tab ? `${ide.basename(file)} — FlowIDE` : 'FlowIDE';
  renderTabs(); markActiveNode();
}

function renderTabs() {
  const bar = $('#tabs');
  bar.replaceChildren(...[...state.tabs.values()].map((tab) => {
    const t = el('div', 'tab' + (tab.file === state.active ? ' on' : '') + (isDirty(tab) ? ' dirty' : ''));
    t.title = tab.file;
    t.append(el('span', '', ide.basename(tab.file)), el('span', 'x'));
    t.addEventListener('mousedown', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(tab.file); } });
    t.addEventListener('click', (e) => (e.target.classList.contains('x') ? closeTab(tab.file) : activate(tab.file)));
    return t;
  }));
  const on = bar.querySelector('.tab.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function save(file = state.active) {
  const tab = state.tabs.get(file);
  if (!tab) return false;
  try {
    await ide.fs.write(file, tab.model.getValue());
    tab.saved = tab.model.getAlternativeVersionId(); tab.wasDirty = false;
    renderTabs(); flash('Saved ' + ide.basename(file));
    refreshGit(); ide.index.drop(); previewSaved();
    return true;
  } catch (e) { flash('Could not save: ' + e.message, true); return false; }
}

async function closeTab(file = state.active) {
  const tab = state.tabs.get(file);
  if (!tab) return true;
  if (isDirty(tab)) {
    const choice = await ide.confirm(`Save changes to ${ide.basename(file)}?`, 'Your changes will be lost if you do not save them.', ['Save', "Don't Save", 'Cancel']);
    if (choice === 2) return false;
    if (choice === 0 && !(await save(file))) return false;
  }
  const order = [...state.tabs.keys()];
  const i = order.indexOf(file);
  state.tabs.delete(file);
  if (state.active === file) { if (editor.getModel() === tab.model) editor.setModel(null); activate(order[i + 1] || order[i - 1] || null); }
  else renderTabs();
  tab.model.dispose();
  return true;
}

function cycleTab(step) {
  const order = [...state.tabs.keys()];
  if (order.length < 2) return;
  activate(order[(order.indexOf(state.active) + step + order.length) % order.length]);
  editor.focus();
}

// ---------- folder and file tree ----------
async function setFolder(folder) {
  state.folder = folder || '';
  state.files = null; state.expanded.clear();
  $('#folderName').textContent = folder ? ide.basename(folder) : 'No folder';
  $('#stFolder').textContent = folder || '';
  // Once a project is open, stop offering "Open folder": show its name and point at its files instead.
  const name = folder ? ide.basename(folder) || folder : '';
  $('#btnFolder').textContent = name || 'Open folder';
  $('#btnFolder').title = folder ? `${folder}\nClick to switch project (Ctrl+O)` : 'Open folder (Ctrl+O)';
  $('#welcomeText').textContent = folder ? `${name} is open. Pick a file on the left, or press Ctrl+P.` : 'Code on the left. ChatGPT, Claude and Nexus AI on the right.';
  $('#welcomeOpen').textContent = folder ? 'Go to file' : 'Open folder';
  $('#recent').hidden = !!folder;
  if (folder && !state.projects.includes(folder)) state.projects.unshift(folder);
  if (!state.noPersist) ide.settings.set({ folder: state.folder, projects: state.projects });
  renderProjects();
  refreshGit();
  ide.index.drop();
  await renderTree();
  await applyPreset();
}
function renderProjects() {
  $('#projectList').replaceChildren(...state.projects.map((p) => {
    const row = el('div', 'srow' + (p === state.folder ? ' on' : ''));
    const body = el('div', 'body');
    body.append(el('div', 'tt', ide.basename(p) || p), el('div', 'age', p));
    row.append(el('span', 'ic proj', '▣'), body);
    row.title = p;
    row.addEventListener('click', async () => { if ((await ide.fs.exists(p)) === 'dir') setFolder(p); else flash('That folder no longer exists.', true); });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [['Show in Explorer', () => ide.reveal(p)], ['Remove from list', () => {
        state.projects = state.projects.filter((x) => x !== p);
        if (!state.noPersist) ide.settings.set({ projects: state.projects });
        renderProjects();
      }]]);
    });
    return row;
  }));
}
async function pickFolder() {
  const folder = await ide.openFolder();
  if (folder) await setFolder(folder);
}

async function renderTree() {
  const tree = $('#tree');
  if (!state.folder) { tree.replaceChildren(el('div', 'tree-empty', 'Open a folder to start.')); return; }
  const top = tree.scrollTop;
  const frag = document.createDocumentFragment();
  await addDir(frag, state.folder, 0);
  tree.replaceChildren(frag);
  if (!tree.children.length) tree.append(el('div', 'tree-empty', 'This folder is empty.'));
  tree.scrollTop = top;
}
async function addDir(parent, dir, depth) {
  let entries;
  try { entries = await ide.fs.list(dir); } catch { return; }
  for (const e of entries) {
    const row = el('div', 'node' + (e.dir ? ' dir' : '') + (e.path === state.active ? ' active' : ''));
    row.style.paddingLeft = 6 + depth * 14 + 'px';
    row.dataset.path = e.path; if (e.dir) row.dataset.dir = '1';
    row.append(el('span', 'tw' + (e.dir ? (state.expanded.has(e.path) ? ' open' : ' shut') : '')), el('span', 'nm', e.name));
    parent.append(row);
    if (e.dir && state.expanded.has(e.path)) await addDir(parent, e.path, depth + 1);
  }
}
function markActiveNode() {
  for (const n of $$('#tree .node')) n.classList.toggle('active', n.dataset.path === state.active);
}
$('#tree').addEventListener('click', (e) => {
  const row = e.target.closest('.node');
  if (!row) return;
  const p = row.dataset.path;
  if (row.dataset.dir) { if (state.expanded.has(p)) state.expanded.delete(p); else state.expanded.add(p); renderTree(); }
  else openFile(p);
});
$('#tree').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!state.folder) return;
  const row = e.target.closest('.node');
  const target = row ? row.dataset.path : state.folder;
  const dir = !row || row.dataset.dir ? target : ide.dirname(target);
  const items = [['New File…', () => createEntry(dir, false)], ['New Folder…', () => createEntry(dir, true)]];
  if (row) items.push(null, ['Rename…', () => renameEntry(target)], ['Delete', () => deleteEntry(target)]);
  items.push(null, ['Show in Explorer', () => ide.reveal(target)], ['Copy Path', () => ide.copy(target)]);
  showMenu(e.clientX, e.clientY, items);
});

async function createEntry(dir, isDir) {
  if (!state.folder) return pickFolder();
  const name = await askText(isDir ? 'New folder name' : 'New file name', '');
  if (!name) return;
  const target = ide.join(dir || state.folder, name);
  try { await ide.fs.create(target, isDir); } catch (e) { return flash(e.message, true); }
  state.expanded.add(dir); state.files = null;
  await renderTree();
  if (!isDir) openFile(target);
}
async function renameEntry(target) {
  const name = await askText('Rename to', ide.basename(target));
  if (!name || name === ide.basename(target)) return;
  const open = [...state.tabs.keys()].filter((f) => f === target || f.startsWith(target + ide.sep));
  for (const f of open) if (!(await closeTab(f))) return;
  const to = ide.join(ide.dirname(target), name);
  try { await ide.fs.rename(target, to); } catch (e) { return flash(e.message, true); }
  state.files = null; await renderTree();
  if (open.includes(target)) openFile(to);
}
async function deleteEntry(target) {
  const choice = await ide.confirm(`Move "${ide.basename(target)}" to the Recycle Bin?`, target, ['Move to Recycle Bin', 'Cancel']);
  if (choice !== 0) return;
  for (const f of [...state.tabs.keys()]) if (f === target || f.startsWith(target + ide.sep)) { state.tabs.get(f).saved = state.tabs.get(f).model.getAlternativeVersionId(); await closeTab(f); }
  try { await ide.fs.trash(target); } catch (e) { return flash(e.message, true); }
  state.files = null; renderTree();
}

// ---------- context menu ----------
function showMenu(x, y, items) {
  const menu = $('#menu');
  menu.replaceChildren(...items.map((it) => {
    if (!it) return el('hr');
    const b = el('button', '', it[0]);
    b.addEventListener('click', () => { menu.hidden = true; it[1](); });
    return b;
  }));
  menu.hidden = false;
  menu.style.left = Math.min(x, innerWidth - menu.offsetWidth - 6) + 'px';
  menu.style.top = Math.min(y, innerHeight - menu.offsetHeight - 6) + 'px';
}
addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) $('#menu').hidden = true; });
addEventListener('blur', () => { $('#menu').hidden = true; });

// ---------- palette (quick open, commands, text prompts) ----------
let paletteState = null;
function openPalette({ label = '', placeholder = '', value = '', items, onText }) {
  closePalette();
  paletteState = { items, onText, shown: [], index: 0 };
  $('#paletteLabel').textContent = label;
  const input = $('#paletteInput');
  input.placeholder = placeholder; input.value = value;
  $('#palette').hidden = false;
  input.focus(); input.select();
  refreshPalette();
}
function closePalette(result) {
  if (!paletteState) return;
  const ps = paletteState; paletteState = null;
  $('#palette').hidden = true;
  if (ps.onText) ps.onText(result === undefined ? null : result);
  if (editor && state.active && result === undefined) editor.focus();
}
function refreshPalette() {
  const ps = paletteState; if (!ps) return;
  ps.shown = ps.items ? ps.items($('#paletteInput').value) : [];
  ps.index = 0;
  $('#paletteList').replaceChildren(...ps.shown.map((it, i) => {
    const row = el('div', 'pi' + (i === 0 ? ' on' : ''));
    row.append(el('span', '', it.title), el('span', 'sub', it.sub || ''));
    row.addEventListener('click', () => choosePalette(i));
    return row;
  }));
}
function choosePalette(i) {
  const ps = paletteState; if (!ps) return;
  if (ps.onText) return closePalette($('#paletteInput').value.trim());
  const it = ps.shown[i]; if (!it) return;
  paletteState = null; $('#palette').hidden = true;
  it.run();
}
$('#paletteInput').addEventListener('input', refreshPalette);
$('#paletteInput').addEventListener('keydown', (e) => {
  const ps = paletteState; if (!ps) return;
  if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  else if (e.key === 'Enter') { e.preventDefault(); choosePalette(ps.index); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!ps.shown.length) return;
    ps.index = (ps.index + (e.key === 'ArrowDown' ? 1 : -1) + ps.shown.length) % ps.shown.length;
    $$('#paletteList .pi').forEach((n, i) => { n.classList.toggle('on', i === ps.index); if (i === ps.index) n.scrollIntoView({ block: 'nearest' }); });
  }
});
$('#palette').addEventListener('mousedown', (e) => { if (e.target.id === 'palette') closePalette(); });
const askText = (label, value) => new Promise((resolve) => openPalette({ label, value, onText: resolve }));

function fuzzy(query, text) {
  // Subsequence match; higher is better, -1 is no match.
  let score = 0, ti = 0, streak = 0;
  const t = text.toLowerCase();
  for (const ch of query.toLowerCase()) {
    const at = t.indexOf(ch, ti);
    if (at < 0) return -1;
    streak = at === ti ? streak + 1 : 0;
    score += 1 + streak * 2 - Math.min(at - ti, 5) * 0.2;
    ti = at + 1;
  }
  return score - text.length * 0.01;
}
async function quickOpen() {
  if (!state.folder) return pickFolder();
  if (!state.files) state.files = (await ide.fs.walk(state.folder)).map((f) => ({ file: f, name: ide.basename(f), rel: ide.relative(state.folder, f) }));
  openPalette({
    placeholder: 'Go to file',
    items: (q) => {
      q = q.trim().replace(/\\/g, '/');
      if (!q) return [...state.tabs.keys()].map((f) => ({ title: ide.basename(f), sub: rel(f), run: () => openFile(f) })).concat(state.files.slice(0, 40).map(fileItem));
      const scored = [];
      for (const f of state.files) {
        const a = fuzzy(q, f.name), b = fuzzy(q, f.rel.replace(/\\/g, '/'));
        const s = Math.max(a >= 0 ? a + 5 : -1, b);
        if (s >= 0) scored.push([s, f]);
      }
      return scored.sort((x, y) => y[0] - x[0]).slice(0, 60).map((x) => fileItem(x[1]));
    },
  });
}
const fileItem = (f) => ({ title: f.name, sub: f.rel, run: () => openFile(f.file) });

// ---------- find in files ----------
async function runSearch() {
  const q = $('#searchInput').value;
  const info = $('#searchInfo'), out = $('#searchResults');
  if (!state.folder) { info.textContent = 'Open a folder first.'; return; }
  if (!q) { info.textContent = ''; out.replaceChildren(); return; }
  info.textContent = 'Searching…';
  const r = await ide.fs.search(state.folder, q, { caseSensitive: $('#searchCase').checked, regex: $('#searchRegex').checked });
  if (r.error) { info.textContent = r.error; out.replaceChildren(); return; }
  const total = r.results.reduce((n, f) => n + f.hits.length, 0);
  info.textContent = total ? `${total}${r.truncated ? '+' : ''} results in ${r.results.length} files` : 'No results';
  const frag = document.createDocumentFragment();
  for (const f of r.results) {
    const head = el('div', 'sr-file', rel(f.file)); head.title = f.file;
    frag.append(head);
    for (const h of f.hits) {
      const row = el('div', 'sr-hit');
      row.append(el('i', '', String(h.line)), document.createTextNode(h.text.trim()));
      row.addEventListener('click', () => openFile(f.file, h));
      frag.append(row);
    }
  }
  out.replaceChildren(frag);
}
$('#searchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
$('#searchCase').addEventListener('change', runSearch);
$('#searchRegex').addEventListener('change', runSearch);
function showSide(which) {
  $('#sidebar').hidden = false; $('#btnSidebar').classList.add('on');
  $$('.side-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.side === which));
  $('#filesPane').hidden = which !== 'files'; $('#searchPane').hidden = which !== 'search'; $('#gitPane').hidden = which !== 'git';
  if (which === 'git') refreshGit();
  if (which === 'search') { $('#searchInput').focus(); $('#searchInput').select(); }
}
$$('.side-tabs button').forEach((b) => b.addEventListener('click', () => showSide(b.dataset.side)));

// ---------- terminal ----------
const TERM_THEME = {
  background: '#000000', foreground: '#cfcfcf', cursor: '#ffffff', cursorAccent: '#000000', selectionBackground: '#ffffff33',
  // Greys for everything except red, which stays so errors still stand out.
  black: '#0e0e0e', red: '#c96a6a', green: '#d6d6d6', yellow: '#bdbdbd', blue: '#9a9a9a', magenta: '#b4b4b4', cyan: '#a8a8a8', white: '#cfcfcf',
  brightBlack: '#5a5a5a', brightRed: '#e08a8a', brightGreen: '#ffffff', brightYellow: '#e6e6e6', brightBlue: '#c2c2c2', brightMagenta: '#d6d6d6', brightCyan: '#cfcfcf', brightWhite: '#ffffff',
};
function showTerminal(show) {
  $('#termPanel').hidden = !show; $('.split-h').hidden = !show;
  $('#btnTerm').classList.toggle('on', show);
  if (show) { if (!state.terms.size) newTerminal(); else { fitTerm(); focusTerm(); } }
  else if (editor) editor.focus();
}
async function newTerminal() {
  $('#termPanel').hidden = false; $('.split-h').hidden = false; $('#btnTerm').classList.add('on');
  const av = await ide.pty.available();
  if (!av.ok) { $('#termViews').replaceChildren(el('div', 'term-error', 'The terminal could not start: ' + av.error)); return; }
  const id = 't' + ++state.termSeq;
  const view = el('div', 'termView');
  $('#termViews').append(view);
  const term = new Terminal({ fontFamily: '"Cascadia Code", Consolas, monospace', fontSize: 13, cursorBlink: true, theme: TERM_THEME, scrollback: 5000, allowProposedApi: true });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit); term.open(view);
  try { fit.fit(); } catch {}
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown' || !e.ctrlKey) return true;
    if (e.key === 'c' && term.hasSelection()) { ide.copy(term.getSelection()); term.clearSelection(); return false; }
    if (e.key === 'v') return false; // let the paste event through instead of sending ^V
    if (e.key === '`') return false;
    return true;
  });
  state.terms.set(id, { term, fit, view, name: 'PowerShell ' + state.termSeq });
  try { await ide.pty.spawn(id, state.folder, term.cols, term.rows); }
  catch (e) { term.write('\r\n' + e.message + '\r\n'); }
  term.onData((d) => ide.pty.write(id, d));
  term.onResize(({ cols, rows }) => ide.pty.resize(id, cols, rows));
  selectTerm(id);
}
function selectTerm(id) {
  state.activeTerm = id;
  for (const [tid, t] of state.terms) t.view.style.visibility = tid === id ? 'visible' : 'hidden';
  $('#termList').replaceChildren(...[...state.terms].map(([tid, t]) => {
    const b = el('button', tid === id ? 'on' : '', t.name);
    b.addEventListener('click', () => selectTerm(tid));
    b.addEventListener('auxclick', () => closeTerm(tid));
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); showMenu(e.clientX, e.clientY, [['Close terminal', () => closeTerm(tid)]]); });
    return b;
  }));
  fitTerm(); focusTerm();
}
function closeTerm(id) {
  const t = state.terms.get(id); if (!t) return;
  ide.pty.kill(id); t.term.dispose(); t.view.remove(); state.terms.delete(id);
  const next = [...state.terms.keys()].pop();
  if (next) selectTerm(next); else { state.activeTerm = null; $('#termList').replaceChildren(); showTerminal(false); }
}
function fitTerm() { const t = state.terms.get(state.activeTerm); if (t && !$('#termPanel').hidden) { try { t.fit.fit(); } catch {} } }
function focusTerm() { const t = state.terms.get(state.activeTerm); if (t) t.term.focus(); }
ide.pty.onData((id, data) => { const t = state.terms.get(id); if (t) t.term.write(data); watchDevUrl(data); });
ide.pty.onExit((id) => { if (state.terms.has(id)) closeTerm(id); });
new ResizeObserver(() => fitTerm()).observe($('#termViews'));
$('#termNew').addEventListener('click', newTerminal);
$('#termHide').addEventListener('click', () => showTerminal(false));

// ---------- splitters ----------
for (const split of $$('.split')) {
  split.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const kind = split.dataset.split;
    const target = kind === 'sidebar' ? $('#sidebar') : kind === 'ai' ? $('#ai') : $('#termPanel');
    const start = kind === 'term' ? target.offsetHeight : target.offsetWidth;
    const sx = e.clientX, sy = e.clientY;
    document.body.classList.add('dragging'); split.classList.add('drag');
    const move = (m) => {
      if (kind === 'sidebar') target.style.width = Math.max(150, Math.min(start + m.clientX - sx, innerWidth - 500)) + 'px';
      else if (kind === 'ai') target.style.width = Math.max(300, Math.min(start - (m.clientX - sx), innerWidth - 300)) + 'px';
      else target.style.height = Math.max(80, Math.min(start - (m.clientY - sy), innerHeight - 200)) + 'px';
    };
    const up = () => { document.body.classList.remove('dragging'); split.classList.remove('drag'); removeEventListener('mousemove', move); removeEventListener('mouseup', up); fitTerm(); };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  });
}

// ---------- AI panel ----------
const SITES = {
  chatgpt: { name: 'ChatGPT', run: (code) => ide.chrome.eval('chatgpt', code), home: 'https://chatgpt.com/', ready: false },
  claude: { name: 'Claude', run: (code) => ide.chrome.eval('claude', code), home: 'https://claude.ai/new', ready: false },
};
state.navHold = {};
function setAiMode(mode) {
  state.aiMode = mode;
  $('#ai').hidden = false; $('#btnAI').classList.add('on');
  $$('#aiTabs button[data-ai]').forEach((b) => b.classList.toggle('on', b.dataset.ai === mode));
  $$('.aiView').forEach((v) => v.classList.toggle('hidden', mode !== 'all' && v.dataset.ai !== mode));
  $('#aiViews').classList.toggle('stack', mode === 'all');
}
// ChatGPT and Claude live in a Google Chrome window of their own. "Log in" opens it so you can sign in
// there; once you are in it is minimized and the IDE types into it for you.
// Signing in happens in one place: Settings, under Accounts.
const openAccounts = (name) => { toggleSettings(true, 'ai'); if (name) flash(`Log in to ${name} here, under Accounts.`); };
async function login(key) {
  const site = SITES[key];
  // Already signed in: just show the Chrome window. Otherwise remember to send any waiting question after sign-in.
  if (!site.ready) state.login = { key, pending: state.login && state.login.key === key ? state.login.pending : null };
  flash('Opening Google Chrome for ' + site.name + '…');
  const r = await ide.chrome.login(key);
  if (!r.ok) { state.login = null; flash(r.error, true); nexusMsg('err', r.error, site.name); }
  pollSites();
}
function hideSite() {}
$('#aiReload').addEventListener('click', () => { refreshNexus(); pollSites(); });

// Runs inside chatgpt.com / claude.ai: put the question in the message box and press send.
function injector(text) {
  return `(async () => {
    const text = ${JSON.stringify(text)};
    const box = document.querySelector('#prompt-textarea, div.ProseMirror[contenteditable="true"], div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea');
    if (!box) return 'no-input';
    box.focus();
    const filled = () => (box.value !== undefined ? box.value : box.innerText || '').trim().length > 0;
    if (box.tagName === 'TEXTAREA') {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 150));
      if (!filled()) document.execCommand('insertText', false, text);
    }
    await new Promise((r) => setTimeout(r, 500));
    if (!filled()) return 'no-fill';
    const send = document.querySelector('button[data-testid="send-button"], #composer-submit-button, button[aria-label="Send message"], button[aria-label="Send prompt"], button[aria-label*="Send" i], #send');
    if (send && !send.disabled) { send.click(); return 'sent'; }
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    return 'sent';
  })()`;
}
// ---------- usage: tokens, cost and time per model ----------
const USAGE_NAMES = { chatgpt: 'ChatGPT', claude: 'Claude', ollama: 'Nexus AI (Ollama, local)' };
const blankUsage = () => ({ in: 0, out: 0, ms: 0, asks: 0 });
state.usage = { chatgpt: blankUsage(), claude: blankUsage(), ollama: blankUsage() };
// Dollars per 1M tokens. Starting values only: set your own in the Usage panel.
state.rates = { chatgpt: { in: 2, out: 10 }, claude: { in: 2, out: 10 }, ollama: { in: 0, out: 0 } };
// Published API prices in dollars per 1M tokens (Anthropic list checked 2026-11, OpenAI pricing page 2026-11).
// Pick the model you actually use on the site; "Custom" keeps whatever you type.
const PRICE_LIST = {
  claude: [['Claude Fable 5.2', 8, 40], ['Claude Opus 5.5', 4, 20], ['Claude Sonnet 5.5', 2, 10], ['Claude Haiku 5.5', 0.1, 0.5]],
  chatgpt: [['GPT-6.2 Astra', 8, 40], ['GPT-6.2 Sol', 2, 10]],
  ollama: [['Runs on this PC (free)', 0, 0]],
};
const estTokens = (t) => Math.ceil((t || '').length / 4);
const fmtTok = (n) => (n < 1000 ? String(n) : n < 1e6 ? (n / 1000).toFixed(1) + 'k' : (n / 1e6).toFixed(2) + 'M');
const fmtTime = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? s + 's' : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`; };
const fmtCost = (c) => '$' + (c > 0 && c < 0.01 ? c.toFixed(4) : c.toFixed(2));
const usageCost = (key) => (state.usage[key].in * state.rates[key].in + state.usage[key].out * state.rates[key].out) / 1e6;
function saveUsage() { if (!state.noPersist) ide.settings.set({ usage: state.usage, rates: state.rates }); }
function addUsage(key, tin, tout, ms) {
  const u = state.usage[key];
  u.in += tin; u.out += tout; u.ms += ms; u.asks += 1;
  saveUsage(); renderUsage();
}
function renderUsage() {
  const keys = Object.keys(USAGE_NAMES);
  const tok = (k) => state.usage[k].in + state.usage[k].out;
  const total = keys.reduce((n, k) => n + tok(k), 0);
  const cost = keys.reduce((n, k) => n + usageCost(k), 0);
  const ms = keys.reduce((n, k) => n + state.usage[k].ms, 0);
  const asks = keys.reduce((n, k) => n + state.usage[k].asks, 0);
  $('#stUsage').textContent = `${fmtTok(total)} tokens · ${fmtCost(cost)}`;
  $('#usageTotal').textContent = total ? `${fmtTok(total)} tokens, ${fmtCost(cost)}, ${fmtTime(ms)} spent across ${asks} questions.` : 'Nothing used yet.';
  $('#usageRows').replaceChildren(...keys.map((k) => {
    const u = state.usage[k], r = state.rates[k];
    const row = el('div', 'urow');
    const left = el('div');
    left.append(el('div', 'nm', USAGE_NAMES[k]), el('div', 'sub', `${fmtTok(u.in)} in · ${fmtTok(u.out)} out · ${u.asks} questions · ${fmtTime(u.ms)}${k === 'ollama' ? '' : ' · estimated'}`));
    const bar = el('div', 'ubar'); const fill = el('i'); fill.style.width = (total ? (tok(k) / total) * 100 : 0) + '%'; bar.append(fill);
    const right = el('div', 'right');
    right.append(el('div', 'cost', fmtCost(usageCost(k))), el('div', 'sub', `${total ? Math.round((tok(k) / total) * 100) : 0}% of tokens`));
    const rates = el('div', 'rates');
    const pick = el('select'); pick.title = 'Price list: choose the model you use, or type your own rates';
    const hit = PRICE_LIST[k].findIndex((p) => p[1] === r.in && p[2] === r.out);
    PRICE_LIST[k].forEach((p, i) => { const o = el('option', '', `${p[0]}  $${p[1]} / $${p[2]}`); o.value = String(i); pick.append(o); });
    const custom = el('option', '', 'Custom'); custom.value = '-1'; pick.append(custom);
    pick.value = String(hit);
    pick.addEventListener('change', () => { const p = PRICE_LIST[k][Number(pick.value)]; if (p) { r.in = p[1]; r.out = p[2]; saveUsage(); renderUsage(); } });
    rates.append(pick, document.createTextNode(' '));
    for (const side of ['in', 'out']) {
      const inp = el('input'); inp.type = 'number'; inp.min = '0'; inp.step = '0.1'; inp.value = r[side]; inp.title = `Dollars per 1M ${side === 'in' ? 'input' : 'output'} tokens`;
      inp.addEventListener('change', () => { r[side] = Math.max(0, Number(inp.value) || 0); saveUsage(); renderUsage(); });
      rates.append(document.createTextNode(side === 'in' ? '$/1M in ' : ' out '), inp);
    }
    right.append(rates);
    row.append(left, bar, right);
    return row;
  }));
}
function toggleUsage(show = $('#usage').hidden) { renderUsage(); $('#usage').hidden = !show; }
$('#btnUsage').addEventListener('click', () => toggleUsage());
$('#stUsage').addEventListener('click', () => toggleUsage(true));
$('#usageClose').addEventListener('click', () => toggleUsage(false));
$('#usage').addEventListener('mousedown', (e) => { if (e.target.id === 'usage') toggleUsage(false); });
$('#usageReset').addEventListener('click', async () => {
  if ((await ide.confirm('Reset all usage numbers to zero?', 'Your rates are kept.', ['Reset', 'Cancel'])) !== 0) return;
  for (const k of Object.keys(state.usage)) state.usage[k] = blankUsage();
  saveUsage(); renderUsage();
});

// Runs inside the site: how many replies there are, the newest one's text, and whether you are signed in.
function reader(key) {
  return `(() => {
    const q = (s) => [...document.querySelectorAll(s)];
    let nodes, busy;
    if (${key === 'chatgpt'}) {
      nodes = q('[data-message-author-role="assistant"]');
      busy = !!document.querySelector('button[data-testid="stop-button"], button[aria-label*="Stop" i]');
    } else {
      nodes = q('[data-is-streaming]');
      if (!nodes.length) nodes = q('.font-claude-response, .font-claude-message');
      busy = !!document.querySelector('[data-is-streaming="true"], button[aria-label*="Stop" i]');
    }
    const last = nodes[nodes.length - 1];
    // The reply as text, with the site's code boxes turned back into fenced blocks.
    const F = '\\x60\\x60\\x60';
    const md = (node) => {
      let full = node.innerText, from = 0;
      for (const pre of node.querySelectorAll('pre')) {
        const shown = pre.innerText;
        const at = shown ? full.indexOf(shown, from) : -1;
        if (at < 0) continue;
        const code = pre.querySelector('code') || pre;
        const lang = ((code.className || '').match(/language-([\\w+#-]+)/) || [])[1] || '';
        const block = '\\n' + F + lang + '\\n' + code.textContent.replace(/\\n$/, '') + '\\n' + F + '\\n';
        full = full.slice(0, at) + block + full.slice(at + shown.length);
        from = at + block.length;
      }
      return full.trim();
    };
    const input = !!document.querySelector('#prompt-textarea, div.ProseMirror[contenteditable="true"], div[contenteditable="true"][role="textbox"]');
    const out = /\\/(login|logout|auth)/.test(location.pathname) || !!document.querySelector('[data-testid="login-button"], [data-testid="signup-button"]');
    return { count: nodes.length, text: last ? md(last) : '', busy, ready: input && !out, out, url: location.href, title: document.title };
  })()`;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function readSite(key) { try { return await SITES[key].run(reader(key)); } catch { return null; } }

// Type the question into the site in the background and bring its reply back into the chat.
async function askSite(key, text, msgs = state.nexus.messages) {
  const site = SITES[key];
  const node = nexusMsg('bot', '…', site.name);
  let st = null;
  for (let i = 0; i < 12; i++) {
    st = await readSite(key);
    if ((st && (st.ready || st.out)) || (!st && i >= 1)) break;
    await wait(1000);
  }
  if (!st || !st.ready) {
    setMsg(node, `Not signed in to ${site.name}. Open Settings (top bar) and press "Log in to ${site.name}" under Accounts. This question is sent as soon as you are in.`);
    state.login = { key, pending: { text, node, msgs } };
    return '';
  }
  let sent = '';
  try { sent = await site.run(injector(text)); } catch {}
  if (sent !== 'sent') {
    node.className = 'msg err';
    setMsg(node, 'Could not type into its message box. Click the ' + site.name + ' button above to open its page.');
    return `${site.name}: could not send`;
  }
  watchReply(key, st.count, node, msgs, text);
  return '';
}
async function watchReply(key, before, node, msgs, asked) {
  const site = SITES[key];
  const epoch = state.epoch;
  const start = Date.now();
  let last = '', stable = 0;
  while (Date.now() - start < 600000 && epoch === state.epoch) {
    await wait(800);
    const st = await readSite(key);
    if (!st) continue;
    if (st.count > before && st.text) {
      if (st.text !== last) {
        const log = $('#nexusLog');
        const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
        last = st.text; stable = 0; setMsg(node, last);
        if (stick) log.scrollTop = log.scrollHeight;
      } else if (!st.busy && ++stable >= 2) break;
    } else if (!last && Date.now() - start > 45000) {
      node.className = 'msg note';
      setMsg(node, 'The question was sent, but the reply could not be read here. Click the ' + site.name + ' button above to see it on its page.');
      addUsage(key, estTokens(asked), 0, Date.now() - start);
      return '';
    }
  }
  addUsage(key, estTokens(asked), estTokens(last), Date.now() - start);
  if (last) { msgs.push({ role: 'assistant', content: last, via: site.name }); persistSessions(); }
  return last;
}
// Sign-in lights, and closing the sign-in page by itself once you are in.
let polling = false;
async function pollSites() {
  if (polling) return;
  polling = true;
  try {
    for (const key of Object.keys(SITES)) {
      const site = SITES[key];
      const st = await readSite(key);
      const web = !!(st && st.ready);
      const ok = site.ready = web || agentReady(key);
      renderModelBtn();
      if (st) trackSite(key, st);
      // Sign-in is kept in the IDE's own Chrome profile on disk. Remember that it exists so
      // Chrome is brought back in the background at every start and you do not log in again.
      if (web && !state.chromeUsed && !state.noPersist) { state.chromeUsed = true; ide.settings.set({ chromeUsed: true }); }
      const lg = state.login;
      if (!web || !lg || lg.key !== key) continue;
      // Just signed in: put Chrome away and send the question that was waiting.
      state.login = null;
      flash('Signed in to ' + site.name);
      ide.chrome.background();
      if (!state.noPersist) ide.settings.set({ chromeUsed: true });
      const p = lg.pending;
      if (p) { p.node.remove(); if (p.msgs === state.nexus.messages) askSite(key, p.text, p.msgs); }
    }
  } finally { polling = false; }
}
setInterval(pollSites, 2000);
// Remember each chat's conversation address and name so clicking it in the list brings it back.
function trackSite(key, st) {
  const s = currentSession();
  if (!s || !(s.provider === key || s.provider === 'auto') || Date.now() < (state.navHold[key] || 0) || !CONVO[key].test(st.url || '')) return;
  if (s.urls[key] !== st.url) { s.urls[key] = st.url; s.used = Date.now(); persistSessions(); }
  const title = (st.title || '').replace(/\s*[-|–]\s*(Claude|ChatGPT)\s*$/i, '').trim();
  if (!s.autoTitle || !title || /^(chatgpt|claude|new chat)$/i.test(title) || s.title === title.slice(0, 80)) return;
  s.title = title.slice(0, 80); renderSessions(); persistSessions();
}

// ---------- chats (the list at the top of the sidebar) ----------
const PROVIDERS = {
  chatgpt: { label: 'ChatGPT', icon: '◎', mode: 'chatgpt' },
  claude: { label: 'Claude', icon: '✳', mode: 'claude' },
  ollama: { label: 'Ollama', icon: '◈', mode: 'nexus' },
  auto: { label: 'Auto', icon: '⚡', mode: '' },
};
const TARGET_NAME = { chatgpt: 'ChatGPT', claude: 'Claude', nexus: 'Ollama' };
const CONVO = { chatgpt: /chatgpt\.com\/(c|g)\//, claude: /claude\.ai\/chat\// };
const currentSession = () => state.sessions.find((s) => s.id === state.session) || null;
const age = (ts) => { const m = Math.max(0, Math.floor((Date.now() - ts) / 60000)); return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' : Math.floor(m / 1440) + 'd'; };
let persistTimer = 0;
function persistSessions() {
  if (state.noPersist) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => ide.settings.set({
    sessions: state.sessions.slice(0, 300).map((s) => ({ ...s, messages: s.messages.slice(-300) })), activeSession: state.session,
  }), 400);
}
// The thread list: a count with quick buttons on top, then chats grouped by day, most recent first.
function dayGroup(ts) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const days = Math.ceil((start.getTime() - ts) / 86400000);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 7 ? 'This week' : days < 31 ? 'This month' : 'Older';
}
function renderSessions() {
  let head = $('#threadHead');
  if (!head) {
    head = el('div', ''); head.id = 'threadHead';
    const count = el('span', 'count');
    const mk = (label, tip, fn) => { const b = el('button', '', label); b.title = tip; b.addEventListener('click', fn); return b; };
    const arch = mk('▤', 'Show or hide archived chats', () => { state.showArchived = !state.showArchived; renderSessions(); });
    arch.id = 'threadArch';
    head.append(count, el('span', 'spacer'),
      mk('+', 'New chat: ChatGPT, Claude, a local model or Auto', (e) => pickProvider(e.currentTarget)),
      mk('⇩', 'Copy this whole chat', () => $('#chatCopy').click()), arch);
    $('#sessionList').before(head);
  }
  const live = state.sessions.filter((s) => !s.archived), archived = state.sessions.filter((s) => s.archived);
  head.querySelector('.count').textContent = `${live.length} thread${live.length === 1 ? '' : 's'}`;
  $('#threadArch').classList.toggle('on', !!state.showArchived);
  $('#threadArch').hidden = !archived.length && !state.showArchived;
  const rowFor = (s) => {
    const p = PROVIDERS[s.provider];
    const row = el('div', 'srow' + (s.id === state.session ? ' on' : '') + (s.archived ? ' arch' : ''));
    const body = el('div', 'body');
    const where = s.folder ? ide.basename(s.folder) : p.label;
    const sub = el('div', 'age');
    if (s.folder) sub.append(el('span', 'pj', '▣'));
    sub.append(document.createTextNode(`${where} • ${age(s.used)}`));
    body.append(el('div', 'tt', s.title), sub);
    row.append(el('span', 'ic ' + s.provider, p.icon), body);
    row.title = `${s.title} (${p.label}${s.folder ? ', ' + s.folder : ''})`;
    row.addEventListener('click', () => selectSession(s.id));
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [
        ['Rename…', async () => { const t = await askText('Chat name', s.title); if (t) { s.title = t; s.autoTitle = false; renderSessions(); persistSessions(); } }],
        [s.archived ? 'Bring back from archive' : 'Archive', () => { s.archived = !s.archived; renderSessions(); persistSessions(); }],
        ['Delete chat', () => deleteSession(s.id)],
      ]);
    });
    return row;
  };
  const nodes = [];
  let group = '';
  for (const s of [...live].sort((a, b) => b.used - a.used)) {
    const g = dayGroup(s.used);
    if (g !== group) { group = g; nodes.push(el('div', 'day', g)); }
    nodes.push(rowFor(s));
  }
  if (state.showArchived) {
    nodes.push(el('div', 'day', archived.length ? 'Archived' : 'Archived: nothing here'));
    for (const s of [...archived].sort((a, b) => b.used - a.used)) nodes.push(rowFor(s));
  }
  $('#sessionList').replaceChildren(...nodes);
  renderModelBtn();
}
// The model picker: one button listing every model that can answer (like the model menu in Claude).
function modelLabel(s) {
  if (!s) return 'Model';
  if (s.provider === 'auto') return 'Auto';
  if (s.provider === 'ollama') return (s.model || $('#nexusModel').value || 'Local model').replace(/:latest$/, '');
  const am = agentModelInfo(s.provider, s);
  return PROVIDERS[s.provider].label + (am ? ' · ' + am : '');
}
// Models inside Claude and ChatGPT. ChatGPT lists each model once per thinking level ("name[level]"), so those are split.
const splitModel = (id) => { const m = /^(.*)\[([\w-]+)\]$/.exec(id || ''); return m ? { base: m[1], effort: m[2] } : { base: id || '', effort: '' }; };
function agentModels(key) { const m = state.acpModels && state.acpModels[key]; return m && m.list && m.list.length ? m : null; }
function agentModelName(key, m) {
  if (key === 'claude') { const first = (m.desc || '').split('·')[0].trim(); if (/^default/i.test(m.name) && !m.desc.includes('·') && first) return 'Default (' + first + ')'; return m.desc.includes('·') && first && first.length < 40 ? first : m.name; }
  const n = m.name.replace(/\s*\([\w-]+\)\s*$/, ''); return /^\d/.test(n) ? 'GPT ' + n : n;
}
function agentModelId(key, s) { const m = agentModels(key); const id = s && s.am && s.am[key]; return m && id && m.list.some((x) => x.id === id) ? id : ''; }
function agentModelInfo(key, s) {
  const m = agentModels(key); if (!m) return '';
  const id = agentModelId(key, s) || m.current; const x = m.list.find((y) => y.id === id); if (!x) return '';
  const e = splitModel(x.id).effort; return agentModelName(key, x) + (e ? ' (' + e + ')' : '');
}
function renderModelBtn() {
  const s = currentSession();
  const st = state.nexus.status || {};
  const ok = !s ? false : s.provider === 'auto' ? (SITES.chatgpt.ready || SITES.claude.ready || !!(st.ollama && st.models && st.models.length))
    : s.provider === 'ollama' ? !!(st.ollama && st.models && st.models.length) : SITES[s.provider].ready;
  $('#modelBtn .lbl').textContent = modelLabel(s);
  $('#modelBtn .dot').className = 'dot ' + (ok ? 'ok' : 'bad');
  $('#askTarget').textContent = s ? 'To: ' + modelLabel(s) + (ok ? '' : s.provider === 'chatgpt' || s.provider === 'claude' ? ' (not signed in)' : ' (not ready)') : '';
}
function setModel(provider, model) {
  const s = currentSession() || newSession(provider);
  s.provider = provider;
  if (provider === 'ollama' && model) { s.model = model; $('#nexusModel').value = model; ide.settings.set({ nexusModel: model }); }
  if (SITES[provider] && model) s.am = { ...(s.am || {}), [provider]: model };
  if (s.autoTitle) s.title = 'New ' + modelLabel(s) + ' chat';
  for (const key of Object.keys(SITES)) if ((provider === key || provider === 'auto') && state.chromeUsed) navigate(key, s.urls[key] || SITES[key].home);
  renderSessions(); persistSessions();
  if ((provider === 'chatgpt' || provider === 'claude') && !SITES[provider].ready) openAccounts(SITES[provider].name);
}
async function modelMenu() {
  const st = await refreshNexus();
  const s = currentSession();
  const tick = (on) => (on ? '●  ' : '○  ');
  const items = [[tick(s && s.provider === 'auto') + 'Auto: picks the best model that is ready', () => setModel('auto')], null];
  for (const key of Object.keys(SITES)) {
    const site = SITES[key];
    const am = site.ready ? agentModels(key) : null;
    if (!am) { items.push([tick(s && s.provider === key) + site.name + (site.ready ? '' : '   (not signed in: log in from Settings)'), () => setModel(key)]); continue; }
    const on = s && s.provider === key, cur = splitModel(agentModelId(key, s) || am.current);
    const bases = []; for (const m of am.list) { const b = splitModel(m.id).base; if (!bases.some((x) => x.base === b)) bases.push({ base: b, m }); }
    for (const { base, m } of bases) {
      // Keep the thinking level when switching model, if that model has it.
      const id = (am.list.find((x) => { const p = splitModel(x.id); return p.base === base && p.effort === cur.effort; }) || am.list.find((x) => { const p = splitModel(x.id); return p.base === base && p.effort === 'medium'; }) || m).id;
      const extra = key === 'claude' ? (m.desc.includes('·') ? m.desc.split('·')[1].trim() : /^default/i.test(m.name) ? '' : m.desc.trim()) : (m.desc.split('.')[0] || '').trim();
      items.push([tick(on && cur.base === base) + site.name + ' · ' + agentModelName(key, m) + (extra ? '   (' + extra.replace(/^./, (c) => c.toLowerCase()) + ')' : ''), () => setModel(key, id)]);
    }
    const efforts = am.list.filter((x) => splitModel(x.id).base === cur.base && splitModel(x.id).effort);
    if (efforts.length > 1) for (const x of efforts) { const e = splitModel(x.id).effort; items.push(['      ' + tick(on && cur.effort === e) + site.name + ' thinking: ' + e, () => setModel(key, x.id)]); }
    items.push(null);
  }
  if (items[items.length - 1] === null) items.pop();
  items.push(null);
  if (st.ollama && st.models.length) for (const m of st.models) items.push([tick(s && s.provider === 'ollama' && (s.model || $('#nexusModel').value) === m) + m.replace(/:latest$/, '') + '   (on this PC, free)', () => setModel('ollama', m)]);
  else items.push(['Local models: ' + (st.ollama ? 'none installed' : 'Ollama is not running'), () => flash('Start Ollama on this PC, then open this menu again.', true)]);
  items.push(null);
  for (const key of Object.keys(SITES)) if (SITES[key].ready) items.push([`Show the ${SITES[key].name} window`, () => login(key)]);
  items.push(['Check sign-ins and models again', () => { refreshNexus().then(renderModelBtn); pollSites(); }]);
  const r = $('#modelBtn').getBoundingClientRect();
  showMenu(r.left, r.bottom + 4, items);
}
$('#modelBtn').addEventListener('click', modelMenu);
$('#askTarget').addEventListener('click', modelMenu);
function navigate(key, url) {
  if (agentReady(key)) return;
  state.navHold[key] = Date.now() + 6000;
  ide.chrome.navigate(key, url).catch(() => {});
}
function newSession(provider) {
  const s = { id: 's' + Date.now() + Math.floor(Math.random() * 1000), provider, title: 'New ' + PROVIDERS[provider].label + ' chat', autoTitle: true, created: Date.now(), used: Date.now(), urls: {}, messages: [], last: 'chatgpt', folder: state.folder || '' };
  state.sessions.unshift(s);
  selectSession(s.id);
  $('#askInput').focus();
  return s;
}
function selectSession(id) {
  const s = state.sessions.find((x) => x.id === id);
  if (!s) return;
  if (state.nexus.busy) ide.nexus.stop(state.nexus.busy.id);
  state.session = id;
  state.nexus.messages = s.messages;
  if (s.provider === 'ollama' && s.model && [...$('#nexusModel').options].some((o) => o.value === s.model)) $('#nexusModel').value = s.model;
  renderNexusLog();
  for (const key of Object.keys(SITES)) {
    if (s.provider === key || s.provider === 'auto') navigate(key, s.urls[key] || SITES[key].home);
  }
  state.epoch = (state.epoch || 0) + 1;
  hideSite();
  renderSessions(); persistSessions();
}
function deleteSession(id) {
  state.sessions = state.sessions.filter((s) => s.id !== id);
  if (state.session === id) { if (state.sessions[0]) selectSession(state.sessions[0].id); else newSession('auto'); }
  else { renderSessions(); persistSessions(); }
}
function pickProvider(anchor) {
  const r = anchor.getBoundingClientRect();
  showMenu(r.left, r.bottom + 2, [
    ['◎  ChatGPT', () => newSession('chatgpt')],
    ['✳  Claude', () => newSession('claude')],
    ['◈  Ollama (local, on this PC)', () => newSession('ollama')],
    null,
    ['⚡  Auto: picks the best one per question', () => newSession('auto')],
  ]);
}
$('#sessionAdd').addEventListener('click', (e) => pickProvider(e.currentTarget));
$('#projectAdd').addEventListener('click', () => pickFolder());
setInterval(renderSessions, 60000);

// Auto chats: a rule of thumb for which assistant suits the question.
const STUDIO_RE = /\b(rtp|volatil\w*|slots?|reels?|paylines?|paytable|scatters?|wilds?|free spins?|hit rate|max ?win|stake engine|bonus buy|math sdk|i-?gaming|casino|retrigger\w*|book events?)\b/i;
const CODE_RE = /```|\b(refactor\w*|bug|debug\w*|stack ?trace|function|class|typescript|javascript|python|rust|c\+\+|c#|sql|regex|compil\w*|exception|unit tests?|implement\w*|code review|pull request|api|endpoint|null pointer|segfault|npm|git)\b|error:/i;
const WEB_RE = /\b(latest|today|news|price of|search the web|look up|image|picture|draw|logo|translate|recipe|weather|who is|when did|brainstorm|name ideas)\b/i;
async function routeBest(text, hasFile) {
  const st = state.nexus.status || {};
  const local = !!(st.ollama && st.models && st.models.length);
  if (local && STUDIO_RE.test(text)) return { target: 'nexus', why: 'slot and studio topic, kept on this PC' };
  if (hasFile || CODE_RE.test(text)) return { target: 'claude', why: 'code work' };
  if (WEB_RE.test(text)) return { target: 'chatgpt', why: 'general or current question' };
  if (local) {
    try {
      const pick = await Promise.race([ide.nexus.classify($('#nexusModel').value, text.slice(0, 1500)), new Promise((r) => setTimeout(() => r(null), 9000))]);
      if (pick === 'claude' || pick === 'chatgpt') return { target: pick, why: 'picked by the local model' };
    } catch {}
  }
  return text.length > 500 ? { target: 'claude', why: 'long question' } : { target: 'chatgpt', why: 'short general question' };
}
// Auto never sends a question to an assistant you are not signed in to: it moves to one that is ready.
async function route(text, hasFile) {
  const r = await routeBest(text, hasFile);
  if (r.target === 'nexus' || SITES[r.target].ready) return r;
  const other = r.target === 'claude' ? 'chatgpt' : 'claude';
  if (SITES[other].ready) return { target: other, why: `${r.why}; ${SITES[r.target].name} is not signed in` };
  const st = state.nexus.status || {};
  if (st.ollama && st.models && st.models.length) return { target: 'nexus', why: 'ChatGPT and Claude are not signed in, so the local model answers' };
  return r;
}
const localName = () => ($('#nexusModel').value || 'Local model').replace(/:latest$/, '');
const targetLabel = (t) => (t === 'nexus' ? localName() : TARGET_NAME[t]);

async function askAll(text) {
  text = (text || '').trim();
  if (!text) return;
  if ($('#agentOn').checked) return startAgent(text);
  const s = currentSession() || newSession('auto');
  const asked = text;
  let hasFile = $('#withFile').checked && !!state.active;
  let targets, why = '';
  // Files listed in .gitignore or .aiignore, and files that look like secrets, are never sent.
  if (hasFile && state.folder) {
    const ig = await ide.index.ignored(state.folder, state.active).catch(() => null);
    if (ig && ig.ignored) { hasFile = false; why = `${ide.basename(state.active)} was not sent (${ig.why})`; }
  }
  if (state.login) hideSite();
  if ($('#toAll').checked) targets = ['chatgpt', 'claude', 'nexus'];
  else if (s.provider === 'auto') {
    const r = await route(asked, hasFile);
    targets = [r.target]; why = [why, `Auto chose ${targetLabel(r.target)}: ${r.why}`].filter(Boolean).join(' · ');
    s.last = r.target;
  } else targets = [PROVIDERS[s.provider].mode];
  const show = hasFile ? `${asked}\n[+ ${rel(state.active)}]` : asked;
  // What each assistant gets: the question, plus only the background it does not already have.
  // ChatGPT and Claude keep their own conversation, so the project notes go once per chat and
  // earlier messages go only when another model answered them. The local model keeps nothing,
  // so it gets a trimmed history every time (free: it runs on this PC).
  const related = await relatedCode(asked, hasFile ? 2600 : 5200, hasFile ? state.active : '');
  let better = '';
  if ($('#promptMode').checked) {
    $('#askNote').textContent = 'Improving your prompt with the local model…'; $('#askNote').classList.remove('warn');
    better = await improvePrompt(asked, hasFile ? rel(state.active) : '');
    if (!better) why = [why, 'prompt sent as typed (the local model is not available)'].filter(Boolean).join(' · ');
  }
  const built = {};
  for (const t of targets) {
    const parts = [];
    if (t !== 'nexus') {
      const brief = projectBrief(), key = briefKey();
      s.briefed = s.briefed || {};
      if (brief && s.briefed[t] !== key) { parts.push('[Background on my project, for this whole chat. No need to reply to it.]\n' + brief); s.briefed[t] = key; }
      const recap = missedRecap(s, t);
      if (recap) parts.push('[Earlier in this chat, answered elsewhere. For context only.]\n' + recap);
    }
    if (related) parts.push('[Parts of my project that look related]\n' + related);
    parts.push((better ? `${better}\n\n(My original words: ${asked})` : asked) + (hasFile ? fileBlock(s, t) : ''));
    built[t] = parts.join('\n\n');
  }
  nexusMsg('user', show + (related ? '\n[+ related code]' : ''));
  if (better) nexusMsg('note', better, 'Improved prompt (this is what was sent)');
  const imgs = takeImages();
  const sentMsg = { role: 'user', content: built.nexus || asked + (related ? '\n\n[Parts of my project that look related]\n' + related : ''), show: show + (imgs.length ? `\n[+ ${imgs.length} image${imgs.length > 1 ? 's' : ''}]` : ''), to: targets };
  if (imgs.length) {
    nexusMsg('note', `${imgs.length} image${imgs.length > 1 ? 's' : ''} attached: ${imgs.map((i) => i.name).join(', ')}`);
    if (targets.includes('nexus')) {
      sentMsg.images = imgs.map((i) => i.b64);
      if (!VISION_HINT.test($('#nexusModel').value)) why = [why, `${$('#nexusModel').value} may not be able to see images; a vision model (for example llava or qwen2.5vl) can`].filter(Boolean).join(' · ');
    }
  }
  state.nexus.messages.push(sentMsg);
  s.seen = s.seen || {};
  for (const t of targets) if (t !== 'nexus') s.seen[t] = state.nexus.messages.length;
  $('#askInput').value = '';
  if (s.autoTitle) { s.title = asked.replace(/\s+/g, ' ').slice(0, 60); s.autoTitle = false; }
  s.used = Date.now();
  renderSessions(); persistSessions();
  const note = $('#askNote');
  const sent = targets.reduce((n, t) => n + estTok(built[t]), 0);
  note.textContent = [why, `about ${fmtTok(sent)} tokens sent`].filter(Boolean).join(' · '); note.classList.remove('warn');
  const problems = (await Promise.all(targets.map(async (t) => {
    if (t === 'nexus') return askNexus(built[t]);
    if (agentReady(t)) return askAgent(t, built[t], imgs);
    if (imgs.length && !(await sendImagesTo(t, imgs))) return `${SITES[t].name}: the images could not be attached; the text was not sent`;
    return askSite(t, built[t]);
  }))).filter(Boolean);
  delete sentMsg.images; // images are sent once and not kept in the saved chat
  if (problems.length) { note.textContent = problems.join(' · '); note.classList.add('warn'); }
}
$('#askBar').addEventListener('submit', (e) => { e.preventDefault(); askAll($('#askInput').value); });
$('#askInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); askAll($('#askInput').value); } });

function askSelection() {
  const tab = state.tabs.get(state.active);
  const input = $('#askInput');
  $('#ai').hidden = false; $('#btnAI').classList.add('on');
  if (tab && editor) {
    const sel = editor.getSelection();
    const code = sel && !sel.isEmpty() ? tab.model.getValueInRange(sel) : '';
    if (code) input.value = `About this code from ${rel(state.active)} (lines ${sel.startLineNumber}-${sel.endLineNumber}):\n\`\`\`${tab.model.getLanguageId()}\n${code}\n\`\`\`\n\n`;
  }
  input.focus(); input.setSelectionRange(input.value.length, input.value.length);
}

// ---------- Nexus AI (local model) ----------
const NEXUS_SYSTEM = 'You are Nexus AI, the studio\'s local assistant for making Stake casino games: slot math, RTP, volatility, game code and the Stake Engine. Be exact and brief. If you are not sure of a studio rule or number, say so instead of guessing.';
function nexusMsg(kind, text, who) {
  const m = el('div', 'msg ' + kind);
  if (who) m.append(el('div', 'who', who));
  m.append(el('div', 'txt'));
  setMsg(m, text);
  const log = $('#nexusLog'); log.append(m); log.scrollTop = log.scrollHeight;
  return m;
}
function setMsg(node, text) {
  const box = node.querySelector('.txt');
  if (node.classList.contains('bot')) renderBody(box, text); else box.textContent = text;
}
// Replies: plain text, with each fenced code block shown as a box with Copy / Insert / Apply.
function renderBody(box, text) {
  box.replaceChildren();
  String(text).split('```').forEach((part, i) => {
    if (i % 2 === 0) { const t = i ? part.replace(/^\n/, '') : part; if (t) box.append(document.createTextNode(t)); return; }
    const nl = part.indexOf('\n');
    const lang = nl >= 0 ? part.slice(0, nl).trim() : '';
    const code = (nl >= 0 ? part.slice(nl + 1) : part).replace(/\n$/, '');
    const head = el('div', 'code-head');
    head.append(el('span', '', lang || 'code'), el('span', 'spacer'));
    const actions = [
      ['Copy', 'Copy this code', () => { ide.copy(code); flash('Copied'); }],
      ['Insert', 'Insert at the cursor in the open file', () => insertCode(code)],
      ['Apply', 'Preview this as a change to the open file (the selection, or the whole file)', () => applyCode(code)],
    ];
    for (const [label, tip, fn] of actions) { const b = el('button', '', label); b.title = tip; b.addEventListener('click', fn); head.append(b); }
    const wrap = el('div', 'code');
    wrap.append(head, el('pre', '', code));
    box.append(wrap);
  });
}
async function refreshNexus() {
  const st = state.nexus.status = await ide.nexus.status();
  const sel = $('#nexusModel');
  const keep = sel.value || st.model;
  sel.replaceChildren(...st.models.map((m) => { const o = el('option', '', m); o.value = m; return o; }));
  const want = st.models.find((m) => m === keep) || st.models.find((m) => m.startsWith('nexus-ai')) || st.models[0];
  if (want) sel.value = want;
  const ok = st.ollama && st.models.length > 0;
  $('#nexusDot').className = 'dot ' + (ok ? 'ok' : 'bad');
  $('#nexusState').textContent = !st.ollama ? 'Local model is offline' : !st.models.length ? 'No model installed' : 'Ready, on this PC';
  $('#stNexus').textContent = 'Nexus AI: ' + (ok ? 'ready' : 'offline');
  renderModelBtn(); renderFim();
  return st;
}
$('#nexusModel').addEventListener('change', () => ide.settings.set({ nexusModel: $('#nexusModel').value }));
$('#nexusClear').addEventListener('click', () => { if (state.nexus.busy) ide.nexus.stop(state.nexus.busy.id); state.nexus.messages.length = 0; $('#nexusLog').replaceChildren(); persistSessions(); });
function renderNexusLog() {
  $('#nexusLog').replaceChildren();
  for (const m of state.nexus.messages) nexusMsg(m.role === 'user' ? 'user' : 'bot', m.show || m.content, m.role === 'user' ? '' : m.via);
}

async function askNexus(text) {
  if (state.nexus.studio) {
    try { const r = await $('#wvNexus').executeJavaScript(injector(text)); return r === 'sent' ? '' : 'Nexus AI: the studio app did not take the question'; }
    catch { return 'Nexus AI: the studio app is not loaded'; }
  }
  if (state.nexus.busy) return 'Nexus AI: still answering the last question';
  const st = await refreshNexus();
  const model = $('#nexusModel').value;
  if (!st.ollama || !model) {
    nexusMsg('err', !st.ollama ? 'The local model server (Ollama) is not running on this PC. Start Ollama, then press Reload.' : 'No model is installed. In a terminal run:  ollama pull qwen2.5-coder:7b   then   ollama cp qwen2.5-coder:7b nexus-ai');
    return 'Nexus AI: offline';
  }
  const id = 'c' + Date.now();
  state.nexus.busy = { id, node: nexusMsg('bot', '…', localName()), text: '', messages: state.nexus.messages, via: localName() };
  const brief = projectBrief();
  const system = (state.preset.id === 'general' ? NEXUS_SYSTEM : 'You are a local coding assistant inside an IDE. Be exact and brief. If you are not sure, say so instead of guessing.') + (brief ? '\n\n' + brief : '');
  await ide.nexus.chat(id, model, [{ role: 'system', content: system }, ...localHistory(state.nexus.messages)]);
  return '';
}
ide.nexus.onChunk((id, part) => {
  const busy = state.nexus.busy;
  if (!busy || busy.id !== id) return;
  const log = $('#nexusLog');
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  if (part.usage) addUsage('ollama', part.usage.in, part.usage.out, part.usage.ms);
  // The reply is redrawn at most about 15 times a second, however fast the text arrives.
  if (part.text) {
    busy.text += part.text;
    if (!busy.paint) busy.paint = setTimeout(() => {
      busy.paint = 0;
      const near = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
      setMsg(busy.node, busy.text);
      if (near) log.scrollTop = log.scrollHeight;
    }, 66);
  }
  if (part.error) { clearTimeout(busy.paint); busy.paint = 0; busy.node.className = 'msg err'; setMsg(busy.node, part.error); busy.failed = true; }
  if (part.done || part.error) {
    if (busy.paint) { clearTimeout(busy.paint); busy.paint = 0; }
    if (!busy.failed && busy.text) setMsg(busy.node, busy.text);
    if (!busy.failed && busy.text) busy.messages.push({ role: 'assistant', content: busy.text, via: busy.via || 'Ollama' });
    else if (!busy.failed) busy.node.remove();
    state.nexus.busy = null;
    persistSessions();
  }
  if (stick) log.scrollTop = log.scrollHeight;
});

$('#nexusApp').addEventListener('click', async () => {
  const wv = $('#wvNexus');
  if (state.nexus.studio) { state.nexus.studio = false; wv.hidden = true; $('#nexusApp').textContent = 'Studio app'; return; }
  let st = await refreshNexus();
  if (!st.app) {
    if (!st.nexusDir && !(await ide.nexus.pickDir())) return;
    const r = await ide.nexus.startApp();
    if (!r.ok) { nexusMsg('note', 'Studio app: ' + r.error); return; }
    st = await refreshNexus();
  }
  state.nexus.studio = true; wv.hidden = false; $('#nexusApp').textContent = 'Simple chat';
  if (!wv.getAttribute('src')) wv.setAttribute('src', 'http://127.0.0.1:7790/'); else wv.reload();
});

// ---------- diff view (AI changes and source control) ----------
let diffEd = null, diffState = null;
function langFor(file) {
  const ext = (file.match(/\.[^.\\/]+$/) || [''])[0].toLowerCase();
  const hit = ext && monaco.languages.getLanguages().find((l) => (l.extensions || []).includes(ext));
  return hit ? hit.id : 'plaintext';
}
async function openDiff({ title, original, modified, language, onAccept }) {
  await monacoReady;
  if (!diffEd) {
    diffEd = monaco.editor.createDiffEditor($('#diffEditor'), {
      automaticLayout: true, readOnly: true, renderSideBySide: true, fontFamily: '"Cascadia Code", Consolas, monospace', fontSize: 14,
      minimap: { enabled: false }, scrollBeyondLastLine: false,
    });
  }
  closeDiff();
  const o = monaco.editor.createModel(original, language), m = monaco.editor.createModel(modified, language);
  diffEd.setModel({ original: o, modified: m });
  diffState = { o, m, onAccept };
  $('#diffTitle').textContent = title;
  $('#diffAccept').hidden = !onAccept;
  $('#diffWrap').hidden = false;
}
function closeDiff() {
  if (!diffState) return;
  diffEd.setModel(null); diffState.o.dispose(); diffState.m.dispose(); diffState = null;
  $('#diffWrap').hidden = true;
}
$('#diffClose').addEventListener('click', closeDiff);
$('#diffAccept').addEventListener('click', () => { const fn = diffState && diffState.onAccept; closeDiff(); if (fn) fn(); });

// Code from a reply into the open file.
function insertCode(code) {
  if (!state.tabs.get(state.active)) return flash('Open a file first.', true);
  closeDiff();
  editor.executeEdits('nexus', [{ range: editor.getSelection(), text: code, forceMoveMarkers: true }]);
  editor.focus();
}
function applyCode(code) {
  const tab = state.tabs.get(state.active);
  if (!tab) return flash('Open a file first.', true);
  const model = tab.model;
  const sel = editor.getSelection();
  const part = !!sel && !sel.isEmpty();
  const range = part ? sel : model.getFullModelRange();
  const before = model.getValue();
  const after = before.slice(0, model.getOffsetAt(range.getStartPosition())) + code + before.slice(model.getOffsetAt(range.getEndPosition()));
  openDiff({
    title: `Proposed change to ${rel(tab.file)} (${part ? 'your selection' : 'whole file'}). Nothing is changed until you accept.`,
    original: before, modified: after, language: model.getLanguageId(),
    onAccept: () => {
      if (model.isDisposed() || model.getValue() !== before) return flash('The file changed since the preview; apply again.', true);
      model.pushEditOperations([], [{ range, text: code }], () => null);
      activate(tab.file); editor.focus(); flash('Change applied. Ctrl+Z undoes it; Ctrl+S saves.');
    },
  });
}

// ---------- source control ----------
async function refreshGit() {
  const info = $('#gitInfo'), list = $('#gitList');
  const setBranch = (b) => { $('#stBranch').textContent = b ? '⎇ ' + b : ''; $('#gitBranch').textContent = b ? 'Branch: ' + b : 'Source control'; };
  if (!state.folder) { setBranch(''); info.textContent = 'Open a project first.'; list.replaceChildren(); $('#gitCommitBox').hidden = true; return; }
  const r = await ide.git(state.folder, 'status');
  $('#gitCommitBox').hidden = !r.ok;
  if (!r.ok) {
    setBranch(''); list.replaceChildren();
    const init = el('button', 'ghost small', 'Start tracking this project (git init)');
    init.addEventListener('click', async () => { const x = await ide.git(state.folder, 'init'); if (!x.ok) flash(x.err, true); refreshGit(); });
    info.replaceChildren(document.createTextNode(/not a git repository/i.test(r.err) ? 'This project is not tracked by Git yet.' : 'Git: ' + r.err), el('br'), init);
    return;
  }
  const lines = r.out.split('\n').filter(Boolean);
  setBranch((lines[0] || '').replace(/^## /, '').replace(/^No commits yet on /, '').split('...')[0]);
  const files = lines.slice(1).map((l) => ({ code: l.slice(0, 2).trim() || '?', path: l.slice(3).split(' -> ').pop().replace(/^"|"$/g, '') }));
  info.textContent = files.length ? `${files.length} changed file${files.length > 1 ? 's' : ''}. Click one to see what changed.` : 'No changes since the last commit.';
  list.replaceChildren(...files.map((f) => {
    const row = el('div', 'grow');
    row.append(el('span', 'st', f.code === '??' ? 'N' : f.code), el('span', 'p', f.path));
    row.title = f.path;
    row.addEventListener('click', () => gitDiff(f));
    row.addEventListener('dblclick', () => { closeDiff(); openFile(ide.join(state.folder, f.path)); });
    return row;
  }));
}
async function gitDiff(f) {
  const abs = ide.join(state.folder, f.path);
  const head = await ide.git(state.folder, 'head', f.path);
  let now = { text: '' };
  try { now = await ide.fs.read(abs); } catch {}
  if (now.error) return flash(`${f.path}: ${now.error}`, true);
  await monacoReady;
  openDiff({ title: `${f.path}: last commit (left) and now (right)`, original: head.ok ? head.out : '', modified: now.text || '', language: langFor(f.path) });
}
$('#gitRefresh').addEventListener('click', refreshGit);
$('#stBranch').addEventListener('click', () => showSide('git'));
async function commitAll() {
  const msg = $('#gitMessage').value.trim();
  if (!msg) { $('#gitMessage').focus(); return flash('Type a commit message first.', true); }
  const body = $('#gitBody') ? $('#gitBody').value.trim() : '';
  const r = await ide.git(state.folder, 'commit', { msg, body });
  if (r.ok) { $('#gitMessage').value = ''; if ($('#gitBody')) $('#gitBody').value = ''; flash('Committed.'); } else flash((r.err || r.out).split('\n')[0] || 'Commit failed.', true);
  await refreshGit();
  return r.ok;
}
$('#gitCommit').addEventListener('click', commitAll);
$('#gitMessage').addEventListener('keydown', (e) => { if (e.key === 'Enter') commitAll(); });

// ---------- agent mode ----------
// The AI works on a task by itself, one action per reply: it reads, searches, edits and creates files in
// the project and can run commands. Edits and commands wait for your approval (edits can be auto-approved).
const FENCE = '```';
const AGENT_RULES = (name, top, open) => `You are a coding agent working inside the project folder "${name}" on Windows. You cannot see any file until you read it. Work in small steps.

In every reply: say in one or two sentences what you are doing, then give EXACTLY ONE action in one of the formats below, then stop and wait. I will answer with the RESULT.

ACTION: list_files
PATH: .

ACTION: read_file
PATH: relative/path.ext

ACTION: search
QUERY: text to look for in the project

ACTION: write_file
PATH: relative/path.ext
CONTENT:
${FENCE}
the complete new content of the file
${FENCE}

ACTION: edit_file
PATH: relative/path.ext
FIND:
${FENCE}
text that is in the file now, copied exactly
${FENCE}
REPLACE:
${FENCE}
the text to put in its place
${FENCE}

ACTION: run
COMMAND: one PowerShell command, run in the project folder

ACTION: done
SUMMARY: what you changed and what the user should check

Rules:
- Paths are relative to the project folder. Never use paths outside it.
- Read a file before you edit it. FIND must match the file exactly and appear only once; include enough lines to make it unique.
- Use write_file for new files or full rewrites, edit_file for small changes.
- One ACTION per reply, never more. Do not invent a RESULT. When the task is finished, reply with ACTION: done.

Top level of the project: ${top || '(empty)'}${open ? `\nFile open in the editor: ${open}` : ''}`;

function parseAction(reply) {
  const m = /ACTION:\**\s*`?([a-z_]+)/i.exec(reply || '');
  if (!m) return null;
  const rest = reply.slice(m.index);
  const field = (name) => { const r = new RegExp('^[ \\t>*-]*\\**' + name + ':\\**[ \\t]*(.*)$', 'im').exec(rest); return r ? r[1].trim().replace(/^`+|`+$/g, '').trim() : ''; };
  // A fenced block after a label. last=true takes everything up to the final fence (file content may itself contain fences).
  const block = (name, last, stopAt) => {
    const at = rest.search(new RegExp(name + ':', 'i'));
    if (at < 0) return null;
    let after = rest.slice(at);
    if (stopAt) { const end = after.search(new RegExp('\\n[ \\t>*-]*\\**' + stopAt + ':', 'i')); if (end > 0) after = after.slice(0, end); }
    const open = after.indexOf(FENCE);
    if (open < 0) return null;
    const nl = after.indexOf('\n', open);
    if (nl < 0) return null;
    const close = last ? after.lastIndexOf('\n' + FENCE) : after.indexOf('\n' + FENCE, nl);
    return close < nl ? after.slice(nl + 1) : after.slice(nl + 1, close);
  };
  const tool = m[1].toLowerCase();
  const a = { tool, path: field('PATH').replace(/^["']|["']$/g, '') };
  if (tool === 'search') a.query = field('QUERY');
  if (tool === 'run') a.command = field('COMMAND') || (block('COMMAND', false) || '').trim();
  if (tool === 'write_file') a.content = block('CONTENT', true);
  if (tool === 'edit_file') { a.find = block('FIND', false, 'REPLACE'); a.replace = block('REPLACE', true); }
  if (tool === 'done') a.summary = (rest.split(/SUMMARY:\**/i)[1] || '').trim();
  return a;
}

function agentPath(run, p) {
  const abs = ide.join(run.folder, String(p || '.').replace(/^[\\/]+/, ''));
  return abs === run.folder || abs.startsWith(run.folder + ide.sep) ? abs : '';
}
async function readText(abs) {
  const tab = state.tabs.get(abs);
  if (tab) return tab.model.getValue();
  const r = await ide.fs.read(abs);
  if (r.error) throw new Error(r.error);
  return r.text;
}
async function writeProjectFile(abs, text) {
  await ide.fs.write(abs, text);
  const tab = state.tabs.get(abs);
  if (tab && tab.model.getValue() !== text) tab.model.pushEditOperations([], [{ range: tab.model.getFullModelRange(), text }], () => null);
  if (tab) { tab.saved = tab.model.getAlternativeVersionId(); tab.wasDirty = false; renderTabs(); }
}
function stepNote(text, detail) {
  const m = nexusMsg('step', text, 'Agent');
  if (detail) m.append(el('div', 'cmd', detail));
  return m;
}
// A card in the chat that waits for Approve or Reject.
function approve(run, text, detail, onView) {
  return new Promise((resolve) => {
    const card = stepNote(text, detail);
    const acts = el('div', 'acts');
    const finish = (ok, label) => {
      run.pending = null; closeDiff();
      acts.replaceChildren(el('span', '', label));
      resolve(ok);
    };
    if (onView) { const v = el('button', '', 'View change'); v.addEventListener('click', onView); acts.append(v); }
    const yes = el('button', 'yes', 'Approve'); yes.addEventListener('click', () => finish(true, 'Approved'));
    const no = el('button', '', 'Reject'); no.addEventListener('click', () => finish(false, 'Rejected'));
    acts.append(yes, no);
    card.append(acts);
    run.pending = () => finish(false, 'Stopped');
    $('#nexusLog').scrollTop = $('#nexusLog').scrollHeight;
  });
}

async function runTool(run, a) {
  const abs = agentPath(run, a.path);
  const shown = a.path || '.';
  if (!abs) return 'ERROR: that path is outside the project folder. Use a path relative to the project.';
  try {
    if (a.tool === 'list_files') {
      const items = await ide.fs.list(abs);
      stepNote(`Listed ${shown} (${items.length} items)`);
      return items.slice(0, 300).map((i) => i.name + (i.dir ? '/' : '')).join('\n') || '(empty folder)';
    }
    if (a.tool === 'read_file') {
      const text = await readText(abs);
      stepNote(`Read ${shown} (${text.split('\n').length} lines)`);
      return FENCE + '\n' + (text.length > 24000 ? text.slice(0, 24000) + '\n… (file cut at 24000 characters)' : text) + '\n' + FENCE;
    }
    if (a.tool === 'search') {
      if (!a.query) return 'ERROR: give a QUERY.';
      const r = await ide.fs.search(run.folder, a.query, {});
      const hits = [];
      for (const f of r.results) for (const h of f.hits) if (hits.length < 40) hits.push(`${ide.relative(run.folder, f.file)}:${h.line}: ${h.text.trim().slice(0, 160)}`);
      stepNote(`Searched for "${a.query}" (${hits.length} hits)`);
      return hits.join('\n') || 'No matches.';
    }
    if (a.tool === 'write_file' || a.tool === 'edit_file') {
      if (!a.path) return 'ERROR: give a PATH.';
      const kind = await ide.fs.exists(abs);
      if (kind === 'dir') return 'ERROR: that path is a folder.';
      const before = kind ? await readText(abs) : '';
      let after;
      if (a.tool === 'write_file') {
        if (a.content == null) return 'ERROR: write_file needs CONTENT: followed by a fenced block with the whole file.';
        after = a.content;
      } else {
        if (!kind) return 'ERROR: that file does not exist. Use write_file to create it.';
        if (!a.find || a.replace == null) return 'ERROR: edit_file needs FIND: and REPLACE:, each followed by a fenced block.';
        // Files saved with Windows line endings: match the model's plain line breaks against them.
        if (before.includes('\r\n') && !before.includes(a.find)) { a.find = a.find.replace(/\r?\n/g, '\r\n'); a.replace = a.replace.replace(/\r?\n/g, '\r\n'); }
        const count = before.split(a.find).length - 1;
        if (count === 0) return 'ERROR: the FIND text is not in the file. Read the file again and copy the text exactly, including spaces.';
        if (count > 1) return `ERROR: the FIND text appears ${count} times. Add more surrounding lines so it matches only once.`;
        after = before.replace(a.find, () => a.replace);
      }
      if (after === before) return 'No change: the file already has that content.';
      const label = `${kind ? 'Change' : 'Create'} ${shown}`;
      const view = () => openDiff({ title: `Agent: ${label}. Left is now, right is the proposal.`, original: before, modified: after, language: langFor(abs) });
      if (run.auto !== 'edits' && !(await approve(run, `${label}?`, '', view))) return run.stop ? 'STOPPED' : 'REJECTED by the user. Do not repeat the same change. If you cannot continue without it, finish with ACTION: done and explain.';
      await writeProjectFile(abs, after);
      run.backups.push({ abs, before: kind ? before : null });
      state.files = null; renderTree(); refreshGit();
      const card = stepNote(`${kind ? 'Changed' : 'Created'} ${shown} (${after.split('\n').length} lines)`);
      const acts = el('div', 'acts'); const open = el('button', '', 'Open file'); open.addEventListener('click', () => { closeDiff(); openFile(abs); }); acts.append(open); card.append(acts);
      // Close the loop: errors the editor finds in what was just saved go straight back to the model.
      let probs = '';
      if (!SET.data || SET.data.agentCheck !== false) { try { probs = await problemsIn(abs, after); } catch {} }
      if (probs) { run.fixes = (run.fixes || 0) + 1; stepNote(`Problems found in ${shown}; sent back to be fixed`, probs); }
      return 'OK, saved.' + (probs && run.fixes <= 6 ? `\n\nPROBLEMS the editor found in ${shown} after saving. Fix them before doing anything else:\n${probs}` : '');
    }
    if (a.tool === 'run') {
      if (!a.command) return 'ERROR: give a COMMAND.';
      if (!(await approve(run, 'Run this command in the project?', a.command))) return run.stop ? 'STOPPED' : 'REJECTED by the user. Do not run that command. Continue another way or finish with ACTION: done.';
      const card = stepNote('Running…', a.command);
      const r = await ide.agent.run(run.folder, a.command);
      setMsg(card, `Ran, exit code ${r.code}`);
      card.append(el('div', 'cmd', r.out.length > 1500 ? r.out.slice(0, 1500) + '\n…' : r.out || '(no output)'));
      state.files = null; renderTree(); refreshGit();
      return `exit code ${r.code}\n${FENCE}\n${r.out || '(no output)'}\n${FENCE}`;
    }
    return `ERROR: unknown action "${a.tool}". Use list_files, read_file, search, write_file, edit_file, run or done.`;
  } catch (e) { return 'ERROR: ' + (e.message || e); }
}

async function siteTurn(key, text) {
  const site = SITES[key];
  const st = await readSite(key);
  if (!st || !st.ready) throw new Error(`Not signed in to ${site.name}. Log in from Settings, under Accounts, then start the agent again.`);
  let sent = '';
  try { sent = await site.run(injector(text)); } catch {}
  if (sent !== 'sent') throw new Error(`Could not type into ${site.name}'s message box.`);
  const reply = await watchReply(key, st.count, nexusMsg('bot', '…', site.name), state.nexus.messages, text);
  if (!reply) throw new Error(`${site.name} did not give a reply the IDE could read.`);
  return reply;
}
async function agentTurn(run, text) {
  if (run.target !== 'nexus') return siteTurn(run.target, text);
  run.convo.push({ role: 'user', content: text });
  // Keep the instructions and the latest steps; drop the middle when it gets long.
  // Old tool results are cut short: the model has already acted on them.
  const convo = (run.convo.length > 13 ? [run.convo[0], ...run.convo.slice(-12)] : run.convo)
    .map((m, i, all) => (i > 0 && i < all.length - 4 && m.content.length > 1200 ? { role: m.role, content: m.content.slice(0, 1200) + '\n… (older output cut)' } : m));
  const node = nexusMsg('bot', '…', localName());
  const r = await ide.agent.complete($('#nexusModel').value, [{ role: 'system', content: 'You are a careful coding agent. Follow the reply format exactly.' }, ...convo]);
  if (r.error) { node.remove(); throw new Error(r.error); }
  addUsage('ollama', r.usage.in, r.usage.out, r.usage.ms);
  setMsg(node, r.text);
  run.convo.push({ role: 'assistant', content: r.text });
  state.nexus.messages.push({ role: 'assistant', content: r.text, via: localName() });
  return r.text;
}
async function agentTarget(s) {
  const st = await refreshNexus();
  const local = !!(st.ollama && $('#nexusModel').value);
  await pollSites();
  if (s.provider === 'ollama') return local ? 'nexus' : (flash('The local model is offline.', true), '');
  if (s.provider === 'chatgpt' || s.provider === 'claude') {
    if (SITES[s.provider].ready) return s.provider;
    nexusMsg('err', `Not signed in to ${SITES[s.provider].name}. Log in from Settings, under Accounts, then start the agent again.`, 'Agent');
    return '';
  }
  // Auto: a signed-in site first (stronger at multi-step work), else the local model.
  if (SITES.claude.ready) return 'claude';
  if (SITES.chatgpt.ready) return 'chatgpt';
  if (local) return 'nexus';
  nexusMsg('err', 'No assistant is available. Log in to ChatGPT or Claude from Settings (under Accounts), or start Ollama.', 'Agent');
  return '';
}

async function startAgent(task) {
  task = (task || '').trim();
  if (!task) return;
  if (state.agent) return flash('The agent is already working. Stop it first.', true);
  if (!state.folder) return flash('Open a project first. The agent works inside it.', true);
  const s = currentSession() || newSession('auto');
  const target = await agentTarget(s);
  if (!target) return;
  // Connected Claude / ChatGPT agents do the reading, editing and commands themselves, asking you as they go.
  if (target !== 'nexus' && agentReady(target)) {
    $('#askInput').value = '';
    nexusMsg('user', 'Agent task: ' + task);
    state.nexus.messages.push({ role: 'user', content: 'Agent task: ' + task, to: [target] });
    if (s.autoTitle) { s.title = 'Agent: ' + task.replace(/\s+/g, ' ').slice(0, 52); s.autoTitle = false; }
    s.used = Date.now(); renderSessions(); persistSessions();
    return askAgent(target, task, takeImages(), true);
  }
  const run = state.agent = { stop: false, step: 0, backups: [], target, folder: state.folder, epoch: state.epoch, convo: [], auto: $('#agentAuto').value, pending: null };
  $('#askInput').value = '';
  nexusMsg('user', 'Agent task: ' + task);
  state.nexus.messages.push({ role: 'user', content: 'Agent task: ' + task });
  if (s.autoTitle) { s.title = 'Agent: ' + task.replace(/\s+/g, ' ').slice(0, 52); s.autoTitle = false; }
  s.used = Date.now(); renderSessions(); persistSessions();
  $('#agentStop').hidden = false;
  const note = $('#askNote'); note.classList.remove('warn');
  let top = '';
  try { top = (await ide.fs.list(run.folder)).slice(0, 60).map((i) => i.name + (i.dir ? '/' : '')).join(', '); } catch {}
  // Background the agent starts with: what kind of project this is, what was said earlier in this chat,
  // and the few pieces of code that match the task, so it does not spend steps (and tokens) rediscovering them.
  const brief = projectBrief(true);
  const earlier = target === 'nexus'
    ? state.nexus.messages.slice(-7, -1).map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${(m.show || m.content || '').replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')
    : missedRecap(s, target);
  if (target !== 'nexus') { s.seen = s.seen || {}; s.seen[target] = state.nexus.messages.length; }
  const related = await relatedCode(task);
  let send = AGENT_RULES(ide.basename(run.folder), top, state.active && state.active.startsWith(run.folder) ? ide.relative(run.folder, state.active) : '')
    + (brief ? '\n\nPROJECT NOTES:\n' + brief : '')
    + (earlier ? '\n\nEARLIER IN THIS CHAT:\n' + earlier : '')
    + (related ? '\n\nCODE THAT LOOKS RELATED (already read for you):\n' + related : '')
    + '\n\nTASK: ' + task;
  let bad = 0, summary = '', ended = '';
  try {
    while (!run.stop) {
      if (run.epoch !== state.epoch) { ended = 'Stopped: you switched to another chat.'; break; }
      if (++run.step > 30) { ended = 'Stopped after 30 steps. Start the agent again to continue.'; break; }
      note.textContent = `Agent working with ${TARGET_NAME[target]} · step ${run.step}`;
      const reply = await agentTurn(run, send);
      if (run.stop) break;
      const act = parseAction(reply);
      if (!act) {
        if (++bad >= 3) { ended = 'Stopped: the model did not follow the action format three times in a row.'; break; }
        send = 'I could not find an ACTION in your reply. Reply again with one or two sentences and exactly one ACTION in the format given (for example ACTION: read_file with a PATH line), or ACTION: done with a SUMMARY.';
        continue;
      }
      bad = 0;
      if (act.tool === 'done') { summary = act.summary || 'Finished.'; break; }
      const result = await runTool(run, act);
      if (run.stop) break;
      send = `RESULT of ${act.tool}${act.path ? ' ' + act.path : ''}:\n${result}\n\nContinue with the next single ACTION, or ACTION: done with a SUMMARY if the task is finished.`;
    }
  } catch (e) { ended = e.message || String(e); }
  state.agent = null;
  $('#agentStop').hidden = true;
  note.textContent = '';
  const changed = [...new Set(run.backups.map((b) => ide.relative(run.folder, b.abs)))];
  const text = (summary ? 'Done. ' + summary : run.stop ? 'Stopped by you.' : ended) + (changed.length ? `\n\nFiles changed (${changed.length}): ${changed.join(', ')}` : '\n\nNo files were changed.');
  const card = nexusMsg(summary ? 'bot' : 'note', text, 'Agent');
  state.nexus.messages.push({ role: 'assistant', content: text, via: 'Agent' });
  persistSessions();
  if (run.backups.length) {
    const acts = el('div', 'acts');
    const cp = noteCheckpoint(run, task);
    const rvw = el('button', 'yes', 'Review changes');
    rvw.title = 'See every file this run changed, step through the changes, or put files back';
    rvw.addEventListener('click', () => openComposer(cp));
    acts.append(rvw);
    const undo = el('button', '', 'Undo all agent changes');
    undo.addEventListener('click', async () => {
      undo.disabled = true;
      // Oldest backup per file is the state before the agent started.
      const first = new Map();
      for (const b of run.backups) if (!first.has(b.abs)) first.set(b.abs, b.before);
      for (const [abs, before] of first) {
        try { if (before === null) { if (state.tabs.has(abs)) { state.tabs.get(abs).saved = state.tabs.get(abs).model.getAlternativeVersionId(); await closeTab(abs); } await ide.fs.trash(abs); } else await writeProjectFile(abs, before); } catch (e) { flash(e.message, true); }
      }
      state.files = null; renderTree(); refreshGit();
      undo.textContent = 'Changes undone';
    });
    acts.append(undo); card.append(acts);
  }
  return { summary, ended, steps: run.step, changed };
}
$('#agentStop').addEventListener('click', () => {
  const run = state.agent; if (!run) return;
  run.stop = true; state.epoch = (state.epoch || 0) + 1;
  if (run.pending) run.pending();
  flash('Stopping the agent after the current step…');
});
$('#agentOn').addEventListener('change', () => {
  const on = $('#agentOn').checked;
  $('#agentAuto').hidden = !on;
  $('#askSend').textContent = on ? 'Start agent' : 'Ask';
  $('#askInput').placeholder = on ? 'Describe the task. The agent edits files and runs commands in this project. Ctrl+Enter to start' : 'Type here. Ctrl+Enter to send';
});

// ---------- problems in the open file ----------
monacoReady.then(() => {
  const show = () => {
    const model = editor.getModel();
    const marks = model ? monaco.editor.getModelMarkers({ resource: model.uri }) : [];
    const errors = marks.filter((m) => m.severity === monaco.MarkerSeverity.Error).length;
    const warns = marks.filter((m) => m.severity === monaco.MarkerSeverity.Warning).length;
    $('#stProblems').textContent = errors || warns ? `${errors} error${errors === 1 ? '' : 's'} · ${warns} warning${warns === 1 ? '' : 's'}` : '';
    $('#stProblems').style.color = errors ? 'var(--red)' : '';
  };
  monaco.editor.onDidChangeMarkers(show);
  editor.onDidChangeModel(show);
  $('#stProblems').addEventListener('click', () => { editor.focus(); editor.trigger('nexus', 'editor.action.marker.next', null); });
});

// ---------- commands ----------
// ---------- presets: Unreal, Blender, FL Studio and the rest (data lives in presets.js) ----------
const PRESET_BY_ID = Object.fromEntries(PRESETS.map((p) => [p.id, p]));
state.preset = PRESET_BY_ID.general; state.presetCtx = null; state.presetChoice = {}; state.tools = null; state.rules = '';
monacoReady.then(() => { for (const p of PRESETS) for (const [ext, id] of Object.entries(p.exts || {})) monaco.languages.register({ id, extensions: [ext] }); });

// Pick one item from a list; resolves null when the list is closed without a choice.
const pickFrom = (label, items) => new Promise((resolve) => {
  let done = false;
  openPalette({
    placeholder: label,
    items: (qy) => items.filter((it) => !qy.trim() || fuzzy(qy.trim(), it.title) >= 0).map((it) => ({ title: it.title, sub: it.sub, run: () => { done = true; resolve(it.value); } })),
  });
  const t = setInterval(() => { if (paletteState) return; clearInterval(t); setTimeout(() => { if (!done) resolve(null); }, 0); }, 150);
});
async function runInTerminal(cmd) {
  if (!state.terms.size) await newTerminal(); else showTerminal(true);
  if (!state.activeTerm) return flash('The terminal is not available.', true);
  ide.pty.write(state.activeTerm, cmd + '\r');
  focusTerm();
}
const presetApi = {
  ask: askText, pick: pickFrom, flash, terminal: runInTerminal, open: (f) => openFile(f),
  // Puts a ready-made request in the chat box for you to read, change and send.
  compose: (text) => { const i = $('#askInput'); i.value = text; i.dispatchEvent(new Event('input')); i.focus(); const s = currentSession(); flash(s && (s.provider === 'claude' || s.provider === 'chatgpt') ? 'The request is in the chat box. Press Ctrl+Enter to send it.' : 'The request is in the chat box. Pick Claude or ChatGPT in the model menu (they can drive Unreal), then press Ctrl+Enter.'); },
  refreshPreset: () => applyPreset(),
  confirm: async (message, detail) => (await ide.confirm(message, detail || '', ['Yes', 'Cancel'])) === 0,
  exists: (p) => ide.fs.exists(p),
  existsRel: (r) => ide.fs.exists(ide.join(state.folder, r)),
  read: async (p) => { const t = state.tabs.get(p); if (t) return t.model.getValue(); const r = await ide.fs.read(p); if (r.error) throw new Error(r.error); return r.text; },
  readRel: async (r) => { try { return (await ide.fs.read(ide.join(state.folder, r))).text || ''; } catch { return ''; } },
  list: async (p) => { try { return await ide.fs.list(p); } catch { return []; } },
  walk: () => ide.fs.walk(state.folder),
  reveal: (p) => ide.reveal(p),
  write: async (p, text) => {
    await ide.fs.write(p, text);
    const t = state.tabs.get(p);
    if (t) { t.model.setValue(text); t.saved = t.model.getAlternativeVersionId(); t.wasDirty = false; renderTabs(); }
    state.files = null;
  },
  newFile: async (abs, text, quiet) => {
    if (await ide.fs.exists(abs)) { flash(`${ide.basename(abs)} already exists.`, true); return false; }
    await ide.fs.write(abs, text);
    state.files = null;
    for (let d = ide.dirname(abs); d.length > state.folder.length; d = ide.dirname(d)) state.expanded.add(d);
    await renderTree();
    if (!quiet) await openFile(abs);
    return true;
  },
  reload: async () => { await renderTree(); await applyPreset(); },
  ctx: () => state.presetCtx,
};
async function applyPreset() {
  const folder = state.folder;
  if (!state.tools) { try { state.tools = await ide.tools.detect(); } catch { state.tools = { unreal: [], blender: [], fl: [], unity: [], flData: '', documents: '' }; } }
  let entries = [];
  if (folder) { try { entries = (await ide.fs.list(folder)).map((e) => e.name); } catch {} }
  const names = entries.map((n) => n.toLowerCase());
  let p = PRESET_BY_ID[state.presetChoice[folder]] || null, auto = false;
  if (!p && folder) {
    for (const c of PRESETS) { let hit = false; try { hit = await c.detect(names, presetApi); } catch {} if (hit) { p = c; auto = true; break; } }
  }
  p = p || PRESET_BY_ID.general;
  const ctx = { folder, name: ide.basename(folder), entries, names, tools: state.tools, info: {}, get active() { return state.active; } };
  if (p.probe && folder) { try { ctx.info = (await p.probe(ctx, presetApi)) || {}; } catch {} }
  // Rules files: ours first, then the ones other tools use, so rules a team already committed keep working.
  let rules = '';
  if (folder) {
    for (const f of ['NEXUS.md', 'AGENTS.md', 'AGENT.md', 'CLAUDE.md', '.cursorrules', '.github/copilot-instructions.md']) {
      let t = '';
      try { t = ((await presetApi.readRel(f)) || '').trim(); } catch {}
      if (t && rules.length < 5000) rules += (rules ? '\n\n' : '') + `[${f}]\n` + t.slice(0, 3000);
    }
  }
  if (state.folder !== folder) return;
  state.preset = p; state.presetCtx = ctx; state.presetAuto = auto; state.rules = rules;
  $('#btnPreset').textContent = p.id === 'general' ? 'Preset' : p.name + ' tools';
  $('#btnPreset').classList.toggle('on', p.id !== 'general');
  $('#stPreset').textContent = 'Preset: ' + p.name + (auto ? ' (detected)' : '');
  refreshPreviewBtn();
}
async function runPresetAction(a) {
  try {
    if (a.url) return ide.openExternal(a.url);
    if (a.run) return await a.run(presetApi, state.presetCtx);
    if (a.cmd) return await runInTerminal(a.cmd);
    flash(a.why || (state.preset.id === 'unreal' ? 'Unreal Engine was not found on this PC.' : 'Not available on this PC.'), true);
  } catch (e) { flash(e.message || String(e), true); }
}
async function openRules() {
  if (!state.folder) return pickFolder();
  const f = ide.join(state.folder, 'NEXUS.md');
  if (!(await ide.fs.exists(f))) await ide.fs.write(f, '# Project rules for the AI\n\nShort notes every assistant should know about this project. They are sent once per chat (first 3000 characters).\n\n- \n');
  state.files = null; await renderTree(); await openFile(f);
}
function presetTools() {
  if (!state.folder && state.preset.id === 'general') return presetPick();
  const p = state.preset;
  let acts = [];
  try { acts = state.folder ? p.actions(state.presetCtx) : []; } catch {}
  const all = [
    ...acts.map((a) => ({ title: a.title, sub: a.sub || '', run: () => runPresetAction(a) })),
    { title: 'Project rules for the AI (NEXUS.md)…', sub: state.rules ? 'Edit' : 'Create', run: openRules },
    { title: 'Change preset…', sub: `Now: ${p.name}${state.presetAuto ? ' (detected from the folder)' : ''}`, run: presetPick },
  ];
  openPalette({ placeholder: `${p.name} tools`, items: (qy) => all.filter((it) => !qy.trim() || fuzzy(qy.trim(), it.title) >= 0) });
}
function presetPick() {
  const all = [
    { title: 'Detect from the folder', sub: 'Automatic', run: () => choosePreset('') },
    ...PRESETS.map((p) => ({ title: p.name, sub: `${p.group} · ${p.blurb}`, run: () => choosePreset(p.id) })),
  ];
  openPalette({ placeholder: 'Preset for this project', items: (qy) => all.filter((it) => !qy.trim() || fuzzy(qy.trim(), it.title + ' ' + it.sub) >= 0) });
}
async function choosePreset(id) {
  if (id) state.presetChoice[state.folder] = id; else delete state.presetChoice[state.folder];
  if (!state.noPersist) ide.settings.set({ presets: state.presetChoice });
  await applyPreset();
  flash('Preset: ' + state.preset.name);
}
$('#btnPreset').addEventListener('click', presetTools);
$('#stPreset').addEventListener('click', presetTools);

// ---------- context: what each question carries, kept small ----------
const estTok = (s) => Math.ceil((s || '').length / 4);
const briefKey = () => state.preset.id + '|' + state.folder + '|' + state.rules.length;
// A short description of the selected project. Sent once per chat to ChatGPT/Claude; the local model gets it as its instructions.
function projectBrief() {
  const out = [];
  const ctx = state.presetCtx;
  if (state.folder) out.push(`Project folder: ${ide.basename(state.folder)}${ctx && ctx.entries.length ? ' (top level: ' + ctx.entries.slice(0, 30).join(', ') + ')' : ''}`);
  if (state.preset.id !== 'general') { try { const c = state.preset.context(ctx || { info: {} }); if (c) out.push(c); } catch {} }
  if (state.rules) out.push('Project rules:\n' + state.rules);
  const svc = (state.services || []).filter((s) => s.name && s.address);
  if (svc.length) out.push('Servers and databases this user works with:\n' + svc.map((s) => `- ${s.name} (${s.kind}): ${String(s.address).replace(/\/\/[^@/\s]*@/, '//')}`).join('\n'));
  return out.join('\n');
}
// The few chunks of the project that match the question (from the local index), within a size budget.
async function relatedCode(question, budget = 5200, skipFile = '') {
  if (!state.folder || !$('#withCode').checked) return '';
  let r;
  try { r = await ide.index.query(state.folder, question, 5, { file: skipFile || '' }); } catch { return ''; }
  state.lastSearch = r;
  // A piece is worth sending when its keywords match well, its meaning is close, or it defines a name you typed.
  const good = (h) => h.sym || h.sem >= 0.6 || (h.score >= 3 && (r.terms <= 1 || h.matched >= 2));
  const hits = (r.hits || []).filter((h) => h.file !== skipFile && good(h)); // the open file is already attached in full
  const top = hits.reduce((m, h) => Math.max(m, h.score), 0);
  let out = '';
  for (const h of hits) {
    if (!h.sym && h.sem < 0.6 && h.score < top * 0.5) continue;
    const block = `${rel(h.file)} (lines ${h.start}-${h.end}${h.name ? ', ' + h.name : ''}):\n${FENCE}\n${h.text}\n${FENCE}\n`;
    if (out.length + block.length > budget) break;
    out += block;
  }
  // Code the open file leans on (defined in other files), so the model sees both ends of a call.
  for (const g of (r.graph || []).slice(0, 2)) {
    if (hits.some((h) => h.file === g.file && h.start <= g.end && g.start <= h.end)) continue;
    const block = `${rel(g.file)} (lines ${g.start}-${g.end}, defines ${g.symbol}, which the open file uses):\n${FENCE}\n${g.text}\n${FENCE}\n`;
    if (out.length + block.length > budget) break;
    out += block;
  }
  if (r.commits && r.commits.length) {
    const lines = r.commits.map((c) => `- ${c.hash} ${c.date} ${c.author}: ${c.subject}${c.body ? ' — ' + c.body.replace(/\s+/g, ' ').slice(0, 300) : ''}${c.files.length ? ' (' + c.files.slice(0, 4).join(', ') + ')' : ''}`);
    const block = 'Past commits that look related:\n' + lines.join('\n') + '\n';
    if (out.length + block.length <= budget + 900) out += block;
  }
  return out;
}
// Messages in this chat that a site has not seen (another model answered them), as a short recap.
function missedRecap(s, key) {
  const name = SITES[key].name;
  const from = (s.seen && s.seen[key]) || 0;
  const lines = [];
  for (const m of s.messages.slice(from)) {
    if (m.via === name || (m.role === 'user' && m.to && m.to.includes(key))) continue;
    const t = (m.show || m.content || '').trim();
    if (t) lines.push(`${m.role === 'user' ? 'User' : (m.via || 'Assistant')}: ${t.length > 700 ? t.slice(0, 700) + ' …' : t}`);
  }
  const text = lines.slice(-8).join('\n');
  return text.length > 4500 ? '… ' + text.slice(-4500) : text;
}
// The open file, once: ChatGPT/Claude already hold it if it has not changed since it was last sent.
function fileBlock(s, key) {
  const tab = state.tabs.get(state.active);
  const body = tab.model.getValue(), r = rel(state.active);
  if (key !== 'nexus') {
    const ver = tab.model.getAlternativeVersionId() + ':' + body.length, k = key + '|' + state.active;
    s.fileSent = s.fileSent || {};
    if (s.fileSent[k] === ver) return `\n\n(File ${r} has not changed since I last sent it.)`;
    s.fileSent[k] = ver;
  }
  const cap = key === 'nexus' ? 24000 : 60000;
  return `\n\nFile ${r}:\n${FENCE}\n${body.length > cap ? body.slice(0, cap) + '\n… (cut)' : body}\n${FENCE}`;
}
// History for the local model: newest turns in full, older ones without attachments and cut short,
// and a one-line list of what was asked before that.
function localHistory(messages, budget = 14000) {
  const out = [];
  let used = 0, i = messages.length - 1;
  for (; i >= 0 && out.length < 16; i--) {
    const m = messages[i];
    let c = m.content || '';
    if (i !== messages.length - 1) { if (m.show) c = m.show; if (c.length > 1500) c = c.slice(0, 1500) + '\n… (cut)'; }
    if (used + c.length > budget && out.length) break;
    used += c.length;
    out.unshift({ role: m.role === 'user' ? 'user' : 'assistant', content: c, ...(m.images && i === messages.length - 1 ? { images: m.images } : {}) });
  }
  const older = messages.slice(0, i + 1).filter((m) => m.role === 'user').slice(-6).map((m) => '- ' + (m.show || m.content || '').replace(/\s+/g, ' ').slice(0, 120));
  if (older.length) out.unshift({ role: 'user', content: 'Earlier in this chat I asked:\n' + older.join('\n') }, { role: 'assistant', content: 'Noted.' });
  return out;
}

// ---------- prompt mode: the local model turns a rough request into a clear prompt before it is sent ----------
const IMPROVE_RULES = `You rewrite a user's rough request into a clear prompt for an AI assistant. You do NOT answer the request.
Rules:
- Keep every fact, name, number, file name and constraint the user gave. Never invent requirements, tools or details they did not mention.
- Say plainly what the goal is, what the result should look like, and what to avoid, in the user's own voice ("I want...", "Please...").
- If the request is ambiguous, tell the assistant to state its assumption instead of guessing silently.
- Ask for the reasoning or steps only when that helps (bugs, design choices, maths).
- The background line is only for your understanding. Mention the project or a file only when the request is clearly about that code; a general question stays general.
- Keep it short: usually 2 to 6 sentences. If the request is already clear, return it almost unchanged.
Output only the rewritten prompt. No preamble, no quotes, no headings.`;
async function improvePrompt(text, file) {
  const st = state.nexus.status || {};
  const model = $('#nexusModel').value;
  if (!st.ollama || !model || text.length > 6000) return '';
  const about = [state.folder ? `Project: ${ide.basename(state.folder)}${state.preset.id !== 'general' ? ' (' + state.preset.name + ')' : ''}.` : '', file ? `The file ${file} is attached to the request.` : ''].filter(Boolean).join(' ');
  try {
    const r = await Promise.race([
      ide.agent.complete(model, [{ role: 'system', content: IMPROVE_RULES }, { role: 'user', content: (about ? `Background: ${about}\n\n` : '') + 'Request to rewrite:\n' + text }]),
      new Promise((resolve) => setTimeout(() => resolve({ error: 'slow' }), 45000)),
    ]);
    if (r.error || !r.text) return '';
    if (r.usage) addUsage('ollama', r.usage.in, r.usage.out, r.usage.ms);
    const out = r.text.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
    // A rewrite far longer than the request has usually started answering or inventing; fall back to the original.
    return out && out.length <= Math.max(900, text.length * 6) && !out.includes(FENCE) ? out : '';
  } catch { return ''; }
}

// ---------- copy the whole chat ----------
function chatText() {
  const s = currentSession();
  const head = `# ${s ? s.title : 'Chat'}\n`;
  return head + state.nexus.messages.map((m) => `\n## ${m.role === 'user' ? 'You' : (m.via || 'Assistant')}\n\n${(m.show || m.content || '').trim()}\n`).join('');
}
$('#chatCopy').addEventListener('click', async () => {
  if (!state.nexus.messages.length) return flash('This chat is empty.', true);
  await ide.copy(chatText());
  flash(`Copied the whole chat (${state.nexus.messages.length} messages).`);
});

// ---------- preview: see the site, web app or game you are building, in a window of its own ----------
state.pv = { kind: '', dev: {}, wait: null, tail: '' };
// A dev server prints its address in the terminal; that is how the preview finds it.
function watchDevUrl(data) {
  if (!state.pv.wait) return;
  state.pv.tail = (state.pv.tail + String(data).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')).slice(-2000);
  const m = state.pv.tail.match(/https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d+[^\s'"<>)]*/);
  if (m) { const done = state.pv.wait; state.pv.wait = null; done(m[0].replace('0.0.0.0', 'localhost')); }
}
// What can be shown for this project: a dev server (npm script), a folder with index.html, or the open .html file.
async function previewPlan() {
  const f = state.folder;
  const act = state.active && /\.html?$/i.test(state.active) ? state.active : '';
  if (f) {
    let scripts = {};
    try { scripts = JSON.parse(await presetApi.readRel('package.json')).scripts || {}; } catch {}
    const dev = ['dev', 'serve', 'preview'].find((s) => scripts[s]);
    if (dev) return { kind: 'dev', script: dev };
    if (act && act.startsWith(f)) return { kind: 'static', root: f, path: ide.relative(f, act).replace(/\\/g, '/') };
    for (const d of ['', 'dist', 'build', 'public', 'docs', 'www', 'src']) {
      if ((await ide.fs.exists(ide.join(f, d, 'index.html'))) === 'file') return { kind: 'static', root: d ? ide.join(f, d) : f, path: '' };
    }
    if (scripts.start && !/electron/.test(scripts.start)) return { kind: 'dev', script: 'start' };
  }
  if (act) return { kind: 'static', root: ide.dirname(act), path: ide.basename(act) };
  return { kind: 'none' };
}
async function refreshPreviewBtn() {
  let kind = 'none';
  try { kind = (await previewPlan()).kind; } catch {}
  $('#btnPreview').classList.toggle('ready', kind !== 'none');
  $('#btnPreview').title = kind === 'none' ? 'Preview: nothing to show in this project yet. Click to open any web address.' : 'Preview what you are building (F5)';
}
function pvNote(text) { $('#pvNote').textContent = text || ''; $('#pvNote').hidden = !text; $('#pvView').style.visibility = text ? 'hidden' : 'visible'; }
function pvLoad(url, tag) {
  pvNote('');
  $('#pvUrl').value = url; $('#pvTag').textContent = tag;
  const view = $('#pvView');
  if (view.src === url) { try { view.reload(); } catch { view.src = url; } } else view.src = url;
}
async function openPreview() {
  const plan = await previewPlan();
  state.pv.kind = plan.kind;
  $('#preview').hidden = false;
  $('#pvTitle').textContent = ide.basename(state.folder) || 'Preview';
  if (plan.kind === 'static') {
    const r = await ide.preview.serve(plan.root);
    return r.error ? pvNote(r.error) : pvLoad(r.url + plan.path, 'Preview');
  }
  if (plan.kind === 'dev') {
    const folder = state.folder, known = state.pv.dev[folder];
    if (known && (await ide.preview.probe(known))) return pvLoad(known, 'Dev server');
    $('#pvTag').textContent = 'Dev server';
    pvNote(`Starting "npm run ${plan.script}" in a terminal and waiting for its address…`);
    await newTerminal();
    state.pv.tail = '';
    const url = await new Promise((resolve) => {
      state.pv.wait = resolve;
      if (state.activeTerm) ide.pty.write(state.activeTerm, `npm run ${plan.script}\r`);
      setTimeout(() => resolve(''), 90000);
    });
    state.pv.wait = null;
    if (!url) return pvNote('The dev server did not print an address. Look at the terminal (you may need "npm install" first), or type the address above.');
    state.pv.dev[folder] = url;
    await wait(700);
    return $('#preview').hidden ? null : pvLoad(url, 'Dev server');
  }
  $('#pvTag').textContent = 'Web';
  pvNote('Nothing to preview in this project yet. Open an .html file, or type a web address above and press Enter.');
  $('#pvUrl').value = ''; $('#pvUrl').focus();
}
function closePreview() {
  if ($('#preview').hidden) return;
  $('#preview').hidden = true; $('#preview').classList.remove('full');
  try { $('#pvView').src = 'about:blank'; } catch {} // stops sound and timers
}
// Saving a file refreshes a plain-files preview (dev servers reload by themselves).
function previewSaved() { if (!$('#preview').hidden && state.pv.kind === 'static') { try { $('#pvView').reload(); } catch {} } }
$('#btnPreview').addEventListener('click', openPreview);
$('#pvClose').addEventListener('click', closePreview);
$('#preview').addEventListener('mousedown', (e) => { if (e.target.id === 'preview') closePreview(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#preview').hidden && !paletteState) closePreview(); });
$('#pvReload').addEventListener('click', () => { try { $('#pvView').reload(); } catch {} });
$('#pvFull').addEventListener('click', () => $('#preview').classList.toggle('full'));
$('#pvExternal').addEventListener('click', () => { if (/^https?:\/\//.test($('#pvUrl').value)) ide.openExternal($('#pvUrl').value); });
$('#pvUrl').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  let u = $('#pvUrl').value.trim();
  if (!u) return;
  if (!/^https?:\/\//i.test(u)) u = (/^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(u) ? 'http://' : 'https://') + u;
  state.pv.kind = 'web';
  pvLoad(u, /^http:\/\/(localhost|127\.)/.test(u) ? 'Local' : 'Web');
});
$('#pvSize').addEventListener('change', () => {
  const [w, h] = $('#pvSize').value.split('x'), v = $('#pvView');
  v.style.width = w ? w + 'px' : ''; v.style.height = h ? h + 'px' : '';
  v.classList.toggle('sized', !!w);
});
{
  const v = $('#pvView');
  const showUrl = (e) => { if (e.url && e.url !== 'about:blank' && (e.isMainFrame === undefined || e.isMainFrame)) $('#pvUrl').value = e.url; };
  v.addEventListener('did-navigate', showUrl);
  v.addEventListener('did-navigate-in-page', showUrl);
  v.addEventListener('page-title-updated', (e) => { if (e.title && !/^(about:blank|127\.0\.0\.1|localhost)/.test(e.title)) $('#pvTitle').textContent = e.title; });
  v.addEventListener('did-fail-load', (e) => { if (e.isMainFrame && e.errorCode !== -3) pvNote(`Could not load ${e.validatedURL || 'the page'} (${e.errorDescription || e.errorCode}).`); });
}

// ---------- voice: dictation comes from the Dikte app, which types into whatever box has the cursor ----------
// Built in: the microphone is recorded here and turned into text by a Whisper model running in this window.
const VOICE = { model: 'Xenova/whisper-base.en', worker: null, seq: 0, waits: new Map(), rec: null, target: 'ask', busy: false };
function voiceWorker() {
  if (!VOICE.worker) {
    VOICE.worker = new Worker('voice-worker.js', { type: 'module' });
    VOICE.worker.onmessage = (e) => { const w = VOICE.waits.get(e.data.id); if (w) { VOICE.waits.delete(e.data.id); w(e.data); } };
    VOICE.worker.onerror = (e) => { for (const w of VOICE.waits.values()) w({ error: e.message || 'The speech engine did not start.' }); VOICE.waits.clear(); VOICE.worker = null; };
  }
  return VOICE.worker;
}
const voiceCall = (msg, transfer) => new Promise((resolve) => { const id = ++VOICE.seq; VOICE.waits.set(id, resolve); voiceWorker().postMessage({ id, model: VOICE.model, ...msg }, transfer || []); });
function voiceLabel(text, on) { const b = $('#voiceBtn'); b.textContent = text; b.classList.toggle('rec', !!on); }
async function voiceReady() {
  if ((await ide.voice.status(VOICE.model)).ready) return true;
  const go = await ide.confirm('Set up voice typing?', 'This downloads a speech model once (about 80 MB, Whisper from huggingface.co). After that voice typing runs on this PC: no internet needed and your voice is not sent anywhere.', ['Download', 'Cancel']);
  if (go !== 0) return false;
  voiceLabel('Downloading…');
  const r = await ide.voice.download(VOICE.model);
  voiceLabel('Voice');
  if (r.error) { flash(r.error, true); return false; }
  return true;
}
ide.voice.onProgress((mb) => { if (!VOICE.rec) voiceLabel(`Downloading ${mb} MB`); });
// Any recording to what Whisper wants: one channel at 16 kHz.
async function pcm16k(blob) {
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const a = buf.getChannelData(0);
    if (buf.numberOfChannels < 2) return new Float32Array(a);
    const b = buf.getChannelData(1), mono = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) mono[i] = (a[i] + b[i]) / 2;
    return mono;
  } finally { ctx.close(); }
}
const tidySpeech = (t) => (t || '').replace(/\[[A-Z_ ]+\]|\((music|silence|noise|applause)[^)]*\)/gi, '').replace(/\b(um+|uh+|erm+)\b[,.]?\s*/gi, '').replace(/\s+/g, ' ').trim();
async function transcribe(samples) {
  const r = await voiceCall({ type: 'run', audio: samples }, [samples.buffer]);
  if (r.error) throw new Error(r.error);
  return { text: tidySpeech(r.text), ms: r.ms, threads: r.threads };
}
function voiceInsert(text) {
  if (!text) return flash('No speech heard.', true);
  if (VOICE.target === 'editor' && editor && state.active) {
    editor.executeEdits('voice', [{ range: editor.getSelection(), text, forceMoveMarkers: true }]);
    return editor.focus();
  }
  const box = $('#askInput');
  const s = box.selectionStart ?? box.value.length, e = box.selectionEnd ?? s;
  const before = box.value.slice(0, s) + (s && !/\s$/.test(box.value.slice(0, s)) ? ' ' : '') + text;
  box.value = before + box.value.slice(e);
  box.selectionStart = box.selectionEnd = before.length;
  box.focus();
}
// Click (or Ctrl+Shift+Space) to start, again to stop. Text lands where the cursor was: the editor or the ask box.
async function toggleVoice() {
  if (VOICE.rec) return VOICE.rec.stop();
  if (VOICE.busy) return;
  VOICE.target = editor && state.active && editor.hasTextFocus() ? 'editor' : 'ask';
  VOICE.busy = true;
  try {
    if (!(await voiceReady())) return;
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
    catch (e) { return flash('Could not use the microphone (' + (e.message || e) + '). Check Windows Settings > Privacy & security > Microphone.', true); }
    voiceCall({ type: 'load' }); // load the model while you talk
    const chunks = [];
    const rec = VOICE.rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      VOICE.rec = null; VOICE.busy = true;
      voiceLabel('Writing…');
      try { voiceInsert((await transcribe(await pcm16k(new Blob(chunks, { type: rec.mimeType })))).text); }
      catch (e) { flash('Voice typing: ' + (e.message || e), true); }
      finally { VOICE.busy = false; voiceLabel('Voice'); }
    };
    rec.start();
    voiceLabel('● Listening: click to stop', true);
    setTimeout(() => { if (VOICE.rec === rec) rec.stop(); }, 180000);
  } finally { VOICE.busy = false; }
}
$('#voiceBtn').addEventListener('mousedown', (e) => e.preventDefault()); // keep the cursor where it is
$('#voiceBtn').addEventListener('click', toggleVoice);

// ---------- chat view: the chat fills the middle, like a chat-first app ----------
function setChatFocus(on) {
  const main = $('#main');
  if (main.classList.contains('chatfocus') === !!on) return;
  main.classList.toggle('chatfocus', !!on);
  $('#btnFocus').classList.toggle('on', !!on);
  if (on) { $('#ai').hidden = false; $('#btnAI').classList.add('on'); }
  if (!state.noPersist) ide.settings.set({ chatFocus: !!on });
  if (!on) fitTerm();
}
$('#btnFocus').addEventListener('click', () => setChatFocus(!$('#main').classList.contains('chatfocus')));

// ---------- tab autocomplete: grey "ghost" text from the local model, Tab to accept ----------
state.fim = { on: true, cache: new Map(), seq: 0, last: null, calls: 0, ms: 0 };
function fimModel() {
  const models = (state.nexus.status && state.nexus.status.models) || [];
  return models.find((m) => /qwen2\.5-coder|codestral|deepseek-coder|starcoder|codegemma|codellama/i.test(m)) || '';
}
function renderFim() {
  const m = fimModel();
  $('#stFim').textContent = 'Autocomplete: ' + (!m ? 'no local code model' : state.fim.on ? 'on' : 'off');
}
function toggleFim() {
  state.fim.on = !state.fim.on;
  if (!state.noPersist) ide.settings.set({ fim: state.fim.on });
  renderFim();
  flash('Tab autocomplete ' + (state.fim.on ? 'on' : 'off'));
}
$('#stFim').addEventListener('click', toggleFim);
async function fimSuggest(model, position, token) {
  const fm = fimModel();
  if (!state.fim.on || !fm) return '';
  const full = model.getValue(), off = model.getOffsetAt(position);
  const prefix = full.slice(Math.max(0, off - 2400), off), suffix = full.slice(off, off + 600);
  if (prefix.trim().length < 12) return '';
  // Typing the letters of the suggestion that is already showing costs nothing.
  const last = state.fim.last;
  if (last && prefix.length > last.prefix.length && prefix.startsWith(last.prefix)) {
    const typed = prefix.slice(last.prefix.length);
    if (last.text.startsWith(typed) && last.text.length > typed.length) return last.text.slice(typed.length);
  }
  const key = prefix.slice(-400) + '\u0000' + suffix.slice(0, 80);
  let text = state.fim.cache.get(key);
  if (text === undefined) {
    const my = ++state.fim.seq;
    if (state.fim.flying) { ide.fimCancel(); state.fim.flying = false; } // you kept typing: drop the request in flight
    await wait(350); // only ask once you pause typing
    if (my !== state.fim.seq || (token && token.isCancellationRequested)) return '';
    // On an empty line the model may write a few lines (a whole body); mid-line it finishes the line.
    const blank = !model.getLineContent(position.lineNumber).trim();
    state.fim.flying = true;
    const r = await ide.fim(fm, prefix, suffix, blank ? 8 : 1);
    if (my !== state.fim.seq) return '';
    state.fim.flying = false;
    text = ((r && r.text) || '').replace(/\s+$/, '');
    if (r && r.ms) { state.fim.calls++; state.fim.ms += r.ms; }
    state.fim.cache.set(key, text);
    if (state.fim.cache.size > 300) state.fim.cache.delete(state.fim.cache.keys().next().value);
  }
  state.fim.last = text ? { prefix, text } : null;
  return text;
}
monacoReady.then(() => {
  monaco.languages.registerInlineCompletionsProvider({ pattern: '**' }, {
    provideInlineCompletions: async (model, position, _context, token) => {
      let text = '';
      try { text = await fimSuggest(model, position, token); } catch {}
      if (!text || !text.trim()) return { items: [] };
      return { items: [{ insertText: text, range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column) }] };
    },
    freeInlineCompletions() {},
  });
  editor.updateOptions({ inlineSuggest: { enabled: true } });
});

const COMMANDS = {
  presetTools: ['Project Tools (preset actions)…', presetTools],
  presetPick: ['Change Preset…', presetPick],
  projectRules: ['Project Rules for the AI (NEXUS.md)', openRules],
  toggleFim: ['Toggle Tab Autocomplete', toggleFim],
  voice: ['Voice Typing: Start / Stop', toggleVoice],
  preview: ['Preview', openPreview],
  copyChat: ['Copy Entire Chat', () => $('#chatCopy').click()],
  chatView: ['Toggle Chat View', () => $('#btnFocus').click()],
  pickModel: ['Choose Model…', modelMenu],
  openFolder: ['Open Folder…', pickFolder],
  newFile: ['New File…', () => createEntry(state.folder, false)],
  save: ['Save', () => save()],
  saveAll: ['Save All', async () => { for (const t of state.tabs.values()) if (isDirty(t)) await save(t.file); }],
  closeTab: ['Close Tab', () => closeTab()],
  nextTab: ['Next Tab', () => cycleTab(1)],
  prevTab: ['Previous Tab', () => cycleTab(-1)],
  quickOpen: ['Go to File…', quickOpen],
  palette: ['Command Palette…', commandPalette],
  search: ['Find in Files', () => showSide('search')],
  toggleSidebar: ['Toggle Sidebar', () => { const s = $('#sidebar'); s.hidden = !s.hidden; $('#btnSidebar').classList.toggle('on', !s.hidden); }],
  toggleTerminal: ['Toggle Terminal', () => showTerminal($('#termPanel').hidden)],
  newTerminal: ['New Terminal', newTerminal],
  toggleAI: ['Toggle AI Panel', () => { const a = $('#ai'); a.hidden = !a.hidden; $('#btnAI').classList.toggle('on', !a.hidden); }],
  askSelection: ['Ask All AIs About Selection', askSelection],
  focusAsk: ['Focus Ask Box', () => { $('#ai').hidden = false; $('#btnAI').classList.add('on'); $('#askInput').focus(); }],
  'ai:chatgpt': ['AI: Accounts (log in to ChatGPT or Claude)', () => openAccounts()],
  'ai:nexus': ['AI: Back to Chat', hideSite],
  'ai:all': ['AI: Back to Chat', hideSite],
  newChat: ['New Chat…', () => pickProvider($('#sessionAdd'))],
  newChatGPT: ['New ChatGPT Chat', () => newSession('chatgpt')],
  newClaude: ['New Claude Chat', () => newSession('claude')],
  newOllama: ['New Ollama Chat', () => newSession('ollama')],
  newAuto: ['New Auto Chat', () => newSession('auto')],
  addProject: ['Add Project…', pickFolder],
  usage: ['Show Usage', () => toggleUsage(true)],
  git: ['Source Control', () => showSide('git')],
  closeDiff: ['Close Diff View', closeDiff],
  refresh: ['Refresh File Tree', () => { state.files = null; renderTree(); }],
};
function run(id) { const c = COMMANDS[id]; if (c) Promise.resolve(c[1]()).catch((e) => flash(e.message || String(e), true)); }
function commandPalette() {
  const all = Object.entries(COMMANDS).filter(([id]) => id !== 'palette').map(([id, c]) => ({ title: c[0], run: () => run(id) }));
  openPalette({ placeholder: 'Run a command', items: (q) => (q.trim() ? all.map((c) => [fuzzy(q.trim(), c.title), c]).filter((x) => x[0] >= 0).sort((a, b) => b[0] - a[0]).map((x) => x[1]) : all) });
}
ide.onCommand(run);
$('#btnFolder').addEventListener('click', pickFolder);
$('#welcomeOpen').addEventListener('click', () => (state.folder ? quickOpen() : pickFolder()));
$('#btnQuick').addEventListener('click', quickOpen);
$('#btnSidebar').addEventListener('click', () => run('toggleSidebar'));
$('#btnTerm').addEventListener('click', () => run('toggleTerminal'));
$('#btnAI').addEventListener('click', () => run('toggleAI'));
$('#btnNewFile').addEventListener('click', () => run('newFile'));
$('#btnRefresh').addEventListener('click', () => run('refresh'));
addEventListener('focus', () => { if (state.folder) renderTree(); });
addEventListener('beforeunload', (e) => { if ([...state.tabs.values()].some(isDirty) && !window.__closing) { e.returnValue = false; confirmClose(); } });
async function confirmClose() {
  const choice = await ide.confirm('You have unsaved changes.', 'Save them before closing?', ['Save All', "Don't Save", 'Cancel']);
  if (choice === 2) return;
  if (choice === 0) await COMMANDS.saveAll[1]();
  window.__closing = true; window.close();
}

// ---------- start ----------
(async () => {
  const settings = await ide.settings.get();
  state.presetChoice = settings.presets || {};
  state.fim.on = settings.fim !== false;
  if (settings.chatFocus) setChatFocus(true);
  const recent =(settings.recent || []).filter((f) => f !== settings.folder).slice(0, 5);
  $('#recent').replaceChildren(...recent.map((f) => { const b = el('button', '', f); b.addEventListener('click', () => setFolder(f)); return b; }));
  for (const k of Object.keys(state.usage)) {
    if (settings.usage && settings.usage[k]) state.usage[k] = { ...blankUsage(), ...settings.usage[k] };
    if (settings.rates && settings.rates[k]) state.rates[k] = { ...state.rates[k], ...settings.rates[k] };
  }
  // The first version shipped placeholder rates; swap those for current list prices once.
  if (state.rates.chatgpt.in === 2.5 && state.rates.chatgpt.out === 10) state.rates.chatgpt = { in: 2, out: 10 };
  if (state.rates.claude.in === 3 && state.rates.claude.out === 15) state.rates.claude = { in: 2, out: 10 };
  renderUsage();
  state.projects =(settings.projects && settings.projects.length ? settings.projects : settings.recent || []).slice(0, 30);
  await setFolder(settings.folder && (await ide.fs.exists(settings.folder)) === 'dir' ? settings.folder : '');
  state.sessions = (settings.sessions || []).filter((s) => s && PROVIDERS[s.provider]).map((s) => ({ urls: {}, messages: [], last: 'chatgpt', used: s.created || Date.now(), ...s }));
  if (!state.sessions.length) state.sessions.push({ id: 's' + Date.now(), provider: 'auto', title: 'New Auto chat', autoTitle: true, created: Date.now(), used: Date.now(), urls: {}, messages: [], last: 'chatgpt' });
  selectSession((state.sessions.find((s) => s.id === settings.activeSession) || state.sessions[0]).id);
  await monacoReady;
  refreshNexus();
  setInterval(refreshNexus, 20000);
  // Signed in before: bring Chrome up in the background and return to this chat's conversations.
  state.chromeUsed = !!settings.chromeUsed;
  await refreshAcp();
  // The Chrome window is only a fallback now: it is not started when both agents are connected.
  if (settings.chromeUsed && !(agentReady('claude') && agentReady('chatgpt'))) {
    ide.chrome.start().then(() => {
      const s = currentSession();
      for (const key of Object.keys(SITES)) if (s && (s.provider === key || s.provider === 'auto') && s.urls[key]) navigate(key, s.urls[key]);
      pollSites();
    });
  }
})();

// Self-check used by `npm run smoke`.
window.__smoke = async (dir) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  state.noPersist = true;
  await monacoReady;
  await wait(1500);
  await setFolder(dir);
  // Presets, project index, chat context and autocomplete.
  const pre = {};
  try {
    presetApi.confirm = async () => true;
    const plab = ide.join(dir, '.smoke-preset');
    await ide.fs.write(ide.join(plab, 'Demo.uproject'), JSON.stringify({ FileVersion: 3, EngineAssociation: '5.8', Plugins: [{ Name: 'PythonScriptPlugin', Enabled: true }] }, null, '\t'));
    await setFolder(plab);
    Object.assign(pre, { detected: state.preset.id, engine: state.presetCtx.info.engine && state.presetCtx.info.engine.version, btn: $('#btnPreset').textContent, st: $('#stPreset').textContent });
    let acts = state.preset.actions(state.presetCtx);
    pre.actions1 = acts.map((a) => a.title + (a.cmd === null ? ' [off]' : ''));
    pre.openCmd = acts[0].cmd;
    await acts.find((a) => /Add C\+\+/.test(a.title)).run(presetApi, state.presetCtx);
    pre.modules = state.presetCtx.info.modules;
    acts = state.preset.actions(state.presetCtx);
    pre.buildCmd = acts.find((a) => /^Build/.test(a.title)).cmd;
    pre.packCmd = acts.find((a) => /^Package/.test(a.title)).cmd;
    const ncP = acts.find((a) => /New C\+\+ class/.test(a.title)).run(presetApi, state.presetCtx);
    await wait(400); choosePalette(0); await wait(400); $('#paletteInput').value = 'Health'; choosePalette(0); await ncP;
    pre.classH = (await presetApi.readRel('Source/Demo/Health.h')).includes('class DEMO_API AHealth : public AActor');
    pre.classCpp = (await presetApi.readRel('Source/Demo/Health.cpp')).includes('AHealth::Tick');
    pre.uproject = JSON.parse(await presetApi.readRel('Demo.uproject')).Modules;
    pre.brief = projectBrief();
    pre.lang = langFor('x.uproject') + '/' + langFor('a.pyscript');
    const det = {};
    for (const [name, file, body] of [['blender', 'blender_manifest.toml', 'id="x"'], ['flstudio', 'device_Test.py', '# name=Test'], ['godot', 'project.godot', ''], ['web', 'package.json', '{"scripts":{"dev":"vite"}}']]) {
      const d = ide.join(dir, '.smoke-preset-' + name);
      await ide.fs.write(ide.join(d, file), body); await setFolder(d);
      det[name] = state.preset.id + ':' + state.preset.actions(state.presetCtx).length;
    }
    pre.det = det; pre.count = PRESETS.length;
    pre.broken = PRESETS.filter((p) => { try { p.context({ info: {}, tools: state.tools, entries: [], folder: dir }); p.actions({ info: { modules: [], scripts: [] }, tools: state.tools, entries: [], folder: dir, active: '' }); return false; } catch (e) { return true; } }).map((p) => p.id);
    await setFolder(dir);
    const idx = await ide.index.query(dir, 'where is the chrome debugging port read', 3);
    pre.index = { files: idx.files, chunks: idx.chunks, top: idx.hits.map((h) => rel(h.file) + ':' + h.start + ' ' + h.score + '/' + h.matched) };
    pre.related = (await relatedCode('where is the chrome debugging port read')).length;
    pre.relatedChat = (await relatedCode('tell me a fun fact about otters')).length;
    try {
      const stt = await ide.index.status(dir);
      pre.indexStatus = { files: stt.files, astFiles: stt.astFiles, chunks: stt.chunks, symbols: stt.symbols, commits: stt.commits, embedModel: stt.embedModel, hash: stt.rootHash, last: stt.last };
      pre.sym = (await ide.index.query(dir, 'how does fimSuggest work', 3)).hits.map((h) => ide.basename(h.file) + ':' + h.start + '-' + h.end + ' [' + h.name.slice(0, 40) + '] sym=' + h.sym);
      pre.graph = (await ide.index.query(dir, 'x', 1, { file: ide.join(dir, 'main.js') })).graph.map((g) => g.symbol + '@' + ide.basename(g.file) + ':' + g.start);
      const again = await ide.index.drop().then(() => ide.index.status(dir));
      pre.resync = again.last;
      // A tiny project: ignore rules, secrets, and meaning-based search (with a stand-in embedding model).
      const vp = ide.join(dir, '.smoke-vec');
      await ide.fs.write(ide.join(vp, 'mailer.js'), '// outgoing messages\nfunction deliverNewsletter(recipient, subject) {\n  const envelope = { to: recipient, subject };\n  return smtp.push(envelope);\n}\nmodule.exports = { deliverNewsletter };\n');
      await ide.fs.write(ide.join(vp, 'prices.py'), 'def parse_price(text):\n    """Turn a string like $4.50 into a number."""\n    return float(text.replace("$", ""))\n\nclass Basket:\n    def total(self, items):\n        return sum(parse_price(i) for i in items)\n');
      await ide.fs.write(ide.join(vp, 'shop.js'), 'const { deliverNewsletter } = require("./mailer");\nfunction checkout(user) {\n  deliverNewsletter(user.email, "Thanks");\n  deliverNewsletter(user.email, "Receipt");\n}\n');
      await ide.fs.write(ide.join(vp, 'private', 'notes.js'), 'function hiddenThing() { return "deliverNewsletter secret plan"; }\n');
      await ide.fs.write(ide.join(vp, 'gen', 'out.js'), 'function generatedThing() { return 1; }\n');
      await ide.fs.write(ide.join(vp, '.aiignore'), 'private/\n');
      await ide.fs.write(ide.join(vp, '.gitignore'), 'gen/\n');
      await ide.fs.write(ide.join(vp, '.env'), 'TOKEN=abc\n');
      const st2 = await ide.index.status(vp);
      pre.small = { files: st2.files, astFiles: st2.astFiles, symbols: st2.symbols, last: st2.last };
      pre.ignored = {
        env: await ide.index.ignored(vp, ide.join(vp, '.env')),
        priv: await ide.index.ignored(vp, ide.join(vp, 'private', 'notes.js')),
        gen: await ide.index.ignored(vp, ide.join(vp, 'gen', 'out.js')),
        ok: await ide.index.ignored(vp, ide.join(vp, 'shop.js')),
      };
      pre.smallGraph = (await ide.index.query(vp, 'x', 1, { file: ide.join(vp, 'shop.js') })).graph.map((g) => g.symbol + '@' + ide.basename(g.file));
      // Runs only when the test's stand-in embedding server is up (port 11999).
      await ide.aiConfig({ server: 'http://127.0.0.1:11999' });
      const have = (await ide.nexus.status()).models || [];
      if (have.includes('fake-embed')) {
        await ide.index.drop();
        await ide.index.status(vp);
        const se = await ide.index.settle();
        const q = await ide.index.query(vp, 'send an email to a person', 3);
        pre.vectors = { state: se.embedState, vectors: se.vectors, chunks: se.chunks, model: se.embedModel, semUsed: q.sem, top: q.hits.map((h) => ide.basename(h.file) + ' sem=' + h.sem + ' kw=' + h.score) };
        await ide.index.drop();
        const st3 = await ide.index.status(vp).then(() => ide.index.settle());
        pre.vectors.kept = st3.vectors; // nothing changed, so nothing is embedded again
      }
      await ide.aiConfig({ server: '' });
      // The real embedding model, when it is installed.
      await ide.index.drop();
      await ide.index.status(vp);
      const real = await ide.index.settle();
      if (real.embedModel && real.embedModel !== 'fake-embed') {
        const q1 = await ide.index.query(vp, 'send an email to a person', 3);
        const q2 = await ide.index.query(vp, 'convert money text into a number', 3);
        const q3 = await ide.index.query(vp, 'weather forecast for tomorrow', 3);
        const fmt = (q) => q.hits.map((h) => ide.basename(h.file) + ' sem=' + h.sem + ' kw=' + h.score);
        pre.realVectors = { model: real.embedModel, state: real.embedState, vectors: real.vectors, chunks: real.chunks, email: fmt(q1), price: fmt(q2), unrelated: fmt(q3), models: (await ide.nexus.status()).models };
      }
    } catch (e) { pre.indexError = String(e && e.message || e); }
    const fs1 = { seen: {}, messages: [{ role: 'user', content: 'q1', to: ['nexus'] }, { role: 'assistant', content: 'local answer about reels', via: 'nexus-ai' }, { role: 'user', content: 'q2', to: ['claude'] }, { role: 'assistant', content: 'claude answer', via: 'Claude' }] };
    pre.recap = missedRecap(fs1, 'claude');
    pre.history = localHistory([...Array(20)].map((_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'm' + i + ' ' + 'x'.repeat(3000), show: i % 2 ? undefined : 'm' + i }))).map((m) => m.content.length);
    await refreshNexus();
    const fm = monaco.editor.createModel('function add(a, b) {\n  return a + b;\n}\n\nfunction multiply(a, b) {\n  \n}\n', 'javascript');
    const t0 = Date.now();
    pre.fim = { model: fimModel(), text: await fimSuggest(fm, { lineNumber: 6, column: 3 }, null), ms: Date.now() - t0 };
    fm.dispose();
    pre.modelBtn = $('#modelBtn .lbl').textContent + ' | ' + $('#askTarget').textContent;
    // Preview: a plain site (with reload on save) and a dev server found from the terminal.
    try {
      const site = ide.join(dir, '.smoke-site');
      await ide.fs.write(ide.join(site, 'index.html'), '<!doctype html><title>Snail Demo</title><body style="margin:0;background:#3a2a10;color:#ffd24a;font:700 64px system-ui;display:grid;place-items:center;height:100vh">GANJA TEST<script src="game.js"></script></body>');
      await ide.fs.write(ide.join(site, 'game.js'), 'document.body.dataset.v = "one";');
      await setFolder(site);
      await wait(300);
      const pv = { btnReady: $('#btnPreview').classList.contains('ready'), plan: (await previewPlan()).kind };
      await openPreview(); await wait(2500);
      const peek = () => $('#pvView').executeJavaScript('document.title + "|" + document.body.dataset.v + "|" + location.pathname').catch((e) => 'err ' + e.message);
      pv.first = await peek(); pv.url = $('#pvUrl').value.replace(/:\d+/, ':PORT'); pv.title = $('#pvTitle').textContent + ' / ' + $('#pvTag').textContent;
      await openFile(ide.join(site, 'game.js'));
      state.tabs.get(state.active).model.setValue('document.body.dataset.v = "two";');
      await save(); await wait(2000);
      pv.afterSave = await peek();
      closePreview(); await closeTab();
      const devp = ide.join(dir, '.smoke-dev');
      await ide.fs.write(ide.join(devp, 'package.json'), '{"scripts":{"dev":"node server.js"}}');
      await ide.fs.write(ide.join(devp, 'server.js'), 'const s=require("http").createServer((q,r)=>{r.setHeader("Content-Type","text/html");r.end("<title>Dev App</title><body data-v=dev>dev")});s.listen(0,"127.0.0.1",()=>console.log("  Local:   http://localhost:"+s.address().port+"/"));');
      await setFolder(devp);
      pv.devPlan = (await previewPlan()).kind;
      await openPreview(); await wait(2500);
      pv.dev = await peek(); pv.devTag = $('#pvTag').textContent;
      closePreview();
      if (state.activeTerm) { ide.pty.write(state.activeTerm, '\x03'); await wait(500); closeTerm(state.activeTerm); }
      await setFolder(dir);
      pv.nonePlan = (await previewPlan()).kind;
      window.__pvSite = site;
      pre.preview = pv;
    } catch (e) { pre.preview = { error: String(e && e.stack || e) }; }
    pre.improve = await improvePrompt('make the snail jump higher when u press space and fix the bug where it falls thru floor', 'game.js');
    pre.improveShort = await improvePrompt('whats rtp', '');
    // Voice: download the speech model if needed, then transcribe a spoken test file.
    try {
      const vs = await ide.voice.status(VOICE.model);
      const dl = vs.ready ? { ok: true, cached: true } : await ide.voice.download(VOICE.model);
      const wav = await fetch('../.voice-test.wav');
      const v0 = Date.now();
      const samples = wav.ok ? await pcm16k(await wav.blob()) : null;
      pre.voice = { dl, seconds: samples ? Math.round(samples.length / 1600) / 10 : 0 };
      if (samples) {
        const first = await transcribe(samples);
        pre.voice.first = { text: first.text, totalMs: Date.now() - v0, runMs: first.ms, threads: first.threads };
        const again = await transcribe(await pcm16k(await (await fetch('../.voice-test.wav')).blob()));
        pre.voice.againMs = again.ms;
        VOICE.target = 'ask'; $('#askInput').value = 'Note:'; voiceInsert(first.text); pre.voice.box = $('#askInput').value; $('#askInput').value = '';
      }
      pre.voice.mic = await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'ok'; }, (e) => 'no: ' + e.message);
      pre.voice.isolated = self.crossOriginIsolated;
    } catch (e) { pre.voice = { error: String(e && e.message || e) }; }
    setChatFocus(true); pre.chatFocus =$('#center').offsetWidth + '/' + $('#ai').offsetWidth; setChatFocus(false);
  } catch (e) { pre.error = String(e && e.stack || e); }
  const before = state.sessions.length;
  for (const p of ['chatgpt', 'claude', 'ollama', 'auto']) newSession(p);
  const routes = [];
  for (const q of ['Design a slot with a 25% hit rate and high volatility', 'Fix this bug in my TypeScript function', 'What is the latest news on AI?', 'Tell me a fun fact about otters']) routes.push((await route(q, false)).target);
  await openFile(ide.join(dir, 'main.js'));
  await newTerminal();
  const t = state.terms.get(state.activeTerm);
  if (t) ide.pty.write(state.activeTerm, 'echo nexus-smoke-ok\r');
  await wait(4000);
  const search = await ide.fs.search(dir, 'registerTerminals', {});
  let termText = '';
  if (t) for (let i = 0; i < t.term.buffer.active.length; i++) termText += t.term.buffer.active.getLine(i).translateToString(true) + '\n';
  // Code blocks, Apply preview, and source control.
  const demo = nexusMsg('bot', 'Try this:\n```js\n// replaced by smoke test\n```\nDone.', 'Test');
  const codeBoxes = demo.querySelectorAll('.code').length + '/' + demo.querySelectorAll('.code-head button').length;
  demo.querySelectorAll('.code-head button')[2].click();
  await wait(1500);
  // Apply now shows the change in the file itself: undo the first change, keep the rest.
  const rvBefore = editor.getModel().getValue();
  const diffOpen = { hunks: review.hunks.length, bar: $('#rvBar') && !$('#rvBar').hidden && $('#rvBar .rv-count').textContent, zones: document.querySelectorAll('.rv-del').length, green: document.querySelectorAll('.rv-add').length };
  const rv = {};
  try {
    const m0 = monaco.editor.createModel('', 'plaintext');
    m0.dispose();
    const f1 = state.active, t1 = 'one\ntwo\nthree\nfour\nfive\nsix\n', t2 = 'one\nTWO\nthree\nfive\nsix\nseven\n';
    await reviewChange(f1, t1, t2);
    rv.count = review.hunks.length;
    editor.setPosition({ lineNumber: 1, column: 1 });
    reviewResolve(false); // undo "TWO"
    rv.afterUndo1 = editor.getModel().getValue();
    reviewResolve(true); // keep the removal of "four"
    reviewResolve(false); // undo the added "seven"
    rv.final = editor.getModel().getValue();
    rv.left = review.hunks.length;
    await reviewChange(f1, t1, t2); reviewAll(false);
    rv.undoAll = editor.getModel().getValue() === t1;
    // Ctrl+K with the local model
    editor.getModel().setValue('function add(a, b) {\n  return a + b;\n}\n');
    const ik = await inlineEdit(f1, new monaco.Range(1, 1, 3, 2), 'rename the function to sum');
    rv.inline = ik.error || editor.getModel().getValue();
    rv.inlineHunks = review.hunks.length;
    reviewAll(true);
    rv.problems = await problemsIn(ide.join(dir, 'zz-check.js'), 'function broken( {\n  return 1;\n');
    rv.noProblems = await problemsIn(ide.join(dir, 'zz-ok.js'), 'function fine() {\n  return 1;\n}\n');
    await toggleSettings(true, 'ai'); rv.settings = $('#settings .set-pane').textContent.length; rv.settingsTabs = [...document.querySelectorAll('#settings .set-nav button')].map((b) => b.textContent).join(',');
    toggleSettings(false);
  } catch (e) { rv.error = String((e && e.stack) || e); }
  editor.getModel().setValue(rvBefore);
  const applied = rv;
  editor.trigger('smoke', 'undo', null);
  const repo = ide.join(dir, '..', 'igaming-model');
  await setFolder(repo); showSide('git'); await refreshGit();
  const gitView = $('#gitBranch').textContent + ' | ' + $('#gitInfo').textContent + ' | ' + $('#stBranch').textContent;
  await gitDiff({ path: 'README.md' }); await wait(800);
  const gitDiffOpen = !$('#diffWrap').hidden && $('#diffTitle').textContent;
  closeDiff();
  await setFolder(dir); await refreshGit();
  const gitNoRepo = $('#gitInfo').textContent;
  // Agent: parser and tools on a throwaway project, then a real run with the local model.
  const lab = ide.join(dir, '.smoke-agent');
  await ide.fs.write(ide.join(lab, 'app.js'), 'function greet(name) {\r\n  return "hello " + name;\r\n}\r\nmodule.exports = { greet };\r\n');
  await setFolder(lab);
  const fake = { stop: false, backups: [], folder: lab, auto: 'edits', pending: null };
  const F3 = '`'.repeat(3);
  const p1 = parseAction('I will fix it.\n\nACTION: edit_file\nPATH: app.js\nFIND:\n' + F3 + '\n  return "hello " + name;\n' + F3 + '\nREPLACE:\n' + F3 + 'js\n  return "hi " + name;\n' + F3 + '\n');
  const p2 = parseAction('**ACTION:** `write_file`\n**PATH:** `docs/note.md`\nCONTENT:\n' + F3 + 'md\n# Note\n' + F3 + 'js\ncode\n' + F3 + '\n' + F3);
  const agentTools = {
    parse: [p1 && p1.tool + '|' + p1.path + '|' + JSON.stringify(p1.find) + '|' + JSON.stringify(p1.replace), p2 && p2.tool + '|' + p2.path + '|' + JSON.stringify(p2.content)],
    edit: await runTool(fake, p1), write: await runTool(fake, p2),
    read: (await runTool(fake, { tool: 'read_file', path: 'app.js' })).includes('"hi " + name'),
    list: await runTool(fake, { tool: 'list_files', path: '.' }),
    outside: await runTool(fake, { tool: 'read_file', path: '..\\main.js' }),
    search: await runTool(fake, { tool: 'search', path: '', query: 'greet' }),
  };
  const runP = runTool(fake, { tool: 'run', path: '', command: 'node -e "console.log(require(\'./app.js\').greet(\'Sam\'))"' });
  await wait(300);
  const askedFirst = !!fake.pending && $$('#nexusLog .acts button.yes').length;
  $$('#nexusLog .acts button.yes').pop().click();
  agentTools.run = (await runP).replace(/\s+/g, ' ');
  agentTools.askedFirst = askedFirst;
  $('#agentOn').checked = true; $('#agentOn').dispatchEvent(new Event('change')); $('#agentAuto').value = 'edits';
  const sOll = newSession('ollama');
  const agentRun = await startAgent('Create a file named hello.txt in the project that contains exactly the word: hi');
  let helloTxt = null; try { helloTxt = (await ide.fs.read(ide.join(lab, 'hello.txt'))).text; } catch (e) { helloTxt = 'missing'; }
  const agentLog = $('#nexusLog').textContent.slice(0, 900);
  $('#agentOn').checked = false; $('#agentOn').dispatchEvent(new Event('change'));
  await setFolder(dir);
  $('#nexusLog').replaceChildren();
  const modeIdle = $$('webview').length + ' webviews in page';
  await askSite('claude', 'hello');
  const loginShown = $('#nexusLog').textContent;
  state.login = null;
  const chromeLogin = await ide.chrome.login('claude');
  const chromeNav = await ide.chrome.navigate('chatgpt', SITES.chatgpt.home);
  await wait(8000);
  const brief = (r) => r && { ready: r.ready, out: r.out, url: r.url, title: r.title };
  const siteRead = { chatgpt: brief(await readSite('chatgpt')), claude: brief(await readSite('claude')) };
  const chromeMin = await ide.chrome.background();
  await pollSites();
  await toggleSettings(true, 'ai');
  const loginBtns = [...document.querySelectorAll('#settings .set-row')].slice(0, 2).map((r) => r.querySelector('.set-title').textContent + ': ' + r.querySelector('.set-ctl').textContent);
  toggleSettings(false);
  // The connected agents: one tiny real question each, if this PC is signed in.
  const acpT = {};
  try {
    state.acpTest = true; await refreshAcp();
    acpT.status = Object.fromEntries(Object.entries(state.acp).map(([k, v]) => [k, { ok: v.ok, signedIn: v.signedIn, agent: v.agent, version: v.version, error: v.error, plan: v.plan, sub: v.sub, hasEmail: !!v.email }]));
    acpT.testBtn = { claude: await ide.acp.test('claude'), chatgpt: await ide.acp.test('chatgpt') };
    await toggleSettings(true, 'ai'); acpT.rows = [...document.querySelectorAll('#settings .set-row')].slice(0, 2).map((r) => r.querySelector('.set-desc').textContent.replace(/as \S+@\S+/, 'as (email)').slice(0, 160)); toggleSettings(false);
    for (const k of ['claude', 'chatgpt']) if (agentReady(k)) {
      const n0 = state.nexus.messages.length, t0 = Date.now();
      await askAgent(k, 'Reply with exactly the single word: pong', []);
      for (let i = 0; i < 240 && state.acpRuns.size; i++) await wait(500);
      const last = state.nexus.messages[state.nexus.messages.length - 1];
      acpT[k] = { ms: Date.now() - t0, reply: state.nexus.messages.length > n0 ? last.content.slice(0, 200) : 'ERR ' + (([...document.querySelectorAll('#nexusLog .msg.err .txt')].pop() || {}).textContent || '').slice(0, 400) };
    }
    // The same thing through the normal chat box: pick the model, type, send.
    for (const k of ['claude', 'chatgpt']) if (agentReady(k)) {
      await pollSites();
      setModel(k);
      await wait(300);
      const n0 = state.nexus.messages.length;
      $('#withFile').checked = false; $('#withCode').checked = false;
      await askAll('Reply with exactly the single word: pong');
      for (let i = 0; i < 240 && state.acpRuns.size; i++) await wait(500);
      const last = state.nexus.messages[state.nexus.messages.length - 1];
      acpT[k + 'Chat'] = { target: $('#askTarget').textContent, btn: $('#modelBtn .lbl').textContent, dot: $('#modelBtn .dot').className, note: $('#askNote').textContent, settingsOpen: !!($('#settings') && !$('#settings').hidden), added: state.nexus.messages.length - n0, last: last && (last.via || last.role) + ': ' + String(last.content).slice(0, 120), errs: [...document.querySelectorAll('#nexusLog .msg.err .txt')].map((n) => n.textContent.slice(0, 200)) };
      toggleSettings(false);
    }
  } catch (e) { acpT.error = String((e && e.stack) || e); }
  try { await loadAgentModels(); await modelMenu(); acpT.menu = [...document.querySelectorAll('#menu button')].map((b) => b.textContent.trim()); $('#menu').hidden = true; const gh = await ide.github.status(); acpT.github = { git: gh.git, accounts: gh.accounts.length }; acpT.ghRow = [...document.querySelectorAll('#settings .set-row')].map((r) => r.querySelector('.set-title').textContent).includes('GitHub'); } catch (e) { acpT.menuErr = String(e); }
  state.acpTest = false;
  loginBtns.push(JSON.stringify(acpT));
  await ide.chrome.quit();
  hideSite(); $('#nexusLog').replaceChildren();
  state.nexus.messages.push({ role: 'user', content: 'What does RTP mean for a slot? One sentence.' });
  const nexusNote = await askNexus('What does RTP mean for a slot? One sentence.');
  for (let i = 0; i < 240 && state.nexus.busy; i++) await wait(500);
  const nexusAnswer = (state.nexus.messages.find((m) => m.role === 'assistant') || {}).content || nexusNote || $('#nexusLog').textContent;
  const tokens = monaco.editor.tokenize('const a = "x"; // hi', 'javascript')[0].map((t) => t.type);
  const probe = (url) => new Promise((res) => { try { const w = new Worker(url); w.onerror = (e) => res('error: ' + (e.message || 'load failed')); w.onmessage = () => res('ok'); setTimeout(() => res('started'), 1500); } catch (e) { res('throw: ' + e.message); } });
  return {
    workerBlob: await probe(window.MonacoEnvironment.getWorkerUrl()), workerFile: await probe(ide.monacoBase + '/vs/base/worker/workerMain.js'),
    editorLang: editor.getModel() && editor.getModel().getLanguageId(), lines: editor.getModel() && editor.getModel().getLineCount(),
    tabs: $$('#tabs .tab').length, treeNodes: $$('#tree .node').length, terminalEcho: /nexus-smoke-ok\s*\n.*nexus-smoke-ok/s.test(termText) || termText.includes('nexus-smoke-ok'),
    searchHits: search.results.reduce((n, f) => n + f.hits.length, 0),
    pre, chatCopy: chatText().length,
    agentTools, agentRun, helloTxt, agentLog,
    chromeLogin, chromeNav, chromeMin, loginBtns, codeBoxes, diffOpen, applied, gitView, gitDiffOpen, gitNoRepo,
    nexus: state.nexus.status, nexusAnswer, tokens, routes,
    newSessions: state.sessions.length - before, sessionRows: $$('#sessionList .srow').length, projectRows: $$('#projectList .srow').length,
    folderBtn: $('#btnFolder').textContent, welcomeBtn: $('#welcomeOpen').textContent, welcomeText: $('#welcomeText').textContent, finder: $('#btnQuick').textContent,
    askTarget: $('#askTarget').textContent, mode: state.aiMode, modeIdle, siteRead, loginShown,
    usageOllama: state.usage.ollama, usageBar: $('#stUsage').textContent, usageRows: (toggleUsage(true), $$('#usageRows .urow').length), usageTotal: $('#usageTotal').textContent,
  };
};
