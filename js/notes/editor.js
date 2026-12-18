/* Note editor with live preview. The note is a list of Markdown blocks; every block is shown rendered except the
   one you are typing in, which shows its Markdown in a growing textarea. Enter splits, Backspace at the start
   merges, arrows move between blocks, "/" opens the block menu, "[[" suggests notes, the grip drags a block. */
import { esc, debounce } from '../util.js';
import { icon } from '../icons.js';
import { splitBlocks, joinBlocks, blockKind, renderBlock, renderMarkdown, parseItem, nextMarker, foldKey } from './md.js';
import { getNote, patchNote, noteByTitle, liveNotes, getTask, completeTask, reopenTask, addTask } from '../store.js';
import { addImages, cachedUrl, hydrateImages } from '../images.js';
import { startDrag } from '../ui/gestures.js';
import { toast } from '../ui/toast.js';
import { today, fmtNumeric } from '../dates.js';

let seq = 0;
const bid = () => 'b' + (++seq);

export const SLASH = [
  { k: 'text', label: 'Text', hint: 'Plain paragraph', raw: '' },
  { k: 'h1', label: 'Heading 1', hint: '#', raw: '# ' },
  { k: 'h2', label: 'Heading 2', hint: '##', raw: '## ' },
  { k: 'h3', label: 'Heading 3', hint: '###', raw: '### ' },
  { k: 'todo', label: 'Checkbox', hint: '- [ ]', raw: '- [ ] ' },
  { k: 'bullet', label: 'Bulleted list', hint: '-', raw: '- ' },
  { k: 'number', label: 'Numbered list', hint: '1.', raw: '1. ' },
  { k: 'quote', label: 'Quote', hint: '>', raw: '> ' },
  { k: 'callout', label: 'Callout', hint: '> [!info]', raw: '> [!info] \n> ', caret: 10 },
  { k: 'toggle', label: 'Toggle', hint: '> [!toggle]-', raw: '> [!toggle]- Title\n> ', caret: 14, sel: 5 },
  { k: 'code', label: 'Code', hint: '```', raw: '```\n\n```', caret: 4 },
  { k: 'table', label: 'Table', hint: '| |', raw: '| Column | Column |\n| --- | --- |\n|  |  |', caret: 2, sel: 6 },
  { k: 'divider', label: 'Divider', hint: '---', raw: '---', next: true },
  { k: 'link', label: 'Link to note', hint: '[[', raw: '[[' },
  { k: 'embed', label: 'Embed note', hint: '![[', raw: '![[' },
  { k: 'date', label: 'Today’s date', hint: fmtNumeric(today()), raw: () => fmtNumeric(today()) + ' ' },
];

/**
 * host: element to fill. opts: { openTitle(title), openTask(id), searchTag(tag), onRename(oldTitle, newTitle), fromLine(text) -> task fields }
 * Returns { id, refresh(), focusEnd(), destroy() }.
 */
export function mountEditor(host, noteId, opts) {
  const note = () => getNote(noteId);
  const n0 = note();
  if (!n0) { host.innerHTML = '<p class="empty">This note no longer exists.</p>'; return null; }

  let blocks = splitBlocks(n0.body).map((raw) => ({ id: bid(), raw }));
  let active = -1;   // index of the block being edited
  let ta = null;     // its textarea
  let pop = null;    // { kind: 'slash'|'wiki', items, i }
  let titleAtFocus = n0.title;
  let lastBody = n0.body;

  host.innerHTML =
    '<div class="ne">' +
    '<textarea class="ne-title" rows="1" placeholder="Title" aria-label="Note title" spellcheck="true">' + esc(n0.title) + '</textarea>' +
    '<div class="ne-blocks" role="document"></div>' +
    '<button type="button" class="ne-tail" aria-label="Write at the end of the note"></button>' +
    '<div class="ne-pop" hidden role="listbox"></div></div>';
  const root = host.querySelector('.ne');
  const list = root.querySelector('.ne-blocks');
  const titleEl = root.querySelector('.ne-title');
  const popEl = root.querySelector('.ne-pop');

  /* ------------------------------------------------------------ rendering */
  const ctx = {
    note: (t) => noteByTitle(t),
    task: (id) => getTask(id),
    image: (id) => { const n = note(); const im = n && (n.images || []).find((i) => i.id === id); return im ? Object.assign({ url: cachedUrl(im.id) }, im) : null; },
  };
  function fillEmbeds(el) {
    el.querySelectorAll('.embed-ref').forEach((sp) => {
      const target = noteByTitle(sp.dataset.embed);
      if (!target || target.id === noteId) { sp.outerHTML = '<span class="md-missing">' + esc(sp.dataset.embed) + '</span>'; return; }
      const imgCtx = Object.assign({}, ctx, { image: (id) => { const im = (target.images || []).find((i) => i.id === id); return im ? Object.assign({ url: cachedUrl(im.id) }, im) : null; } });
      const inner = renderMarkdown(target.body, imgCtx).replace(/<span class="embed-ref"[^>]*><\/span>/g, '');
      sp.outerHTML = '<div class="md-embed"><a class="wiki md-embed-t" data-wiki="' + esc(target.title) + '" href="#">' + esc(target.title) + '</a>' + inner + '</div>';
    });
  }
  const blockHtml = (b) => '<span class="blk-grip" data-grip aria-hidden="true">' + icon('grip') + '</span><div class="blk-c">' + renderBlock(b.raw, ctx) + '</div>';
  function paint(i) {
    const b = blocks[i];
    const el = list.querySelector('[data-id="' + b.id + '"]');
    if (!el) return;
    el.className = 'blk k-' + blockKind(b.raw);
    el.innerHTML = blockHtml(b);
    fillEmbeds(el); hydrateImages(el);
  }
  function paintAll() {
    if (!blocks.length) blocks = [{ id: bid(), raw: '' }];
    list.innerHTML = blocks.map((b) => '<div class="blk k-' + blockKind(b.raw) + '" data-id="' + b.id + '">' + blockHtml(b) + '</div>').join('');
    fillEmbeds(list); hydrateImages(list);
    root.classList.toggle('is-empty', blocks.length === 1 && !blocks[0].raw);
  }

  /* ------------------------------------------------------------ saving */
  const body = () => joinBlocks(blocks.map((b, i) => (i === active && ta ? ta.value : b.raw)).filter((r, i, a) => r.trim() || a.length === 1));
  const saveNow = () => {
    const n = note();
    if (!n) return;
    const md = body();
    if (md !== n.body) { lastBody = md; patchNote(noteId, { body: md }, { quiet: true }); opts.onSaved && opts.onSaved(); }
  };
  const save = debounce(saveNow, 400);

  /* ------------------------------------------------------------ editing one block */
  function autosize(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }

  function activate(i, caret) {
    if (i < 0 || i >= blocks.length) return;
    if (active === i && ta) { place(caret); return; }
    deactivate();
    active = i;
    const b = blocks[i];
    const el = list.querySelector('[data-id="' + b.id + '"]');
    el.classList.add('editing');
    const c = el.querySelector('.blk-c');
    c.innerHTML = '<textarea class="blk-ta" rows="1" spellcheck="true" aria-label="Note text"></textarea>';
    ta = c.firstChild;
    ta.value = b.raw;
    autosize(ta);
    ta.focus({ preventScroll: true });
    place(caret);
    const r = ta.getBoundingClientRect();
    if (r.bottom > innerHeight - 80 || r.top < 70) ta.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function place(caret) {
    if (!ta) return;
    const p = caret === 'start' ? 0 : caret === 'end' || caret == null ? ta.value.length : Math.min(caret, ta.value.length);
    ta.setSelectionRange(p, p);
  }
  /** Leave the block: keep its text (split again if it now holds several blocks), render it. */
  function deactivate() {
    if (active < 0) return;
    const i = active;
    const raw = ta ? ta.value : blocks[i].raw;
    active = -1; ta = null; closePop();
    const parts = blockKind(raw) === 'code' ? [raw] : splitBlocks(raw);
    if (!parts.length) {
      if (blocks.length > 1) { blocks.splice(i, 1); paintAll(); save(); return; }
      blocks[i].raw = '';
    } else if (parts.length === 1) blocks[i].raw = parts[0];
    else { blocks.splice(i, 1, ...parts.map((p) => ({ id: bid(), raw: p }))); paintAll(); save(); return; }
    paint(i);
    root.classList.toggle('is-empty', blocks.length === 1 && !blocks[0].raw);
    save();
  }
  function insertAfter(i, raw, caret) {
    if (ta && active === i) blocks[i].raw = ta.value;
    const nb = { id: bid(), raw };
    blocks.splice(i + 1, 0, nb);
    const el = document.createElement('div');
    el.className = 'blk k-' + blockKind(raw); el.dataset.id = nb.id; el.innerHTML = blockHtml(nb);
    const prevEl = list.querySelector('[data-id="' + blocks[i].id + '"]');
    prevEl.after(el);
    activate(i + 1, caret == null ? 'start' : caret);
    save();
  }

  /* ------------------------------------------------------------ popups: "/" menu and [[ suggestions */
  function closePop() { pop = null; popEl.hidden = true; popEl.innerHTML = ''; }
  function showPop(kind, items) {
    if (!items.length) { closePop(); return; }
    pop = { kind, items, i: Math.min(pop && pop.kind === kind ? pop.i : 0, items.length - 1) };
    popEl.innerHTML = items.map((it, j) => '<button type="button" class="ne-opt' + (j === pop.i ? ' on' : '') + '" data-j="' + j + '" role="option" aria-selected="' + (j === pop.i) + '">' +
      '<span>' + esc(it.label) + '</span>' + (it.hint ? '<span class="ne-opt-h">' + esc(it.hint) + '</span>' : '') + '</button>').join('');
    popEl.hidden = false;
    const r = ta.getBoundingClientRect(), hr = root.getBoundingClientRect();
    popEl.style.top = (r.bottom - hr.top + 4) + 'px';
    popEl.style.left = Math.max(0, Math.min(r.left - hr.left, hr.width - 260)) + 'px';
  }
  function updatePop() {
    if (!ta) return;
    const before = ta.value.slice(0, ta.selectionStart);
    const slash = /^\/([\p{L}\d ]*)$/u.exec(ta.value);
    if (slash && ta.selectionStart === ta.value.length) {
      const q = foldKey(slash[1]);
      showPop('slash', SLASH.filter((c) => !q || foldKey(c.label).includes(q) || c.k.startsWith(q)));
      return;
    }
    const wl = /\[\[([^\]\n]*)$/.exec(before);
    if (wl) {
      const q = foldKey(wl[1]);
      const notes = liveNotes().filter((n) => n.id !== noteId && !n.template && (!q || foldKey(n.title).includes(q)))
        .sort((a, b) => (foldKey(a.title).startsWith(q) ? 0 : 1) - (foldKey(b.title).startsWith(q) ? 0 : 1) || String(b.edited_at || '').localeCompare(String(a.edited_at || ''))).slice(0, 8)
        .map((n) => ({ label: n.title, title: n.title }));
      if (wl[1].trim() && !noteByTitle(wl[1])) notes.push({ label: 'Create “' + wl[1].trim() + '”', title: wl[1].trim(), hint: 'new note' });
      showPop('wiki', notes);
      return;
    }
    closePop();
  }
  function choose(j) {
    if (!pop || !ta) return;
    const it = pop.items[j];
    if (pop.kind === 'slash') {
      const raw = typeof it.raw === 'function' ? it.raw() : it.raw;
      closePop();
      ta.value = raw; autosize(ta);
      if (it.next) { insertAfter(active, '', 'start'); return; }
      const c = it.caret != null ? it.caret : raw.length;
      ta.setSelectionRange(c, c + (it.sel || 0));
      if (it.k === 'link' || it.k === 'embed') updatePop();
      save();
    } else {
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, pos).replace(/\[\[([^\]\n]*)$/, '[[' + it.title + ']]');
      const after = ta.value.slice(pos).replace(/^\]\]/, '');
      ta.value = before + after; autosize(ta);
      ta.setSelectionRange(before.length, before.length);
      closePop(); save();
    }
  }
  popEl.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the textarea
  popEl.addEventListener('click', (e) => { const b = e.target.closest('[data-j]'); if (b) choose(Number(b.dataset.j)); });

  /* ------------------------------------------------------------ keys */
  function wrap(mark) {
    const a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
    ta.value = v.slice(0, a) + mark + v.slice(a, b) + mark + v.slice(b);
    ta.setSelectionRange(a + mark.length, b + mark.length);
    save();
  }
  function toggleCheck(i) {
    const raw = i === active && ta ? ta.value : blocks[i].raw;
    const it = parseItem(raw);
    let next;
    if (it && it.checked !== null) next = raw.replace(/\[[ xX]\]/, it.checked ? '[ ]' : '[x]');
    else if (it) next = raw.slice(0, it.prefix.length) + '[ ] ' + raw.slice(it.prefix.length);
    else next = '- [ ] ' + raw;
    if (i === active && ta) { const p = ta.selectionStart + (next.length - raw.length); ta.value = next; ta.setSelectionRange(p, p); } else { blocks[i].raw = next; paint(i); }
    save();
  }

  list.addEventListener('keydown', (e) => {
    if (!ta || e.target !== ta || e.isComposing) return;
    const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
    const kind = blockKind(v);
    if (pop) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pop.i = (pop.i + (e.key === 'ArrowDown' ? 1 : -1) + pop.items.length) % pop.items.length; showPop(pop.kind, pop.items); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(pop.i); return; }
      if (e.key === 'Escape') { e.preventDefault(); closePop(); return; }
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); wrap('**'); return; }
    if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); wrap('*'); return; }
    if (mod && e.key === 'Enter') { e.preventDefault(); toggleCheck(active); return; }
    if (e.key === 'Escape') { e.preventDefault(); ta.blur(); return; }
    if (e.key === 'Tab' && kind === 'item') {
      e.preventDefault();
      if (e.shiftKey) { const n = v.replace(/^ {1,2}/, ''); const d = v.length - n.length; ta.value = n; ta.setSelectionRange(Math.max(0, a - d), Math.max(0, b - d)); }
      else { ta.value = '  ' + v; ta.setSelectionRange(a + 2, b + 2); }
      save(); return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      if (kind === 'code') {
        const lines = v.split('\n');
        const closed = lines.length > 1 && /^\s*(```|~~~)\s*$/.test(lines[lines.length - 1]);
        if (!closed && lines.length === 1 && a === v.length) { e.preventDefault(); ta.value = v + '\n\n' + v.trim().slice(0, 3); ta.setSelectionRange(v.length + 1, v.length + 1); autosize(ta); save(); return; }
        if (closed && a === v.length) { e.preventDefault(); insertAfter(active, ''); }
        return; // newline inside code
      }
      if (kind === 'quote' || kind === 'table') {
        const lineStart = v.lastIndexOf('\n', a - 1) + 1;
        const line = v.slice(lineStart, a);
        if (a === v.length && /^\s*>?\s*$/.test(line) && lineStart > 0) { e.preventDefault(); ta.value = v.slice(0, lineStart - 1); insertAfter(active, ''); return; }
        if (kind === 'quote') { e.preventDefault(); const ins = '\n> '; ta.value = v.slice(0, a) + ins + v.slice(b); ta.setSelectionRange(a + ins.length, a + ins.length); autosize(ta); save(); }
        return;
      }
      e.preventDefault();
      if (kind === 'item') {
        const it = parseItem(v);
        if (!it.text.trim()) { ta.value = ''; ta.setSelectionRange(0, 0); save(); return; } // empty item ends the list
        const rest = v.slice(b);
        ta.value = v.slice(0, a);
        insertAfter(active, nextMarker(v) + rest, nextMarker(v).length);
        return;
      }
      const rest = v.slice(b);
      ta.value = v.slice(0, a);
      insertAfter(active, rest, 'start');
      return;
    }
    if (e.key === 'Backspace' && a === b) {
      const it = kind === 'item' ? parseItem(v) : null;
      const head = kind === 'heading' ? /^#{1,6}\s+/.exec(v) : null;
      if (it && a === it.prefix.length && a > 0) { e.preventDefault(); ta.value = v.slice(it.prefix.length); ta.setSelectionRange(0, 0); save(); return; }
      if (head && a === head[0].length) { e.preventDefault(); ta.value = v.slice(head[0].length); ta.setSelectionRange(0, 0); save(); return; }
      if (a === 0 && active > 0) {
        e.preventDefault();
        const i = active, prev = blocks[i - 1];
        const pk = blockKind(prev.raw);
        if (pk === 'hr' || pk === 'code' || pk === 'table') {
          if (!v) { ta.value = ''; deactivate(); activate(Math.max(0, i - 1), 'end'); } else activate(i - 1, 'end');
          return;
        }
        const join = prev.raw.length;
        prev.raw = prev.raw + (it ? it.text : v);
        blocks.splice(i, 1);
        list.querySelector('[data-id="' + blocks[i - 1].id + '"]').nextElementSibling.remove();
        active = -1; ta = null;
        activate(i - 1, join);
        save();
        return;
      }
    }
    if (e.key === 'Delete' && a === b && a === v.length && active < blocks.length - 1) {
      const next = blocks[active + 1];
      if (['hr', 'code', 'table'].includes(blockKind(next.raw))) return;
      e.preventDefault();
      const nextText = blockKind(next.raw) === 'item' ? parseItem(next.raw).text : next.raw;
      ta.value = v + nextText;
      ta.setSelectionRange(a, a);
      list.querySelector('[data-id="' + next.id + '"]').remove();
      blocks.splice(active + 1, 1);
      autosize(ta); save();
      return;
    }
    if (e.key === 'ArrowUp' && a === b && !v.slice(0, a).includes('\n') && active > 0) { e.preventDefault(); activate(active - 1, 'end'); return; }
    if (e.key === 'ArrowDown' && a === b && !v.slice(a).includes('\n') && active < blocks.length - 1) { e.preventDefault(); activate(active + 1, 'start'); return; }
  });

  list.addEventListener('input', (e) => {
    if (e.target !== ta) return;
    autosize(ta);
    updatePop();
    save();
  });
  list.addEventListener('focusout', (e) => {
    if (e.target !== ta) return;
    // Leave the block unless focus moved into our own popup
    setTimeout(() => { if (ta && document.activeElement !== ta) { deactivate(); saveNow(); } }, 0);
  });

  list.addEventListener('paste', async (e) => {
    if (e.target !== ta || !e.clipboardData) return;
    const files = Array.from(e.clipboardData.files || []).filter((f) => /^image\//.test(f.type));
    if (!files.length) return;
    e.preventDefault();
    const pos = ta.selectionStart, i = active;
    try {
      const recs = await addImages(noteId, files, 'notes');
      const md = recs.map((r) => '![](img:' + r.id + ')').join('\n');
      if (ta && active === i) {
        const v = ta.value;
        ta.value = v.slice(0, pos) + md + v.slice(pos);
        ta.setSelectionRange(pos + md.length, pos + md.length); autosize(ta);
      } else { blocks[i].raw += md; paint(i); }
      save();
    } catch (err) { toast((err && err.message) || 'Could not add the image'); }
  });

  /* ------------------------------------------------------------ clicks on rendered blocks */
  list.addEventListener('click', (e) => {
    const el = e.target.closest('.blk');
    if (!el || el.classList.contains('editing')) return;
    const i = blocks.findIndex((b) => b.id === el.dataset.id);
    if (i < 0) return;
    const wiki = e.target.closest('a.wiki');
    if (wiki) { e.preventDefault(); opts.openTitle(wiki.dataset.wiki); return; }
    const tag = e.target.closest('a.tag');
    if (tag) { e.preventDefault(); opts.searchTag(tag.dataset.tag); return; }
    const tref = e.target.closest('a.task-ref');
    if (tref) { e.preventDefault(); opts.openTask(tref.dataset.task); return; }
    if (e.target.closest('a[href]') || e.target.closest('summary')) return;
    const md = e.target.closest('[data-md]');
    if (md && md.dataset.md === 'check') {
      const raw = blocks[i].raw;
      const link = /\(ardoise:\/\/task\/([^)\s]+)\)/.exec(raw);
      const t = link && getTask(link[1]);
      if (t) { if (t.completed_at) reopenTask(t.id); else completeTask(t.id); blocks[i].raw = raw.replace(/\[[ xX]\]/, t.completed_at ? '[x]' : '[ ]'); }
      else toggleCheck(i);
      paint(i); save();
      return;
    }
    if (md && md.dataset.md === 'promote') {
      const it = parseItem(blocks[i].raw);
      const f = opts.fromLine(it.text.split('\n')[0]);
      const t = addTask(Object.assign(f, { source: 'note:' + noteId }));
      if (!t) return;
      blocks[i].raw = it.prefix.replace(/\[[ xX]\]/, '[ ]') + '[' + t.title.replace(/[[\]]/g, '') + '](ardoise://task/' + t.id + ')';
      paint(i); saveNow();
      toast('Task created' + (t.due ? ' for ' + fmtNumeric(t.due) : ''), { label: 'Open', fn: () => opts.openTask(t.id) });
      return;
    }
    if (e.target.closest('[data-grip]')) return;
    activate(i, 'end');
  });

  root.querySelector('.ne-tail').addEventListener('click', () => {
    const last = blocks[blocks.length - 1];
    if (last && !last.raw.trim()) activate(blocks.length - 1, 'end');
    else { blocks.push({ id: bid(), raw: '' }); const el = document.createElement('div'); el.className = 'blk k-para'; el.dataset.id = blocks[blocks.length - 1].id; el.innerHTML = blockHtml(blocks[blocks.length - 1]); list.appendChild(el); activate(blocks.length - 1, 'start'); }
  });

  // Drag a block by its grip
  list.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('[data-grip]');
    if (!grip) return;
    e.preventDefault();
    deactivate();
    const el = grip.closest('.blk');
    startDrag(e, el, '.blk', (ids) => {
      const byId = new Map(blocks.map((b) => [b.id, b]));
      blocks = ids.map((id) => byId.get(id)).filter(Boolean);
      paintAll(); saveNow();
    });
  });

  /* ------------------------------------------------------------ title */
  titleEl.addEventListener('input', () => { autosize(titleEl); saveTitle(); });
  const saveTitle = debounce(() => { const t = titleEl.value.replace(/\s*\n\s*/g, ' ').trim(); if (t) patchNote(noteId, { title: t }, { quiet: true }); opts.onTitle && opts.onTitle(t); }, 300);
  titleEl.addEventListener('focus', () => { titleAtFocus = note() ? note().title : titleEl.value; });
  titleEl.addEventListener('blur', () => {
    const t = titleEl.value.replace(/\s*\n\s*/g, ' ').trim();
    if (!t) { titleEl.value = titleAtFocus; return; }
    patchNote(noteId, { title: t }, { quiet: true });
    if (t !== titleAtFocus && opts.onRename) opts.onRename(titleAtFocus, t);
  });
  titleEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (!blocks.length) blocks.push({ id: bid(), raw: '' }); activate(0, 'start'); }
  });

  paintAll();
  requestAnimationFrame(() => autosize(titleEl));

  return {
    id: noteId,
    editing: () => !!ta || document.activeElement === titleEl,
    /** The note changed elsewhere (sync, rename): redraw unless you are typing in it. */
    refresh() {
      const n = note();
      if (!n) return;
      if (document.activeElement !== titleEl && titleEl.value !== n.title) { titleEl.value = n.title; autosize(titleEl); }
      if (ta) {
        // Typing here while a change arrives: take the other blocks from it, keep the block being typed.
        if (n.body === lastBody) return;
        const base = splitBlocks(lastBody), rem = splitBlocks(n.body);
        if (base.length === blocks.length && rem.length === base.length) {
          rem.forEach((raw, i) => { if (i !== active && raw !== blocks[i].raw) { blocks[i].raw = raw; paint(i); } });
          lastBody = n.body;
          save();
        }
        return;
      }
      if (n.body !== lastBody) { lastBody = n.body; blocks = splitBlocks(n.body).map((raw) => ({ id: bid(), raw })); paintAll(); }
      else { fillEmbeds(list); }
    },
    repaint() { if (!ta) paintAll(); },
    focusEnd() { const i = blocks.length - 1; if (i >= 0) activate(i, 'end'); },
    focusTitle() { titleEl.focus(); titleEl.select(); },
    flush() { deactivate(); saveNow(); },
  };
}
