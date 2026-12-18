/* Markdown for notes. The note body is plain Markdown; the editor works on "blocks" (a heading, a paragraph,
   one list item, a quote/callout, a code fence, a table, a rule). Pure: no DOM, no store.
   Supported: # headings, **bold** *italic* ~~strike~~ ==highlight== `code`, [links](url), bare URLs,
   [[wiki links]] / [[Note|alias]], ![[embed]], ![alt](img:<id>), - lists, 1. lists, - [ ] checkboxes,
   > quotes, > [!info] callouts, > [!toggle]- foldable callouts, ``` code ```, | tables |, ---, #tags. */

export const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const foldKey = (s) => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const RE_LIST = /^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX]\]\s+)?/;
const RE_HEAD = /^(#{1,6})\s+/;
const RE_HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const RE_FENCE = /^\s*(```|~~~)/;

/* ---------------------------------------------------------------- blocks */
export function blockKind(raw) {
  const first = raw.split('\n')[0];
  if (RE_FENCE.test(first)) return 'code';
  if (RE_HEAD.test(first)) return 'heading';
  if (RE_HR.test(first) && !raw.includes('\n')) return 'hr';
  if (RE_LIST.test(first)) return 'item';
  if (/^\s*>/.test(first)) return 'quote';
  if (/^\s*\|/.test(first)) return 'table';
  return 'para';
}

/** Markdown text -> array of raw block strings. */
export function splitBlocks(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let cur = null; // { kind, lines }
  const flush = () => { if (cur) out.push(cur.lines.join('\n')); cur = null; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (cur && cur.kind === 'code') {
      cur.lines.push(l);
      if (RE_FENCE.test(l) && l.trim().startsWith(cur.fence)) flush();
      continue;
    }
    if (!l.trim()) { flush(); continue; }
    if (RE_FENCE.test(l)) { flush(); cur = { kind: 'code', lines: [l], fence: l.trim().slice(0, 3) }; continue; }
    if (RE_HEAD.test(l) || RE_HR.test(l)) { flush(); out.push(l); continue; }
    if (RE_LIST.test(l)) { flush(); cur = { kind: 'item', lines: [l] }; continue; }
    if (/^\s*>/.test(l)) { if (!cur || cur.kind !== 'quote') { flush(); cur = { kind: 'quote', lines: [] }; } cur.lines.push(l); continue; }
    if (/^\s*\|/.test(l)) { if (!cur || cur.kind !== 'table') { flush(); cur = { kind: 'table', lines: [] }; } cur.lines.push(l); continue; }
    // continuation of a list item (indented) or of a paragraph
    if (cur && cur.kind === 'item' && /^\s{2,}\S/.test(l)) { cur.lines.push(l); continue; }
    if (cur && cur.kind === 'para') { cur.lines.push(l); continue; }
    flush(); cur = { kind: 'para', lines: [l] };
  }
  flush();
  return out;
}

/** Array of raw blocks -> Markdown. List items stay together on consecutive lines. */
export function joinBlocks(blocks) {
  let s = '';
  blocks.forEach((b, i) => {
    if (i) s += blockKind(blocks[i - 1]) === 'item' && blockKind(b) === 'item' ? '\n' : '\n\n';
    s += b;
  });
  return s;
}

/* ---------------------------------------------------------------- list items */
/** { indent, marker, checked (null|bool), text, prefix } for a list item block. */
export function parseItem(raw) {
  const m = RE_LIST.exec(raw);
  if (!m) return null;
  return { indent: m[1].length, marker: m[2], checked: m[4] ? /x/i.test(m[4]) : null, prefix: m[0], text: raw.slice(m[0].length) };
}
/** The marker the next item should start with ("- ", "- [ ] ", "3. "). */
export function nextMarker(raw) {
  const it = parseItem(raw);
  if (!it) return '';
  const num = /^(\d+)([.)])$/.exec(it.marker);
  return ' '.repeat(it.indent) + (num ? (parseInt(num[1], 10) + 1) + num[2] : it.marker) + ' ' + (it.checked !== null ? '[ ] ' : '');
}

/* ---------------------------------------------------------------- inline */
const SAFE_URL = /^(https?:|mailto:|tel:|ardoise:)/i;

/**
 * ctx: { note(title) -> note|null, image(id) -> { id, path }|null, task(id) -> task|null }
 */
export function inline(text, ctx = {}) {
  const slots = [];
  const keep = (html) => '\u0000' + (slots.push(html) - 1) + '\u0000';
  let s = String(text || '');
  // code spans first: nothing inside them is formatted
  s = s.replace(/`([^`\n]+)`/g, (m, c) => keep('<code>' + escHtml(c) + '</code>'));
  // embeds and images
  s = s.replace(/!\[\[([^\]\n]+)\]\]/g, (m, t) => keep('<span class="embed-ref" data-embed="' + escHtml(t.split('|')[0].trim()) + '"></span>'));
  s = s.replace(/!\[([^\]\n]*)\]\(([^)\s]+)\)/g, (m, alt, src) => {
    const im = /^img:/.test(src) && ctx.image ? ctx.image(src.slice(4)) : null;
    if (im) return keep('<img class="md-img" alt="' + escHtml(alt) + '" data-img="' + escHtml(im.id) + '" data-path="' + escHtml(im.path) + '"' + (im.url ? ' src="' + escHtml(im.url) + '"' : '') + '>');
    if (/^https?:/i.test(src)) return keep('<img class="md-img" alt="' + escHtml(alt) + '" src="' + escHtml(src) + '" loading="lazy">');
    return keep('<span class="md-missing">' + escHtml(alt || 'image') + '</span>');
  });
  // [[wiki links]]
  s = s.replace(/\[\[([^\]\n]+)\]\]/g, (m, inner) => {
    const [target, alias] = inner.split('|');
    const title = target.split('#')[0].trim();
    const n = ctx.note ? ctx.note(title) : null;
    return keep('<a class="wiki' + (n ? '' : ' missing') + '" data-wiki="' + escHtml(title) + '" href="#">' + escHtml((alias || target).trim()) + '</a>');
  });
  // [text](url)
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
    if (!SAFE_URL.test(url)) return keep(escHtml(m));
    const task = /^ardoise:\/\/task\/(.+)$/.exec(url);
    if (task) {
      const t = ctx.task ? ctx.task(task[1]) : null;
      return keep('<a class="task-ref' + (t && t.completed_at ? ' done' : '') + (t ? '' : ' gone') + '" data-task="' + escHtml(task[1]) + '" href="#">' + inline(label, ctx) + '</a>');
    }
    return keep('<a href="' + escHtml(url) + '" target="_blank" rel="noopener noreferrer">' + inline(label, ctx) + '</a>');
  });
  // bare URLs
  s = s.replace(/\b((?:https?:\/\/|www\.)[^\s<>"'\u0000]+[^\s<>"'.,;:!?)\]\u0000])/gi, (m, u) =>
    keep('<a href="' + escHtml(/^www\./i.test(u) ? 'https://' + u : u) + '" target="_blank" rel="noopener noreferrer">' + escHtml(u.replace(/^https?:\/\//i, '')) + '</a>'));
  s = escHtml(s);
  s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, '$1<strong>$2</strong>')
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>')
    .replace(/==(?=\S)([\s\S]*?\S)==/g, '<mark>$1</mark>')
    .replace(/(^|\s)#([\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/gu, '$1<a class="tag" data-tag="$2" href="#">#$2</a>');
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => slots[Number(i)]).replace(/\n/g, '<br>');
}

/* ---------------------------------------------------------------- render one block */
export function renderBlock(raw, ctx = {}) {
  const kind = blockKind(raw);
  if (kind === 'heading') {
    const m = RE_HEAD.exec(raw);
    const n = m[1].length;
    return '<h' + n + ' class="md-h">' + inline(raw.slice(m[0].length), ctx) + '</h' + n + '>';
  }
  if (kind === 'hr') return '<hr class="md-hr">';
  if (kind === 'code') {
    const lines = raw.split('\n');
    const lang = lines[0].trim().slice(3).trim();
    const end = lines.length > 1 && RE_FENCE.test(lines[lines.length - 1]) ? -1 : lines.length;
    return '<pre class="md-code"' + (lang ? ' data-lang="' + escHtml(lang) + '"' : '') + '><code>' + escHtml(lines.slice(1, end).join('\n')) + '</code></pre>';
  }
  if (kind === 'item') {
    const it = parseItem(raw);
    const lvl = Math.floor(it.indent / 2);
    const num = /^\d/.test(it.marker);
    const body = it.text.split('\n').map((l) => l.replace(/^\s{2,}/, '')).join('\n');
    const taskLink = /^\[[^\]]+\]\(ardoise:\/\/task\/([^)\s]+)\)/.exec(body);
    const t = taskLink && ctx.task ? ctx.task(taskLink[1]) : null;
    const checked = t ? !!t.completed_at : it.checked;
    const mark = it.checked !== null
      ? '<button type="button" class="md-check' + (checked ? ' on' : '') + '" data-md="check" aria-label="' + (checked ? 'Untick' : 'Tick') + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>'
      : num ? '<span class="md-num">' + escHtml(it.marker) + '</span>' : '<span class="md-dot" aria-hidden="true"></span>';
    return '<div class="md-li' + (checked ? ' done' : '') + (it.checked !== null ? ' task-li' : '') + '" style="--lvl:' + lvl + '">' + mark + '<div class="md-li-t">' + inline(body, ctx) + '</div>' +
      (it.checked !== null && !taskLink && it.text.trim() ? '<button type="button" class="md-promote" data-md="promote" title="Make it a task">Task</button>' : '') + '</div>';
  }
  if (kind === 'quote') {
    const inner = raw.split('\n').map((l) => l.replace(/^\s*>\s?/, ''));
    const co = /^\[!(\w+)\]([-+]?)\s*(.*)$/.exec(inner[0]);
    const content = (co ? inner.slice(1) : inner).join('\n');
    const html = splitBlocks(content).map((b) => renderBlock(b, ctx)).join('');
    if (co) {
      const type = co[1].toLowerCase();
      const title = co[3] || type.charAt(0).toUpperCase() + type.slice(1);
      if (co[2]) return '<details class="md-callout c-' + escHtml(type) + '"' + (co[2] === '+' ? ' open' : '') + '><summary>' + inline(title, ctx) + '</summary><div class="md-callout-b">' + html + '</div></details>';
      return '<div class="md-callout c-' + escHtml(type) + '"><div class="md-callout-t">' + inline(title, ctx) + '</div><div class="md-callout-b">' + html + '</div></div>';
    }
    return '<blockquote class="md-quote">' + html + '</blockquote>';
  }
  if (kind === 'table') {
    const rows = raw.split('\n').map((l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')));
    const sep = rows[1] && rows[1].every((c) => /^:?-{2,}:?$/.test(c));
    const align = sep ? rows[1].map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : '')) : [];
    const cell = (tag, c, i) => '<' + tag + (align[i] ? ' style="text-align:' + align[i] + '"' : '') + '>' + inline(c, ctx) + '</' + tag + '>';
    const head = sep ? '<thead><tr>' + rows[0].map((c, i) => cell('th', c, i)).join('') + '</tr></thead>' : '';
    const body = (sep ? rows.slice(2) : rows).map((r) => '<tr>' + r.map((c, i) => cell('td', c, i)).join('') + '</tr>').join('');
    return '<div class="md-table"><table>' + head + '<tbody>' + body + '</tbody></table></div>';
  }
  if (!raw.trim()) return '<p class="md-empty"><br></p>';
  return '<p>' + inline(raw, ctx) + '</p>';
}

export const renderMarkdown = (md, ctx) => splitBlocks(md).map((b) => renderBlock(b, ctx)).join('');

/* ---------------------------------------------------------------- facts about a body */
export function noteTags(md) {
  const out = new Set();
  const text = String(md || '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  for (const m of text.matchAll(/(^|\s)#([\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/gu)) out.add(m[2].toLowerCase());
  return [...out];
}
export function wikiTargets(md) {
  const out = new Set();
  for (const m of String(md || '').matchAll(/\[\[([^\]\n]+)\]\]/g)) out.add(foldKey(m[1].split('|')[0].split('#')[0]));
  return out;
}
/** Plain text, for search snippets. */
export const plain = (md) => String(md || '').replace(/```[\s\S]*?```/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (m, a, b) => b || a)
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/gm, '').replace(/[*_~=`]/g, '').replace(/\s+/g, ' ').trim();
