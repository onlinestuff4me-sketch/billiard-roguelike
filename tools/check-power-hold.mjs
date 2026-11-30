/**
 * check-power-hold.mjs — the full-power hold must not change a shot.
 *
 *   npx vite build && node tools/check-power-hold.mjs
 *
 * check-aim-run steps the physics itself, so it never meets the hold. This
 * plays full-power shots through the game's own release path and frame loop
 * (on the capture clock, so both runs see the same frames), once with the
 * hold off and once with it on, and compares where every ball ends up.
 * It also reports whether the recorded sounds (AUDIO.samples) loaded.
 */
import { open, RETURNING } from './capture/lib.mjs';

const SHOTS = [
  [1, 290], [1, 250], [3, 270], [5, 300], [8, 37], [8, 285], [10, 265], [13, 280]
];

async function play(power) {
  const cap = await open({ storage: { ...RETURNING, 'lightline-polish-v1': { power } } });
  await cap.run(1800);
  await cap.ev(() => document.getElementById('btn-play').click());
  await cap.run(900);
  await cap.ev(() => document.getElementById('play-continue').click());
  await cap.run(1200);
  const out = [];
  for (const [table, deg] of SHOTS) {
    await cap.ev((l) => window.__run.load(l), table);
    await cap.run(600);
    await cap.ev((d) => window.__run.strike(d, 1), deg);
    await cap.run(9000);
    out.push(await cap.ev(() => {
      const G = window.__game;
      const r = (v) => Math.round(v * 1e4) / 1e4;
      return JSON.stringify({ cue: [r(G.player.x), r(G.player.z)], balls: G.enemies.map((e) => [e.slotIndex, e.alive, r(e.x), r(e.z)]), score: G.rules.roomScore });
    }));
  }
  const samples = await cap.ev(() => Object.keys(window.__run.sys.audio.samples || {}).sort());
  const errors = cap.errors.slice();
  await cap.close();
  return { out, samples, errors };
}

const off = await play('off');
const hold = await play('hold');
let bad = 0;
SHOTS.forEach(([table, deg], i) => {
  const same = off.out[i] === hold.out[i];
  if (!same) bad++;
  console.log(`  ${same ? '✓' : '✗'} Table ${String(table).padStart(2)} at ${deg}°, full power: ${same ? 'the same with the hold' : 'DIFFERENT'}`);
  if (!same) console.log(`      off  ${off.out[i]}\n      hold ${hold.out[i]}`);
});
console.log(`\n  recorded sounds loaded: ${hold.samples.join(', ') || 'none'}`);
if (off.errors.length || hold.errors.length) console.log('  page errors:', [...off.errors, ...hold.errors].slice(0, 5));
console.log(bad ? `\n${bad} shot(s) changed by the hold` : '\nthe hold changes no shot');
process.exit(bad ? 1 : 0);
