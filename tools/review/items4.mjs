/**
 * items4.mjs — round 4: sound as single hits, and the full-power hold.
 * Each option is one sample from sfx4.json, cut to one hit and measured by
 * sfx_measure.py; build4.mjs writes the measurement under the option.
 */
export const GROUPS4 = [
  { id: 'sound', title: 'Sound: one hit, one sound', lede: 'Round 3\'s options stacked several recordings, and several were long effects with many hits in them (measured: the slam had 20, the pocket 7, the payout 52). These are single recordings cut to one hit.' },
  { id: 'levels', title: 'Table 8', lede: 'You liked the teleport; the FULL POWER!! banner covered it.' }
];
const row = (label, now, nowArg, names) => ({ label, now, nowArg, v: names.map(([name, sample], i) => ({ k: 'ABC'[i], name, sample, r: [[sample, 0, 1, 1]] })) });
export const ITEMS4 = [
  {
    id: 'S4', group: 'sound', kind: 'sound', title: 'Every sound, as a single hit',
    effort: 'M', riskLevel: 'Med',
    problem: 'Your note on round 3: "They should be specific to the action (one hit = one sound, not a long sound effect of lots of things happening)."',
    proposal: 'One recording per event, nothing stacked, nothing repeated. Each is cut to its one hit and its tail is taken off. Table hits run 60 to 250 ms; only CLEAR! is longer. Most now come from libraries made of single hits (Kenney\'s casino chips, interface and jingle packs, and a pack of plain impacts), all public domain. Your pick for a number landing is kept.',
    fits: 'Casino in single hits: a cue click, a glassy clack, a chip or coin for cash, a latch for the lock, a struck bell-like ring for the slam.',
    risk: 'I still cannot hear them. What I can vouch for is the measurement under each: one hit, and its length. Whether a given hit has the right character is yours to judge. The slam options ring for up to half a second, because a bell that is cut shorter stops being a bell. CLEAR! A and B are short jingles of 4 and 5 notes; C is a single chime.',
    sounds: [
      row('Cue strike', 'strike', 0.8, [['Ball clack', 'strike-a'], ['Hard knock', 'strike-b'], ['Sharp knock', 'strike-c']]),
      row('Ball meets ball', 'contact', 0.9, [['Chip on chip', 'contact-a'], ['Glass tap', 'contact-b'], ['Glass knock', 'contact-c']]),
      row('Rail', 'rail', 0.9, [['Real cushion', 'rail-a'], ['Soft drop', 'rail-b'], ['Wood knock', 'rail-c']]),
      row('Pocket drop', 'pot', 0, [['Die on felt', 'pocket-a'], ['Die, lower', 'pocket-b'], ['Deep bong', 'pocket-c']]),
      { ...row('A number lands (your round 3 pick, kept)', 'note', 'points', [['Retro coin', 'number-kept']]), note: 'today plays three in a row' },
      row('Lock', 'lock', undefined, [['Metal latch', 'lock-a'], ['Clank', 'lock-b'], ['Metal hit', 'lock-c']]),
      row('The slam (Points × Mult)', 'slam', undefined, [['Metal ring', 'slam-a'], ['Bright chime', 'slam-b'], ['Short chime', 'slam-c']]),
      { ...row('A coin into the wallet', 'coins', 'earn', [['Coin', 'coin-a'], ['Chip stack', 'coin-b'], ['Chip laid', 'coin-c']]), note: 'today plays six in a row' },
      row('CLEAR!', 'clear', undefined, [['Steel jingle', 'clear-a'], ['Chip-tune jingle', 'clear-b'], ['Single chime', 'clear-c']]),
      row('Scratch / table lost', 'm-scratch', undefined, [['Error tone', 'scratch-a'], ['Buzzer', 'scratch-b'], ['Low tone', 'scratch-c']]),
      row('Menu tap', 'tap', undefined, [['Click', 'tap-a'], ['Switch', 'tap-b'], ['Select', 'tap-c']])
    ]
  },
  {
    id: 'P4', group: 'levels', kind: 'clip', clip: 'power', mute: true, title: 'Full power holds the table, then the shot plays',
    effort: 'S', riskLevel: 'Low', toggle: "power: 'hold'",
    problem: 'Your note: "The Full Power banner completely covers up the teleportation animation (which itself looks good). Maybe we need to freeze/slow everything while we quickly show the full power banner, then resume as it wipes away."',
    proposal: 'Exactly that. On a full-power release the table freezes at the moment the cue meets the ball, FULL POWER!! slams in and out in half a second (it took 1.1 seconds), and the ball leaves as the banner goes. Nothing on the table happens under the banner: not a teleport, not a pot. Shown on Table 8\'s round 2 layout with the teleport you approved of.',
    fits: 'The game already freezes for a beat on big moments (the strike, a pot, the score). This is the same device, used so that a title and the table never compete.',
    risk: 'Every full-power shot waits 0.4 seconds before the ball moves. That is the cost; if it feels slow after a few shots, the hold can be shortened. It is a freeze, not a change to the shot: the aim line still agrees with the played shot on all 13 tables. Approving this card also ships the teleport animation and Table 8\'s round 2 layout.',
    captions: ['The banner is still up when the ball goes through the ring.', 'The table waits for the banner; the teleport plays in the clear.']
  }
];
