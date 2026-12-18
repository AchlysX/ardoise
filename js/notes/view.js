/* Notes screen. Desktop: list (folders, pinned, search) beside the open note. Phone: the list, then the note.
   The editor keeps its own DOM while you type: main.js calls updateNotes() instead of re-rendering it. */
import { $, esc, LS } from '../util.js';
import { icon } from '../icons.js';
import { today, fmtShort, fmtLong, fmtNumeric, fmtTimeOfDay, diffDays } from '../dates.js';
import {
  liveNotes, getNote, addNote, patchNote, liveFolders, getFolder, addFolder, patchFolder, noteByTitle, freeTitle, patchTasks,
  getTask, addTask, patchRecord,
} from '../store.js';
import { mountEditor } from './editor.js';
import { foldKey, noteTags, wikiTargets, plain, splitBlocks, parseItem, joinBlocks } from './md.js';
import { ui } from '../ui/state.js';
import { toast } from '../ui/toast.js';
import { openSheet, setSheet, closeSheet } from '../ui/sheet.js';
import { openPicker, score } from '../ui/palette.js';
import { exportZip, importFiles, download, exportName } from './io.js';

const nav = (v) => window.dispatchEvent(new CustomEvent('ardoise:nav', { detail: v }));
const openTaskEv = (id) => window.dispatchEvent(new CustomEvent('ardoise:openTask', { detail: id }));
let fromLine = (t) => ({ title: t }); // set by main.js (the task capture parser)
export const setFromLine = (fn) => { fromLine = fn; };

const openFolders = new Set(LS.get('ardoise:openFolders', []));
const saveOpen = () => LS.set('ardoise:openFolders', [...openFolders]);
let editor = null; // { id, refresh, ... }

export const isNotesView = (v) => v === 'notes' || v.startsWith('note:');
const viewNoteId = (v) => (v.startsWith('note:') ? v.slice(5) : null);

/* ---------------------------------------------------------------- list */
const byEdited = (a, b) => String(b.edited_at || b.created_at || '').localeCompare(String(a.edited_at || a.created_at || ''));
function when(n) {
  const k = String(n.edited_at || n.created_at || '').slice(0, 10);
  if (!k) return '';
  const d = diffDays(k, today());
  return d === 0 ? fmtTimeOfDay(n.edited_at || n.created_at) : d < 7 ? fmtShort(k).split(' ')[0] : fmtNumeric(k);
}
function noteRow(n, active, lvl) {
  return '<button class="nn' + (n.id === active ? ' on' : '') + '" data-act="n-open" data-id="' + esc(n.id) + '" style="--lvl:' + (lvl || 0) + '"' + (n.id === active ? ' aria-current="page"' : '') + '>' +
    (n.pinned ? icon('pin', 'nn-pin') : '') + '<span class="nn-t">' + esc(n.title || 'Untitled') + '</span><span class="nn-d">' + esc(when(n)) + '</span></button>';
}
function folderTree(parent, lvl, notes, active) {
  let html = '';
  liveFolders().filter((f) => (f.parent_id || null) === parent).forEach((f) => {
    const open = openFolders.has(f.id) || (active && notes.some((n) => n.id === active && inFolder(n, f.id)));
    const count = notes.filter((n) => inFolder(n, f.id)).length;
    html += '<div class="nf" style="--lvl:' + lvl + '"><button class="nf-b' + (open ? ' open' : '') + '" data-act="n-folder" data-id="' + esc(f.id) + '" aria-expanded="' + open + '">' + icon('chevron-right', 'nf-chev') +
      '<span class="nf-n">' + esc(f.name) + '</span><span class="nn-d">' + (count || '') + '</span></button>' +
      '<button class="icon-b sm nf-m" data-act="n-folder-menu" data-id="' + esc(f.id) + '" aria-label="Folder options">' + icon('more') + '</button></div>';
    if (open) {
      html += folderTree(f.id, lvl + 1, notes, active);
      html += notes.filter((n) => (n.folder_id || null) === f.id).sort(byEdited).map((n) => noteRow(n, active, lvl + 1)).join('');
    }
  });
  return html;
}
function inFolder(n, fid) {
  for (let f = getFolder(n.folder_id), g = 0; f && g < 20; f = getFolder(f.parent_id), g++) if (f.id === fid) return true;
  return false;
}

function snippet(text, q) {
  const t = plain(text);
  const w = foldKey(q).split(/\s+/).filter(Boolean)[0];
  const i = w ? foldKey(t).indexOf(w) : -1;
  if (i < 0) return esc(t.slice(0, 90));
  const s = Math.max(0, i - 30);
  return (s ? '…' : '') + esc(t.slice(s, i)) + '<mark>' + esc(t.slice(i, i + w.length)) + '</mark>' + esc(t.slice(i + w.length, i + w.length + 60));
}

function listBody(active) {
  const notes = liveNotes();
  const q = (ui.noteSearch || '').trim();
  if (q) {
    let hits;
    if (/^#\S+$/.test(q)) {
      const tag = q.slice(1).toLowerCase();
      hits = notes.filter((n) => noteTags(n.body).some((g) => g === tag || g.startsWith(tag + '/'))).sort(byEdited);
    } else {
      hits = notes.map((n) => ({ n, s: score(n.title, q, foldKey) * 3 + score(plain(n.body), q, foldKey) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.n);
    }
    return '<p class="nl-count">' + hits.length + ' note' + (hits.length === 1 ? '' : 's') + '</p>' + hits.slice(0, 100).map((n) =>
      '<button class="nn hit' + (n.id === active ? ' on' : '') + '" data-act="n-open" data-id="' + esc(n.id) + '"><span class="nn-t">' + esc(n.title) + '</span><span class="nn-s">' + snippet(n.body, q.replace(/^#/, '')) + '</span></button>').join('') +
      (!hits.length && !q.startsWith('#') ? '<button class="nn" data-act="n-create" data-v="' + esc(q) + '">' + icon('plus') + '<span class="nn-t">Create “' + esc(q) + '”</span></button>' : '');
  }
  const regular = notes.filter((n) => !n.template);
  const pinned = regular.filter((n) => n.pinned).sort(byEdited);
  const loose = regular.filter((n) => !getFolder(n.folder_id)).sort(byEdited);
  const templates = notes.filter((n) => n.template).sort((a, b) => a.title.localeCompare(b.title));
  const tOpen = openFolders.has('templates') || templates.some((n) => n.id === active);
  return (pinned.length ? '<div class="nl-h">Pinned</div>' + pinned.map((n) => noteRow(n, active)).join('') + '<div class="nl-h">All notes</div>' : '') +
    folderTree(null, 0, regular, active) + loose.map((n) => noteRow(n, active)).join('') +
    (templates.length ? '<div class="nf"><button class="nf-b' + (tOpen ? ' open' : '') + '" data-act="n-folder" data-id="templates">' + icon('chevron-right', 'nf-chev') + '<span class="nf-n muted">Templates</span><span class="nn-d">' + templates.length + '</span></button></div>' +
      (tOpen ? templates.map((n) => noteRow(n, active, 1)).join('') : '') : '') +
    (!notes.length ? '<p class="empty small-empty">No notes yet.</p>' : '');
}

/* ---------------------------------------------------------------- pane */
function backlinks(n) {
  const k = foldKey(n.title);
  const from = liveNotes().filter((o) => o.id !== n.id && wikiTargets(o.body).has(k));
  if (!from.length) return '';
  return '<div class="nm-sec"><div class="nl-h">Linked from ' + from.length + ' note' + (from.length > 1 ? 's' : '') + '</div>' + from.sort(byEdited).map((o) => {
    const line = (o.body.split('\n').find((l) => l.includes('[[') && foldKey(l).includes('[[' + k)) || '').trim();
    return '<button class="bl" data-act="n-open" data-id="' + esc(o.id) + '"><b>' + esc(o.title) + '</b><span>' + esc(plain(line).slice(0, 140)) + '</span></button>';
  }).join('') + '</div>';
}
function metaHtml(n) {
  const tags = noteTags(n.body);
  const words = plain(n.body).split(/\s+/).filter(Boolean).length;
  return backlinks(n) +
    (tags.length ? '<div class="nm-sec nm-tags">' + tags.map((g) => '<button class="chip-b" data-act="n-tag" data-v="' + esc(g) + '">#' + esc(g) + '</button>').join('') + '</div>' : '') +
    '<p class="nm-foot">' + words + ' word' + (words === 1 ? '' : 's') + ' · edited ' + esc(fmtShort(String(n.edited_at || n.created_at).slice(0, 10))) + ' ' + esc(fmtTimeOfDay(n.edited_at || n.created_at)) +
    (n.daily ? ' · daily note for ' + esc(fmtLong(n.daily)) : '') + '</p>';
}
function folderOptions(sel) {
  const opts = [];
  const walk = (parent, depth) => liveFolders().filter((f) => (f.parent_id || null) === parent).forEach((f) => { opts.push([f.id, '\u2003'.repeat(depth) + f.name]); walk(f.id, depth + 1); });
  walk(null, 0);
  return '<option value="">No folder</option>' + opts.map(([id, l]) => '<option value="' + esc(id) + '"' + (id === sel ? ' selected' : '') + '>' + esc(l) + '</option>').join('');
}
function paneBar(n) {
  return '<div class="np-bar"><button class="np-back" data-act="nav" data-view="notes">' + icon('chevron-left') + '<span>Notes</span></button>' +
    '<div class="np-tools">' +
    (n.template ? '<span class="np-badge">Template</span>' : '<label class="np-folder">' + icon('area') + '<select data-change="noteFolder" aria-label="Folder">' + folderOptions(n.folder_id) + '</select></label>') +
    '<button class="icon-b' + (n.pinned ? ' on' : '') + '" data-act="n-pin" aria-pressed="' + !!n.pinned + '" aria-label="' + (n.pinned ? 'Unpin' : 'Pin') + '" title="' + (n.pinned ? 'Unpin' : 'Pin') + '">' + icon('pin') + '</button>' +
    '<button class="icon-b" data-act="n-more" aria-label="More">' + icon('more') + '</button></div></div>';
}

/* ---------------------------------------------------------------- view */
export function viewNotes(v) {
  const id = viewNoteId(v);
  const n = id && getNote(id);
  return '<div class="notes' + (n ? ' has-note' : '') + '">' +
    '<aside class="notes-list"><div class="nl-head"><h1>Notes</h1><div class="nl-tools">' +
    '<button class="icon-b" data-act="n-daily" aria-label="Today’s note" title="Today’s note">' + icon('today') + '</button>' +
    '<button class="icon-b" data-act="n-new" aria-label="New note" title="New note (Alt+N)">' + icon('pencil') + '</button>' +
    '<button class="icon-b" data-act="n-menu" aria-label="Notes options">' + icon('more') + '</button></div></div>' +
    '<label class="search">' + icon('search') + '<input id="noteSearch" type="search" placeholder="Search notes or #tag" value="' + esc(ui.noteSearch || '') + '" aria-label="Search notes"></label>' +
    '<nav class="nl-body" id="nlBody" aria-label="Notes">' + listBody(id) + '</nav></aside>' +
    '<section class="note-pane">' +
    (n
      ? '<div id="npBar">' + paneBar(n) + '</div><div id="noteEditor" data-note="' + esc(n.id) + '"></div><div id="noteMeta" class="note-meta">' + metaHtml(n) + '</div>'
      : '<div class="np-empty"><p class="empty">' + (id ? 'This note no longer exists.' : 'Pick a note, or start one.') + '</p><div class="row center">' +
        '<button class="btn" data-act="n-new">' + icon('pencil') + ' New note</button><button class="btn" data-act="n-daily">' + icon('today') + ' Today’s note</button></div>' +
        '<p class="hint center">Ctrl+O to jump to a note · Ctrl+P for all commands</p></div>') +
    '</section></div>';
}

/** After the view's HTML is in place: start the editor. */
export function mountNotes(v) {
  const id = viewNoteId(v);
  const host = $('#noteEditor');
  editor = null;
  if (!id || !host) return;
  editor = mountEditor(host, id, {
    openTitle: (t) => openTitle(t),
    openTask: (tid) => openTaskEv(tid),
    searchTag: (g) => { ui.noteSearch = '#' + g; updateNotes(v); const i = $('#noteSearch'); if (i) i.value = ui.noteSearch; },
    onRename: (a, b) => renameLinks(a, b),
    onTitle: () => { const b = $('#nlBody'); if (b) b.innerHTML = listBody(id); },
    onSaved: () => { const n = getNote(id), m = $('#noteMeta'); if (n && m) m.innerHTML = metaHtml(n); },
    fromLine: (t) => fromLine(t),
  });
  if (ui.focusNote === id) { ui.focusNote = null; editor.focusTitle(); }
  else if (ui.focusNoteEnd === id) { ui.focusNoteEnd = null; editor.focusEnd(); }
}

/** Is the open editor the one for this view? Then only the chrome is refreshed. */
export const notesMounted = (v) => !!(editor && viewNoteId(v) === editor.id && $('#noteEditor') && $('#noteEditor').dataset.note === editor.id);

export function updateNotes(v) {
  const id = viewNoteId(v);
  const b = $('#nlBody'); if (b) b.innerHTML = listBody(id);
  const n = id && getNote(id);
  if (!n) return;
  const bar = $('#npBar'); if (bar) bar.innerHTML = paneBar(n);
  const m = $('#noteMeta'); if (m) m.innerHTML = metaHtml(n);
  if (editor) editor.refresh();
}
export const flushEditor = () => { if (editor) editor.flush(); };

/* ---------------------------------------------------------------- actions */
export function openNote(id, opts) {
  if (opts && opts.focusTitle) ui.focusNote = id;
  if (opts && opts.focusEnd) ui.focusNoteEnd = id;
  nav('note:' + id);
}
export function openTitle(title) {
  const n = noteByTitle(title);
  if (n) { openNote(n.id); return; }
  const created = addNote({ title: title.trim(), body: '' });
  toast('Created “' + created.title + '”');
  openNote(created.id, { focusEnd: true });
}
function folderForNew() {
  const id = viewNoteId(ui.view);
  const cur = id && getNote(id);
  return cur && !cur.template ? cur.folder_id || null : null;
}
export function newNote(fields) {
  const n = addNote(Object.assign({ title: '', body: '', folder_id: folderForNew() }, fields || {}));
  openNote(n.id, { focusTitle: true });
  return n;
}
const fill = (s, title) => String(s || '').replace(/\{\{\s*date\s*\}\}/gi, fmtNumeric(today())).replace(/\{\{\s*time\s*\}\}/gi, fmtTimeOfDay(new Date().toISOString())).replace(/\{\{\s*title\s*\}\}/gi, title || '');

export function newFromTemplate() {
  const templates = liveNotes().filter((n) => n.template);
  if (!templates.length) { toast('No templates yet. Open a note, then More → Use as template.'); return; }
  openPicker({
    placeholder: 'New note from template…', icon: 'pencil',
    items: (q) => templates.filter((t) => !q || score(t.title, q, foldKey)).map((t) => ({ label: t.title, run: () => {
      const title = freeTitle(t.title.replace(/template/i, '').trim() || 'Untitled');
      newNote({ title, body: fill(t.body, title), images: (t.images || []).slice() });
    } })),
  });
}

export function openDaily() {
  const k = today();
  const hit = liveNotes().find((n) => n.daily === k && !n.template);
  if (hit) { openNote(hit.id, { focusEnd: true }); return; }
  let journal = liveFolders().find((f) => !f.parent_id && /^(journal|daily)$/i.test(f.name));
  if (!journal) journal = addFolder({ name: 'Journal' });
  const long = fmtLong(k);
  const title = freeTitle(long.charAt(0).toUpperCase() + long.slice(1));
  const tpl = liveNotes().find((n) => n.template && /daily|journal|quotidien/i.test(n.title));
  const n = addNote({ title, body: tpl ? fill(tpl.body, title) : '', folder_id: journal.id, daily: k });
  openFolders.add(journal.id); saveOpen();
  openNote(n.id, { focusEnd: true });
}

/** When a note is renamed, [[Old]] links in other notes follow. */
function renameLinks(oldTitle, newTitle) {
  if (!oldTitle || foldKey(oldTitle) === foldKey(newTitle)) return;
  const re = new RegExp('(!?\\[\\[)\\s*' + oldTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*((?:#[^\\]|]*)?(?:\\|[^\\]]*)?\\]\\])', 'gi');
  let count = 0;
  liveNotes().forEach((n) => {
    if (!re.test(n.body)) return;
    re.lastIndex = 0;
    patchNote(n.id, { body: n.body.replace(re, '$1' + newTitle + '$2') }, { quiet: true });
    count++;
  });
  if (count) toast('Updated links in ' + count + ' note' + (count > 1 ? 's' : ''));
}

function deleteNote(id) {
  const n = getNote(id);
  if (!n) return;
  patchNote(id, { deleted: true });
  nav('notes');
  toast('Note deleted', { label: 'Undo', fn: () => { patchNote(id, { deleted: false }); nav('note:' + id); } });
}

/** Unticked checkboxes in the note become tasks; each line then links to its task. */
function checkboxesToTasks(id) {
  flushEditor();
  const n = getNote(id);
  const blocks = splitBlocks(n.body);
  let made = 0;
  const out = blocks.map((raw) => {
    const it = parseItem(raw);
    if (!it || it.checked !== false || /\(ardoise:\/\/task\//.test(raw) || !it.text.trim()) return raw;
    const t = addTask(Object.assign(fromLine(it.text.split('\n')[0]), { source: 'note:' + id }), { batch: true });
    if (!t) return raw;
    made++;
    return it.prefix + '[' + t.title.replace(/[[\]]/g, '') + '](ardoise://task/' + t.id + ')';
  });
  if (!made) { toast('No unticked checkboxes to turn into tasks'); return; }
  patchTasks([]);
  patchNote(id, { body: joinBlocks(out) });
  if (editor && editor.id === id) { editor.refresh(); }
  toast(made + ' task' + (made > 1 ? 's' : '') + ' created');
}

function exportOne(id) {
  const n = getNote(id);
  download(new Blob([n.body + '\n'], { type: 'text/markdown' }), (n.title || 'note').replace(/[\\/:*?"<>|]+/g, '-') + '.md');
}
export async function exportAll() {
  flushEditor();
  toast('Preparing export…');
  try {
    const r = await exportZip();
    download(r.blob, exportName());
    toast('Exported ' + r.count + ' notes' + (r.missing ? ' (' + r.missing + ' images could not be fetched)' : ''));
  } catch (e) { toast('Export failed: ' + ((e && e.message) || e)); }
}
export function importPick() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.multiple = true; inp.accept = '.md,.markdown,.txt,.zip,text/markdown,application/zip';
  inp.onchange = async () => {
    if (!inp.files.length) return;
    toast('Importing…');
    try {
      const r = await importFiles(inp.files);
      toast('Imported ' + r.notes + ' note' + (r.notes === 1 ? '' : 's') + (r.images ? ' and ' + r.images + ' images' : ''));
      nav('notes');
    } catch (e) { toast('Import failed: ' + ((e && e.message) || e)); }
  };
  inp.click();
}

/* ---------------------------------------------------------------- sheets: note options, folder options */
let sheetMode = null;
function noteMoreHtml(n) {
  return '<div class="sheet-head"><h2>Note</h2><button class="icon-b" data-sheet-close aria-label="Close">' + icon('x') + '</button></div><div class="menu">' +
    '<button class="menu-i" data-act="nx-template">' + icon('copy') + '<span>' + (n.template ? 'Stop using as a template' : 'Use as a template') + '</span></button>' +
    '<button class="menu-i" data-act="nx-tasks">' + icon('check') + '<span>Turn unticked checkboxes into tasks</span></button>' +
    '<button class="menu-i" data-act="nx-export">' + icon('archive') + '<span>Download as .md</span></button>' +
    '<button class="menu-i danger-i" data-act="nx-delete">' + icon('trash') + '<span>Delete note</span></button></div>' +
    (n.template ? '<p class="hint">Templates can use {{date}}, {{time}} and {{title}}. A template whose name contains “Daily” is used for Today’s note.</p>' : '');
}
function folderHtml(f) {
  return '<div class="sheet-head"><h2>' + (f ? 'Folder' : 'New folder') + '</h2><button class="icon-b" data-sheet-close aria-label="Close">' + icon('x') + '</button></div>' +
    '<label class="field"><span class="label">Name</span><input id="fName" class="title-in" value="' + esc(f ? f.name : '') + '" maxlength="60" autocomplete="off" enterkeyhint="done"></label>' +
    '<label class="field"><span class="label">Inside</span><select id="fParent">' + folderOptions(f ? f.parent_id : sheetMode.parent).replace('No folder', 'Top level') + '</select></label>' +
    (f
      ? '<div class="sheet-foot split"><button class="btn danger" data-act="nx-fdelete">' + icon('trash') + ' Delete folder</button><button class="btn" data-act="nx-fnew-note">' + icon('pencil') + ' New note here</button></div><p class="hint">Deleting a folder keeps its notes; they move up one level.</p>'
      : '<div class="sheet-foot"><button class="btn primary big" data-act="nx-fadd">Create folder</button></div>');
}
function notesMenuHtml() {
  return '<div class="sheet-head"><h2>Notes</h2><button class="icon-b" data-sheet-close aria-label="Close">' + icon('x') + '</button></div><div class="menu">' +
    '<button class="menu-i" data-act="nx-newfolder">' + icon('area') + '<span>New folder</span></button>' +
    '<button class="menu-i" data-act="nx-fromtpl">' + icon('copy') + '<span>New note from template</span></button>' +
    '<button class="menu-i" data-act="nx-import">' + icon('inbox') + '<span>Import .md or .zip</span></button>' +
    '<button class="menu-i" data-act="nx-exportall">' + icon('archive') + '<span>Export all notes (.zip)</span></button></div>' +
    '<p class="hint">Exports are plain Markdown with an attachments folder, readable in Obsidian or any editor.</p>';
}
export function openFolderSheet(id, parent) {
  sheetMode = { kind: 'folder', id: id || null, parent: parent || null };
  openSheet(folderHtml(id ? getFolder(id) : null), () => { sheetMode = null; });
  if (!id) setTimeout(() => { const i = $('#fName'); if (i) i.focus(); }, 60);
}

/* ---------------------------------------------------------------- events (delegated from main.js) */
export function notesAct(act, el) {
  const id = viewNoteId(ui.view);
  switch (act) {
    case 'n-open': openNote(el.dataset.id); return true;
    case 'n-create': openTitle(el.dataset.v); return true;
    case 'n-new': newNote(); return true;
    case 'n-daily': openDaily(); return true;
    case 'n-folder': {
      const f = el.dataset.id;
      if (openFolders.has(f)) openFolders.delete(f); else openFolders.add(f);
      saveOpen(); updateNotes(ui.view); return true;
    }
    case 'n-folder-menu': openFolderSheet(el.dataset.id); return true;
    case 'n-menu': sheetMode = { kind: 'menu' }; openSheet(notesMenuHtml(), () => { sheetMode = null; }); return true;
    case 'n-pin': if (id) { const n = getNote(id); patchNote(id, { pinned: !n.pinned }); } return true;
    case 'n-more': if (id) { sheetMode = { kind: 'note', id }; openSheet(noteMoreHtml(getNote(id)), () => { sheetMode = null; }); } return true;
    case 'n-tag': ui.noteSearch = '#' + el.dataset.v; updateNotes(ui.view); { const i = $('#noteSearch'); if (i) i.value = ui.noteSearch; } return true;
  }
  return false;
}
export function notesChange(key, el) {
  if (key !== 'noteFolder') return false;
  const id = viewNoteId(ui.view);
  if (id) { patchNote(id, { folder_id: el.value || null }); if (el.value) { openFolders.add(el.value); saveOpen(); } }
  return true;
}
export function notesSearchInput(value) {
  ui.noteSearch = value;
  const b = $('#nlBody'); if (b) b.innerHTML = listBody(viewNoteId(ui.view));
}

export function bindNotesSheet() {
  const root = $('#sheetRoot');
  root.addEventListener('click', async (e) => {
    if (!sheetMode) return;
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const m = sheetMode;
    switch (el.dataset.act) {
      case 'nx-template': { const n = getNote(m.id); patchNote(m.id, { template: !n.template, pinned: false }); closeSheet(); toast(n.template ? 'Now a template' : 'No longer a template'); break; }
      case 'nx-tasks': closeSheet(); checkboxesToTasks(m.id); break;
      case 'nx-export': closeSheet(); exportOne(m.id); break;
      case 'nx-delete': closeSheet(); deleteNote(m.id); break;
      case 'nx-newfolder': closeSheet(); setTimeout(() => openFolderSheet(null, folderForNew()), 10); break;
      case 'nx-fromtpl': closeSheet(); newFromTemplate(); break;
      case 'nx-import': closeSheet(); importPick(); break;
      case 'nx-exportall': closeSheet(); exportAll(); break;
      case 'nx-fadd': {
        const name = $('#fName').value.trim();
        if (!name) { $('#fName').focus(); break; }
        const f = addFolder({ name, parent_id: $('#fParent').value || null });
        if (f.parent_id) openFolders.add(f.parent_id);
        openFolders.add(f.id); saveOpen();
        closeSheet(); updateNotes(ui.view);
        break;
      }
      case 'nx-fnew-note': { const fid = m.id; closeSheet(); openFolders.add(fid); saveOpen(); const n = addNote({ title: '', folder_id: fid }); openNote(n.id, { focusTitle: true }); break; }
      case 'nx-fdelete': {
        const f = getFolder(m.id);
        const up = f.parent_id || null;
        const notes = liveNotes().filter((n) => n.folder_id === f.id).map((n) => n.id);
        const subs = liveFolders().filter((x) => x.parent_id === f.id).map((x) => x.id);
        patchFolder(f.id, { deleted: true });
        notes.forEach((nid) => patchRecord('notes', nid, { folder_id: up }));
        subs.forEach((sid) => patchFolder(sid, { parent_id: up }));
        closeSheet();
        toast('Folder deleted', { label: 'Undo', fn: () => { patchFolder(f.id, { deleted: false }); notes.forEach((nid) => patchRecord('notes', nid, { folder_id: f.id })); subs.forEach((sid) => patchFolder(sid, { parent_id: f.id })); } });
        break;
      }
    }
  });
  root.addEventListener('change', (e) => {
    if (!sheetMode || sheetMode.kind !== 'folder' || !sheetMode.id) return;
    if (e.target.id === 'fName' && e.target.value.trim()) patchFolder(sheetMode.id, { name: e.target.value.trim() });
    if (e.target.id === 'fParent') {
      const p = e.target.value || null;
      if (p === sheetMode.id || (p && isInside(p, sheetMode.id))) { toast('A folder cannot go inside itself'); e.target.value = getFolder(sheetMode.id).parent_id || ''; return; }
      patchFolder(sheetMode.id, { parent_id: p });
    }
  });
  root.addEventListener('keydown', (e) => {
    if (sheetMode && sheetMode.kind === 'folder' && e.key === 'Enter' && e.target.id === 'fName') { e.preventDefault(); if (sheetMode.id) { e.target.blur(); closeSheet(); } else root.querySelector('[data-act="nx-fadd"]').click(); }
  });
}
function isInside(fid, ancestor) {
  for (let f = getFolder(fid), g = 0; f && g < 20; f = getFolder(f.parent_id), g++) if (f.parent_id === ancestor) return true;
  return false;
}

/* ---------------------------------------------------------------- quick switcher */
export function quickSwitcher() {
  openPicker({
    placeholder: 'Jump to a note, or type a new title…', icon: 'search', foot: '↑↓ to move · Enter to open · Esc to close',
    items: (q) => {
      const notes = liveNotes();
      const list = q.trim()
        ? notes.map((n) => ({ n, s: score(n.title, q, foldKey) * 2 + (score(plain(n.body).slice(0, 2000), q, foldKey) ? 1 : 0) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.n)
        : notes.slice().sort(byEdited);
      const items = list.slice(0, 30).map((n) => ({ label: n.title, hint: getFolder(n.folder_id) ? getFolder(n.folder_id).name : n.template ? 'Template' : '', icon: n.daily ? 'today' : 'pencil', run: () => openNote(n.id) }));
      if (q.trim() && !noteByTitle(q)) items.push({ label: 'Create “' + q.trim() + '”', icon: 'plus', run: () => openTitle(q.trim()) });
      return items;
    },
  });
}
