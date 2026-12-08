// Loaded after app.js and shares its globals. Holds: settings, inline change review (green/red in the
// editor, keep or undo each change), Ctrl+K inline edit, the multi-file review window with checkpoints,
// and pasted images.
'use strict';

// ---------- line diff ----------
// Returns the changed stretches between two lists of lines: [{ a, aEnd, b, bEnd }] (end not included).
function lineDiff(A, B) {
  let s = 0, ea = A.length, eb = B.length;
  while (s < ea && s < eb && A[s] === B[s]) s++;
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
  const n = ea - s, m = eb - s;
  if (!n && !m) return [];
  if (!n || !m || n * m > 6e6) return [{ a: s, aEnd: ea, b: s, bEnd: eb }];
  const W = m + 1, t = new Uint16Array((n + 1) * W);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * W + j] = A[s + i] === B[s + j] ? t[(i + 1) * W + j + 1] + 1 : Math.max(t[(i + 1) * W + j], t[i * W + j + 1]);
  const out = [];
  let i = 0, j = 0, cur = null;
  const open = () => { if (!cur) cur = { a: s + i, aEnd: s + i, b: s + j, bEnd: s + j }; };
  while (i < n || j < m) {
    if (i < n && j < m && A[s + i] === B[s + j]) { if (cur) { out.push(cur); cur = null; } i++; j++; }
    else if (j < m && (i >= n || t[i * W + j + 1] >= t[(i + 1) * W + j])) { open(); j++; cur.bEnd = s + j; }
    else { open(); i++; cur.aEnd = s + i; }
  }
  if (cur) out.push(cur);
  return out;
}
function diffCount(before, after) {
  let add = 0, del = 0;
  for (const h of lineDiff((before || '').split(/\r?\n/), (after || '').split(/\r?\n/))) { add += h.bEnd - h.b; del += h.aEnd - h.a; }
  return { add, del };
}

// ---------- inline review: the change is shown in the file itself ----------
// New lines are green, removed lines are shown in red above them, and each change can be kept or undone.
const review = { hunks: [], file: '', bar: null };
function reviewLeft() { return review.hunks.filter((h) => !h.done); }
function endReview(msg) {
  if (!review.hunks.length) return;
  const left = reviewLeft();
  if (left.length && editor) {
    editor.changeViewZones((acc) => { for (const h of left) if (h.zone) acc.removeZone(h.zone); });
    const model = editor.getModel();
    if (model) model.deltaDecorations(left.map((h) => h.deco), []);
  }
  review.hunks = []; review.file = '';
  if (review.bar) review.bar.hidden = true;
  if (msg) flash(msg);
}
function reviewBar() {
  if (review.bar) return review.bar;
  const bar = review.bar = el('div', '');
  bar.id = 'rvBar';
  const btn = (label, tip, fn) => { const b = el('button', '', label); b.title = tip; b.addEventListener('click', () => { fn(); editor.focus(); }); return b; };
  bar.append(el('span', 'rv-count'),
    btn('◀', 'Previous change (Alt+[)', () => reviewJump(-1)), btn('▶', 'Next change (Alt+])', () => reviewJump(1)),
    btn('Keep', 'Keep this change (Alt+Y)', () => reviewResolve(true)), btn('Undo', 'Undo this change (Alt+N)', () => reviewResolve(false)),
    btn('Keep all', 'Keep every change (Shift+Alt+Y)', () => reviewAll(true)), btn('Undo all', 'Undo every change (Shift+Alt+N)', () => reviewAll(false)));
  $('#editorWrap').append(bar);
  return bar;
}
function hunkRange(h) { const m = editor.getModel(); return m ? m.getDecorationRange(h.deco) : null; }
// The change the cursor is in, or the next one below it.
function reviewCurrent() {
  const left = reviewLeft();
  if (!left.length) return null;
  const line = editor.getPosition() ? editor.getPosition().lineNumber : 1;
  let best = null;
  for (const h of left) {
    const r = hunkRange(h);
    if (!r) continue;
    if (line >= r.startLineNumber - (h.n ? 0 : 1) && line <= r.endLineNumber) return h;
    if (r.startLineNumber >= line && (!best || r.startLineNumber < hunkRange(best).startLineNumber)) best = h;
  }
  return best || left[left.length - 1];
}
function reviewPaint() {
  const left = reviewLeft();
  if (!left.length) return endReview('All changes reviewed. Ctrl+S saves the file.');
  const bar = reviewBar();
  const cur = reviewCurrent();
  bar.hidden = false;
  bar.querySelector('.rv-count').textContent = `Change ${left.indexOf(cur) + 1} of ${left.length}`;
}
function reviewJump(dir) {
  const left = reviewLeft().map((h) => ({ h, r: hunkRange(h) })).filter((x) => x.r).sort((a, b) => a.r.startLineNumber - b.r.startLineNumber);
  if (!left.length) return;
  const line = editor.getPosition().lineNumber;
  let pick = dir > 0 ? left.find((x) => x.r.startLineNumber > line) : [...left].reverse().find((x) => x.r.endLineNumber < line);
  if (!pick) pick = dir > 0 ? left[0] : left[left.length - 1];
  editor.setPosition({ lineNumber: pick.r.startLineNumber, column: 1 });
  editor.revealLineInCenterIfOutsideViewport(pick.r.startLineNumber);
  reviewPaint();
}
function reviewResolve(keep, h = reviewCurrent(), quiet) {
  if (!h || h.done) return;
  const model = editor.getModel(), r = hunkRange(h);
  h.done = true;
  if (!keep && r) {
    const eol = model.getEOL(), R = monaco.Range;
    const s = r.startLineNumber, e = r.endLineNumber, last = model.getLineCount();
    let edit;
    if (h.n > 0) {
      if (h.old.length) edit = { range: new R(s, 1, e, model.getLineMaxColumn(e)), text: h.old.join(eol) };
      else if (e < last) edit = { range: new R(s, 1, e + 1, 1), text: '' };
      else if (s > 1) edit = { range: new R(s - 1, model.getLineMaxColumn(s - 1), e, model.getLineMaxColumn(e)), text: '' };
      else edit = { range: new R(s, 1, e, model.getLineMaxColumn(e)), text: '' };
    } else if (h.atEnd) edit = { range: new R(last, model.getLineMaxColumn(last), last, model.getLineMaxColumn(last)), text: eol + h.old.join(eol) };
    else edit = { range: new R(s, 1, s, 1), text: h.old.join(eol) + eol };
    editor.pushUndoStop();
    editor.executeEdits('nexus-review', [{ ...edit, forceMoveMarkers: false }]);
    editor.pushUndoStop();
  }
  editor.changeViewZones((acc) => { if (h.zone) acc.removeZone(h.zone); });
  model.deltaDecorations([h.deco], []);
  if (!quiet) reviewPaint();
}
function reviewAll(keep) {
  // Bottom to top, so undoing one change never moves the ones still to do.
  const left = reviewLeft().map((h) => ({ h, r: hunkRange(h) })).sort((a, b) => (b.r ? b.r.startLineNumber : 0) - (a.r ? a.r.startLineNumber : 0));
  for (const x of left) reviewResolve(keep, x.h, true);
  endReview(keep ? 'Changes kept. Ctrl+S saves the file.' : 'Changes undone.');
}
// Show `after` in the file (or what is already there, when after is null) as changes against `before`.
async function reviewChange(file, before, after) {
  await openFile(file);
  const tab = state.tabs.get(file);
  if (!tab) return false;
  endReview();
  if (typeof closeDiff === 'function') closeDiff();
  const model = tab.model;
  if (after != null && model.getValue() !== after) {
    editor.pushUndoStop();
    editor.executeEdits('nexus-review', [{ range: model.getFullModelRange(), text: after }]);
    editor.pushUndoStop();
  }
  const A = String(before).split(/\r?\n/), B = model.getValue().split(/\r?\n/);
  const hs = lineDiff(A, B);
  if (!hs.length) { flash('No differences to review.'); return false; }
  const lineH = editor.getOption(monaco.editor.EditorOption.lineHeight), fontSize = editor.getOption(monaco.editor.EditorOption.fontSize);
  const R = monaco.Range, count = model.getLineCount();
  const hunks = hs.map((h) => ({ old: A.slice(h.a, h.aEnd), n: h.bEnd - h.b, line: h.b + 1, atEnd: h.bEnd === h.b && h.b + 1 > count, done: false }));
  const decos = model.deltaDecorations([], hunks.map((h) => (h.n
    ? { range: new R(h.line, 1, h.line + h.n - 1, model.getLineMaxColumn(h.line + h.n - 1)), options: { isWholeLine: true, className: 'rv-add', linesDecorationsClassName: 'rv-add-bar', stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges, overviewRuler: { color: '#2ea043', position: monaco.editor.OverviewRulerLane.Left } } }
    : { range: new R(Math.min(h.line, count), 1, Math.min(h.line, count), 1), options: { linesDecorationsClassName: 'rv-del-bar', stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges, overviewRuler: { color: '#f85149', position: monaco.editor.OverviewRulerLane.Left } } })));
  editor.changeViewZones((acc) => {
    hunks.forEach((h, i) => {
      h.deco = decos[i];
      if (!h.old.length) return;
      const node = el('div', 'rv-del');
      node.style.cssText = `font-size:${fontSize}px;line-height:${lineH}px`;
      for (const l of h.old) node.append(el('div', '', l || ' '));
      h.zone = acc.addZone({ afterLineNumber: h.atEnd ? count : h.line - 1, heightInLines: h.old.length, domNode: node });
    });
  });
  review.hunks = hunks; review.file = file;
  editor.setPosition({ lineNumber: Math.min(hunks[0].line, count), column: 1 });
  editor.revealLineInCenterIfOutsideViewport(Math.min(hunks[0].line, count));
  reviewPaint();
  editor.focus();
  return true;
}
// "Apply" on a code block in the chat now lands in the file as reviewable changes instead of a side window.
applyCode = function (code) {
  const tab = state.tabs.get(state.active);
  if (!tab) return flash('Open a file first.', true);
  const model = tab.model, sel = editor.getSelection();
  const range = sel && !sel.isEmpty() ? sel : model.getFullModelRange();
  const before = model.getValue();
  const after = before.slice(0, model.getOffsetAt(range.getStartPosition())) + code + before.slice(model.getOffsetAt(range.getEndPosition()));
  return reviewChange(tab.file, before, after).then((ok) => { if (ok) flash('Review each change: Alt+Y keeps it, Alt+N undoes it.'); return ok; });
};

// ---------- Ctrl+K: change the selected code with a short instruction ----------
const inline = { box: null, range: null, busy: false };
function inlineClose() { if (inline.box) inline.box.hidden = true; inline.range = null; }
function inlinePrompt() {
  const tab = state.tabs.get(state.active);
  if (!tab || !editor.getModel()) return flash('Open a file first.', true);
  if (inline.busy) return;
  const model = editor.getModel();
  let sel = editor.getSelection();
  const endLine = sel.endColumn === 1 && sel.endLineNumber > sel.startLineNumber ? sel.endLineNumber - 1 : sel.endLineNumber;
  inline.range = new monaco.Range(sel.startLineNumber, 1, endLine, model.getLineMaxColumn(endLine));
  if (!inline.box) {
    const box = inline.box = el('div', '');
    box.id = 'ikBox';
    const input = el('input');
    input.spellcheck = false;
    const hint = el('span', 'ik-hint');
    box.append(input, hint);
    $('#editorWrap').append(box);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { inlineClose(); editor.focus(); }
      if (e.key === 'Enter' && input.value.trim()) { e.preventDefault(); inlineRun(input.value.trim()); }
    });
  }
  const input = inline.box.querySelector('input'), hint = inline.box.querySelector('.ik-hint');
  const lines = endLine - sel.startLineNumber + 1;
  input.value = ''; input.disabled = false;
  input.placeholder = `Change ${lines === 1 ? 'this line' : 'these ' + lines + ' lines'}: say what you want`;
  hint.textContent = 'Enter to run · Esc to cancel · local model';
  const at = editor.getScrolledVisiblePosition({ lineNumber: sel.startLineNumber, column: 1 });
  const info = editor.getLayoutInfo();
  const top = at ? at.top - 40 : 8;
  inline.box.style.top = (top < 4 ? (at ? at.top + at.height + 4 : 8) : top) + 'px';
  inline.box.style.left = (info.contentLeft + 8) + 'px';
  inline.box.hidden = false;
  input.focus();
}
async function inlineEdit(file, range, instruction) {
  const tab = state.tabs.get(file);
  const model = tab.model, before = model.getValue();
  const code = model.getValueInRange(range);
  const st = await refreshNexus();
  const local = $('#nexusModel').value;
  if (!st.ollama || !local) return { error: 'The local model is not running. Ctrl+K uses it; start Ollama or set a model server in Settings.' };
  const above = model.getValueInRange(new monaco.Range(Math.max(1, range.startLineNumber - 30), 1, range.startLineNumber, 1));
  const below = model.getValueInRange(new monaco.Range(range.endLineNumber, model.getLineMaxColumn(range.endLineNumber), Math.min(model.getLineCount(), range.endLineNumber + 15), model.getLineMaxColumn(Math.min(model.getLineCount(), range.endLineNumber + 15))));
  const r = await ide.agent.complete(local, [
    { role: 'system', content: 'You edit code inside an IDE. You are given one piece of code and an instruction. Reply with the full replacement for that piece only, in a single fenced code block. Keep the indentation. No explanation, nothing outside the block.' },
    { role: 'user', content: `Language: ${model.getLanguageId()}\nFile: ${rel(file)}\n\nCode just above (for context, do not repeat it):\n${FENCE}\n${above}\n${FENCE}\n\nCODE TO CHANGE:\n${FENCE}\n${code}\n${FENCE}\n\nCode just below (for context, do not repeat it):\n${FENCE}\n${below.replace(/^\r?\n/, '')}\n${FENCE}\n\nInstruction: ${instruction}` },
  ]);
  if (!r || r.error) return { error: (r && r.error) || 'The local model did not answer.' };
  if (r.usage) addUsage('ollama', r.usage.in, r.usage.out, r.usage.ms);
  const m = r.text.match(/```[^\n]*\n([\s\S]*?)```/);
  const fresh = (m ? m[1] : r.text).replace(/\s+$/, '');
  if (!fresh.trim()) return { error: 'The model sent back nothing to apply.' };
  if (model.isDisposed() || model.getValue() !== before) return { error: 'The file changed while the model was working; try again.' };
  const after = before.slice(0, model.getOffsetAt(range.getStartPosition())) + fresh + before.slice(model.getOffsetAt(range.getEndPosition()));
  if (after === before) return { error: 'The model made no change.' };
  await reviewChange(file, before, after);
  return { ok: true };
}
async function inlineRun(instruction) {
  const range = inline.range, file = state.active;
  const input = inline.box.querySelector('input'), hint = inline.box.querySelector('.ik-hint');
  inline.busy = true; input.disabled = true; hint.textContent = 'Working…';
  let r;
  try { r = await inlineEdit(file, range, instruction); } catch (e) { r = { error: e.message || String(e) }; }
  inline.busy = false;
  inlineClose();
  if (r.error) flash(r.error, true); else flash('Review each change: Alt+Y keeps it, Alt+N undoes it.');
  editor.focus();
}

// ---------- checkpoints and the multi-file review window ----------
// Every agent run records what each file looked like before it touched it. From here you can look at
// all of a run's changes together, step through one file's changes in the editor, or put files back.
state.checkpoints = [];
function noteCheckpoint(run, task) {
  if (!run.backups.length) return null;
  const files = new Map();
  for (const b of run.backups) if (!files.has(b.abs)) files.set(b.abs, b.before);
  const cp = { id: Date.now(), time: new Date(), task: String(task || '').replace(/\s+/g, ' ').slice(0, 80), folder: run.folder, files };
  state.checkpoints.unshift(cp);
  if (state.checkpoints.length > 20) state.checkpoints.pop();
  return cp;
}
async function restoreFile(abs, before) {
  if (before === null) {
    if (state.tabs.has(abs)) { const t = state.tabs.get(abs); t.saved = t.model.getAlternativeVersionId(); await closeTab(abs); }
    if (await ide.fs.exists(abs)) await ide.fs.trash(abs);
  } else await writeProjectFile(abs, before);
}
async function composerRows(cp) {
  const rows = [];
  for (const [abs, before] of cp.files) {
    let now = null;
    try { if (await ide.fs.exists(abs)) now = await readText(abs); } catch {}
    const c = diffCount(before || '', now || '');
    rows.push({ abs, before, now, add: c.add, del: c.del, state: before === null ? (now === null ? 'removed again' : 'new file') : now === null ? 'deleted' : now === before ? 'back to before' : 'changed' });
  }
  return rows;
}
async function openComposer(cp = state.checkpoints[0]) {
  if (!cp) return flash('No agent changes to review yet. Checkpoints appear after an agent run changes files.');
  let box = $('#composer');
  if (!box) {
    box = el('div', '');
    box.id = 'composer';
    box.addEventListener('mousedown', (e) => { if (e.target === box) box.hidden = true; });
    document.body.append(box);
  }
  const rows = await composerRows(cp);
  const card = el('div', 'cmp-box');
  const head = el('div', 'usage-head');
  const pick = el('select');
  for (const c of state.checkpoints) { const o = el('option', '', `${c.time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${c.task || 'agent run'} (${c.files.size} file${c.files.size === 1 ? '' : 's'})`); o.value = c.id; pick.append(o); }
  pick.value = cp.id;
  pick.addEventListener('change', () => openComposer(state.checkpoints.find((c) => String(c.id) === pick.value)));
  const close = el('button', '', '✕'); close.title = 'Close'; close.addEventListener('click', () => { box.hidden = true; });
  head.append(el('b', '', 'Review changes'), pick, el('span', 'spacer'), close);
  const totals = rows.reduce((t, r) => ({ add: t.add + r.add, del: t.del + r.del }), { add: 0, del: 0 });
  const sum = el('div', 'cmp-sum', `${rows.length} file${rows.length === 1 ? '' : 's'} · `);
  sum.append(el('span', 'add', '+' + totals.add), document.createTextNode(' '), el('span', 'del', '−' + totals.del));
  const list = el('div', 'cmp-list');
  for (const r of rows) {
    const row = el('div', 'cmp-row');
    const name = el('div', 'nm', ide.relative(cp.folder, r.abs));
    name.append(el('span', 'st', r.state));
    const nums = el('div', 'nums');
    nums.append(el('span', 'add', '+' + r.add), el('span', 'del', '−' + r.del));
    const acts = el('div', 'acts');
    const same = r.state === 'back to before' || r.state === 'removed again';
    if (r.now !== null && !same) {
      const rv = el('button', '', r.before === null ? 'Open' : 'Review in editor');
      rv.title = 'Shows each change in the file in green and red, to keep or undo one by one';
      rv.addEventListener('click', async () => { box.hidden = true; if (r.before === null) openFile(r.abs); else await reviewChange(r.abs, r.before, null); });
      acts.append(rv);
    }
    if (!same) {
      const undo = el('button', '', r.before === null ? 'Remove file' : 'Put back');
      undo.addEventListener('click', async () => { try { await restoreFile(r.abs, r.before); } catch (e) { flash(e.message, true); } state.files = null; renderTree(); refreshGit(); openComposer(cp); });
      acts.append(undo);
    }
    row.append(name, nums, acts);
    list.append(row);
  }
  const foot = el('div', 'cmp-foot');
  foot.append(el('span', '', 'Putting files back restores what was there before this agent run. Commands the agent ran (installs, builds) are not undone.'), el('span', 'spacer'));
  const all = el('button', 'ghost small', 'Put everything back');
  all.addEventListener('click', async () => {
    if ((await ide.confirm('Put every file back to how it was before this agent run?', `${rows.length} file${rows.length === 1 ? '' : 's'} will be restored.`, ['Put back', 'Cancel'])) !== 0) return;
    for (const r of rows) { try { await restoreFile(r.abs, r.before); } catch (e) { flash(e.message, true); } }
    state.files = null; renderTree(); refreshGit(); openComposer(cp);
  });
  foot.append(all);
  card.append(head, sum, list, foot);
  box.replaceChildren(card);
  box.hidden = false;
}

// ---------- checking a file the agent just wrote: problems go straight back to the model ----------
async function problemsIn(abs, text) {
  await monacoReady;
  const lang = langFor(abs);
  if (!/^(javascript|typescript|json|css|scss|less|html)$/.test(lang)) return '';
  const tab = state.tabs.get(abs);
  let model = tab && tab.model, temp = false;
  if (!model) { model = monaco.editor.createModel(text, lang, monaco.Uri.parse('inmemory://nexus-check/' + Date.now() + '/' + ide.basename(abs))); temp = true; }
  let errs = [];
  for (let i = 0; i < 12; i++) {
    await wait(250);
    errs = monaco.editor.getModelMarkers({ resource: model.uri }).filter((m) => m.severity === monaco.MarkerSeverity.Error);
    if (errs.length || i >= 5) break;
  }
  if (temp) model.dispose();
  if (!errs.length) return '';
  return errs.slice(0, 8).map((m) => `line ${m.startLineNumber}: ${m.message}`).join('\n');
}

// ---------- images in the chat ----------
state.images = [];
function imageStrip() {
  let strip = $('#askImages');
  if (!strip) { strip = el('div', ''); strip.id = 'askImages'; $('#askBar').prepend(strip); }
  strip.replaceChildren(...state.images.map((im, i) => {
    const chip = el('div', 'img-chip');
    const pic = el('img'); pic.src = im.url; pic.title = im.name;
    const x = el('button', '', '✕'); x.type = 'button'; x.title = 'Remove'; x.addEventListener('click', () => { state.images.splice(i, 1); imageStrip(); });
    chip.append(pic, x);
    return chip;
  }));
  strip.hidden = !state.images.length;
}
function addImageFile(file) {
  if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return false;
  if (file.size > 8e6) { flash('That image is over 8 MB; use a smaller one.', true); return true; }
  if (state.images.length >= 4) { flash('Up to 4 images per message.', true); return true; }
  const fr = new FileReader();
  fr.onload = () => { const url = String(fr.result); state.images.push({ name: file.name || 'pasted image', type: file.type, url, b64: url.slice(url.indexOf(',') + 1) }); imageStrip(); };
  fr.readAsDataURL(file);
  return true;
}
function takeImages() { const out = state.images; state.images = []; imageStrip(); return out; }
const VISION_HINT = /llava|vision|-vl|vl:|gemma3|minicpm|moondream|pixtral|bakllava|qwen2\.5vl|qwen3|llama4/i;
// Puts the images into the site's message box, the same way a paste would.
function imagePaster(images) {
  return `(async () => {
    const imgs = ${JSON.stringify(images.map((i) => ({ name: i.name.replace(/[^\w. -]/g, '') || 'image.png', type: i.type, b64: i.b64 })))};
    const box = document.querySelector('#prompt-textarea, div.ProseMirror[contenteditable="true"], div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea');
    if (!box) return 'no-input';
    box.focus();
    const data = new DataTransfer();
    for (const im of imgs) {
      const bin = atob(im.b64), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      data.items.add(new File([bytes], /\\.\\w+$/.test(im.name) ? im.name : im.name + '.' + im.type.split('/')[1], { type: im.type }));
    }
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 2500));
    return 'pasted';
  })()`;
}
async function sendImagesTo(key, images) {
  try { return (await SITES[key].run(imagePaster(images))) === 'pasted'; } catch { return false; }
}
$('#askInput').addEventListener('paste', (e) => {
  const files = [...(e.clipboardData ? e.clipboardData.files : [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  e.preventDefault();
  files.forEach(addImageFile);
});
$('#askBar').addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.items].some((i) => i.kind === 'file')) e.preventDefault(); });
$('#askBar').addEventListener('drop', (e) => {
  const files = [...(e.dataTransfer ? e.dataTransfer.files : [])];
  if (!files.some((f) => f.type.startsWith('image/'))) return;
  e.preventDefault();
  files.forEach(addImageFile);
});

// ---------- settings ----------
const SET = { data: {}, tab: 'ai' };
function applyEditorSettings() {
  const e = SET.data.editor || {};
  if (!editor) return;
  editor.updateOptions({ fontSize: e.fontSize || 14, wordWrap: e.wordWrap ? 'on' : 'off', minimap: { enabled: e.minimap !== false, renderCharacters: false }, lineNumbers: e.lineNumbers === false ? 'off' : 'on' });
}
async function saveSetting(patch) {
  SET.data = await ide.settings.set(patch);
  state.services = SET.data.services || [];
  return SET.data;
}
function setRow(title, desc, control) {
  const row = el('div', 'set-row');
  const left = el('div', 'set-text');
  left.append(el('div', 'set-title', title), el('div', 'set-desc', desc));
  const right = el('div', 'set-ctl');
  right.append(...[].concat(control));
  row.append(left, right);
  return row;
}
function setInput(value, placeholder, onSave, type) {
  const i = el('input');
  i.type = type || 'text'; i.value = value || ''; i.placeholder = placeholder || ''; i.spellcheck = false;
  i.addEventListener('change', () => onSave(i.value.trim(), i));
  return i;
}
function setCheck(on, onSave) {
  const i = el('input'); i.type = 'checkbox'; i.checked = !!on;
  i.addEventListener('change', () => onSave(i.checked));
  return i;
}
const SET_TABS = {
  ai: ['AI', async (pane) => {
    const d = SET.data;
    const result = el('div', 'set-note');
    const test = el('button', 'ghost small', 'Test connection');
    test.addEventListener('click', async () => {
      result.textContent = 'Checking…';
      const st = await refreshNexus();
      result.textContent = st.ollama ? `Connected. ${st.models.length} model${st.models.length === 1 ? '' : 's'}: ${st.models.slice(0, 6).join(', ') || 'none installed'}` : `No answer from ${d.server || 'http://127.0.0.1:11434'}. Check the address, that the server is running, and that its port is open to this PC.`;
    });
    // Accounts: the one place to connect Claude and ChatGPT. They run as agents on this PC.
    await refreshAcp();
    pane.append(el('h3', '', 'Accounts'));
    for (const key of Object.keys(SITES)) {
      const site = SITES[key], st = state.acp[key] || {};
      const product = key === 'claude' ? 'Claude Code' : 'Codex';
      const ctl = [];
      let desc;
      if (!st.ok && st.install) {
        desc = `The ${site.name} agent is not installed yet. Install downloads it (about 500 MB) with npm in the terminal.`;
        const ins = el('button', 'primary', 'Install'); ins.addEventListener('click', () => { toggleSettings(false); runInTerminal(st.install); flash('When the install finishes, open Settings again.'); });
        ctl.push(ins);
      } else if (!st.ok) desc = `The ${site.name} agent could not start: ${st.error || 'unknown reason'}.`;
      else if (st.signedIn) {
        desc = `Signed in${st.email ? ' as ' + st.email : ''}${st.plan ? ', on ' + st.plan : ''}. ${st.sub ? 'This is your paid subscription, not an API key: nothing is billed per token.' : ''} Connected through ${st.agent}${st.version ? ' ' + st.version : ''} (${product}'s own sign-in on this PC, which is why there was no login step). It can read and change files in the open project and asks first.`;
        const test = el('button', 'ghost small', 'Test');
        test.title = 'Sends one tiny real question and shows the answer';
        test.addEventListener('click', async () => {
          test.disabled = true; test.textContent = 'Asking…';
          const r = await ide.acp.test(key);
          test.disabled = false; test.textContent = 'Test';
          const out = row.querySelector('.set-desc');
          out.textContent = r.ok ? `Working: ${site.name} answered "${r.reply}" in ${(r.ms / 1000).toFixed(1)} s${r.usage && r.usage.outputTokens ? ' (real token counts reported)' : ''}.` : `Not working: ${r.error || 'no reply'}`;
          out.style.color = r.ok ? '#3fb950' : '#f85149';
        });
        ctl.push(test);
        const again = el('button', 'ghost small', 'Sign in again');
        again.addEventListener('click', async () => { again.disabled = true; await connectAgent(key); renderSettings(); });
        ctl.push(el('span', 'set-ok', 'Connected'), again);
      } else {
        desc = `Not connected. Connect opens the ${key === 'claude' ? 'Claude' : 'ChatGPT'} sign-in in your normal web browser (your ${key === 'claude' ? 'Claude' : 'ChatGPT'} subscription). You never type a password into this app, and you stay connected afterwards.`;
        const b = el('button', 'primary', 'Connect ' + site.name);
        b.addEventListener('click', async () => { b.disabled = true; b.textContent = 'Waiting for the sign-in…'; const ok = await connectAgent(key); if (ok) flash(`${site.name} is connected.`); if ($('#settings') && !$('#settings').hidden) renderSettings(); });
        ctl.push(b);
      }
      const row = setRow(site.name, desc, ctl);
      pane.append(row);
    }
    // GitHub: sign in here once; upload, download and clone then use that account.
    {
      const gh = await ide.github.status().catch(() => ({ git: false, accounts: [] }));
      const ctl = []; let desc;
      const signIn = (label, cls) => { const b = el('button', cls, label); b.addEventListener('click', async () => { b.disabled = true; b.textContent = 'Waiting for the sign-in in your browser…'; const d0 = b.closest('.set-row') && b.closest('.set-row').querySelector('.set-desc'); if (d0) d0.textContent = 'Finish the sign-in in your browser. The browser page may go blank at the end: that is normal. This window will tell you when it is done.'; const r = await ide.github.login(); if (r.ok) state.ghJust = Date.now(); flash(r.ok ? 'GitHub is connected as ' + r.accounts.join(', ') + '. You can close the browser tab.' : 'The GitHub sign-in did not finish' + (r.err ? ': ' + r.err.split('\n').pop() : '.'), !r.ok); if ($('#settings') && !$('#settings').hidden) renderSettings(); }); return b; };
      if (!gh.git) desc = 'Git is not installed on this PC. Install Git for Windows from git-scm.com, restart FlowIDE, then sign in here.';
      else if (gh.accounts.length) {
        desc = `Signed in as ${gh.accounts.join(', ')}. Upload, Download and Clone in the Git panel use this account. The sign-in is kept by Git on this PC; this app never sees your password.`;
        ctl.push(el('span', 'set-ok', 'Connected'));
        for (const acc of gh.accounts) { const out = el('button', 'ghost small', gh.accounts.length > 1 ? 'Sign out ' + acc : 'Sign out'); out.addEventListener('click', async () => { out.disabled = true; await ide.github.logout(acc); renderSettings(); }); ctl.push(out); }
        ctl.push(signIn('Add account', 'ghost small'));
      } else { desc = 'Not connected. Sign in opens GitHub in your normal web browser. You approve it there once, and Upload, Download and Clone work from then on. You never type a password into this app.'; ctl.push(signIn('Sign in to GitHub', 'primary')); }
      const ghRow = setRow('GitHub', desc, ctl);
      if (gh.accounts.length && state.ghJust && Date.now() - state.ghJust < 120000) { const ok = el('div', 'gh-done', '✓ GitHub is connected as ' + gh.accounts.join(', ') + '. The sign-in is finished: you can close the browser tab.'); const d1 = ghRow.querySelector('.set-desc'); if (d1) d1.before(ok); else ghRow.append(ok); }
      pane.append(ghRow);
    }
    pane.append(el('h3', '', 'Model server'),
      setRow('Server address', 'Where the local-model server runs. Leave empty for this PC. To use your own server or VPS, put its address here (a machine running Ollama, or a proxy in front of one).', setInput(d.server, 'http://127.0.0.1:11434', async (v, i) => {
        if (v && !/^https?:\/\/[^\s]+$/i.test(v)) { i.value = d.server || ''; return flash('The address must start with http:// or https://', true); }
        await saveSetting({ server: v.replace(/\/+$/, '') }); flash('Model server saved.'); test.click();
      })),
      setRow('Access key', 'Only if your server asks for one. Sent as a Bearer key with each request, stored encrypted on this PC, and never shown again.', setInput('', d.hasServerKey ? 'Saved. Type a new one to replace it' : 'Optional', async (v, i) => {
        await saveSetting({ serverKey: v }); await ide.settings.keySaved(); i.value = ''; i.placeholder = v ? 'Saved. Type a new one to replace it' : 'Optional'; flash(v ? 'Access key saved.' : 'Access key removed.');
      }, 'password')),
      setRow('Check it', 'Asks the server which models it has.', test), result);
    const st = state.folder ? await ide.index.status(state.folder).catch(() => null) : null;
    const get = el('button', 'ghost small', 'Get the search model');
    get.title = 'Runs "ollama pull nomic-embed-text" in the terminal (about 270 MB)';
    get.addEventListener('click', () => { toggleSettings(false); runInTerminal('ollama pull nomic-embed-text'); });
    pane.append(el('h3', '', 'Code search'),
      setRow('Search by meaning', st && st.embedModel ? `On, using ${st.embedModel}. ${st.vectors} of ${st.chunks} pieces of this project are ready${st.embedState === 'working' ? ' (still working in the background)' : ''}.` : 'Off: no embedding model is installed, so search uses keywords and exact names only. Getting the search model turns this on; everything stays on your machine or your server.', st && st.embedModel ? el('span', 'set-ok', 'On') : get),
      setRow('This project', st ? `${st.files} files indexed (${st.astFiles} split along functions and classes), ${st.symbols} names, ${st.commits} past commits. Files in .gitignore and .aiignore, and files that look like secrets, are left out.` : 'Open a project to see its index.', (() => { const b = el('button', 'ghost small', 'Edit .aiignore'); b.addEventListener('click', async () => { if (!state.folder) return flash('Open a project first.', true); const f = ide.join(state.folder, '.aiignore'); if (!(await ide.fs.exists(f))) await ide.fs.write(f, '# Files and folders the AI must never read or be sent. Same format as .gitignore.\n# Example:\n# private/\n# *.csv\n'); toggleSettings(false); openFile(f); }); return b; })()),
      el('h3', '', 'Autocomplete'),
      setRow('Tab autocomplete', 'Grey suggestions from the local model as you type. Tab accepts.', setCheck(state.fim && state.fim.on, () => toggleFim())));
  }],
  network: ['Network', (pane) => {
    const d = SET.data;
    const restart = el('button', 'ghost small', 'Restart the Chrome window');
    restart.addEventListener('click', async () => { await ide.chrome.quit(); flash('Chrome closed. It starts again, with the proxy, the next time you ask ChatGPT or Claude.'); });
    pane.append(el('h3', '', 'Network'),
      setRow('Proxy', 'Used by the Chrome window that talks to ChatGPT and Claude, by downloads the IDE makes, and by the preview window. Examples: socks5://localhost:10808 or http://proxy.example.com:8080. Leave empty to use the Windows setting.', setInput(d.proxy, 'socks5://localhost:10808', async (v, i) => {
        if (v && !/^(socks5h?|socks4|https?):\/\/[^\s]+$/i.test(v)) { i.value = d.proxy || ''; return flash('Use a form like socks5://host:port or http://host:port', true); }
        await saveSetting({ proxy: v.replace(/^socks5h:/i, 'socks5:') }); flash(v ? 'Proxy saved.' : 'Proxy cleared.');
      })),
      setRow('Apply to Chrome', 'The Chrome window picks the proxy up when it starts.', restart),
      el('div', 'set-note', 'Requests to your model server go straight to the address in AI settings and do not pass through this proxy.'));
  }],
  services: ['Servers & databases', (pane) => {
    const list = el('div', 'svc-list');
    const draw = () => {
      const items = SET.data.services || [];
      list.replaceChildren(...items.map((s, i) => {
        const row = el('div', 'svc-row');
        const upd = (k) => (v) => { items[i] = { ...items[i], [k]: v }; saveSetting({ services: items }); };
        const kind = el('select');
        for (const k of ['Server (SSH)', 'Database', 'API', 'Other']) { const o = el('option', '', k); o.value = k; kind.append(o); }
        kind.value = s.kind || 'Other';
        kind.addEventListener('change', () => { upd('kind')(kind.value); draw(); });
        const rm = el('button', '', '✕'); rm.title = 'Remove'; rm.addEventListener('click', async () => { items.splice(i, 1); await saveSetting({ services: items }); draw(); });
        row.append(setInput(s.name, 'Name, e.g. staging VPS', upd('name')), kind, setInput(s.address, kind.value === 'Server (SSH)' ? 'user@host' : kind.value === 'Database' ? 'postgres://host:5432/dbname' : 'https://…', upd('address')));
        if (kind.value === 'Server (SSH)') { const go = el('button', 'ghost small', 'Connect'); go.title = 'Opens a terminal and runs ssh'; go.addEventListener('click', () => { const a = (items[i].address || '').trim(); if (!/^[\w.-]+@[\w.-]+(:\d+)?$|^[\w.-]+$/.test(a)) return flash('Use the form user@host', true); toggleSettings(false); runInTerminal('ssh ' + a); }); row.append(go); }
        row.append(rm);
        return row;
      }));
    };
    const add = el('button', 'ghost small', '+ Add');
    add.addEventListener('click', async () => { await saveSetting({ services: [...(SET.data.services || []), { name: '', kind: 'Server (SSH)', address: '' }] }); draw(); });
    pane.append(el('h3', '', 'Your servers and databases'),
      el('div', 'set-note', 'List the machines and databases your projects use: a VPS, a hosted database, your own API. The AI is told their names and addresses so the code it writes points at the right place, and SSH servers get a Connect button. Leave passwords out: write the address without them and keep secrets in a .env file, which is never sent.'),
      list, add);
    draw();
  }],
  editor: ['Editor', (pane) => {
    const e = { fontSize: 14, wordWrap: false, minimap: true, lineNumbers: true, ...(SET.data.editor || {}) };
    const upd = (k) => async (v) => { e[k] = v; await saveSetting({ editor: e }); applyEditorSettings(); };
    const size = setInput(String(e.fontSize), '14', (v, i) => { const n = Math.max(9, Math.min(32, parseInt(v, 10) || 14)); i.value = n; upd('fontSize')(n); }, 'number');
    pane.append(el('h3', '', 'Editor'),
      setRow('Text size', 'In pixels, 9 to 32.', size),
      setRow('Wrap long lines', 'Long lines continue on the next row instead of scrolling sideways.', setCheck(e.wordWrap, upd('wordWrap'))),
      setRow('Minimap', 'The small overview of the file on the right edge.', setCheck(e.minimap, upd('minimap'))),
      setRow('Line numbers', '', setCheck(e.lineNumbers, upd('lineNumbers'))),
      el('h3', '', 'Keys'),
      el('div', 'set-note', 'Ctrl+K: change the selected code with an instruction.  Alt+Y / Alt+N: keep or undo the change under the cursor.  Shift+Alt+Y / Shift+Alt+N: keep or undo all.  Alt+] / Alt+[: next or previous change.  Ctrl+, opens this window.'));
  }],
  data: ['Saved data', async (pane) => {
    const dir = await ide.dataDir();
    const open = el('button', 'ghost small', 'Open folder'); open.addEventListener('click', () => ide.openDataDir());
    pane.append(el('h3', '', 'Saved on this PC'),
      setRow('Where', dir, open),
      el('div', 'set-note', 'Everything the IDE keeps is in that one folder on this PC, separate for each Windows user and each install: your settings, chats (up to 300 chats, 300 messages each), usage numbers, project list, the ChatGPT and Claude sign-ins (in their own Chrome profile), the voice and search indexes, and your access key (encrypted). Nothing is stored online by the IDE. Your code stays in your project folders. Agent checkpoints are the one thing that is not kept: they last until you close the IDE.'));
  }],
  agent: ['Agent', (pane) => {
    const b = el('button', 'ghost small', 'Open rules file'); b.addEventListener('click', () => { toggleSettings(false); openRules(); });
    const c = el('button', 'ghost small', 'Review changes'); c.addEventListener('click', () => { toggleSettings(false); openComposer(); });
    pane.append(el('h3', '', 'Agent'),
      setRow('Project rules', 'Standing instructions for this project. The IDE reads NEXUS.md, and also AGENTS.md, AGENT.md, CLAUDE.md, .cursorrules and .github/copilot-instructions.md when they exist, so rules your team already committed keep working.', b),
      setRow('Check files after each edit', 'When the agent saves a JavaScript, TypeScript, JSON, CSS or HTML file, errors the editor finds in it are sent straight back so it fixes them before moving on.', setCheck(SET.data.agentCheck !== false, (v) => saveSetting({ agentCheck: v }))),
      setRow('Checkpoints', `Every agent run records each file as it was before the run touched it. ${state.checkpoints.length ? state.checkpoints.length + ' run' + (state.checkpoints.length === 1 ? '' : 's') + ' can be reviewed or put back.' : 'None yet in this session.'} They last until the IDE closes.`, c));
  }],
};
async function renderSettings() {
  SET.data = await ide.settings.get();
  const box = $('#settings');
  const nav = box.querySelector('.set-nav'), pane = box.querySelector('.set-pane');
  nav.replaceChildren(...Object.entries(SET_TABS).map(([id, [name]]) => {
    const b = el('button', id === SET.tab ? 'on' : '', name);
    b.addEventListener('click', () => { SET.tab = id; renderSettings(); });
    return b;
  }));
  const fresh = el('div', 'set-pane');
  await SET_TABS[SET.tab][1](fresh);
  pane.replaceWith(fresh);
}
function toggleSettings(show, tab) {
  let box = $('#settings');
  if (!box) {
    box = el('div', ''); box.id = 'settings'; box.hidden = true;
    const card = el('div', 'set-box');
    const head = el('div', 'usage-head');
    const close = el('button', '', '✕'); close.title = 'Close (Esc)'; close.addEventListener('click', () => toggleSettings(false));
    head.append(el('b', '', 'Settings'), el('span', 'spacer'), close);
    const body = el('div', 'set-body');
    body.append(el('div', 'set-nav'), el('div', 'set-pane'));
    card.append(head, body);
    box.append(card);
    box.addEventListener('mousedown', (e) => { if (e.target === box) toggleSettings(false); });
    document.body.append(box);
  }
  if (show === undefined) show = box.hidden;
  if (tab) SET.tab = tab;
  box.hidden = !show;
  if (show) return renderSettings();
}
{
  const b = el('button', 'ghost', 'Settings');
  b.id = 'btnSettings'; b.title = 'Settings: model server, proxy, your servers and databases, editor (Ctrl+,)';
  b.addEventListener('click', () => toggleSettings());
  $('#btnUsage').before(b);
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); toggleSettings(); }
  if (e.key === 'Escape') {
    if ($('#settings') && !$('#settings').hidden) toggleSettings(false);
    if ($('#composer') && !$('#composer').hidden) $('#composer').hidden = true;
  }
});

Object.assign(COMMANDS, {
  settings: ['Settings', () => toggleSettings(true)],
  inlineEdit: ['Change Selected Code with an Instruction (Ctrl+K)', inlinePrompt],
  reviewChanges: ['Review Agent Changes / Checkpoints', () => openComposer()],
  keepAll: ['Review: Keep All Changes', () => reviewAll(true)],
  undoAll: ['Review: Undo All Changes', () => reviewAll(false)],
});

ide.settings.get().then((d) => { SET.data = d; state.services = d.services || []; monacoReady.then(applyEditorSettings); });
monacoReady.then(() => {
  const K = monaco.KeyMod, C = monaco.KeyCode;
  editor.addCommand(K.CtrlCmd | C.KeyK, inlinePrompt);
  editor.addCommand(K.Alt | C.KeyY, () => reviewResolve(true));
  editor.addCommand(K.Alt | C.KeyN, () => reviewResolve(false));
  editor.addCommand(K.Alt | K.Shift | C.KeyY, () => reviewAll(true));
  editor.addCommand(K.Alt | K.Shift | C.KeyN, () => reviewAll(false));
  editor.addCommand(K.Alt | C.BracketRight, () => reviewJump(1));
  editor.addCommand(K.Alt | C.BracketLeft, () => reviewJump(-1));
  editor.onDidChangeModel(() => { endReview(); inlineClose(); });
  editor.onDidChangeCursorPosition(() => { if (review.hunks.length) reviewPaint(); });
});

// ---------- GitHub: download, upload and clone, with a progress card ----------
// Sign-in is Git's own window (Git Credential Manager); this app never sees your GitHub password.
function gitToast(title, desc, sub) {
  let host = $('#toasts');
  if (!host) { host = el('div', ''); host.id = 'toasts'; document.body.append(host); }
  const card = el('div', 'toast');
  const bar = el('div', 'tbar'); bar.append(el('i'));
  const note = el('div', 'tsub', sub || '');
  card.append(el('div', 'ttitle', title));
  if (desc) card.append(el('div', 'tdesc', desc.length > 400 ? desc.slice(0, 400) + ' …' : desc));
  card.append(bar, note);
  host.append(card);
  return { card, done(ok, text) { card.classList.add(ok ? 'ok' : 'bad'); note.textContent = text; setTimeout(() => card.remove(), ok ? 6000 : 14000); card.addEventListener('click', () => card.remove()); } };
}
const gitWhy = (r) => {
  const e = (r.err || r.out || '').trim();
  if (/Authentication failed|could not read Username|terminal prompts disabled|Permission denied|403/i.test(e)) return 'You are not signed in to GitHub (or this account may not change this repository). Open Settings, go to Accounts, and press Sign in to GitHub. Then try again.';
  if (/rejected|fetch first|non-fast-forward/i.test(e)) return 'GitHub has newer changes. Press Download first, then upload again.';
  if (/Could not resolve host|unable to access|timed out/i.test(e)) return 'Could not reach GitHub. Check the internet connection (and the proxy in Settings, if you use one).';
  if (/Not possible to fast-forward|divergent/i.test(e)) return 'Your copy and GitHub both have new commits. Merge them in the terminal with "git pull".';
  return e.split('\n').filter(Boolean).pop() || 'It did not work.';
};
async function gitRemote(askIfMissing) {
  const rem = await ide.git(state.folder, 'remote');
  if (rem.ok) return rem.out.trim();
  if (!askIfMissing) return '';
  const url = ((await askText('This project is not linked to GitHub yet. Paste the address of your repository (https://github.com/you/project.git)', '')) || '').trim();
  if (!url) return '';
  const set = await ide.git(state.folder, 'setRemote', url);
  if (!set.ok) { flash(set.err, true); return ''; }
  return url;
}
const repoName = (url) => url.replace(/\.git$/, '').split(/github\.com[/:]/).pop();
async function gitPush() {
  if (!state.folder) return flash('Open a project first.', true);
  const url = await gitRemote(true);
  if (!url) return false;
  const last = await ide.git(state.folder, 'last');
  if (!last.ok) { flash('Nothing to upload yet: make a commit first.', true); return false; }
  const [hash, subject, body] = last.out.split('\x1f');
  const t = gitToast(subject || 'Uploading', (body || '').trim(), `Uploading ${hash} to ${repoName(url)}…`);
  const r = await ide.git(state.folder, 'push');
  t.done(r.ok, r.ok ? `Uploaded to ${repoName(url)}` : gitWhy(r));
  refreshGit();
  return r.ok;
}
async function gitPull() {
  if (!state.folder) return flash('Open a project first.', true);
  const url = await gitRemote(true);
  if (!url) return false;
  const t = gitToast('Downloading the latest changes', '', `From ${repoName(url)}…`);
  const r = await ide.git(state.folder, 'pull');
  let text = gitWhy(r);
  if (r.ok) {
    const last = await ide.git(state.folder, 'last');
    const [hash, subject] = last.ok ? last.out.split('\x1f') : [];
    text = /Already up to date/i.test(r.out) ? 'Already up to date.' : `Up to date. Newest commit: ${subject || hash || ''}`;
    for (const tab of state.tabs.values()) { if (!isDirty(tab)) { try { const f = await ide.fs.read(tab.file); if (!f.error && f.text !== tab.model.getValue()) { tab.model.setValue(f.text); tab.saved = tab.model.getAlternativeVersionId(); } } catch {} } }
    state.files = null; renderTree(); ide.index.drop();
  }
  t.done(r.ok, text);
  refreshGit();
  return r.ok;
}
async function gitClone() {
  const url = ((await askText('Paste the address of the repository to download (https://github.com/owner/project.git)', '')) || '').trim();
  if (!url) return;
  const t = gitToast('Downloading ' + repoName(url), '', 'Choose where to put it…');
  const r = await ide.gitClone(url);
  if (!r.ok && !r.err) return t.card.remove();
  t.done(r.ok, r.ok ? 'Downloaded. Opening it now.' : gitWhy(r));
  if (r.ok) setFolder(r.dest);
}
{
  const body = el('input'); body.id = 'gitBody'; body.placeholder = 'Description (optional)'; body.spellcheck = false;
  $('#gitMessage').after(body);
  const row = el('div', 'git-row');
  const both = el('button', 'ghost small', 'Commit & upload'); both.title = 'Commit everything, then upload it to GitHub';
  both.addEventListener('click', async () => { if (await commitAll()) gitPush(); });
  const up = el('button', 'ghost small', 'Upload'); up.title = 'Send your commits to GitHub (git push)'; up.addEventListener('click', gitPush);
  const down = el('button', 'ghost small', 'Download'); down.title = 'Get the newest changes from GitHub (git pull)'; down.addEventListener('click', gitPull);
  row.append(both, up, down);
  $('#gitCommitBox').append(row);
  const clone = el('button', '', '⇩'); clone.title = 'Download a repository from GitHub (clone)'; clone.addEventListener('click', gitClone);
  $('#gitRefresh').before(clone);
}
Object.assign(COMMANDS, {
  gitPush: ['GitHub: Upload Commits (push)', gitPush],
  gitPull: ['GitHub: Download Latest (pull)', gitPull],
  gitClone: ['GitHub: Download a Repository (clone)…', gitClone],
});

// ---------- Claude and ChatGPT as connected agents ----------
// Each runs as its own program on this PC and is spoken to directly, so no web page is involved.
state.acp = { claude: null, chatgpt: null };
state.acpRuns = new Map();
function agentReady(key) { if (state.noPersist && !state.acpTest) return false; /* test runs never spend your subscription unless they mean to */ const a = state.acp && state.acp[key]; return !!(a && a.ok && a.signedIn); }
async function refreshAcp() {
  for (const key of Object.keys(state.acp)) { try { state.acp[key] = await ide.acp.status(key); } catch { state.acp[key] = { ok: false }; } if (SITES[key]) SITES[key].ready = SITES[key].ready || agentReady(key); }
  renderModelBtn();
  loadAgentModels();
  return state.acp;
}
// The list of models inside each connected agent. Remembered between starts so the picker is full right away.
try { state.acpModels = JSON.parse(localStorage.getItem('flow.agentModels') || '{}') || {}; } catch { state.acpModels = {}; }
async function loadAgentModels() {
  for (const key of Object.keys(state.acp)) {
    if (!agentReady(key)) continue;
    try { const m = await ide.acp.models(key); if (m && m.list && m.list.length) { state.acpModels[key] = m; if (!state.noPersist) localStorage.setItem('flow.agentModels', JSON.stringify(state.acpModels)); renderModelBtn(); } } catch {}
  }
}
async function askAgent(key, text, imgs = [], agentMode) {
  const site = SITES[key], s = currentSession();
  const stream = 'a' + Date.now() + Math.random().toString(36).slice(2, 6);
  const run = { key, stream, node: nexusMsg('bot', '…', site.name), text: '', msgs: state.nexus.messages, tools: new Map(), backups: [], started: Date.now(), sent: text, folder: state.folder, paint: 0 };
  state.acpRuns.set(stream, run);
  $('#agentStop').hidden = false;
  const mode = $('#agentAuto').value === 'edits' ? 'edits' : 'ask';
  const ok = await ide.acp.prompt(stream, key, s ? s.id : 'chat', state.folder, text, imgs.map((i) => ({ b64: i.b64, type: i.type })), mode, agentModelId(key, s));
  return ok ? '' : `${site.name}: could not start`;
}
// ----- step and permission cards: say in plain words what is about to happen; the exact command is one click away -----
function plainAction(kind, title, cmd) {
  const t = String(title || '');
  const tool = /^([\w .-]+): (\w+)$/.exec(t);
  if (tool && !cmd) return /unreal/i.test(tool[1]) ? 'Use an Unreal Editor tool' : 'Use a tool from ' + tool[1];
  if (cmd || kind === 'execute') return 'Run a command on this PC';
  const names = { edit: 'Change a file', delete: 'Delete a file', move: 'Move or rename a file', read: 'Read a file', search: 'Search the project', fetch: 'Open a web address', think: 'Thinking it through' };
  if (names[kind]) return names[kind];
  return t.length > 110 ? t.slice(0, 110) + '…' : t;
}
// A quick description from the shape of the command, shown at once.
function guessCommand(cmd) {
  const c = String(cmd), parts = [];
  const host = (c.match(/https?:\/\/([^\s\/"']+)/) || [])[1];
  const local = host && /^(127\.0\.0\.1|localhost)(:|$)/.test(host);
  if (/\b(curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b/i.test(c)) parts.push(host ? (local ? 'Talks to a program running on this PC (' + host + ')' + (/:8000\/mcp/.test(c) ? ', which is the Unreal Editor\'s AI link' : '') : 'Sends a request over the internet to ' + host) : 'Sends a web request');
  if (/\b(rm|del|rmdir|Remove-Item|rd)\b/i.test(c)) parts.push('Deletes files or folders');
  if (/\b(npm|pnpm|yarn)\s+(i|install|add)\b|\bpip3?\s+install\b|\bwinget\s+install\b/i.test(c)) parts.push('Downloads and installs software packages');
  if (/\bgit\s+(push|pull|fetch|clone)\b/i.test(c)) parts.push('Exchanges code with GitHub or another Git server');
  else if (/\bgit\b/i.test(c)) parts.push('Runs a Git command in the project');
  if (/\b(Set-Content|Out-File|Add-Content|New-Item|mkdir|Copy-Item|Move-Item|cp|mv)\b|[^-]>\s*[\w.$"']/i.test(c)) parts.push('Creates or changes files');
  if (/\b(Stop-Process|taskkill|kill)\b/i.test(c)) parts.push('Stops a running program');
  if (/\b(Start-Process|start)\b/i.test(c)) parts.push('Starts a program');
  if (!parts.length && /\b(Get-\w+|ls|dir|cat|type|findstr|Select-String|grep|rg|where|which|echo|pwd|head|tail|Test-Path)\b/i.test(c)) parts.push('Looks up information (files, folders or running programs) without changing anything');
  if (!parts.length) parts.push('Runs: ' + (c.trim().split(/\s+/)[0] || 'a command').replace(/^[&"']+|["']+$/g, '').split(/[\\/]/).pop());
  return parts.join('. ') + '.';
}
const explainCache = new Map();
// A fuller one-sentence explanation from the local model (free, on this PC), when it is running.
async function explainCommand(cmd, into) {
  const st = state.nexus.status || {}, model = $('#nexusModel').value;
  if (state.noPersist || !st.ollama || !model || !st.models || !st.models.length) return;
  const key = cmd.slice(0, 4000);
  try {
    if (!explainCache.has(key)) explainCache.set(key, ide.agent.complete(model, [
      { role: 'system', content: 'You explain shell commands to someone who does not program. Reply with ONE or TWO short plain-English sentences saying what the command does and what it reads, changes, deletes, downloads or sends over the network. Say clearly if it changes or deletes anything, or if it only looks. No code, no quoting the command, no preamble, no advice.' },
      { role: 'user', content: key },
    ]).then((r) => (r && !r.error && r.text ? r.text.trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, ' ').slice(0, 420) : '')));
    const t = await explainCache.get(key);
    if (t && into.isConnected) into.textContent = t;
  } catch {}
}
function agentCard(run, text, detail, info = {}) {
  const cmd = info.cmd || (info.kind === 'execute' ? String(text || '') : '');
  const head = plainAction(info.kind, text, cmd);
  const m = nexusMsg('step', head, SITES[run.key].name);
  if (cmd) {
    const why = el('div', 'why', info.desc ? info.desc.replace(/\.?$/, '.') + ' ' + guessCommand(cmd) : guessCommand(cmd));
    m.append(why);
    if (!info.desc) explainCommand(cmd, why);
    const d = document.createElement('details'); d.className = 'raw';
    d.append(el('summary', '', 'Show the exact command'), el('div', 'cmd', cmd));
    m.append(d);
  } else {
    if (head !== text && text) m.append(el('div', 'why', String(text).length > 200 ? String(text).slice(0, 200) + '…' : String(text)));
    if (detail) m.append(el('div', 'cmd', detail));
  }
  return m;
}
ide.acp.onEvent((stream, part) => {
  const run = state.acpRuns.get(stream);
  if (!run) return;
  const site = SITES[run.key], log = $('#nexusLog');
  const here = run.msgs === state.nexus.messages;
  if (part.text) {
    run.text += part.text;
    if (!run.paint) run.paint = setTimeout(() => { run.paint = 0; const near = log.scrollHeight - log.scrollTop - log.clientHeight < 60; setMsg(run.node, run.text); if (near) log.scrollTop = log.scrollHeight; }, 66);
  }
  if (part.tool && here) {
    const t = part.tool;
    let card = run.tools.get(t.id);
    if (!card && t.title) { card = agentCard(run, t.title, (t.files || []).map((f) => (run.folder && f.startsWith(run.folder) ? ide.relative(run.folder, f) : f)).join(', '), { kind: t.kind, cmd: t.cmd, desc: t.desc }); run.tools.set(t.id, card); }
    if (card && t.update && (t.status === 'completed' || t.status === 'failed')) card.classList.add(t.status === 'failed' ? 'err' : 'ok');
    // The answer keeps streaming below the steps it took.
    if (run.text.trim()) { clearTimeout(run.paint); run.paint = 0; setMsg(run.node, run.text); run.done = (run.done || '') + run.text + '\n\n'; run.text = ''; run.node = nexusMsg('bot', '…', site.name); }
  }
  if (part.permission && here) {
    const p = part.permission;
    const card = agentCard(run, p.title, p.cmd ? '' : p.detail, { kind: p.kind, cmd: p.cmd, desc: p.desc });
    card.classList.add('ask');
    const acts = el('div', 'acts');
    const answer = (id, label) => { ide.acp.permission(p.id, id); acts.replaceChildren(el('span', '', label)); };
    for (const o of p.options) {
      const plain = { allow_once: 'Allow once', allow_always: 'Always allow this', reject_once: 'Don\'t allow', reject_always: 'Never allow this' }[o.kind];
      const b = el('button', /allow/.test(o.kind) ? 'yes' : '', plain || o.name); b.title = o.name;
      b.addEventListener('click', () => answer(o.id, o.name));
      acts.append(b);
    }
    card.append(acts);
    log.scrollTop = log.scrollHeight;
  } else if (part.permission) ide.acp.permission(part.permission.id, '');
  if (part.wrote) {
    const w = part.wrote;
    run.backups.push({ abs: w.path, before: w.before });
    const tab = state.tabs.get(w.path);
    if (tab && tab.model.getValue() !== w.after) { tab.model.pushEditOperations([], [{ range: tab.model.getFullModelRange(), text: w.after }], () => null); tab.saved = tab.model.getAlternativeVersionId(); tab.wasDirty = false; renderTabs(); }
    state.files = null; clearTimeout(run.treeT); run.treeT = setTimeout(() => { renderTree(); refreshGit(); ide.index.drop(); }, 400);
  }
  if (part.error) {
    clearTimeout(run.paint); run.paint = 0;
    run.node.className = 'msg err'; setMsg(run.node, part.error); run.failed = true;
    if (part.needLogin) { state.acp[run.key] = { ...(state.acp[run.key] || {}), signedIn: false }; const acts = el('div', 'acts'); const b = el('button', 'yes', 'Open Settings'); b.addEventListener('click', () => toggleSettings(true, 'ai')); acts.append(b); run.node.append(acts); }
  }
  if (part.done) {
    clearTimeout(run.paint); run.paint = 0;
    state.acpRuns.delete(stream);
    if (!state.acpRuns.size && !state.agent) $('#agentStop').hidden = true;
    const full = ((run.done || '') + run.text).trim();
    if (!run.failed) {
      if (run.text.trim()) setMsg(run.node, run.text); else if (full) run.node.remove(); else setMsg(run.node, part.stop === 'cancelled' ? 'Stopped.' : '(no reply)');
      if (full) run.msgs.push({ role: 'assistant', content: full, via: site.name });
      // Real token counts when the agent reports them, an estimate from text length otherwise.
      const u = part.usage;
      if (u && (u.inputTokens || u.outputTokens)) addUsage(run.key, (u.inputTokens || 0) + (u.cachedReadTokens || 0), u.outputTokens || 0, Date.now() - run.started);
      else addUsage(run.key, estTokens(run.sent), estTokens(full), Date.now() - run.started);
    }
    if (run.backups.length && here) {
      const cp = noteCheckpoint(run, run.sent.slice(0, 80));
      const card = agentCard(run, `${new Set(run.backups.map((b) => b.abs)).size} file(s) changed`);
      const acts = el('div', 'acts'); const b = el('button', 'yes', 'Review changes'); b.addEventListener('click', () => openComposer(cp)); acts.append(b); card.append(acts);
    }
    persistSessions();
  }
});
$('#agentStop').addEventListener('click', () => { for (const run of state.acpRuns.values()) ide.acp.cancel(run.key, run.stream); });
async function connectAgent(key) {
  const r = await ide.acp.login(key);
  if (!r.ok) { flash(r.error || 'Sign-in did not finish.', true); return false; }
  if (r.terminal) {
    toggleSettings(false);
    await runInTerminal(`$env:ELECTRON_RUN_AS_NODE=1; ${r.terminal}; Remove-Item Env:ELECTRON_RUN_AS_NODE`);
    flash('Finish the sign-in in the terminal (it opens your browser), then open Settings again.');
    return false;
  }
  await refreshAcp();
  return agentReady(key);
}
