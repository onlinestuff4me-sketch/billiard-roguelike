/**
 * build4.mjs — the round 4 review page (single-hit sounds; the full-power hold).
 *   node tools/review/build4.mjs <out> <clips dir> <samples dir>
 * Items from items4.mjs; samples cut by sfx_measure.py from sfx4.json, with metrics.json, in <samples dir>.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUPS4, ITEMS4 } from './items4.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const [out, clipsDir, sndDir] = process.argv.slice(2);
const items = [...ITEMS4];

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
  writeFileSync(join(out, 'data.js'), `window.PLAN = ${JSON.stringify({ groups: GROUPS4, items: items.map(({ where, toggle, ...it }) => it), logs, sizes })};\n`);
  copyFileSync(join(HERE, 'sound.js'), join(out, 'sound.js'));
  copyFileSync(join(HERE, 'sound2.js'), join(out, 'sound2.js'));
  copyFileSync(join(HERE, 'page4.html'), join(out, 'index.html'));
  mkdirSync(join(out, 'snd'), { recursive: true });
  // each option's measurement (sfx_measure.py), written under it on the page
  const metrics = JSON.parse(readFileSync(join(sndDir, 'metrics.json'), 'utf8'));
  for (const it of items) for (const sd of it.sounds || []) for (const v of sd.v) {
    const m = metrics[v.sample];
    v.desc = `${m.onsets} ${m.onsets === 1 ? 'hit' : 'notes'} · ${Math.round(m.length * 1000)} ms`;
    copyFileSync(join(sndDir, `${v.sample}.wav`), join(out, 'snd', `${v.sample}.wav`));
  }
  writeFileSync(join(out, 'data.js'), `window.PLAN = ${JSON.stringify({ groups: GROUPS4, items: items.map(({ where, toggle, ...it }) => it), logs, sizes })};\n`);
  const missing = items.filter((it) => it.clip && !sizes[`${it.clip}-now`]).map((it) => it.id);
  console.log(`round 4 page: ${items.length} items, ${Object.keys(sizes).length} clips${missing.length ? `, no clip for ${missing.join(' ')}` : ''}`);
}
