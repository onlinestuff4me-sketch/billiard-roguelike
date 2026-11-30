/**
 * build2.mjs — the round 2 review page.
 *   node tools/review/build2.mjs <out> <clips dir>
 * Items from items2.mjs; level items from levels2.json (new layouts) against
 * levels.json (today's measurements).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUPS2, ITEMS2 } from './items2.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const [out, clipsDir] = process.argv.slice(2);
const L1 = JSON.parse(readFileSync(join(HERE, 'levels.json'), 'utf8'));
const L2 = existsSync(join(HERE, 'levels2.json')) ? JSON.parse(readFileSync(join(HERE, 'levels2.json'), 'utf8')) : { tables: [] };

export const levelItems2 = L2.tables.filter((t) => t.proposed && t.status !== 'failed').map((t) => {
  const cur = L1.tables[t.n - 1].current;
  const p = t.proposed;
  const key = p.keyShot;
  return {
    id: `L${t.n}`, group: 'levels', kind: 'level', clip: `r2t${t.n}`, title: `Table ${t.n} · ${t.name}`,
    effort: 'S', riskLevel: t.status === 'validated' ? 'Med' : 'High',
    where: `src/data/tables.json "${t.id}"`,
    problem: t.problem, proposal: t.proposal,
    fits: t.catch ? `The catch, in one sentence: ${t.catch}` : '',
    risk: (t.status === 'validated' ? 'Measured and replayed. ' : 'Falls short of the brief in places. ') + (t.caveats || '') + ' Its target is re-set from the measured line if it ships.',
    level: {
      current: cur,
      proposed: { spec: p.spec, robust: p.robust, best: null, target: p.spec.target, targetOverRobust: null, usesMechanic: t.n === 6 ? false : !!p.usesMechanic, widestOpener: p.widestOpener, keyShot: key }
    }
  };
});
const items = [...levelItems2, ...ITEMS2];

if (out) {
  mkdirSync(join(out, 'clips'), { recursive: true });
  const logs = {};
  const sizes = {};
  if (clipsDir && existsSync(clipsDir)) {
    for (const f of readdirSync(clipsDir)) {
      if (f.endsWith('.json')) logs[f.slice(0, -5)] = JSON.parse(readFileSync(join(clipsDir, f), 'utf8'));
      if (/\.(mp4|jpg)$/.test(f)) copyFileSync(join(clipsDir, f), join(out, 'clips', f));
      if (f.endsWith('.mp4')) sizes[f.slice(0, -4)] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', join(clipsDir, f)]).toString().trim().split(',').map(Number);
    }
  }
  for (const k of Object.keys(logs)) for (const v of Object.keys(logs[k])) logs[k][v] = (logs[k][v] || []).filter((e) => e.t >= 0).map((e) => ({ t: e.t, name: e.name, args: (e.args || []).map((a) => (typeof a === 'number' ? +a.toFixed(3) : a)) }));
  writeFileSync(join(out, 'data.js'), `window.PLAN = ${JSON.stringify({ groups: GROUPS2, items: items.map(({ where, toggle, ...it }) => it), logs, sizes })};\n`);
  copyFileSync(join(HERE, 'sound.js'), join(out, 'sound.js'));
  copyFileSync(join(HERE, 'sound2.js'), join(out, 'sound2.js'));
  copyFileSync(join(HERE, 'page2.html'), join(out, 'index.html'));
  const missing = items.filter((it) => it.clip && !sizes[`${it.clip}-now`]).map((it) => it.id);
  console.log(`round 2 page: ${items.length} items, ${Object.keys(sizes).length} clips${missing.length ? `, no clip for ${missing.join(' ')}` : ''}`);
}
