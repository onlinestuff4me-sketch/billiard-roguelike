/**
 * items3.mjs — round 3: recorded sounds (approved in round 2) and Table 8's
 * teleport. A version is a recipe: [sample, at seconds, playback rate, gain].
 * Samples are CC0 recordings from Freesound, listed in samples.json.
 */
export const GROUPS3 = [
  { id: 'sound', title: 'Sound, from recordings', lede: 'You approved recorded sounds and asked for one clear sound per event, with more casino in it and nothing muted or echoing. Each row is today\'s sound and up to three recordings. They play dry: one sample, no echo, at most a kick under it. Pick one per row.' },
  { id: 'levels', title: 'Table 8', lede: 'Held from round 2 until the teleport reads more clearly. Three versions, recorded on the same shot. Approve one.' }
];
const one = (s, rate = 1, gain = 1) => [[s, 0, rate, gain]];
const three = (s, gap, rates, gain = 1) => rates.map((r, i) => [s, i * gap, r, gain]);
const four = (s) => [0, 0.06, 0.13, 0.19].map((t, i) => [s, t, 1 + (i % 2 ? 0.05 : -0.04) + i * 0.02, 1 - i * 0.15]);
export const ITEMS3 = [
  {
    id: 'R1', group: 'sound', kind: 'sound', title: 'The shot: strike, contact, rail, pocket',
    effort: 'M', riskLevel: 'Med',
    problem: 'Two synthesized passes were turned down: the first as artificial, the second as muted and cluttered ("lots of echoing and repeating of sounds where there should just be a single sound").',
    proposal: 'Real recordings, one per event. A real ball clack for contact, a real ball off a cushion, a real ball dropping in a pocket. The strike is the clack, with or without a club kick under it. The pocket can carry a coin or a ding so every pot pays like a slot.',
    fits: 'Real billiards under the casino layer: the table sounds like a table, the score sounds like a machine paying out.',
    risk: 'I cannot hear these. I chose them by name, length and how often they are downloaded, checked each is public domain (CC0), and trimmed and levelled them. Treat this as an audition, not a recommendation. They are 128 kbps previews; a picked sound gets its full-quality file before it ships.',
    sounds: [
      { label: 'Cue strike', now: 'strike', nowArg: 0.8, v: [{ k: 'A', name: 'Clack', desc: 'A real ball clack, pitched down.', r: one('clack', 0.8) }, { k: 'B', name: 'Clack + 909 kick', r: [['clack', 0, 0.8, 1], ['kick909', 0, 1, 0.8]] }, { k: 'C', name: 'Clack + hard kick', r: [['clack', 0, 0.8, 1], ['kickhard', 0, 1, 0.7]] }] },
      { label: 'Ball meets ball, four hits', now: 'contact', nowArg: 'four', v: [{ k: 'A', name: 'Ball clack', desc: 'Recorded billiard balls.', r: four('clack') }, { k: 'B', name: 'Collision', r: four('collision') }, { k: 'C', name: 'Ceramic', r: four('ceramic') }] },
      { label: 'Rail', now: 'rail', nowArg: 0.9, v: [{ k: 'A', name: 'Real cushion', desc: 'A pool ball off a rail.', r: one('railreal', 1, 1.6) }, { k: 'B', name: 'Soft hit', r: one('softhit', 1, 0.7) }, { k: 'C', name: 'Low hit', r: one('lowhit', 1, 1.6) }] },
      { label: 'Pocket drop, three in one stroke', now: 'pot', nowArg: 'three', v: [{ k: 'A', name: 'Real pocket', desc: 'A ball falling into a pocket.', r: three('pocket', 0.6, [1, 1, 1]) }, { k: 'B', name: 'Pocket + coin', desc: 'The drop, then a coin that climbs with each pot.', r: [0, 1, 2].flatMap((i) => [['pocket', i * 0.6, 1, 1], ['coinobj', i * 0.6 + 0.12, 1 + i * 0.12, 0.9]]) }, { k: 'C', name: 'Pocket + ding', desc: 'The drop, then a ding that climbs.', r: [0, 1, 2].flatMap((i) => [['pocket', i * 0.6, 1, 1], ['correct', i * 0.6 + 0.1, 1 + i * 0.12, 0.8]]) }] },
      { label: 'A whole shot: strike, hit, rail, pot, three numbers, slam, coins', now: 'm-shot', v: [{ k: 'A', name: 'All the A picks', r: [['clack', 0, 0.8, 1], ['clack', 0.9, 1, 0.9], ['railreal', 1.15, 1, 1.6], ['pocket', 1.9, 1, 1], ['coinobj', 2.4, 1, 0.9], ['coinobj', 2.7, 1.12, 0.9], ['coinobj', 3.0, 1.26, 0.9], ['bigmoney', 3.5, 1, 1], ['coinshower', 5.2, 1, 0.9]] }] }
    ]
  },
  {
    id: 'R2', group: 'sound', kind: 'sound', title: 'Scoring: numbers, lock, slam, coins',
    effort: 'S', riskLevel: 'Med',
    problem: 'The score is where the casino feeling has to come from, and the synthesized versions did not have it.',
    proposal: 'A coin or a chime for each number landing, climbing in pitch. A mechanical clank for the lock, like a reel stopping. A recorded casino win for the slam. Real coins or a cash register for cash into the wallet.',
    fits: 'Points × Mult is the game\'s win line; these are sounds of a win line paying.',
    risk: 'The slam candidates are 2 to 3 seconds long, longer than today\'s half-second hit. If the one you like runs on too long over the next shot, I trim it.',
    sounds: [
      { label: 'Three numbers land', now: 'note', arg: 'points', v: [{ k: 'A', name: 'Coin', r: three('coinobj', 0.28, [1, 1.12, 1.26]) }, { k: 'B', name: 'Retro coin', r: three('retrocoin', 0.28, [1, 1.12, 1.26], 0.7) }, { k: 'C', name: 'Chime', r: three('sixth', 0.28, [1, 1.12, 1.26]) }] },
      { label: 'Lock', now: 'lock', v: [{ k: 'A', name: 'Clank', r: one('clank') }, { k: 'B', name: 'Mechanism', r: one('mech') }, { k: 'C', name: 'Lever', r: one('lever') }] },
      { label: 'The slam (Points × Mult)', now: 'slam', v: [{ k: 'A', name: 'Big money', desc: '"Casino Hit Big Money", 2.0 s.', r: one('bigmoney') }, { k: 'B', name: 'Jackpot', desc: '"Jackpot Win", 2.9 s.', r: one('jackpot') }, { k: 'C', name: 'Player wins', desc: '2.3 s.', r: one('playerwins') }] },
      { label: 'Coins into the wallet', now: 'coins', nowArg: 'earn', v: [{ k: 'A', name: 'Coin shower', r: one('coinshower') }, { k: 'B', name: 'Cha-ching', r: one('chaching') }, { k: 'C', name: 'Cash register', r: one('register') }] }
    ]
  },
  {
    id: 'R3', group: 'sound', kind: 'sound', title: 'CLEAR!, mistakes and menu taps',
    effort: 'S', riskLevel: 'Med',
    problem: 'CLEAR! is today a three-note figure and a door sound; a scratch plays the score slam; menu taps are silent.',
    proposal: 'CLEAR! is a recorded payout or a win jingle. A scratch or a lost table is one buzzer. Menu taps are one click.',
    fits: 'One sound per event, as you asked.',
    risk: 'The CLEAR! candidates differ a lot in character (a slot payout, a glockenspiel, a cheerful jingle); none may be right. If so, tell me what is wrong with them and I will search again or we move to a paid pack.',
    sounds: [
      { label: 'CLEAR!', now: 'clear', v: [{ k: 'A', name: 'Slot payout', desc: '"slot machine payout", 3.8 s.', r: one('payout') }, { k: 'B', name: 'Glockenspiel', desc: '2.4 s.', r: one('glock') }, { k: 'C', name: 'Congrats', desc: '2.3 s.', r: one('congrats') }] },
      { label: 'Scratch / table lost', now: 'm-scratch', v: [{ k: 'A', name: 'Buzzer', r: one('buzzer', 1, 0.6) }, { k: 'B', name: 'Retro fail', r: one('retrofail') }, { k: 'C', name: 'Falling', desc: '2.0 s.', r: one('losefunny') }] },
      { label: 'Menu tap', now: 'tap', v: [{ k: 'A', name: 'Click', r: one('menuclick', 1, 1.6) }, { k: 'B', name: 'Chime', r: one('sixth', 1.2, 0.6) }] }
    ]
  },
  {
    id: 'L8a', group: 'levels', kind: 'clip', clip: 'portal', mute: true, title: 'Teleport A: the full warp',
    effort: 'S', riskLevel: 'Low', toggle: "portal: 'warp'",
    problem: 'You asked for the teleport to be more visible. Today a ball reaching a ring simply stops being in one place and is in the other; the trail behind it breaks and that is all.',
    proposal: 'Everything at once: the ring the ball enters closes on it, a bolt of light runs the line between the two rings, the far ring bursts in the ball\'s color and throws light the way the ball is heading, and the table holds for a beat (70 ms). Shown on the round 2 layout for Table 8.',
    fits: 'Design bible law 8: nothing changes without being shown to change. Mint is already the portal\'s color on the table.',
    risk: 'The busiest of the three. It is drawn from the ball\'s jump between two frames, so the crossing in the physics is untouched. Approving any of the three also ships Table 8\'s round 2 layout (its limits from round 2 stand: only 2 of the robust line\'s 5 pots go through the ring).',
    captions: ['The ball vanishes at one ring and appears at the other.', 'The ring closes, a bolt crosses, the far ring bursts.']
  },
  {
    id: 'L8b', group: 'levels', kind: 'clip', clip: 'portal-burst', mute: true, title: 'Teleport B: a burst at the exit',
    effort: 'S', riskLevel: 'Low', toggle: "portal: 'burst'",
    problem: 'The same brief, with less on screen.',
    proposal: 'Nothing at the entry and no line across. The far ring flashes and bursts in the ball\'s color, light fans out the way the ball is heading, and the table holds for a beat (70 ms).',
    fits: 'Puts the light where the eye has to go next: where the ball now is.',
    risk: 'It does not show where the ball came from, so on a table with more than one pair of rings it would say less than A or C.',
    captions: ['The ball vanishes at one ring and appears at the other.', 'A flash and a burst at the exit, and a held beat.']
  },
  {
    id: 'L8c', group: 'levels', kind: 'clip', clip: 'portal-link', mute: true, title: 'Teleport C: a line that links the rings',
    effort: 'S', riskLevel: 'Low', toggle: "portal: 'link'",
    problem: 'The same brief, as a link instead of a flash.',
    proposal: 'A line of light draws from the ring the ball entered to the ring it left by, holds for about half a second and fades, with a small ring at each end. No hold on the table.',
    fits: 'The calmest of the three: it explains the route and leaves the shot\'s rhythm alone.',
    risk: 'The line crosses the middle of the table for most of a second and can run over balls and plates.',
    captions: ['The ball vanishes at one ring and appears at the other.', 'A line links the two rings for a moment.']
  }
];
