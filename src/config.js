/**
 * config.js — single source of truth for balance, feel and palette.
 *
 * Nothing in here imports anything. Every system reads its numbers from this
 * file so the whole game can be re-tuned without touching gameplay logic.
 * World units are "table units": the arena is 18 x 32 (a true 9:16 rectangle),
 * so 1 unit is roughly the radius of a small enemy.
 */

/* ------------------------------------------------------------------ *
 * ARENA — fixed 9:16 portrait table
 * ------------------------------------------------------------------ */
export const ARENA = {
  width: 18,
  height: 32,
  get halfW() {
    return this.width / 2;
  },
  get halfH() {
    return this.height / 2;
  },
  /** Visual thickness of the rail cushions (purely cosmetic). */
  railThickness: 0.55,
  /** Camera pulls back past the rails so the cushions stay fully visible. */
  viewPadding: 1.7,
  aspect: 9 / 16
};

/* ------------------------------------------------------------------ *
 * TIME — dilation, hit-stop and the fixed-step physics budget
 * ------------------------------------------------------------------ */
export const TIME = {
  /** Real-time scale. */
  normal: 1.0,
  /**
   * Aiming stops the world outright rather than slowing it.
   *
   * At 0.2 the table still crept while you lined a shot up, so a plan made at
   * the start of an aim was subtly wrong by the end of it. A full stop makes
   * the preview a promise: what you see is exactly the table you are shooting
   * into. Focus still drains on real time, so it remains a resource.
   */
  bullet: 0,
  /** Seconds (real time) to blend into / out of bullet-time. */
  dilateIn: 0.07,
  dilateOut: 0.16,
  /** Frame clamp so an alt-tab does not teleport everything. */
  maxFrameDt: 1 / 25,
  /** Fixed physics step (scaled time). Sub-stepped for tunnel-free sweeps. */
  fixedStep: 1 / 180,
  /** Safety valve: never run more than this many sub-steps per frame. */
  maxSubSteps: 8,
  /** Hit-stop freezes the whole simulation for these durations (real time). */
  hitStop: 0.03,
  hitStopCrit: 0.06,
  /** Room-clear / boon-modal beats. */
  clearPause: 0.35
};

/* ------------------------------------------------------------------ *
 * FOCUS — the bullet-time resource
 * ------------------------------------------------------------------ */
export const FOCUS = {
  /**
   * Maximum seconds of slow-mo held in the gauge.
   *
   * Slow-mo is the most enjoyable part of the loop, so the gauge is deliberately
   * generous: a full tank is over four seconds of real thinking time, and the
   * drain is slow enough that a careful aim never feels rushed. Focus still
   * matters as a resource — it just stops being the thing that ends your fun.
   */
  max: 4.5,
  /** Drain per second of real time while aiming. */
  drainPerSecond: 0.5,
  /** Passive trickle while not aiming. */
  regenPerSecond: 0.85,
  /** Refunds. */
  onKill: 0.6,
  onChainHit: 0.25,
  onWallSplat: 0.5,
  onCarom: 0.4,
  onRoomClear: 4.5,
  /** Below this you cannot start a new aim (prevents stutter-aiming). */
  minToAim: 0.1
};

/* ------------------------------------------------------------------ *
 * PLAYER — the cue ball
 * ------------------------------------------------------------------ */
/**
 * SHOT MODIFIERS (juice batch 2, on trial): what a shot can carry besides a
 * heading and a power. All of them are played by the same physics the aim
 * preview plays, so the drawn line still shows exactly what happens.
 *
 *   curve   Curve Shot: the cue ball's heading turns as it rolls, until it
 *           touches anything (masse). -1..1, left to right.
 *   spin    follow (top, +) or draw (back, -) after the first ball it hits,
 *           and side spin (english) that bends it off each rail.
 *   bomb    the first ball the cue ball hits blows up, throwing every ball
 *           near it outward.
 */
export const SHOT = {
  /**
   * Turn rate of a full curve at the start, radians per second (review round
   * 3: "dramatic enough to see in the aiming lines"; it was 1.6).
   */
  curveRate: 2.6,
  /** ...fading with this time constant (seconds), so the bend is strongest early. */
  curveFade: 1.1,
  /** Follow or draw: speed added along the shot's line after the first hit, as a share of the impact speed. */
  follow: 0.55,
  /** Side spin: degrees the cue ball is turned off a rail at full english; it fades a third each rail. */
  sideDeg: 16,
  sideFade: 0.62,
  /** The blast: radius (table units) and the speed it gives a ball at its center. */
  bombRadius: 6.5,
  bombSpeed: 20,
  /** Charges of each ability a table starts with, when owned. */
  curveCharges: 2,
  bombCharges: 1
};

export const PLAYER = {
  radius: 0.62,
  maxHp: 100,
  /**
   * Where the ball starts, as a fraction of the table height measured up from
   * the bottom rail. Low enough to keep the table ahead of you, high enough to
   * leave room *behind* the ball for the cue — the draw needs somewhere to go.
   */
  spawnFromBottom: 0.3,
  /**
   * DRAW TO LOAD.
   *
   * Power is the DRAW: how far the cue is pulled back along its own axis.
   * Pulling straight away from the ball loads the shot without touching the
   * angle, which is the motion a player already makes at a real table.
   */
  launchSpeed: 40,
  launchSpeedMin: 24,
  launchSpeedMax: 56,
  /** Power floor, so the shortest draw is still a real shot rather than a dud. */
  minPower: 0.32,
  /** Velocity damping (per second, multiplicative) in each state. */
  /**
   * A STROKE HAS TO END.
   *
   * At 0.26 a full-power shot carried 170 units — ten crossings of an 18x32
   * table — and took eleven seconds to come to rest. That was fine when a
   * launch was just a move; it is unplayable when the launch IS the turn and
   * the player is waiting to take the next one. At 0.9 a max shot runs about
   * 60 units, which is three crossings: still a proper pinball route, and it
   * lands within a whisker of the 46 units the trajectory preview draws.
   */
  dragLaunched: 0.9,
  dragIdle: 2.6,
  /** Below this speed a launched player settles back to IDLE. */
  settleSpeed: 2.2,
  /** Contact damage of a full-power cue strike before multipliers. */
  strikeDamage: 22,
  /** Damage scales with impact speed relative to this reference. */
  referenceSpeed: 34,
  /**
   * Speed retained when passing through a body the strike just destroyed.
   *
   * Surviving bodies are no longer pierced — they are resolved with a real
   * two-body impulse (PHYSICS.ballRestitution). Momentum transfer and rebound
   * speed now fall out of that solve rather than being dialled in here, which
   * is what lets the aim preview promise the outcome.
   */
  pierceRetention: 0.9,
  /** Emergency dash (quick flick, no slow-mo). */
  dashSpeed: 30,
  dashDuration: 0.2,
  dashCooldown: 0.75,
  /** Invulnerability window granted by a launch, in scaled seconds. */
  iFrameGrace: 0.12,
  /** Contact damage taken from a chaser body-check. */
  touchDamage: 9,
  touchInterval: 0.6,
  /** Ribbon trail. */
  trailPoints: 26,
  trailWidth: 0.5,
  trailMinSpeed: 4
};

/* ------------------------------------------------------------------ *
 * PHYSICS — billiard response
 * ------------------------------------------------------------------ */
export const PHYSICS = {
  /**
   * Rail rebounds a launch survives before it is forced to settle.
   *
   * Kept high on purpose: a ball that stops dead at a cushion reads as a bug,
   * not a rule. Friction (PLAYER.dragLaunched) is what actually ends a stroke;
   * this is only a safety valve against a perfectly periodic orbit.
   */
  baseMaxBounces: 6,
  /** Energy retained by the player on a rail rebound. */
  wallRestitution: 0.96,
  /** Energy retained by a knocked enemy on a rail rebound. */
  enemyWallRestitution: 0.82,
  /** Energy retained on an obstacle rebound. */
  obstacleRestitution: 0.94,
  /**
   * Restitution for ball-vs-ball impulses (player↔enemy, enemy↔enemy).
   *
   * Near-elastic, so collisions obey the textbook billiard results the aim
   * preview draws: the object ball leaves along the line of centers, and the
   * cue ball departs along the tangent — the 90° rule.
   */
  ballRestitution: 0.96,
  /** Speed above which a knocked enemy splats against a rail. */
  wallSplatSpeed: 16,
  wallSplatDamage: 34,
  /** Object-ball caroms. */
  caromMinSpeed: 12,
  caromDamage: 26,
  /** Fraction of the carom's momentum passed into the secondary target. */
  caromTransfer: 0.7,
  /** Knocked enemies decay to harmless below this speed. */
  knockedSettleSpeed: 5.0,
  enemyDrag: 1.5,
  /** Object balls carry far enough to reach a pocket from mid-table, no further. */
  knockedDrag: 0.8,
  /** Separation bias so resolved circles never re-overlap next step. */
  skin: 0.002,
  /** Backstab window: cos(angle) threshold behind a shielded target. */
  backstabDot: -0.15
};

/* ------------------------------------------------------------------ *
 * CHAIN — cascade multipliers
 * ------------------------------------------------------------------ */
export const CHAIN = {
  /** 1st hit, 2nd hit, 3rd hit, 4th+ hit. */
  multipliers: [1.0, 1.4, 1.8, 2.5],
  /** Seconds (scaled) before an unbroken chain lapses. */
  window: 1.6,
  /** Chain index at which the pentatonic scale wraps an octave up. */
  octaveEvery: 5,
  maxDisplay: 99
};

/* ------------------------------------------------------------------ *
 * TRAJECTORY — aim preview
 * ------------------------------------------------------------------ */
export const TRAJECTORY = {
  /** How far the prediction sweep runs before giving up (world units). */
  maxDistance: 46,
  /* A FALLBACK ONLY. The cue's own preview asks for `player.maxBounces` — the
     number of rails the stroke is actually allowed — because this used to be
     the smaller of the two, and the last two cushions of a long shot were
     simply not drawn: a cue ball that found a pocket on its fifth rail
     scratched with no warning on the felt. This is what `predictTrajectory`
     falls back to when a caller does not say. */
  previewBounces: 4,
  /* How many cushions a STRUCK ball's line follows. It used to be none — the
     leg stopped at the first rail — which made a banked pot invisible to the
     player and, worse, drew a line that said the ball ended there. Two is what
     a plannable shot needs; beyond that the ball has lost most of its speed
     and the line is clutter. */
  objectBounces: 2,
  /* How many balls deep one branch of the chain is followed. Two used to be
     the cap, on the reasoning that a third link is below the noise floor of a
     real shot — but a plant that drops two balls and nudges a third into a
     pocket is a shot the table plays, and a preview that stops at two reports
     it as one pot short. */
  chainLinks: 3,
  /** Length of the predicted object-ball departure line. */
  caromConeLength: 6.5,
  /**
   * THE DEPARTURE LINE IS NOT A HINT, IT IS THE ANSWER.
   *
   * It used to be a tangent ray of a fudged length (a `tangentCarry` scale on
   * v/drag, clamped into something tidy), and it was wrong twice over. The
   * direction was wrong because the pure 90° tangent only holds for equal
   * masses and perfect restitution; the cue ball is 1.6 to a solid's 1.0, so
   * it keeps about a quarter of its normal component and drifts FORWARD of the
   * tangent. And the length was wrong because a scaled proxy is not a stopping
   * distance. Together they produced the exact failure a player notices: a red
   * scratch warning on a pocket the ball then rolls comfortably past.
   *
   * The line is now the real post-impulse velocity marched through the real
   * table for the real carry distance — banks included. Nothing here to tune;
   * the numbers it needs are the physics constants it already shares.
   *
   * `minDraw` only decides whether a departure worth under a ball's width is
   * worth drawing at all.
   */
  minDraw: 0.35,
  /**
   * The main aim beam is a ribbon mesh, not a line.
   *
   * GPU line width is capped at 1px on virtually every platform, so a
   * "thicker line" has to be geometry. Width also doubles as the power read:
   * the beam swells as the shot charges, and a bright wavefront fills it from
   * the ball outward, so the wind-up is legible without looking at a meter.
   */
  /**
   * How wide a predicted line is, in world units.
   *
   * A line, not the beam: the object-ball legs and the cue's own departure
   * path. They were GPU lines, capped at one physical pixel — a third of a CSS
   * pixel on a phone — and next to a coach road drawn out of triangles they
   * read as absent. About three CSS pixels at the framing this game uses,
   * which is thin enough to aim along and thick enough to find.
   */
  lineWidth: 0.13,
  beamSlices: 48,
  beamWidth: 0.45,
  beamWidthMax: 1.25,
  /**
   * HOW THE FIRST LEG OF THE AIM IS DRAWN, and where power is shown.
   *   'cue'   — the default, picked in review: a line; power is the cue stick
   *             drawn back behind the ball one for one with the thumb, plus
   *             the power ring around the ball, which flashes at full power
   *   'slim'  — a line like the others; power is a ring around the cue ball
   *   'pulse' — a line, with a spark running it as fast as the draw is hard
   *   'beam'  — the original: a ribbon of light that swells with power
   * The player picks in Settings; this is the default.
   */
  aimStyle: 'cue',
  /** The first leg in the quiet styles: a touch heavier than the other lines. */
  leadWidth: 0.17,
  /** The power ring: its stroke, and its clearance from the cue ball's edge. */
  gaugeWidth: 0.16,
  gaugeGap: 0.95,
  /**
   * The cue style's stick, in world units. Longer than the table is wide, so it
   * runs out past the rail the way a real cue does; drawn above the rails, at
   * `stickHeight`, so nothing on the table cuts it off.
   */
  /**
   * THE CUE, ON TRIAL: three looks for the stick, three ways to say full
   * power, three strikes. Settings → Cue, or window.__cue(kind, value).
   *   stickLook    'rod' dark steel and cyan edges · 'classic' maple and
   *                ebony, a real cue · 'hardlight' a construct of light
   *   maxStyle     'flash' ring flash, burst, MAX POWER badge · 'ignite' the
   *                stick heats from the butt and burns at full · 'lock' the
   *                stick kicks and catches, a reticle closes on the ball
   *   strikeStyle  'snap' follow through and fade · 'impact' the table
   *                freezes on contact and the stick bounces off · 'pierce'
   *                the stick carries on through as a bolt of light
   */
  stickLook: 'rod', // picked in review
  maxStyle: 'lock', // picked in review
  strikeStyle: 'snap', // picked in review
  /** Snap's freeze on contact, in seconds: base + extra × power. */
  strikeFreeze: [0.03, 0.05],
  cueOptions: {
    stickLook: ['rod', 'classic', 'hardlight'],
    maxStyle: ['flash', 'ignite', 'lock'],
    strikeStyle: ['snap', 'impact', 'pierce']
  },
  stickLength: 15,
  stickWidth: 0.34,
  stickHeight: 1.4,
  /**
   * When the stick is on the table (from review, after Ultrapool): 'drag' —
   * only while a thumb is down, fading in as you press and out when you let
   * go; 'rest' — always, beaming back in after every shot (round 31).
   */
  stickShow: 'drag',
  /** 'drag': seconds to fade the stick in or out */
  stickFade: 0.16,
  /** 'rest': the stick's return after a shot or a freeze: a beam of light runs out along it, then it fills in. [beam, fill] seconds. */
  stickReveal: [0.22, 0.3],
  stickShaft: 0x335f7c,
  /** The shaft's lit center streak, and the butt. */
  stickShine: 0x9fe8ff,
  stickButt: 0x0e2232,
  /** The stylised shadow's offset (x, z), as if lit from the top left. */
  stickShadow: [0.7, 1.0],
  /** How long the stick takes to snap forward into the ball on release (s). */
  stickStrike: 0.06,
  /**
   * How far the stick slides back over a full draw, in world units. The pad's
   * full travel is INPUT.padRadiusPx (104 CSS px), and the table is drawn at
   * about 20 px a unit on a phone, so 5.2 units keeps the stick moving one
   * for one with the thumb.
   */
  stickTravel: 5.2,
  /**
   * FULL POWER, as a fraction of the thumb's travel across the pad. One number
   * for every way the game says it — the ring closing and flashing, the stick's
   * tip lighting, the MAX POWER badge, the sound — so they land together.
   */
  fullDraw: 0.97,
  /** The beam that fires down the line on release, in the quiet styles (seconds). */
  releaseFlash: 0.32,
  dashLength: 0.42,
  dashGap: 0.3
};

/* ------------------------------------------------------------------ *
 * ENEMIES — archetype stat blocks
 * ------------------------------------------------------------------ */
export const ENEMY = {
  /** "Solids" — red cubes, steady chasers. Cheap chain fodder. */
  solid: {
    id: 'solid',
    label: 'Solid',
    cost: 2,
    hp: 34,
    radius: 0.62,
    mass: 1,
    speed: 3.6,
    accel: 9,
    /** Light enough for the cue ball to pierce straight through. */
    pierceable: true,
    contactDamage: 9,
    scoreFocus: 0.5
  },
  /** "Stripes" — violet octagons that hold range and fire linear shots. */
  stripe: {
    id: 'stripe',
    label: 'Stripe',
    cost: 3,
    hp: 26,
    radius: 0.66,
    mass: 1.15,
    speed: 3.1,
    accel: 7,
    pierceable: true,
    contactDamage: 6,
    preferredRange: 9.5,
    rangeTolerance: 2.0,
    shotInterval: 2.4,
    /**
     * The wind-up. Long enough to read the barrel coming up and get out of the
     * line, short enough that it does not feel like the enemy is posing.
     */
    chargeTime: 0.7,
    /**
     * At 15 an incoming shot was 2.7x slower than your own ball, which read as
     * a drifting bubble rather than a threat. 26 still leaves a real dodge
     * window at the 9.5-unit stand-off — about 0.33s — while looking fired.
     */
    shotSpeed: 26,
    shotDamage: 12,
    shotRadius: 0.26,
    shotLife: 3.2,
    scoreFocus: 0.5
  },
  /**
   * The 8. On a real table it is exactly the same size as every other ball —
   * it is special by color, not bulk. At 1.15 it was 43px across on a phone,
   * nearly double a normal ball, and it ate the felt.
   */
  heavy: {
    id: 'heavy',
    label: 'The 8',
    cost: 6,
    hp: 130,
    radius: 0.64,
    mass: 1.4,
    speed: 1.9,
    accel: 4,
    pierceable: true,
    contactDamage: 16,
    /** Damage multiplier when struck inside the frontal shield arc. */
    shieldMitigation: 0.12,
    /** A banked shot (>=1 rail) ignores the shield entirely. */
    bankBreaksShield: true,
    /** Backstab bonus multiplier. */
    backstabMultiplier: 2.0,
    turnRate: 2.2,
    scoreFocus: 0.9
  }
};

/* ------------------------------------------------------------------ *
 * RULES — the billiards layer: missions, stroke budgets and score
 *
 * The redesign turns every room into a static rack. Nothing moves between
 * strokes, so the pressure is not "something is walking at me" but "I have
 * four strokes and six balls". These are the numbers that hold that up.
 * ------------------------------------------------------------------ */
/**
 * WHAT A POCKET IS CALLED, IN A SENTENCE.
 *
 * Lighting a pocket says WHERE without words, which is why boards do it. But
 * coaching that tells the player what to do next has to name it — "hit the 4
 * into the side pocket" is an instruction; "hit the 4 into the lit one" is a
 * puzzle about the interface. Near and far are from the cue's own end of the
 * table, because that is the end the player is looking from.
 */
export const POCKET_NAME = {
  tl: 'far corner',
  tr: 'far corner',
  ml: 'side pocket',
  mr: 'side pocket',
  bl: 'near corner',
  br: 'near corner'
};

export const RULES = {
  /**
   * ONE MULTIPLIER ON EVERY PIECE.
   *
   * Measured against a real 7ft table the pockets were already right and the
   * balls were oversized: 14.5 ball diameters across the felt against a real
   * 17.6. Scaling the pieces rather than growing the arena means not a single
   * line of authored layout geometry moves. 0.78 lands on real proportions;
   * 0.66 is the floor, because below about 15px across the number on a ball
   * stops being readable on a phone.
   *
   * A per-room ramp on this is the obvious difficulty axis — more fits on the
   * table, angles tighten, nothing new to learn — but that waits until the
   * flat version has been played.
   */
  pieceScale: 0.78,

  /**
   * The table is frozen except while a stroke is resolving. This is the flag
   * every "does anything move on its own?" question routes through, so a
   * future mode can flip it in one place.
   */
  staticTable: true,

  /**
   * A stroke is over when every body on the table is slower than this, or when
   * the timeout expires (a ball trapped in a slow bumper loop must not hang
   * the room).
   */
  settleSpeed: 1.1,
  settleGrace: 0.12,
  /**
   * The tail of a shot is the boring part: a ball drifting at two units a
   * second is not going to reach anything, but it holds the whole turn open.
   * Below `creepSpeed` drag is forced up to `creepDrag`, which brings the
   * table to rest in about half a second without touching the part of the
   * shot anyone is watching.
   */
  creepSpeed: 5.5,
  creepDrag: 3.2,
  /**
   * AND THEN IT STOPS. Below this a creeping ball is put at rest, exactly. A
   * drag only ever approaches zero, so without a floor a stroke "settled" at
   * an arbitrary moment with balls still inching along, and where they ended
   * depended on how long the score presentation happened to keep the table
   * running. With it, every stroke ends the same way, at the same place, and
   * the aim preview (which plays the stroke to rest) can promise it.
   */
  stopSpeed: 0.25,
  strokeTimeout: 14,

  /**
   * The ramp. Each band is `{ fromLevel, rack, strokes }`, read as "from this
   * room until the next band". Rack grows, budget shrinks, and the spare —
   * strokes minus balls — is what the player actually feels.
   *
   *   rooms 1-2   4 balls / 7 strokes   spare +3
   *   rooms 3-4   5 balls / 7 strokes   spare +2
   *   rooms 5-6   5 balls / 6 strokes   spare +1
   *   rooms 7-8   6 balls / 6 strokes   spare  0
   *   rooms 9-10  7 balls / 6 strokes   spare -1
   *   rooms 11+   7 balls / 5 strokes   spare -2
   */
  ramp: [
    { fromLevel: 1, rack: 4, strokes: 7 },
    { fromLevel: 3, rack: 5, strokes: 7 },
    { fromLevel: 5, rack: 5, strokes: 6 },
    { fromLevel: 7, rack: 6, strokes: 6 },
    { fromLevel: 9, rack: 7, strokes: 6 },
    { fromLevel: 11, rack: 7, strokes: 5 }
  ],

  /** The room where the 8 starts having to go last. */
  eightLastFrom: 5,

  /**
   * THE ORDER, AND WHY IT PAYS RATHER THAN DEMANDS.
   *
   * Every mission's rack has a natural order — 1, 2, 3, and the 8 last,
   * because the 8 wears the highest number. Sinking them in that order pays
   * more and is never required, which is the whole design of it: a rule that
   * only takes things away teaches nothing, because a player who does not yet
   * see the order just loses to it. A bonus teaches, because the moment it
   * lands the player learns what the game was hoping for.
   *
   * "The 8 goes last" is the one piece of the order that IS mandatory, from
   * room 5 — so the mandatory version already exists, applied to one ball, and
   * strict mode is that same rule applied to all of them.
   */
  order: {
    /**
     * Extra rungs on the ladder for a pot that is next in order, growing with
     * the streak and capped. One in a row is worth +1, two +2, three or more
     * +3 — on top of the +1 every pot gets — so a run of them is worth much
     * more than the same balls in any other sequence.
     */
    bonusRung: 1,
    streakCap: 3,
    /**
     * The whole rack, in order, with nothing out of place: pays this times the
     * room at the end of it, on its own line of the scorecard. Priced at one
     * saved stroke, deliberately — it should be worth routing for and never
     * worth more than playing well.
     */
    cleanSweep: 50,
    /**
     * STRICT: out of order is a foul, the way an early 8 is. Never on by
     * default and never rolled — it is a mode the player turns on, and it is
     * locked until they have swept a room in order of their own accord. You
     * cannot be asked to promise something you have not done once.
     */
    strict: false,
    /** Where the unlock is remembered. */
    storageKey: 'billiard-strict-order-v1'
  },

  /**
   * POINTS × MULT.
   *
   * A shot builds two numbers as it happens and pays their product. Nothing
   * counts until a ball drops: a pot locks in everything up to it, and
   * whatever the shot does after its last pot is taken back. See Rules.js
   * and specs/product.md.
   */
  score: {
    /** A ball dropping adds its number times this to POINTS. */
    perPip: 10,
    /** A ball the cue ball touched pays this much more POINTS when it drops. */
    perHit: 5,
    /** Every shot left in the budget at room end pays this times the room. */
    savedStroke: 50
  },

  /** Words on the table's score plates that are a choice, not a rule (in review). */
  labels: {
    /** One ball driving another (was KISS; ASSIST picked in review, round 27). */
    kiss: 'ASSIST'
  },

  multiplier: {
    /** Every stroke opens here. */
    base: 1,
    /** The cue ball off a wall. */
    perBank: 1,
    /** One object ball driving another (once per struck ball, per shot). */
    perKiss: 1,
    /** An object ball that took a wall on its way in... */
    bankPot: 2,
    /** ...at least this far from the pocket it drops in (a brush of the jaw is not a bank). */
    bankMinRun: 4,
    /** Every pot after the first in one shot. */
    extraPot: 2,
    /** The bonus zone doubles whatever has been built. */
    goldFactor: 2,
    max: 99
  },

  /**
   * FREEZE FRAME: stop the table mid-stroke and re-aim from where the cue
   * ball got to. Charges come in halves and are capped at three (picked in
   * review). They are earned by shots that pay, never by shots that do not.
   */
  freeze: {
    /** Charges granted by shooting the cue ball into a freeze cell. */
    cellCharges: 3,
    maxCharges: 3,
    earn: {
      /** A ball you hit knocks another one in. */
      combination: 0.5,
      /** Each ball after the first, down in the same shot. */
      extraPot: 0.5,
      /** A shot that pays at this mult or more. */
      bigShotMult: 5,
      bigShot: 0.5
    }
  },

  /**
   * THE SHOP, between every table (decided in review, after Balatro and
   * Gambonanza). Money is CASH, the one thing that carries from table to
   * table; points are only this table's test (RULES.target). Cash is scarce
   * on purpose: most shops you can afford one thing, or skip it to save.
   */
  shop: {
    /** Random upgrades on offer each visit. */
    slots: 4,
    /** Reroll the shelf; the price climbs $1 each time within one visit. */
    reroll: 3,
    rerollStep: 1,
    /** Hold one card for the next shop, at its normal price. */
    hold: 2,
    /** Prices stay flat: scarcity comes from the rising targets. */
    priceGrowth: 0
  },

  /**
   * THE TARGET. Every table has a points target to beat; points start fresh
   * each table. A plain clear (one ball a shot, in order) scores about 785 on
   * the first table and 1,400 by the eighth, so the target starts easy and
   * outgrows plain play around table 8: from there you need upgrades.
   */
  target: { base: 500, growth: 1.18, round: 50 },

  /** What a table pays, in $, and what saving earns (RULES.shop prices it). */
  cash: {
    start: 0,
    /** Beating the target. Missing it pays nothing but interest. */
    beaten: 4,
    /** Per shot left unspent. */
    perShotLeft: 1,
    /** $1 for every this-much you beat the target by (0.25 = 25%)... */
    overStep: 0.25,
    /** ...up to this many dollars. */
    overCap: 5,
    /** Interest: $1 for every `interestPer` held at the end of a table, up to the cap. */
    interestPer: 5,
    interestCap: 5
  },

  /** LIVES (hearts). A table that ends with balls standing costs one; none left ends the run. The target only pays. */
  lives: { start: 3, max: 3 },


  /** Hull damage. Nothing hurts you between strokes — only during resolution. */
  damage: {
    mine: 12,
    /** A ball fired back out of a live pocket, on contact with the cue ball. */
    kickback: 10,
    /** Per ball still standing when the strokes run out. */
    looseBall: 8
  },

  /** Scratching (cue ball into a pocket) voids the stroke's score. */
  scratch: { voidScore: true }
};

/* ------------------------------------------------------------------ *
 * TABLE — pockets and the lit objects on the felt
 * ------------------------------------------------------------------ */
export const TABLE = {
  /**
   * POCKETS ARE ARCHITECTURE.
   *
   * All six are identical and carry no color at all: they are drawn in the
   * table's own materials, with the frame swelling around each mouth and the
   * cushions breaking and flaring into it. That is what stops them competing
   * with the mint and red objects for the same glance — the eye can look for
   * "a hole" without parsing hue.
   *
   * There are no pocket types. Every pocket pays the ball's number; the
   * multiplier, upgrade and hazard effects live on the felt, where color is
   * allowed to mean something.
   */
  pocket: {
    /** A body whose center gets inside this radius is captured. */
    radius: 1.25,
    /**
     * Side pockets sit almost flush with the cushion, so a ball can never get
     * its center to the pocket center. A smaller capture radius keeps the
     * live stretch of rail down to about two units instead of three.
     */
    sideRadius: 1.05,
    /** Corner pockets sit this far in from each rail. */
    cornerInset: 0.9,
    /** Side pockets sit on the long rails, this far in. */
    sideInset: 0.9,
    /**
     * The drawn mouth is wider than the capture radius, so a ball that LOOKS
     * like it is going in, goes in. The visual promise is always more
     * generous than the rule, never less.
     */
    mouthScale: 1.18,
    /** How far the frame swells out past the mouth, as a fraction of the frame. */
    swell: 0.52,
    /** How far the cushion ends splay open toward a pocket. */
    jaw: 0.62
  },

  /**
   * PORTALS — a pair of rings, and the one route that is not a line.
   *
   * A ball whose center reaches one ring is TRANSLATED by the vector between
   * the two: same heading, same speed, same distance off the ring's center.
   * The whole path is picked up and put down somewhere else, which is the only
   * rule here a player can hold in their head while aiming — "through this one
   * is out of that one, parallel" — and the only one the projection can draw
   * without a word of explanation.
   *
   * It is ARCHITECTURE, not a pick-up: authored with the table rather than
   * rolled onto it, never spent, and drawn in the table's own colors because
   * color in this game says what a thing does to your SCORE, and a portal
   * does nothing to your score at all.
   *
   * Called a PORTAL and never a gate, because a gate in this project is a room
   * — the authored puzzle where a mechanic is introduced (see
   * docs/PROGRESSION.md), and "the gate at gate 13 has a gate in it" is a
   * sentence nobody should have to read twice.
   */
  portal: {
    radius: 1.35,
    /**
     * How many times one drawn line may pass through portals. A ball can
     * always be sent back where it came from by a cushion, so without a
     * ceiling a preview could loop; four is more than any real shot uses.
     */
    maxPasses: 4
  },

  /**
   * FELT OBJECTS. One form — a dashed outline around a hollow interior — and
   * two meanings. Mint is a pick-up you want to hit; red is a hazard to route
   * around. The glyph says which one.
   */
  object: {
    radius: 1.5,
    /** Pick-ups, and the room each first appears in. */
    pickups: {
      double: { chance: 0.8, minLevel: 2, label: 'Double' },
      freeze: { chance: 0.5, minLevel: 4, label: 'Freeze frame' },
      upgrade: { chance: 0.45, minLevel: 6, label: 'Upgrade' },
      shot: { chance: 0.4, minLevel: 8, label: 'Extra shot' }
    },
    /** Hazards, likewise. */
    hazards: {
      mine: { chance: 0.55, minLevel: 3, label: 'Mine' },
      // retired from the rolled tables in review ("a bit strange"); set a
      // chance above 0 to bring it back
      kicker: { chance: 0, minLevel: 7, label: 'Kicker' }
    },
    /** At most this many felt objects in one room. */
    maxPerRoom: 3
  }
};

/* ------------------------------------------------------------------ *
 * BALLS — the numbered rack
 * ------------------------------------------------------------------ */
export const RACK = {
  /**
   * Which archetype wears which number. The silhouettes stay exactly as they
   * were — the number is a decal on top, so shape still encodes behavior.
   */
  archetypeByNumber: ['solid', 'solid', 'solid', 'solid', 'stripe', 'stripe', 'stripe', 'heavy'],
  /** The 8 is always the last ball of a rack, and always the heavy. */
  eight: 8
};

/* ------------------------------------------------------------------ *
 * ROOMS — hybrid generation (handcrafted geometry + procedural threat)
 * ------------------------------------------------------------------ */
export const ROOM = {
  /**
   * Threat budget = base + perLevel * (level - 1), capped.
   *
   * The opening is deliberately thin. Room 1 is two Solids on an empty table:
   * enough to show that hitting things is the point, few enough that nothing
   * else competes for attention. Everything else arrives one idea at a time.
   */
  baseBudget: 4,
  budgetPerLevel: 2.2,
  maxBudget: 46,
  /** Waves per room ramp with depth. */
  waveCountByLevel: [1, 1, 1, 1, 2, 2, 2, 3],
  /** Level at which each archetype unlocks — one new enemy at a time. */
  unlock: { solid: 1, stripe: 4, heavy: 6 },
  /** Selection weights per archetype, scaled by level in the director. */
  weight: { solid: 1.0, stripe: 0.65, heavy: 0.4 },
  /** Enemies never spawn within this radius of the player. */
  safeSpawnRadius: 6.5,
  /** Spawn telegraph before an enemy becomes active. */
  spawnTelegraph: 0.55,
  /** Procedural environmental injectors. */
  injectors: {
    bumperChance: 0.55,
    pyreChance: 0.4,
    hazardChance: 0.35,
    maxPerRoom: 3,
    /** First level that can roll injectors — after the core loop has landed. */
    minLevel: 7
  },
  /** Exit doors. */
  door: {
    count: 2,
    width: 3.4,
    height: 1.5,
    /**
     * Inset from the top rail. Tuned so the doors and their reward labels sit
     * clear of the HUD's top band rather than underneath it.
     */
    inset: 2.6
  }
};

/* ------------------------------------------------------------------ *
 * INJECTORS — dynamic environment pieces
 * ------------------------------------------------------------------ */
export const INJECTOR = {
  bumper: {
    radius: 1.0,
    /** Outgoing speed multiplier when the player rebounds off a bumper. */
    boost: 1.28,
    minOut: 20,
    /** A bumper hit refunds a rail bounce, enabling long pinball routes. */
    refundsBounce: true,
    focus: 0.12
  },
  pyre: {
    radius: 1.5,
    /** Multiplier applied once per launch when flying through the pyre. */
    boost: 1.45,
    maxSpeed: 62,
    cooldown: 0.4,
    damageBonus: 0.25
  },
  hazard: {
    /** Damage per second while the player overlaps a hazard strip. */
    dps: 14,
    width: 4.0,
    height: 1.1
  }
};

/* ------------------------------------------------------------------ *
 * BOONS — 4-phase engine
 * ------------------------------------------------------------------ */
export const BOONS = {
  phases: ['launch', 'trajectory', 'impact', 'rebound'],
  /** Cards offered per reward. */
  offerCount: 3,
  /** Rarity roll weights and their stat scalar. */
  rarity: {
    common: { weight: 0.62, scalar: 1.0, label: 'Common' },
    rare: { weight: 0.28, scalar: 1.35, label: 'Rare' },
    epic: { weight: 0.1, scalar: 1.8, label: 'Epic' }
  },
  /** Same boon can be taken again to level it, up to this rank. */
  maxRank: 3
};

/* ------------------------------------------------------------------ *
 * FEEL — camera shake, hit-stop scaling, particles
 * ------------------------------------------------------------------ */
export const FEEL = {
  shake: {
    /** Impulse = momentum * scale, clamped. Toned down a quarter in review. */
    scale: 0.0056,
    max: 0.65,
    /** Exponential decay per second. */
    decay: 7.5,
    frequency: 34
  },
  particles: {
    max: 320,
    sparkLife: 0.55,
    shatterLife: 0.8,
    sparkSpeed: 12
  },
  floatText: {
    life: 0.85,
    rise: 70
  },
  /** Zoom punch on big hits (fraction of ortho height). */
  zoomPunch: 0.028,
  zoomDecay: 6
};

/* ------------------------------------------------------------------ *
 * SCORE_FEED — how each scoring number is presented (src/ui/ScoreFeed.js)
 *
 * Mirrors the Lightline design system's duration and timescale tokens.
 * Seconds of real time, at 1x presentation speed.
 * ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ *
 * MOMENTS — the beats between shots (src/ui/Moments.js)
 *
 * Two treatments of each, to be compared in the real game and then cut to
 * one. Change them in Settings, or with window.__moment(kind, variant).
 * ------------------------------------------------------------------ */
/**
 * HOW BALL NUMBERS ARE DRAWN (medium picked in review, round 19; the numbers were hard to
 * read on a phone).
 *   inset  a light disc in the inner half of the ball, the ball's color all
 *          round it (passes npm run palette as it stands)
 *   medium between the two: the disc about half the ball, as a real pool
 *          ball prints it, with a bigger digit
 *   face   a light face across the whole ball with a digit about twice the
 *          size; the ball's color is carried by its glow ring
 */
export const BALL_NUMERALS = { style: 'medium', options: ['inset', 'medium', 'face'] };

export const MOMENTS = {
  /**
   * A plate for each half freeze charge earned, risen where the shot's tally
   * was and flown into the meter, which holds its old value until it lands
   * (from review: "anytime something changes on the screen we need to
   * telegraph it"). Off, the meter just pulses.
   */
  chargePlates: true,
  /**
   * Seconds an achievement plate is guaranteed on screen before the score
   * screen takes over (from review: it never sits on the score screen, so
   * one earned on a table's last shot holds the screen back this long).
   */
  achievementRead: 2.2,
  /** Ledger: a scanline wipe, then a receipt that counts in line by line (picked in review) */
  clear: 'ledger',
  /** Glitch: red alert, the screen tears, a beam brings the ball back and the cue takes form (picked in review) */
  scratch: 'glitch',
  /** Freeze frame: a flash, then an ice wave stops the table (picked in review) */
  freeze: 'frame',
  /** Boot: strips close, the room number rolls over and holds, the rails trace in (picked in review) */
  transition: 'boot',
  /** Coin rain: every cash line pays out as coins into the wallet, one ding each (picked in review, after Gambonanza) */
  wallet: 'coins',
  options: {
    wallet: ['coins'],
    clear: ['ledger'],
    scratch: ['glitch'],
    freeze: ['frame'],
    transition: ['boot']
  }
};

export const SCORE_FEED = {
  /** The table freezes outright when a number arrives (Lightline event-hitstop). */
  hitStop: 0.09,
  /** A plate popping in beside its cause, and a box jumping as one lands (event-pop). */
  pop: 0.42,
  /** How long the first plate of a shot holds beside its cause (event-hold)... */
  hold: 0.8,
  /** ...each later one this much shorter... */
  holdStep: 0.9,
  /** ...and never shorter than this (event-hold-min). */
  holdMin: 0.4,
  /** A plate flying from its cause into its box (event-flight). */
  flight: 0.34,
  /** World speed while a number presents (timescale-slow). Balls crawl, never stop. */
  slow: 0.12,
  /** A tap runs everything still to come this much faster (timescale-fast). */
  fastSpeed: 2.5,
  /**
   * When numbers show (in review, round 20): 'cash' shows them as each ball
   * drops, cashing in what came before it; 'count' counts the shot once the
   * table stops. Either way the boxes show only what counts.
   */
  style: 'cash',
  /** cash: world speed while a ball waits at the lip (all but a freeze)... */
  brink: 0.02,
  /** ...the beat it holds there once its numbers are in... */
  brinkHold: 0.3,
  /** ...and the time it is given to drop before its own number shows. */
  drop: 0.28,
  /**
   * How a ×-Mult plate (the ×2 ring's) is colored against the +-Mult
   * plates (in review: gold beside orange was too close to tell apart):
   * 'gold' (as it was), 'orange' (one color, the sign tells them apart),
   * 'mint' (the ring's own color).
   */
  xStyle: 'orange',
  /**
   * cash: how far short (table units, not seconds: a hard shot would be
   * frozen far off) the cue ball is stopped before a contact that sinks a
   * ball, and a rolling ball before the pocket it is about to drop in...
   */
  leadDist: 4,
  leadBallDist: 3.5,
  /** ...then the table runs slow enough that the travel and the drop take about this long (real seconds)... */
  travel: 0.85,
  /** ...and never slower than this, or faster than full speed. */
  travelMin: 0.15,
  /** How long a foreseen pot is waited for (real seconds) before it is given up on. */
  expectWait: 4,
  /** The shot's tally flying from the boxes to YOUR SCORE, then counting into it. */
  tallyFly: 0.55,
  tallyCount: 0.45,
  /** count: the first plate's hold on the stopped table, and the shortest. */
  count: 0.5,
  countMin: 0.2,
  /** The pause before POINTS and MULT slam together (slam-breath). */
  breath: 0.4
};

/* ------------------------------------------------------------------ *
 * AUDIO — procedural Web Audio palette
 * ------------------------------------------------------------------ */
export const AUDIO = {
  masterGain: 0.55,
  /** Low-pass corner frequencies: wide open in real time, muffled in slow-mo. */
  filterOpen: 18000,
  filterBullet: 620,
  filterGlide: 0.09,
  /** Pentatonic minor scale (semitones from root) used for chain hits. */
  scale: [0, 3, 5, 7, 10],
  rootHz: 220,
  chainNoteGain: 0.22,
  impactGain: 0.34,
  subGain: 0.5,
  releaseGain: 0.3,
  /** Slow-mo also drops master gain slightly for an underwater feel. */
  bulletGain: 0.78
};

/* ------------------------------------------------------------------ *
 * PALETTE — "Dark Velvet Cyber-Billiards"
 * ------------------------------------------------------------------ */
export const PALETTE = {
  /* ---------------------------------------------------------------- *
   * FIVE CHANNELS. No hue appears in two of them.
   *
   * Color was doing two jobs at once — a cyan pocket and a cyan pick-up
   * shouting for the same glance while meaning different things. It cannot.
   * Form now says what a thing IS; color says only what it DOES to your
   * score. See design/system/Main.dc.html.
   * ---------------------------------------------------------------- */

  /* -- YOU: the cue ball, the aim line, and nothing else -------------- */
  player: 0x22e8ff,
  playerCore: 0xd9feff,
  trail: 0x1fd7ff,
  aim: 0x8ffcff,
  aimGhost: 0x0b8fa6,

  /* -- THE TABLE: architecture. Never on anything you can collect ----- */
  /*
   * THE GRID (Lightline). The bed is a black floor, not felt; its lines are
   * hair-thin and answer impacts; rails are dark bodies with lit edges; a
   * pocket is a void with a lit mouth, never brighter than the cue ball.
   */
  obsidian: 0x02050b,
  /** The floor at its edge, and the void beyond the table. */
  feltDeep: 0x02050b,
  /** The floor at its center. */
  felt: 0x061222,
  /** The minor grid line. */
  feltLine: 0x10304a,
  /** Every third grid line. */
  gridMajor: 0x1a4a68,
  /** A grid line as a ripple passes. */
  gridLit: 0x4fb8dc,
  frame: 0x08131f,
  cushion: 0x0d1d2d,
  rail: 0x08131f,
  /** The lit edge of every rail. */
  railGlow: 0x3a87a8,
  /** Architecture's own glow: rail bodies, pocket halos. Means neither good nor bad. */
  lip: 0x1e4f6b,
  /** The lit mouth of a pocket. */
  pocketRing: 0x5fb4d4,
  /** What is inside a pocket. */
  void: 0x010204,

  /* -- THE RACK: which ball, and nothing more ------------------------- */
  solid: 0xffb340,

  /**
   * ONE HUE PER BALL — AND ONLY FOUR OF THEM, ON PURPOSE.
   *
   * The rack used to be a single channel, every solid amber, on the reasoning
   * that a ball is neither good nor bad. That held while targets were
   * interchangeable and stopped the moment lessons named them: "hit the 4, so
   * it knocks the 1" is a sentence about two specific balls, and on an
   * all-amber table the only thing telling them apart is a numeral ten pixels
   * tall. Two amber routes crossing the same felt are worse — the picture
   * cannot say whose is whose. This is why real pool balls are colored.
   *
   * FOUR, because four is what the space holds. Red is danger, mint is a
   * pick-up, cyan is your own ball, teal is the table and bone is a called
   * pocket; every one of those is a meaning a ball must not accidentally wear.
   * What is left is a little over half the wheel, and under red-green color
   * blindness — around one man in twelve — it collapses further onto a
   * blue-yellow axis. Five hues that survive all of that do not exist. Four do,
   * and a generated rack holds exactly four solids.
   *
   * These are not chosen by eye. `npm run palette` measures every pair that can
   * share a table, in normal vision and in simulated protanopia, deuteranopia
   * and tritanopia, plus each ball against the reserved meanings and against
   * the cloth. It fails the build rather than the player.
   *
   * And color is not the only channel: every ball carries its number in bone
   * on its face. Color is here to make the numeral unnecessary at a glance,
   * not to replace it.
   */
  // 1/6 AND 2/7 MOVED A STEP (2026-11-30, crisp-lit made the default): without
  // the bloom compressing them, amber sat dE 20 from the danger red and pink
  // dE 20 from the cue ball under deuteranopia (floors 24 and 26). The nearest
  // pair that clears every floor in npm run palette: amber 4 dE yellower
  // (was 0xf0c775), pink 7 dE deeper (was 0xe085c2).
  ballInk: {
    1: 0xfad282,
    2: 0xcd73af,
    3: 0xcccc00,
    4: 0x00aaff,
    // 5 TO 7 ARE THE STRIPES, and they repeat the first three hues on purpose.
    // Seven hues that each clear the contrast floor AND stay apart from each
    // other do not exist in this gamut — the picker finds 27 candidates that
    // clear the floor at all, and the best FOUR of them sit a tenth above the
    // separation limit. Pool solved this a century ago: the 1 and the 9 are
    // the same yellow and the band is what tells them apart. So the band is
    // bone now (Enemy.stripeTexture) and it is the mark, not the hue.
    5: 0xcccc00,
    6: 0xfad282,
    7: 0xcd73af
  },
  /**
   * The ink every ball's numeral is printed in.
   *
   * One color, not one per ball, and dark rather than light: dark ink cannot
   * bloom, so it costs the ball none of its color, and one constant makes the
   * requirement on the palette a single clear line — every ball must be light
   * enough to carry it at 4.5:1. See tools/check-palette.mjs.
   */
  ballGlyph: 0x05070a,
  stripe: 0xa05cff,
  /** Stripes are a bone body with a colored band, like a real striped ball. */
  stripeBody: 0xcfdceb,
  eight: 0x14181f,

  /* -- GOOD: every pick-up ------------------------------------------- */
  good: 0x2ef2c4,

  /* -- PICK-UPS wear the color of the counter they fill (from review) -- */
  /** +1 SHOT: the shot counter's amber. */
  shots: 0xffb340,
  /** Freeze charges: the freeze meter's ice. */
  ice: 0xbff4ff,

  /* -- BAD: every hazard --------------------------------------------- */
  bad: 0xff5a3d,

  /* -- SCORE: what each scoring number feeds (Lightline pts / mult) ---- */
  scorePoints: 0xe9f8ff,
  scoreMult: 0xff8a1e,
  scoreMultHot: 0xffc266,
  scoreVoid: 0xff2e7e,

  /* -- neutral ------------------------------------------------------- */
  spark: 0xfff6d8,
  bone: 0xeaf6ff,
  /** Exit doors sit outside the table and use the two ends of the run. */
  door: 0x22e8ff,
  doorAlt: 0xeaf6ff
};

/* CSS-side mirror so DOM UI can share the exact same hues. */
export const CSS_PALETTE = {
  cyan: '#22e8ff',
  good: '#2ef2c4',
  bad: '#ff5a3d',
  amber: '#ffb340',
  violet: '#a05cff',
  /* Mirrors PALETTE.ballInk, so a ball named in coaching copy can be inked in
     that ball's own color rather than in a generic "this is a ball" amber. */
  ballInk: {
    1: '#fad282',
    2: '#cd73af',
    3: '#cccc00',
    4: '#00aaff',
    5: '#cccc00',
    6: '#fad282',
    7: '#cd73af'
  },
  bone: '#eaf6ff',
  obsidian: '#02050b',
  felt: '#061222'
};

/**
 * RENDER LAYERS — what is part of the lit scene, and what is drawn on top.
 *
 * `overlay` is everything that must survive the bloom pass untouched. So far
 * that is the numeral on a ball: at twenty pixels across, a bloomed ball
 * blurs its own glow straight over a one-pixel stroke, and no choice of ink
 * survives it (see numberTexture in src/entities/Enemy.js). Drawn after the
 * composite instead, it is simply there.
 *
 * `crisp` is the lit scene WITHOUT the bloom: drawn in the same pass as
 * `world`, so depth and draw order are unchanged, but left out of the image
 * the bloom is taken from. Only the crisp ball looks (BALL_LOOK) use it.
 */
export const LAYER = { world: 0, overlay: 1, crisp: 2 };

/**
 * HOW A BALL'S EDGE IS DRAWN (from review: "balls seem to morph into each other
 * and into walls"; crisp-lit picked 2026-11-30, with more glow asked for).
 *
 *   current    as shipped before: the ball is in the bloom, with a ground ring
 *              outside its edge (the cue ball's halo, an object ball's marker)
 *              and squash-and-stretch while it moves
 *   crisp      the ball is left out of the bloom and draws its own light: a
 *              solid disc with a bright rim at the edge and nothing outside it.
 *              No ring on the felt, no squash. Edges are antialiased (MSAA).
 *   crisp-lit  crisp, plus a thin glow line on the felt just outside the edge
 *              (about 2 px on a phone, fading out). THE DEFAULT.
 *   crisp-glow, crisp-glow-strong
 *              on trial: a wider, brighter glow (about 4 and 8 px), a dark
 *              hairline between the rim and the glow so the edge stays a line,
 *              and a flare while a ball is hot (struck, or the cue ball rolling)
 *
 * Every glow outside a ball is drawn ON THE FELT with the depth test on, so a
 * neighbor's body and the cushions cover it: it can light the felt between two
 * balls but never another ball or the rail.
 *
 * Read once at startup from localStorage `lightline-ball-look`, which a
 * `?balls=<look>` on the URL also sets. Presentation only: no physics, no
 * preview, no scoring reads it.
 */
export const BALL_LOOK = {
  look: 'crisp-glow', // picked 2026-12-01 (Ball Glow page: C2, medium glow)
  options: ['current', 'crisp', 'crisp-lit', 'crisp-glow', 'crisp-glow-strong'],
  storageKey: 'lightline-ball-look',
  /** The rim: a band inside the edge, from this fraction of the radius out. */
  rimInner: 0.84,
  /** How far the rim is lifted toward white. 0: the ball's own color, unlit, so
   *  brighter than the lit body but no paler (npm run palette samples it). */
  rimLift: 0,
  /** The glow inside the rim: from this fraction of the radius, fading in. */
  innerGlowFrom: 0.5,
  innerGlowOpacity: 0.55,
  /**
   * The glow outside the edge, per look, in fractions of the radius (a ball is
   * about 7 px across the radius on a phone):
   *   outer / outerOpacity  the glow on the felt, fading out
   *   keyline               a dark hairline just outside the rim (0: none)
   *   flare / flareReach    how much brighter, and how much further, a hot
   *                         ball's glow gets (struck, flashing, rolling fast)
   */
  levels: {
    crisp: { outer: 0, outerOpacity: 0, keyline: 0, flare: 0, flareReach: 0 },
    'crisp-lit': { outer: 0.25, outerOpacity: 0.7, keyline: 0, flare: 0, flareReach: 0 },
    'crisp-glow': { outer: 0.6, outerOpacity: 0.85, keyline: 0.1, flare: 0.7, flareReach: 1.0 },
    'crisp-glow-strong': { outer: 1.1, outerOpacity: 1, keyline: 0.1, flare: 1, flareReach: 1.7 }
  }
};
try {
  // `?balls=crisp` on the URL picks a look on a phone and remembers it
  // (`?balls=current` goes back), so a review needs no console.
  const asked = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('balls') : null;
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(BALL_LOOK.storageKey) : null;
  if (BALL_LOOK.options.includes(asked)) {
    BALL_LOOK.look = asked;
    localStorage.setItem(BALL_LOOK.storageKey, asked);
  } else if (BALL_LOOK.options.includes(saved)) BALL_LOOK.look = saved;
} catch {
  /* private mode, or not in a browser */
}
/** True for every look but the old bloomed one. */
export const crispBalls = () => BALL_LOOK.look !== 'current';

/* ------------------------------------------------------------------ *
 * RENDER — presentation toggles
 * ------------------------------------------------------------------ */
export const RENDER = {
  /** Ortho half-height in world units (derived from the arena + padding). */
  get viewHeight() {
    return ARENA.height + ARENA.viewPadding * 2;
  },
  maxPixelRatio: 2,
  /**
   * Bloom is tuned to halo the neon without bleeding onto the felt: the
   * threshold sits above the lit-felt luminance so only emissive objects glow.
   */
  bloom: {
    enabled: true,
    strength: 0.7,
    radius: 0.5,
    threshold: 0.34,
    /** Disabled automatically when the device reports few cores. */
    minHardwareConcurrency: 4
  },
  /** Slight camera tilt sells the 3D primitives without hurting aim reading. */
  cameraTilt: 0.0,
  cameraHeight: 60,
  fogDensity: 0.0
};

/* ------------------------------------------------------------------ *
 * INPUT
 * ------------------------------------------------------------------ */
export const INPUT = {
  /**
   * Aiming is BALL-ANCHORED, the way 8 Ball Pool rotates the cue about the cue
   * ball: the launch direction is the vector from your finger to the ball, not
   * the delta from wherever you happened to touch down.
   *
   * The consequence that matters is angular resolution. With a drag-delta
   * anchor the lever arm starts at zero, so the first pixels of movement swing
   * the aim through tens of degrees — the classic "finicky" feel. Anchored at
   * the ball, the lever arm is your distance from it, so pulling further out
   * buys finer control exactly when you want it: on a long, committed shot.
   */
  /**
   * YOUR THUMB IS THE BUTT OF A CUE THAT RUNS THROUGH THE BALL.
   *
   * Time freezes on touch and the line is drawn from your thumb, through the
   * ball, and out the far side — the direction the ball will travel is simply
   * `ball − thumb`. Put your thumb below the ball and the shot goes up. Slide
   * it right and the far end swings left, exactly as a real cue does when you
   * move the butt.
   *
   * Drawing *back along that axis* loads the shot: how far your thumb sits
   * from the ball is the draw, and the draw is the power.
   *
   * The elegant part is that the metaphor solves the occlusion problem for
   * free. The cue is always behind the ball relative to the shot, so your
   * thumb is never on the stretch of table the shot will cross — you are
   * looking down the cue at your own target.
   *
   * Sensitivity is bounded the same way a real cue bounds it: angular gain is
   * 1/draw, and since a committed shot is drawn well back, the lever arm is
   * long precisely when accuracy matters.
   */
  /**
   * THE PAD FLOATS. THIS IS THE ONE THAT MATTERS.
   *
   * Anchoring the cue's pivot at the BALL is correct at a real table and wrong
   * on a phone, for a reason that only shows up in play: to shoot away from a
   * cushion your thumb has to be between the ball and that cushion, and near
   * the rail there is no room for it — the very shot that needs the most care
   * is the one you cannot comfortably hold.
   *
   * So the pivot is wherever you put your thumb down. Press anywhere, and a
   * ghost pad appears there carrying the cue's own geometry: the ring is the
   * full draw, the knob is the butt, and the line through the middle is the
   * shot. Everything the ball-anchored version bought is kept — the shot still
   * fires AWAY from the thumb, drawing back still loads it, and angular gain is
   * still 1/draw, so a long pull is still a fine one.
   *
   * The pad also re-centers on the first movement out of the dead zone so the
   * heading you had is the heading you keep: see InputManager._seatPad.
   */
  floatingPad: true,
  /**
   * The pad is a CONTROL, so it is measured in thumb-reach, not table units.
   *
   * Sizing it from `maxDraw` put a ring nearly the width of the screen on the
   * felt — honest about the world and useless as a control. These are CSS
   * pixels: `padRadiusPx` is the travel to a fully loaded cue, and the dead
   * zone is how far the thumb may drift before the pad seats and the cue
   * starts to steer.
   */
  padRadiusPx: 104,
  padDeadZonePx: 13,
  /** Below this the direction is degenerate; the last good heading is held. */
  minAimRadius: 0.7,
  /** Draw distance (thumb → ball, world units) mapping to minimum power. */
  minDraw: 1.6,
  /** Draw distance at which the cue is fully loaded. */
  maxDraw: 9.5,
  /**
   * Exponential smoothing time constant (seconds) applied to the aim heading.
   * Long enough to swallow finger tremor, short enough to feel direct.
   */
  aimSmoothing: 0.055,
  /**
   * The ease used when the thumb is barely moving — see InputManager._updateAim.
   * Long enough to average out the pixel grid the samples arrive on, short
   * enough that it still feels like the line is attached to the thumb.
   */
  aimSmoothingFine: 0.17,
  /** Turn rate (per second) at which the ease is fully back to responsive. */
  aimSettleRate: 6,
  /**
   * Emergency dash is a DOUBLE TAP, not a flick.
   *
   * A flick used to share the aim gesture, so any quick, decisive shot was
   * silently eaten and became a dash instead. Separating them means a gesture
   * can never be misread as the other.
   */
  doubleTapMs: 260,
  doubleTapMaxTravelPx: 24,
  /** Movement past this many pixels means the touch was a drag, not a tap. */
  tapMaxTravelPx: 14
};

/* ------------------------------------------------------------------ *
 * PROGRESSION — meta pacing
 * ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ *
 * ONBOARDING — one idea per room, stated plainly, then rewarded
 * ------------------------------------------------------------------ */
export const TUTORIAL = {
  /**
   * The lessons a new player walks, in order (from review): one shot, then a
   * combo. The score, the target and the shop are taught from table 1, on the
   * authored tables in src/data/tables.json.
   */
  sequence: ['angle', 'combo'],
  /**
   * Room banners. These run AFTER the tutorial (see docs/TUTORIAL.md), so each
   * one may only introduce something the tutorial did not.
   *
   * Rooms 1-3 used to repeat lessons the player had just done — and room 1's
   * banner said "hold to charge", which has never been true: power is draw
   * distance alone. The first thing the game said contradicted the last thing
   * the tutorial said, on the only control that matters. Every entry below is
   * now keyed to the room where that thing genuinely first appears.
   */
  lessons: {
    1: { title: 'The Mission', sub: 'Sink every ball · in order pays more, and the shots you save are points' },
    2: { title: 'The Double', sub: 'Orange is Mult · roll through it and the shot is worth twice as much' },
    3: { title: 'Mines', sub: 'Red is bad · they only bite your ball, so go around' },
    4: { title: 'The Freeze', sub: 'Three charges · tap FREEZE while the table is still moving' },
    5: { title: 'The 8 Goes Last', sub: 'Knock it in early and it comes straight back' },
    6: { title: 'The Upgrade', sub: 'Buys you a free pick at the door' },
    7: { title: 'The Kicker', sub: 'Hit it and the nearest ball comes back at you' },
    9: { title: 'Fewer Shots Now', sub: 'Every shot has to knock one in from here' }
  },
  graceSeconds: 3.0,
  /**
   * Multi-hit praise, indexed by hits landed in a single launch.
   *
   * Chaining is the whole game, so it gets the loudest feedback in it: a
   * callout, a shockwave, a zoom punch and Focus back. Reinforcing the good
   * play teaches the mechanic far better than any tooltip does.
   */
  /**
   * Multi-hit callouts used to be adjectives — DOUBLE!, RAMPAGE! — alongside a
   * separate "x1.8" float. Two texts, neither of which said what had been
   * earned. There is now one phrase, built in `hitCallout`: "3 HITS  x1.8".
   */
  praiseFocus: 0.55
};

export const PROGRESSION = {
  startRoom: 1,
  /** Rooms between guaranteed heal offers. */
  healEvery: 3,
  healAmount: 30,
  /** Stat reward magnitudes offered by doors. */
  statRewards: {
    maxHp: 15,
    focusMax: 0.4,
    damage: 0.12,
    bounce: 1,
    /** Extra strokes per room, for the rest of the run. */
    stroke: 1,
    /** Freeze charges granted at the door. */
    freeze: 2
  }
};

/* ------------------------------------------------------------------ *
 * Apply the piece scale, once, here.
 *
 * Every radius that describes a PIECE — balls, the cue ball, pocket mouths,
 * felt objects — is scaled at load rather than at each call site, so there is
 * exactly one place the table's density is decided and no consumer can forget
 * to apply it. Arena size, obstacle geometry and every authored layout stay
 * untouched: the table gets roomier because the things on it got smaller.
 * ------------------------------------------------------------------ */
{
  const k = RULES.pieceScale;
  if (k !== 1) {
    PLAYER.radius *= k;
    PLAYER.trailWidth *= k;
    for (const type of Object.keys(ENEMY)) ENEMY[type].radius *= k;
    TABLE.pocket.radius *= k;
    TABLE.pocket.sideRadius *= k;
    TABLE.object.radius *= k;
  }
}

export default {
  ARENA,
  TIME,
  FOCUS,
  PLAYER,
  PHYSICS,
  CHAIN,
  TRAJECTORY,
  ENEMY,
  ROOM,
  INJECTOR,
  BOONS,
  FEEL,
  AUDIO,
  PALETTE,
  CSS_PALETTE,
  SCORE_FEED,
  RULES,
  TABLE,
  RACK,
  RENDER,
  INPUT,
  PROGRESSION
};

/**
 * TEACHING A NEW CONTROL (from review: "a card that introduces it, tap to
 * continue, then a table where you try it as many times as you want").
 *
 * Before the first table that needs it (or once you've bought it), the game
 * shows a card with the control working, then a practice table: unlimited
 * shots, charges that refill, nothing scored, and a Done button that goes on
 * to the real table. Shown once per device. Freeze is the only control so far;
 * every other upgrade pays more, and its plate shows it the first time.
 */
export const TEACH = {
  freeze: {
    /** the same key the old first-freeze banner used, so neither shows twice */
    key: 'lightline-freeze-taught-v1',
    kicker: 'New control',
    name: 'Freeze frame',
    // one line (from review: "the description needs to be MUCH shorter")
    rule: 'Tap FREEZE while balls are still moving to re-aim and shoot again.',
    stats: [],
    /** recorded on the practice table with a real drag and tap, a finger drawn on */
    demo: { sheet: './teach/freeze-sheet.webp', cols: 15, rows: 10, frames: 150, fps: 25 },
    demoAlt: 'A finger drags to aim and shoots; while the balls roll it taps FREEZE in the corner; the table freezes; the finger drags again to re-aim the cue ball and lets go.',
    go: 'Tap to practice',
    practice: {
      id: 'practice-freeze',
      name: 'Practice',
      spawn: { x: 0, z: 11 },
      // three balls: sink them all and the practice is over (from review)
      rack: [
        { number: 1, x: -4.5, z: 2 },
        { number: 2, x: 4.5, z: -1.5 },
        { number: 3, x: -2, z: -9 }
      ],
      strokes: 99,
      target: 0,
      objects: []
    },
    /** charges in hand while practicing, refilled after every shot */
    charges: 3,
    title: 'Practice · Freeze frame',
    lines: {
      start: 'Shoot, then tap FREEZE while the balls move.',
      frozen: 'Frozen. Drag to re-aim, let go to shoot.',
      missed: 'Tap FREEZE sooner, while they still move.',
      again: 'Sink all three, or carry on when you’re ready.'
    },
    done: 'Continue to next table',
    count: (n) => (n === 1 ? '1 freeze' : `${n} freezes`)
  }
};
