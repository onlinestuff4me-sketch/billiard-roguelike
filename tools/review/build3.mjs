/**
 * build3.mjs — the round 3 review page (recorded sounds; Table 8's teleport).
 *   node tools/review/build3.mjs <out> <clips dir> <samples dir>
 * Items from items3.mjs; samples (CC0, see samples.json) from <samples dir>.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUPS3, ITEMS3 } from './items3.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const [out, clipsDir, sndDir] = process.argv.slice(2);
const items = [...ITEMS3];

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
  writeFileSync(join(out, 'data.js'), `window.PLAN = ${JSON.stringify({ groups: GROUPS3, items: items.map(({ where, toggle, ...it }) => it), logs, sizes })};\n`);
  copyFileSync(join(HERE, 'sound.js'), join(out, 'sound.js'));
  copyFileSync(join(HERE, 'sound2.js'), join(out, 'sound2.js'));
  copyFileSync(join(HERE, 'page3.html'), join(out, 'index.html'));
  mkdirSync(join(out, 'snd'), { recursive: true });
  const used = new Set(ITEMS3.flatMap((it) => (it.sounds || []).flatMap((s) => s.v.flatMap((v) => v.r.map((r) => r[0])))));
  for (const n of used) copyFileSync(join(sndDir, `${n}.mp3`), join(out, 'snd', `${n}.mp3`));
  const missing = items.filter((it) => it.clip && !sizes[`${it.clip}-now`]).map((it) => it.id);
  console.log(`round 3 page: ${items.length} items, ${Object.keys(sizes).length} clips${missing.length ? `, no clip for ${missing.join(' ')}` : ''}`);
}
