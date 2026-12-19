# Zzle

A programming puzzle game in TypeScript, in the style of RoboZZle. You do not steer the robot directly. You write a small program, press run, and the robot follows it. The goal of each level is to collect every star without stepping off the colored path.

The game has 50 hand-made levels, an endless mode with procedurally generated levels (each proven by a solver to have exactly one minimal solution), and a memory game with an endless ladder and a one-life streak run. It runs in the browser with no framework.

## Run

Requires Node 18+ (Bun is included as a dev dependency).

```
npm install
npm start
```

This serves `index.html` on a local port and bundles `game.ts` and its imports
on the fly. Open the address Bun prints. Run `npm run css` once (or
`npm run css:watch` in a second terminal) so `app.css` exists for the dev
server.

## Test

```
npm test
```

(This runs `bun test.ts`; Bun comes from the dev dependencies.)

Each level stores a reference solution. The test runs every one against the engine and prints a pass or fail line per level. It exits with a non-zero code if any level cannot be won with its stored solution.

Run this after adding or editing levels.

```
npm run test:solver
```

Runs the endless-mode solver's test suite (`solver.test.ts`): determinism of the seeded RNG, solver correctness on hand-built cases, and — for the small hand-made levels — a check that the solver finds a winning program no longer than the stored reference.

```
npm run test:gen
```

Runs the generator's test suite (`gen.test.ts`): every generated level is deterministic, connected, inside the 16×12 canvas, and confirmed winnable by the real engine. The CI workflow runs all three suites.

```
npm run test:pipeline
```

Runs the endless-mode pipeline's test suite (`pipeline.test.ts`): generated
levels are deterministic, ship only with a proven-unique minimal solution, and
the tier's mechanic is load-bearing in that solution.

```
npm run test:daily
```

Runs the daily-challenge test suite (`daily.test.ts`): the date→level mapping
is deterministic and stays inside its tier band, and the streak bookkeeping
handles first solves, consecutive days, missed days and same-day replays. The
CI workflow runs all five suites.

## Endless mode

The third mode tab generates levels forever. Level N is derived from seed N —
nothing is stored — so the ladder is identical on every machine and every run.
A generated level ships only when the exhaustive solver proves it:

- **winnable** (the real engine confirms the program that shaped the map),
- **uniquely solvable at the minimum**: exactly one minimal winning program
  exists (fewest filled slots; programs that play identically — e.g. a
  condition that never fires — count once),
- **mechanic-faithful**: from tier 1 the minimal solution must turn, from
  tier 3 it must use a condition.

Every 10 levels a tier ratchets up map size, star count, conditions, paint and
function count, saturating at tier 12. Levels also come in **archetypes**,
like the hand-made campaign's themes: **rings** (rectangle laps), **snakes**
(serpentines with gap rows) and free-form **meanders**, rotating so
consecutive levels play differently. Rings and snakes are built
geometrically — their corner cells carry the condition color — and the same
engine judge and uniqueness solver verify them. If a tier's full parameters
cannot be verified within a fixed attempt budget, the generator
deterministically falls back to narrower parameters — every shipped level is
still exactly verified; the hardest tiers simply get the hardest level that is
provable.

Generation can take a few seconds on high tiers; it runs behind a "Building
level…" overlay, and the next level is pre-generated while you play. The
subtitle shows the par ("solvable in N slots") and Hint reveals the unique
minimal program. The header shows a sliding window of level numbers; solved
levels and your current position are saved in local storage.

## Daily challenge

The fourth mode tab serves one shared puzzle per UTC calendar day: the date
maps to a level in the endless pipeline, so every player gets the same
puzzle and it is verified exactly like an endless level. Difficulty follows
the weekday — easiest on Monday, hardest on Saturday, a relaxed tier on
Sunday (`daily.ts` holds the mapping).

Solving today's puzzle extends your **streak**: consecutive solved days add
up, missing a day resets the count, and the best streak ever is kept. The
win overlay has a **Copy result** button that puts a plain-text summary
(`Zzle daily YYYY-MM-DD — solved in N steps · streak S`) on the clipboard.
The dots row becomes a seven-day strip of the past week; solved days can be
replayed from there. Streak state lives in local storage (`zzle-daily`).

## Deploy

The site is static and deploys on [Render](https://render.com) from the
`render.yaml` blueprint: in the Render dashboard, choose **New → Blueprint**
and select this repository. Render builds with `npm ci && npm run build`
(Node 22, pinned via `NODE_VERSION`) and serves the `dist/` folder. Pull
request previews are enabled. The game needs no environment variables or
backend — progress is stored in the browser's local storage.

GitHub Actions (`.github/workflows/ci.yml`) runs the level-solution tests
and the production build on every push and pull request.

## How to play

1. Click a slot in the program area at the bottom.
2. Click a command in the palette to put it in that slot. The selection moves to the next slot automatically.
3. Press run. The robot starts at function 0 and executes its slots from left to right.
4. Collect every star to complete the level. If the robot moves onto an empty cell, it falls and the run ends.

### Commands

| Command | Effect |
| --- | --- |
| Up arrow | Move one tile forward |
| Left / right turn | Rotate 90 degrees |
| Digit (0, 1, 2, ...) | Call that function, then continue after the call returns. A function may call itself |
| Plus sign (colored) | Paint the current tile with that color |
| Colored square | Condition. With a slot selected, click a square to make the slot run only when the robot stands on that color. Click again to remove it |

A slot can hold one command and one condition. Which commands and conditions are available depends on the level.

### Tile colors

There are three colors: purple, teal (hatched) and orange. Colors carry no fixed meaning. They become useful through conditions, for example "turn right only on purple".

### Controls

| Control | Action |
| --- | --- |
| Run | Run or pause the program |
| Step | Execute one action |
| Restart | Reset the robot and the board, keep the program |
| Clear | Empty the program |
| Speed | Cycle through three speeds |
| Skip | Go to the next level without solving the current one |
| Previous | Go back one level |
| Level dots | Jump to any level. Solved levels are marked. Endless mode shows a sliding window around the current level; Daily mode shows the past seven days |
| How to play | Opens a short rules summary |
| Hint | Opens a short explanation of the current level, with a button that fills in the reference solution |
| Ctrl+Z | Undo the last program change |

Keyboard: arrow keys move the slot selection, Backspace or Delete clears the selected slot, Enter runs or pauses, Escape closes a dialog, Ctrl+Z undoes.

After two failed runs on a level, the Hint button pulses.

Solved levels and the current level are saved in the browser's local storage.

## Rules of the engine

- Execution starts at function 0, slot 0.
- Empty slots are skipped. A slot with a condition is skipped when the robot is not standing on that color.
- Calls use a stack. A call in the last slot of a function does not grow the stack, so a function that ends by calling itself can loop indefinitely.
- Stars are collected when the robot arrives on them. A star on the starting tile is collected only when the robot returns to it.
- A run ends when all stars are collected (won), the robot leaves the path (fell), the program ends with stars remaining (done), or a limit is reached (loop).
- Limits: call stack depth of 500 and 3000 executed actions.

## Project structure

| File | Purpose |
| --- | --- |
| `index.html` | Page layout and styles |
| `game.ts` | User interface, canvas rendering, input, mode switching, endless-mode loading, hint dialog |
| `engine.ts` | Game rules with no DOM access: map parsing, program parsing, step function |
| `levels.ts` | Level definitions |
| `hints.ts` | One hint per level, in the same order as `levels.ts` |
| `memory.ts` | Memory game mode: endless ladder past level 50, one-life streak runs, animations and sound |
| `memlevels.ts` | Memory mode rules: difficulty curve (up to 8×8 grids) and shape generation |
| `test.ts` | Runs each level's reference solution against the engine |
| `rng.ts` | Seeded PRNG for endless-mode generation |
| `solver.ts` | Exhaustive search for minimal winning programs (endless mode) |
| `solver.test.ts` | Solver and RNG test suite |
| `gen.ts` | Procedural level generator (endless mode) |
| `gen.test.ts` | Generator test suite |
| `pipeline.ts` | Endless-mode pipeline: generates, then proves uniqueness and mechanic faithfulness |
| `pipeline.test.ts` | Pipeline test suite |
| `daily.ts` | Daily challenge: UTC date → level index, streak bookkeeping, share text |
| `daily.test.ts` | Daily-challenge test suite |
| `styles/tw.css` | Tailwind CSS entry: theme tokens and game component styles |
| `build.mjs` | Production build: Tailwind, then esbuild |
| `render.yaml` | Render static-site deployment blueprint |
| `package.json` | Scripts and dev dependencies |

## Adding a level

Append an entry to the array in `levels.ts` and add a matching line to `hints.ts`.

```ts
{
  name: 'Corner',
  f: [3],            // slots per function; one number per function
  a: 'ulrc',         // allowed commands: u forward, l left, r right, c calls, p paint
  k: '0',            // allowed conditions: any of 0 (purple), 1 (teal), 2 (orange)
  m: [               // map, one string per row
    'pooO',
    'o...',
    'o...',
    'o...',
  ],
  r: [0, 3, 0],      // robot start: x, y, direction (0 up, 1 right, 2 down, 3 left)
  s: ['u 0?r c0'],   // reference solution, one string per function
}
```

### Map characters

| Character | Meaning |
| --- | --- |
| `p`, `t`, `o` | Purple, teal, orange tile |
| `P`, `T`, `O` | The same tile with a star on it |
| `.` | Empty cell. The robot falls if it moves here |

Maps can be at most 16 columns by 12 rows. They are centered on the board automatically. Rows do not need equal length.

### Solution syntax

Tokens are separated by spaces, one string per function, in slot order.

| Token | Meaning |
| --- | --- |
| `u`, `l`, `r` | Forward, turn left, turn right |
| `c0`, `c1`, ... | Call function 0, 1, ... |
| `p0`, `p1`, `p2` | Paint purple, teal, orange |
| `0?` `1?` `2?` prefix | Condition, for example `0?r` means turn right if on purple |

Example: `u 0?r c0` is forward, turn right if on purple, call function 0.

After editing, run `bun test.ts` to confirm the level can be won with its stored solution.

## Levels

| Levels | Theme |
| --- | --- |
| 1 to 4 | Loops, turns, a first condition, turning around at an end tile |
| 5 to 7 | Color-driven turning on rings, zigzags and spirals |
| 8 to 10 | Painting tiles to change behavior on a second visit, helper functions |
| 11 to 14 | Serpentines, a plus shape, longer meanders |
| 15 to 20 | Recursion where calls finish after the robot has walked away, and slot-limited versions of earlier levels |
| 21 to 30 | Larger boards with many stars: spirals, rings, combs, pendulums, boomerangs |
| 31 to 35 | New shapes: square wave, diamond, outward spiral, Hilbert curve, rings with several inner rings |
| 36 to 50 | Trees explored by recursion, rings with spikes, space-filling curves, pendulum with spurs of varied length |

## License

Zzle is released under the [MIT License](LICENSE). Inspired by [RoboZZle](https://robozzle.info/); all code in this repository is original.
