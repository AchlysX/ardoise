/* Auto-categorize: learns, on this device only, which words go with which area from the tasks you already filed.
   It only ever suggests (a chip you can accept); it never files a task by itself. */
import { fold } from './parse.js';
import { liveTasks, taskArea, getArea } from './store.js';

const STOP = new Set(('les des une pour avec dans sur par pas que qui est son ses aux mon mes ton tes nos vos leur ' +
  'the and for with from that this your you are faire fait voir aller avoir etre plus tout tous').split(' '));

export const words = (s) => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));

let cache = null, cacheKey = '';

function model() {
  const tasks = liveTasks();
  const key = tasks.length + ':' + tasks.reduce((n, t) => n + (t._v || 0), 0);
  if (cache && key === cacheKey) return cache;
  const byWord = new Map(); // word -> Map(areaId -> count)
  tasks.forEach((t) => {
    const a = taskArea(t);
    if (!a) return;
    new Set(words(t.title)).forEach((w) => {
      if (!byWord.has(w)) byWord.set(w, new Map());
      const m = byWord.get(w);
      m.set(a.id, (m.get(a.id) || 0) + 1);
    });
  });
  cache = byWord; cacheKey = key;
  return cache;
}

/** Best area for a title, or null. Needs a word seen at least twice, mostly with that one area. */
export function suggestArea(title) {
  const ws = words(title);
  if (!ws.length) return null;
  const m = model();
  const score = new Map();
  ws.forEach((w) => {
    const per = m.get(w);
    if (!per) return;
    const total = [...per.values()].reduce((a, b) => a + b, 0);
    if (total < 2) return;
    per.forEach((n, id) => score.set(id, (score.get(id) || 0) + (n / total) * Math.min(total, 5)));
  });
  let best = null, bestS = 0;
  score.forEach((s, id) => { if (s > bestS) { best = id; bestS = s; } });
  return bestS >= 1.6 ? getArea(best) : null;
}
