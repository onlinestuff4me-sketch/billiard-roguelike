# tools — measuring the boards instead of guessing at them

Every board in this game is a claim: *there is a shot here, a beginner can find
it, and it teaches the thing the card says.* Three times that claim shipped
false:

- **the bank board** asked for a shot that a sweep of every heading at every
  power could make **once in 2160 attempts**;
- **the walls board** lost its scoring rule in a rewrite and could never
  complete at all;
- **the budget board** demanded two balls in one stroke — **seven solutions in
  the same 2160** — and said nothing at all when you pocketed one.

None of those were visible from playing the board a few times. All three were
obvious within seconds of measuring it. So the boards are measured.

## `npm run verify`

```
npm run verify                     # every board
npm run verify -- --board bank     # one board
npm run verify -- --fine           # 0.25° sampling instead of 0.5°
npm run verify -- --json           # machine-readable
```

It boots the built game in a headless browser, drives its **actual**
`PhysicsSystem` — the same code a player's shots go through, not a
re-implementation that could drift — and for each board reports the contiguous
ranges of aim heading that satisfy that board's own pass rule.

A **range** is the unit that matters. A shot that works at exactly one sampled
heading is not a shot a human can play, and reporting it as a solution is how a
one-degree shot ends up in a tutorial.

Two thresholds, both drawn from what went wrong before:

| check | meaning | fails when |
|---|---|---|
| **WIDEST** | the widest working range | `< 2°` — real, but unteachable |
| **REACH** | how far the board's resting aim sits from a working range | `> 12°` — the board is unsigned, not hard |

Boards with a shot budget get a third check: a beam search over consecutive
strokes that confirms the rack can actually be **cleared inside the budget the
card promises**. Each stroke leaves the cue ball somewhere new, so stroke two is
played from a table stroke one chose — exactly the thing a player has to plan,
and exactly the thing a single-stroke sweep cannot see. It prints the route it
found.

Exit code is non-zero if any board fails, so this belongs in CI.

## `npm run coach`

`verify` proves a board **can be solved**. This proves the other half: what the
tutorial *does* when a stroke goes wrong, and whether the sentence the player
then reads describes the table in front of them.

```
npm run coach
```

It plays real strokes through the boards' own rules and reads the table and the
band afterward. Both halves were wrong and neither was visible from a sweep:

- **the stroke was charged twice.** A scratch on the four-in-three board ran the
  ordinary miss path — cue home, *whole rack rebuilt* — so every ball already
  cleared stood back up while the shots spent clearing them stayed spent. The
  attempt was neither restarted nor continued; it was left in a position the
  board could not be won from.
- **the band said "Down"**, then said it again over the top of the scratch
  correction, because the progress line was written before the verdict was.

It also holds the boards to one vocabulary. A ball that goes in a pocket is
**pocketed** — not "down", not "potted" — and a band that reaches for a second
name for the same event fails the run, because a lesson that calls one thing
two things has taught the player a synonym instead of a game.

The scratch and the pot it needs are **found, not hard-coded** — the boards'
geometry is free to move, and a fixed heading quietly stops testing the thing it
was written for the first time it does.

It also holds the boards to their promises:

- **A lit pocket means "put a ball in here".** A board that lights one and
  passes the player for something else is lying. Two were: the angled
  combination and the bank, both judged on reaching a ball while their felt
  named a corner. The check found the second one the day it was written for the
  first.
- **A stored solution has to solve the board.** Every board carries `solve`, a
  heading, and the game teaches it twice — the cue swings onto it after a miss,
  and the coach route is drawn from it. Two boards had drifted off theirs: the
  bank's scratched at every power, and the four-in-three board's pocketed
  nothing at all.
- **Every board draws its route** before anything is asked of the player.

## `npm run layout`

Four viewports, from a 360px phone up. Nothing may cross the edge of the
screen, a row that is meant to be centered has to be, buttons sharing a row have
to be one width, and in a lesson the table must start below the coaching band.

The menu's three secondary buttons were a flex row of items each carrying
`width: 100%`. A flex item will not shrink below its min-content width, so
three buttons each asking for the whole row — one holding the unbreakable word
SETTINGS — could not fit and ran past the row's own right edge. On a 360px
phone that put SOUND ON off the side of the screen. Obvious in a screenshot,
invisible in a diff.

## `npm run palette`

Boots the game, renders a board, reads pixels. It measures three different
questions, and the first version of it measured none of them:

| | what | floor |
|---|---|---|
| **apart** | every pair of balls that can share a table, in normal vision and simulated protanopia, deuteranopia and tritanopia | CIE76 dE |
| **visible** | each ball against the felt and against the obsidian | WCAG 1.4.11, 3:1 |
| **readable** | each numeral against the ground it is printed on | WCAG 1.4.3, 4.5:1 |

The second and third are why a player could report a ball as unreadable while a
palette check passed: it was measuring only whether the balls differed from
*each other*. Sampling runs at a phone's pixel ratio, because a numeral four
device-pixels tall has no pure-ink pixel in it and a contrast measured there
reports the limits of the sampling rather than the design.

`npm run palette -- --pick` searches the **rendered** gamut: 432 candidates put
through the real renderer and sampled back, filtered by the floors above and by
the hue families the game has already spent (red means it hurts, green means a
pick-up, cyan is your ball), then the four with the widest worst-case
separation. Choosing hexes by eye, or by distance between source values, is how
this palette went wrong twice.

## `npm run scoring`

The only check here that needs no browser: `Rules.js` is plain arithmetic. It
exists because of a report that banks after a ball went down were counting as
extra multipliers.

They were not being *paid* — points are paid at the instant a ball drops, at
the multiplier standing then. But the stroke's ledger line reported the
multiplier the ladder had **reached**, and the run's best-multiplier stat
recorded it too. The number the player was shown was the number they were told
they had been paid at, and it was wrong — which is the same as being paid
wrongly, from where they sit.

## `npm run find-board -- <board>`

`verify` answers *is this board solvable as authored*. This answers the
question before it: **where should the balls go** so that the shot the card
describes is a shot a beginner can find. It sweeps candidate placements, and
for each one sweeps every heading at two powers through the real physics,
reporting the widest **contiguous window** of heading that satisfies the goal.

It exists because a board was caught claiming something it did not check, and
the honest fix — require the pot the card names — was rejected on a search of
*twenty* layouts that found nothing wider than 2°. Twenty layouts is not a
search. Run properly it produced two results worth having:

- **the plant board.** 320 placements over the middle of the table confirmed
  the verdict for combinations played the long way — a pot's tolerance falls
  off as one over the distance the object ball travels — and then found **6°**,
  three times the playable floor, the moment the second ball was parked a
  ball's width off a pocket mouth. The board requires the pot now.
- **the budget board.** Three families, about 550 placements, looking for two
  balls in one stroke: two in a line at a pocket, two in a line at the cue, two
  hanging on the mouth together. The widest window anywhere was **2°**. A
  knocked ball carries its own drag, so once the first ball has taken the
  impulse there is nothing left in the second. A board cannot ask for a shot
  the physics does not hand out, so that board's budget was changed to stop
  needing one.

## In the editor: `/tool`

The same instruments, in the place a board is actually authored. `npm run dev`
and open `/tool` — the editor has always placed balls; it can now say whether
the placement is any good, and it answers by **running the real game in a frame
beside the canvas** and driving these same probes. There is no physics in the
editor and there never will be: an editor with its own copy of the thing the
game is made of would be the one that looked authoritative the first time the
two disagreed.

| | answers | driven by |
|---|---|---|
| **Measure** | every run of heading that satisfies the board, round a dial, with the widest, where `solve` falls, and how far the resting aim has to travel to reach one | `__simSweep`, an arc at a time |
| **Daylight** | the closest pair of balls, live, while you drag one — plus the gap to the cue ball and how many balls are hidden behind the instruction card | the radii in `config.js`, after `RULES.pieceScale` |
| **Play it** | one heading played on the real table: what went down, how many rails, and whether the *preview* drew the same shot | `__simAim` |
| **Clear the rack** | whether the rack comes down inside the board's shot budget, and the route that does it | `__simPlan` |
| **Ship** | writes the measured run into the lesson as its `window`, so the coach's arrows light up on headings that work | the sweep it just ran |

A sweep is real work — a few hundred headings at six powers, each played to a
standstill — so the editor asks for 30° at a time and yields a frame between,
which is why the progress bar moves and the canvas keeps drawing. At 0.5°, the
step `verify` uses, a board takes about fifteen seconds and comes back with the
number `verify` will come back with.

`npm run editor` proves exactly that: it drives the editor's own buttons in a
headless browser and fails if the run it measures is not the window stored in
`lessons.json`, if the stored solve does not pot, or if **Ship** cannot be
clicked — which it could not, once, because the game's own frame was laid out
on top of it.

## `npm run foul`

The mission can refuse a pot — the 8 before its turn, and under strict order any ball
that is not the next one — and a refusal that arrives AFTER the stroke is spent reads as
a bug however correct it is, because the preview had already drawn the shot. The line
never lies is the pillar; a line that draws a pot the game will not accept is the line
lying in the only way it still could.

So the preview asks the mission the same question the pot will ask, over the table each
earlier pot leaves behind, and this sweeps every heading through the real game and holds
the drawn line to that verdict three ways at once: whether there is a refusal, which leg
it is about, and the words the player is shown. Then it hands the HUD a snapshot
directly and checks the mission block draws it.

An earlier version drove a real thumb across the glass — press, drag, read. It worked
two runs in three: a heading is EASED toward, so the line a hand settles on is a
fraction off the one the sweep found, and a fraction is enough to sink a different ball.
The thumb is a good way to test the input and a bad way to test a verdict.

## `npm run portal`

A portal is the first thing on this table whose route is not a line: a ball whose
center reaches one ring is translated by the vector between the two, keeping its
heading, its speed and its offset from the ring's center. Two pieces of code have to
believe exactly the same thing about that — the table, which resolves it at the
crossing inside a sub-step, and the preview, which solves the crossing on the drawn
line — and the whole value of this game's aiming rests on them agreeing.

This adds a pair to a lesson table at run time and sweeps: every heading, drawn and
then played, compared on the two things a preview is read for. It found the bug it
was written to find. The translation lands a ball exactly ON the far ring, which is a
floating-point coin toss between inside and outside — and just outside, moving
inward, is a fresh entry, so the preview went through, came straight back, and drew
the rest of the shot from where it had started. **77.6%** of headings through a
portal agreed before the fix and **100%** after it.

## `npm run release`

The one thing a preview cannot promise on its own: that the ball leaves along
the line it drew. It presses, drags, lets the aim settle, and then lifts the way
a thumb really does — with the `pointerup` carrying coordinates the last
`pointermove` never had — and fails if the shot moves by more than a quarter of
a degree.

It was written against a live report and reproduced it immediately: a five-pixel
roll on the lift moved the shot **4.5°**, twelve pixels moved it **10.6°**, and
the error accumulated across strokes. The tightest lesson window on this table
is 2.5°. See docs/AIMING.md §6b.

## `npm run flash`

The frame a lesson ends on. The tutorial's clock runs at the top of a frame and
the table is simulated further down it, so the frame in which the cue ball
finally stops is one the lesson has already been through believing the shot is
still in flight — a board that is live, a lesson not yet called, a ball at rest.
Every condition the resting preview asks for is met, so it draws a fresh cue
line across a finished shot, and the next frame the lesson ends and takes it
away. That is the one-frame flash the report describes.

It plays three boards' own solutions through the release handler and records
every call that draws the line, rather than sampling for a frame too short to
sample: on the unguarded code the gap drew on **angle, combo and bank alike**,
and `Tutorial.resolving` — launched, and not yet judged — closes it.

## How it decides whether a stroke passed

Wherever the game already decides something, the harness **asks the game**. A
board's pass condition is evaluated by calling the board's own `pot` predicate
and reading its own flags (`handoff`, `bankThenHit`, `clearRack`) — not by
re-expressing what the board means. A verifier with its own opinion about the
rules will eventually be confidently wrong about a board that changed
underneath it.

## Files

- `sim.mjs` — boots the game, manages the preview server, exposes the driver.
- `harness.js` — injected into the page; snapshot/restore, one fully-resolved
  stroke, the sweep, and the multi-stroke beam search.
- `verify-boards.mjs` — the CLI and the thresholds.
- `check-coach.mjs` — what the boards say and do, and whether they mean it.
- `check-palette.mjs` — the ball colors and contrasts, out of the framebuffer.
- `check-layout.mjs` — nothing off the edge, at six viewports.
- `find-board.mjs` — where should the balls go, searched rather than guessed.
- `check-scoring.mjs` — the ladder pays for what happened (no browser needed).
- `check-editor.mjs` — the editor's instruments agree with these ones.
- `check-foul.mjs` — the line goes red before the stroke, not after it.
- `check-portal.mjs` — a line through a portal is still a promise.
- `check-release.mjs` — letting go does not move the shot.
- `check-flash.mjs` — a finished lesson draws nothing.
- `check-analytics.mjs` — anonymous stats end to end: game → /api/events → /api/stats → dashboard (see docs/ANALYTICS.md).
- `../tool/measure.js` — the editor's side of it: the frame, and the driving.

## Beyond the tutorial

Nothing here is tutorial-specific except where it finds the board. `__simSweep`
and `__simPlan` take any table the game can be put into, so the same machinery
answers "is this generated room solvable in its stroke budget?" — which is the
question every procedurally generated room in the run silently assumes a
"yes" to.

- `check-aim-run.mjs` — the aim line's promise on the twelve run tables: plays every drawn heading the way a frame of the game does (`--mode frame60|frame120|slow`) and compares pots and scratches. Floor 100%.

## `tools/capture` and `tools/review` — the polish plan's clips and review page

- `capture/lib.mjs` — records the real game on a **stepped clock**: timers, frames and every CSS/WAAPI animation run off one counter the recorder steps, so a clip plays evenly however slowly a headless GPU draws. `open()`, `run(ms)`, `record(file, ms)`.
- `capture/clips.mjs <out>` — each animation proposal recorded twice, today and with its prototype on (`src/ui/Polish.js`), plus a log of the sounds played, by time.
- `capture/levels.mjs <out>` — each redesigned table's measured line played on the old and the new layout.
- `review/items.mjs`, `review/levels.json` — the plan as data. `review/build.mjs <out> <clips>` writes `docs/POLISH_PLAN.md` and the review page (`index.html`, `data.js`, `sound.js`, `clips/`), which is published as an artifact.

Needs `npx vite build` first and `CHROMIUM_PATH` pointing at a Chromium.

## review/sfx_measure.py

Counts the hits in a recording and cuts it to one (`measure <files>`, `cut <in> <out.wav> [cap]`, `whole <in> <out.wav>`). Needs ffmpeg and numpy. `review/sfx4.json` lists the round 4 candidates and their packs; `review/build4.mjs` builds that review page.

## check-power-hold.mjs

Plays full-power shots through the real frame loop with the full-power hold off and on, and fails if any ball ends somewhere else. Also lists which recorded sounds loaded. Needs a build (`npx vite build`).
