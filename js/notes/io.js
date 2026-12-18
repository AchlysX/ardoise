/* Import and export notes as Markdown files (.md, or a .zip of them with folders and images). */
import { liveNotes, liveFolders, getFolder, addNote, addFolder, freeTitle, patchNote, getNote } from '../store.js';
import { imageBlob, addImages } from '../images.js';
import { makeZip, readZip } from './zip.js';
import { today } from '../dates.js';

const safeName = (s) => String(s || 'Untitled').replace(/[\\/:*?"<>|#^[\]]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled';

function folderPath(id) {
  const parts = [];
  for (let f = getFolder(id), guard = 0; f && guard < 20; f = getFolder(f.parent_id), guard++) parts.unshift(safeName(f.name));
  return parts;
}

/** Every note (or the given ones) -> a .zip Blob. Images go to attachments/. */
export async function exportZip(notes) {
  notes = notes || liveNotes();
  const files = [], used = new Set(), images = new Map();
  for (const n of notes) {
    const dir = n.template ? ['Templates'] : folderPath(n.folder_id);
    let base = dir.concat(safeName(n.title)).join('/');
    let name = base + '.md', i = 2;
    while (used.has(name.toLowerCase())) name = base + ' ' + i++ + '.md';
    used.add(name.toLowerCase());
    const up = '../'.repeat(dir.length);
    const body = String(n.body || '').replace(/!\[([^\]]*)\]\(img:([^)\s]+)\)/g, (m, alt, id) => {
      const im = (n.images || []).find((x) => x.id === id);
      if (!im) return m;
      const file = 'attachments/' + im.path.split('/').pop();
      images.set(file, im);
      return '![' + alt + '](' + up + encodeURI(file) + ')';
    });
    files.push({ name, data: body.endsWith('\n') ? body : body + '\n' });
  }
  let missing = 0;
  for (const [file, im] of images) {
    const b = await imageBlob(im);
    if (b) files.push({ name: file, data: b }); else missing++;
  }
  return { blob: await makeZip(files), count: notes.length, missing };
}

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
export const exportName = () => 'ardoise-notes-' + today() + '.zip';

/* ---------------------------------------------------------------- import */
function ensureFolder(parts) {
  let parent = null;
  for (const name of parts) {
    const hit = liveFolders().find((f) => (f.parent_id || null) === parent && f.name.toLowerCase() === name.toLowerCase());
    parent = hit ? hit.id : addFolder({ name, parent_id: parent }).id;
  }
  return parent;
}
const stripFrontMatter = (s) => s.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
const MIME = { webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif' };

/** files: File[] (.md, .txt or .zip). Returns { notes, images }. */
export async function importFiles(fileList) {
  const entries = []; // { path, text | bytes }
  for (const f of Array.from(fileList || [])) {
    if (/\.zip$/i.test(f.name)) (await readZip(f)).forEach((e) => entries.push({ path: e.name, bytes: e.bytes }));
    else if (/\.(md|markdown|txt)$/i.test(f.name)) entries.push({ path: f.name, text: await f.text() });
    else if (/\.(png|jpe?g|webp|gif)$/i.test(f.name)) entries.push({ path: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  const imgs = new Map(); // lowercased path and basename -> entry
  entries.filter((e) => /\.(png|jpe?g|webp|gif)$/i.test(e.path)).forEach((e) => { imgs.set(e.path.toLowerCase(), e); imgs.set(e.path.split('/').pop().toLowerCase(), e); });
  const docs = entries.filter((e) => /\.(md|markdown|txt)$/i.test(e.path));
  // A zip with a single top folder (e.g. "MyVault/...") is unwrapped.
  const tops = new Set(docs.map((d) => d.path.split('/')[0]));
  const strip = tops.size === 1 && docs.every((d) => d.path.includes('/')) ? 1 : 0;
  let nNotes = 0, nImages = 0;
  for (const d of docs) {
    const parts = d.path.split('/').slice(strip);
    const file = parts.pop();
    const isTemplate = parts.length === 1 && /^templates?$/i.test(parts[0]);
    const folder = isTemplate ? null : ensureFolder(parts);
    let body = stripFrontMatter(d.text != null ? d.text : new TextDecoder().decode(d.bytes)).replace(/\r\n?/g, '\n').trim();
    const title = freeTitle(file.replace(/\.(md|markdown|txt)$/i, '').trim() || 'Untitled');
    const n = addNote({ title, body: '', folder_id: folder, template: isTemplate });
    nNotes++;
    // Images referenced as ![alt](path) or ![[file.png]] that are in the import get attached to the note.
    const refs = [];
    body.replace(/!\[([^\]]*)\]\(([^)]+)\)|!\[\[([^\]|]+\.(?:png|jpe?g|webp|gif))(?:\|[^\]]*)?\]\]/gi, (m, alt, p, wiki) => { refs.push({ m, alt: alt || '', p: decodeURI(p || wiki).replace(/^(\.\.\/|\.\/)+/, '') }); return m; });
    for (const r of refs) {
      const e = imgs.get(r.p.toLowerCase()) || imgs.get(r.p.split('/').pop().toLowerCase());
      if (!e) continue;
      const ext = e.path.split('.').pop().toLowerCase();
      try {
        const [rec] = await addImages(n.id, [new File([e.bytes], e.path.split('/').pop(), { type: MIME[ext] || 'image/png' })], 'notes');
        if (rec) { body = body.replace(r.m, '![' + r.alt + '](img:' + rec.id + ')'); nImages++; }
      } catch (err) { /* over quota or unreadable: keep the original reference */ }
    }
    if (getNote(n.id)) patchNote(n.id, { body });
  }
  return { notes: nNotes, images: nImages };
}
