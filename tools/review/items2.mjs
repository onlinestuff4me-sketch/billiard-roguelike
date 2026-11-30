/**
 * items2.mjs — round 2 of the polish plan: what came back from the round 1
 * review for another go. Level items are added by build2.mjs from
 * levels2.json; clips from tools/capture.
 */
export const GROUPS2 = [
  { id: 'levels', title: 'Levels', lede: 'The two tables you sent back, redone to your notes, and the four that still needed their own layouts. Each is measured in the real game and the clip shows its key shot. One finding first: in this game\'s physics a pot from more than about 12 units away has only 2 to 3 degrees of aim, and about a third of all headings scratch. So the trick shots below are 3 degrees wide, not the 5 I was aiming for, and only Table 7 meets its whole brief. Each card says where it falls short.' },
  { id: 'sound', title: 'Sound', lede: 'Started over: slot-machine payouts crossed with techno. Bells, coin cascades, reel stops, a kick, synth stabs, risers, all ringing in tempo at 132 bpm. The key moments have two or three versions.' },
  { id: 'ui', title: 'Target beaten banner', lede: 'Three places for the banner, none of them over the target.' }
];

const A = (name, m, desc) => ({ k: 'A', name, m, desc });
export const ITEMS2 = [
  {
    id: 'K1', group: 'sound', kind: 'sound', title: 'The shot: strike, contact, rail, pocket',
    effort: 'M', riskLevel: 'Med',
    problem: 'Round 1\'s shot sounds were dry clicks and thumps and read as generic ("AI-made"). Today\'s are muffled leftovers from the prototype: the strike has no energy above 1 kHz and the pot is one of the quietest sounds in the game.',
    proposal: 'Every hit is a slot-machine event. The strike is a kick and a zap. Each ball contact is a blip that climbs a step, so a break plays a run. A rail is an acid blip. A pot is the machine paying: a bell triad a step higher for each ball in the stroke, with coins behind it.',
    fits: 'The game already counts like a slot machine (boxes, a slam, a payout). The bible\'s rule that each number plays "a note one scale degree higher" becomes the reels climbing.',
    risk: 'Bright and busy by design; on a long session it could tire. Levels are capped (at most 3 to 4 of any hit in 50 ms) and a limiter sits on the output. I cannot hear these myself: I checked levels and that nothing clips, not taste.',
    sounds: [
      { label: 'A full shot, strike to payout', now: 'm-shot', v: [A('Full shot', 'shot')] },
      { label: 'Cue strike, medium power', now: 'strike', nowArg: 0.65, v: [A('Kick and zap', 'strike', 'A techno kick with a falling zap.'), { k: 'B', name: 'Laser', m: 'strikeB', desc: 'No kick: a zap, a clap and an echoing bell.' }, { k: 'C', name: 'Club', m: 'strikeC', desc: 'A heavy kick, an off-beat hat, a low acid note.' }] },
      { label: 'Cue strike, full power', now: 'strike', nowArg: 1, v: [A('Kick and zap', 'strikeFull'), { k: 'B', name: 'Laser', m: 'strikeFullB' }, { k: 'C', name: 'Club', m: 'strikeFullC' }] },
      { label: 'Ball meets ball, four hits', now: 'contact', nowArg: 'four', v: [A('Climbing blips', 'contacts4')] },
      { label: 'Rail', now: 'rail', nowArg: 0.9, v: [A('Acid blip', 'rail')] },
      { label: 'Pocket drop, three in one stroke', now: 'pot', nowArg: 'three', v: [A('Ding-ding-ding', 'pots3', 'A bell triad and a few coins.'), { k: 'B', name: 'Coin cascade', m: 'pots3B', desc: 'One bell, then coins pouring into the tray.' }, { k: 'C', name: 'Reel stop', m: 'pots3C', desc: 'A clunk, a synth stab and the reel\'s bell.' }] },
      { label: 'A break: six hits and two rails at once', now: 'm-break', v: [A('Break', 'brk')] }
    ]
  },
  {
    id: 'K2', group: 'sound', kind: 'sound', title: 'Scoring: numbers, lock, slam, tally, coins',
    effort: 'S', riskLevel: 'Low',
    problem: 'Today MULT lands quieter than POINTS, the slam is mostly sub-bass a phone cannot play, the tally smears into a wash and coins are nearly inaudible.',
    proposal: 'POINTS land as bells, MULT as a synth stab with a clap. The lock is a reel stopping. The slam is the jackpot hit, in three versions. The tally is a payout counter ticking up to a bell chord. Coins are coin pings ending on a cash-register ka-ching.',
    fits: 'Points × Mult is the game\'s win line; this is the sound of a win line paying.',
    risk: 'Low: each is a drop-in for an existing call.',
    sounds: [
      { label: 'Three numbers into POINTS', now: 'note', arg: 'points', v: [A('Bells', 'notesPts')] },
      { label: 'Three numbers into MULT', now: 'note', arg: 'mult', v: [A('Stabs and claps', 'notesMult')] },
      { label: 'Lock', now: 'lock', v: [{ k: 'A', name: 'Reel stop', c: 'lock' }] },
      { label: 'The slam (Points × Mult)', now: 'slam', v: [{ k: 'A', name: 'Jackpot hit', c: 'slam', desc: 'Kick, a big chord and trilling bells.' }, { k: 'B', name: 'Siren', c: 'slamB', desc: 'The hit, a two-note siren and coins.' }, { k: 'C', name: 'The drop', c: 'slamC', desc: 'A sub hit and one long chord. No bells.' }] },
      { label: 'Result tally count-up', now: 'tally', v: [A('Payout counter', 'tally')] },
      { label: 'Coins into the wallet', now: 'coins', nowArg: 'earn', v: [A('Coins and ka-ching', 'coins')] }
    ]
  },
  {
    id: 'K3', group: 'sound', kind: 'sound', title: 'Big wins: last ball, CLEAR!, combos, run complete',
    effort: 'S', riskLevel: 'Low',
    problem: 'Today the last ball sounds like any pot, CLEAR! is three notes and a door, a combo has no sound, and finishing the run sounds like finishing one table.',
    proposal: 'Last ball: the table hushes, a riser pulls in, then the drop with bells and coins. CLEAR! is the jackpot, in three versions. A combo is a stab with two rising bells. Run complete extends CLEAR! into a four-chord finale.',
    fits: 'The picture already holds and then hits (the table runs at 8x after the last ball, then CLEAR! slams in). The riser and drop are that same shape in sound.',
    risk: 'The longest sounds here (CLEAR! runs about 1.5 s, run complete about 4 s) play over the result screen\'s own ticks; the mix ducks for them.',
    sounds: [
      { label: 'Clearing a table, last ball to cash', now: 'm-clear', v: [A('Whole moment', 'clear')] },
      { label: 'Last ball', now: 'last', v: [{ k: 'A', name: 'Riser and drop', c: 'last' }] },
      { label: 'CLEAR!', now: 'clear', v: [{ k: 'A', name: 'Jackpot', c: 'clear', desc: 'Four on the floor, bells racing up, chords.' }, { k: 'B', name: 'Payout', c: 'clearB', desc: 'A long coin waterfall under bells and a siren.' }, { k: 'C', name: 'Anthem', c: 'clearC', desc: 'A rave riff of stabbed chords; few bells.' }] },
      { label: 'Combo / two in one', now: 'combo', v: [{ k: 'A', name: 'Bonus', c: 'combo' }] },
      { label: 'Run complete', now: 'runwin', v: [{ k: 'A', name: 'Finale', c: 'runwin' }] }
    ]
  },
  {
    id: 'K4', group: 'sound', kind: 'sound', title: 'Mistakes',
    effort: 'S', riskLevel: 'Low',
    problem: 'Today a scratch plays the score slam (a reward sound), a lost table plays the CLEAR fanfare on top of two other sounds, and a heart breaks in silence.',
    proposal: 'The machine\'s "no win": four steps down and a low buzz for a scratch, then a small rise as the ball comes back. A buzzer for a foul. A falling line of stabs for a lost table. A crack and a thud for the heart.',
    fits: 'Same instruments as the wins, played downward, so a loss sounds like the same machine.',
    risk: 'Low.',
    sounds: [
      { label: 'A scratch, start to respawn', now: 'm-scratch', v: [A('No win', 'scratch')] },
      { label: 'Foul: the ball comes back', now: 'foul', v: [{ k: 'A', name: 'Buzzer', c: 'foul' }] },
      { label: 'Losing a table', now: 'm-fail', v: [A('Falling line', 'fail')] },
      { label: 'Heart lost', now: 'heart', v: [{ k: 'A', name: 'Crack', c: 'heart' }] },
      { label: 'Run over', now: 'runover', v: [{ k: 'A', name: 'Last line', c: 'runover' }] }
    ]
  },
  {
    id: 'K5', group: 'sound', kind: 'sound', title: 'Things on the table',
    effort: 'M', riskLevel: 'Low',
    problem: 'Today a mine, a kicker and a hard rail share one thud, the bomb shot plays the old game-over sound, and portals and cut-ins are silent.',
    proposal: 'One voice each, in the same palette: a rising stab for ×2, a blast with an alarm for the mine, a spring for the kicker, glass bells for the freeze pickup, a riser into a held chord for the freeze, a run up and down for the portal, a pinball bell for bumpers, an 808 boom for the bomb.',
    fits: 'Bible law 1 by ear: what feeds Mult sounds like the MULT stab; hazards buzz.',
    risk: 'The portal needs a new physics notification (the crossing itself is untouched; check-portal stays the gate).',
    sounds: [
      { label: '×2 ring', now: 'x2', v: [{ k: 'A', name: 'Times two', c: 'x2' }] },
      { label: 'Mine', now: 'mine', v: [{ k: 'A', name: 'Blast and alarm', c: 'mine' }] },
      { label: 'Kicker', now: 'kicker', v: [{ k: 'A', name: 'Spring', c: 'kicker' }] },
      { label: 'Freeze pickup', now: 'ice', v: [{ k: 'A', name: 'Glass bells', c: 'ice' }] },
      { label: 'Freeze on, then off', now: 'freeze', v: [A('Hold and release', 'freeze')] },
      { label: 'Portal', now: 'portal', v: [{ k: 'A', name: 'Through', c: 'portal' }] },
      { label: 'Bumper', now: 'bumper', v: [{ k: 'A', name: 'Pinball bell', c: 'bumper' }] },
      { label: '+1 shot ring', now: 'plus', v: [{ k: 'A', name: 'Extra', c: 'plus' }] },
      { label: 'Bomb shot', now: 'bomb', v: [{ k: 'A', name: 'Boom', c: 'bomb' }] },
      { label: 'Ability cut-in', now: 'cutin', v: [{ k: 'A', name: 'Riser and stamp', c: 'cutin' }] }
    ]
  },
  {
    id: 'K6', group: 'sound', kind: 'sound', title: 'Menus, the shop and the new animation beats',
    effort: 'S', riskLevel: 'Low',
    problem: 'Menu taps are silent, the table card borrows the strike sound, and buy, hold and achievement share one voice. The effects you approved in round 1 (the rack rezzing in, the home screen booting) have no sound yet.',
    proposal: 'A bright blip on every button. A riser and a kick for the table card. A cash register for a buy, slowing reels for a reroll, coins back for an undo, a four-bell jingle for an achievement. A climbing bell per ball as the rack rezzes in, and a three-bell fanfare when the score passes the target.',
    fits: 'Short and quiet next to the table sounds, in the same palette.',
    risk: 'Low.',
    sounds: [
      { label: 'Menu taps and Back', now: 'tap', v: [A('Blips', 'taps')] },
      { label: 'Table card', now: 'card', v: [{ k: 'A', name: 'Riser and kick', c: 'card' }] },
      { label: 'Shop: buy', now: 'buy', v: [{ k: 'A', name: 'Cash register', c: 'kaching' }] },
      { label: 'Shop: reroll', now: 'reroll', v: [{ k: 'A', name: 'Reels', c: 'reroll' }] },
      { label: 'Shop: undo', now: 'sell', v: [{ k: 'A', name: 'Coins back', c: 'sell' }] },
      { label: 'Achievement', now: 'ach', v: [{ k: 'A', name: 'Jingle', c: 'ach' }] },
      { label: 'Table out, table in', now: 'tables', v: [A('Out and in', 'tables')] },
      { label: 'The rack rezzes in (5 balls)', now: null, v: [{ k: 'A', name: 'Climbing bells', c: 'rezRun' }] },
      { label: 'Score passes the target', now: null, v: [{ k: 'A', name: 'Fanfare', c: 'target' }] },
      { label: 'Home screen boots', now: null, v: [{ k: 'A', name: 'Boot', c: 'menuBoot' }] }
    ]
  },
  {
    id: 'KQ', group: 'sound', kind: 'table', title: 'A question: recorded sounds instead of synthesized ones?',
    effort: 'M', riskLevel: 'Med',
    problem: 'Everything above is still synthesized in code, like every sound in the game today. That keeps the game at zero audio files and lets pitch follow the score, but a synthesized bell is not a real slot machine\'s bell. If these still sound artificial to you, more synthesis is unlikely to fix it.',
    proposal: 'Approve this card and round 3 uses real recordings for the signature sounds (slot bells, coin payouts, a reel stop, a kick, a clap, a crash), licensed from a sound library, with synthesis kept only where pitch has to follow the game (the climbing notes). About ten short files, roughly 200 to 400 KB in total. Reject it and sound stays fully synthesized.',
    fits: 'Either way the palette is the one above; this only changes where the raw sound comes from.',
    risk: 'It ends "no audio files ship", adds a small download and a licence to keep track of, and I would need you to choose or approve the source library before I use it.'
  },

  /* ------------------------- the target banner ------------------------- */
  {
    id: 'U2a', group: 'ui', kind: 'clip', clip: 'target-under', title: 'Banner under the TARGET line',
    effort: 'S', riskLevel: 'Low', toggle: "target: 'under'",
    problem: 'Round 1\'s banner sat on top of the TARGET figure. You liked the moment and said it cannot cover the target.',
    proposal: 'The same chip, one line lower: under the TARGET figure, just below the top band. If an achievement plate is showing there, it sits under the plate. The bar still takes its sweep of white and the ring.',
    fits: 'Closest to the bar it is about, and it keeps to the top band\'s side of the table.',
    risk: 'It shares the strip under the top band with achievement plates; when both fire it drops lower, onto the head of the table.',
    captions: ['The bar fills; a small tick appears.', 'TARGET BEATEN under the target line.'],
    soundExtra: [[0.45, 'target']]
  },
  {
    id: 'U2b', group: 'ui', kind: 'clip', clip: 'target-band', title: 'Banner as a band across the head of the table',
    effort: 'S', riskLevel: 'Low', toggle: "target: 'band'",
    problem: 'The same brief: make passing the target a moment without covering the target.',
    proposal: 'A band of light the width of the table wipes on across its head rail, says TARGET BEATEN, and wipes off after a second.',
    fits: 'The biggest of the three and clearly on the table, not the HUD, like the FULL POWER band.',
    risk: 'It crosses the top pockets and any ball sitting on the head rail for a second.',
    captions: ['The bar fills; a small tick appears.', 'A band wipes across the head of the table.'],
    soundExtra: [[0.45, 'target']]
  },
  {
    id: 'U2c', group: 'ui', kind: 'clip', clip: 'target-tag', title: 'Banner as a tag beside YOUR SCORE',
    effort: 'S', riskLevel: 'Low', toggle: "target: 'tag'",
    problem: 'The same brief.',
    proposal: 'A small BEATEN tag pops beside the score figure itself and goes after a second. Nothing appears below the top band.',
    fits: 'The quietest of the three: the number that did it wears the news.',
    risk: 'Small. On a narrow phone it sits close to the mission text on the right.',
    captions: ['The bar fills; a small tick appears.', 'A BEATEN tag beside the score.'],
    soundExtra: [[0.45, 'target']]
  }
];
