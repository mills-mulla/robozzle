// gen.ts — seeded procedural level generation. Pure, no DOM.
//
// Solution-first strategy: pick a random small program, trace its execution to
// grow a map cell by cell, choose stars from the visited cells, then judge the
// finished level with the REAL engine — the level is emitted only if the
// program that shaped it actually wins. Every level is therefore winnable by
// construction; minimality and uniqueness are checked later (Phase 3).
//
// Determinism: level N always comes from seeds derived from (N, attempt), so
// the endless ladder needs no storage.
import { Def, Slot, newSim, step, parseProg } from './engine';
import { Rng, mulberry32 } from './rng';

export interface GenParams {
  tier: number;
  cells: number;   // max path cells on the map
  stars: number;   // star count
  funcs: number;   // number of functions
  slots: number;   // total filled slots across all functions
  actions: string; // def.a
  conds: string;   // def.k
}

// Tier curve: every 10 endless levels the constraints ratchet up, saturating
// at tier 12. Deliberately kept inside the solver's verifiable envelope
// (pipeline.ts proves each level's minimal solution unique, and enumeration
// cost is options^slots): condition colors stay <= 2 and the action palette
// grows slowly, so proofs stay exhaustive and fast at every tier.
export function tierParams(index: number): GenParams {
  const tier = Math.min(12, Math.floor(index / 10));
  const funcs = tier < 7 ? 1 : tier < 10 ? 2 : 3;
  // Shaping programs get more room than the solver needs: the pipeline only
  // has to verify a SHORTER minimal solution, so extra slots here just give
  // the trace more mechanics to exercise (raising gen acceptance).
  const slots = Math.min(9, 2 + tier);
  let actions = 'uc';
  if (tier >= 1) actions = 'ulrc';
  if (tier >= 6) actions += 'p';
  const conds = tier === 0 ? '' : tier < 3 ? '0' : '02';
  return {
    tier,
    cells: 10 + Math.min(tier, 8) * 3,
    stars: 1 + Math.floor(Math.min(tier, 9) / 3),
    funcs,
    slots,
    actions,
    conds,
  };
}

function weightedPick(rng: Rng, entries: [string, number][]): string {
  let total = 0;
  for (const [, w] of entries) total += w;
  let r = rng() * total;
  for (const [v, w] of entries) { r -= w; if (r <= 0) return v; }
  return entries[entries.length - 1][0];
}

function randomProg(rng: Rng, params: GenParams): Slot[][] {
  const F = params.funcs;
  const lens = new Array<number>(F).fill(1);
  for (let s = F; s < params.slots; s++) lens[Math.floor(rng() * F)]++;
  const conds = [...params.conds].map(Number);
  return lens.map((len, f) => {
    const out: Slot[] = [];
    for (let i = 0; i < len; i++) {
      const last = i === len - 1;
      // Function 0 always ends in a tail self-call: the program loops, so the
      // trace keeps walking and the map grows to the cap instead of the run
      // ending after a handful of moves.
      if (f === 0 && last && params.actions.includes('c')) {
        const c = conds.length > 0 && rng() < 0.15
          ? conds[Math.floor(rng() * conds.length)]
          : null;
        out.push({ c, a: 'c0' });
        continue;
      }
      const w: [string, number][] = [['u', 7]];
      if (params.actions.includes('l')) w.push(['l', 1.0]);
      if (params.actions.includes('r')) w.push(['r', 1.0]);
      if (params.actions.includes('p')) {
        // Paint gets more likely with tier: high tiers must exercise it, and
        // sparse weights starved the trace of paint-shaped maps.
        const pw = 0.4 + 0.15 * params.tier;
        w.push(['p0', pw], ['p1', pw], ['p2', pw]);
      }
      if (params.actions.includes('c')) {
        for (let j = 0; j < F; j++) {
          w.push(['c' + j, j === 0 ? 0.5 : 1.0]);
        }
      }
      const a = weightedPick(rng, w);
      const c = conds.length > 0 && rng() < 0.3
        ? conds[Math.floor(rng() * conds.length)]
        : null;
      out.push({ c, a });
    }
    return out;
  });
}

const KEY = 128;
const key = (x: number, y: number) => (x + 32) * KEY + (y + 32);
const kx = (k: number) => Math.floor(k / KEY) - 32;
const ky = (k: number) => (k % KEY) - 32;
const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];

// Trace a program on a half-built map, creating cells as the robot reaches
// them. Mirrors engine.step semantics (conditions, tail calls, 500 stack,
// 3000 steps). Returns null when the trace cannot yield a sane map.
interface Trace { colors: Map<number, number>; visited: number[]; dir: number; turned: boolean }

// The map must fit the game canvas (16×12, per README); tracing freezes there.
const MAXW = 16, MAXH = 12;

function trace(prog: Slot[][], rng: Rng, params: GenParams): Trace | null {
  const colors = new Map<number, number>();
  let x = 0, y = 0;
  const dir = Math.floor(rng() * 4); // initial robot direction
  let d = dir;
  let minX = 0, minY = 0, maxX = 0, maxY = 0;
  colors.set(key(0, 0), Math.floor(rng() * 3));
  const stack: number[][] = [[0, 0]];
  const visited: number[] = [];
  let steps = 0, turned = false, sinceNew = 0;
  for (let guard = 0; guard < 20000; guard++) {
    const top = stack[stack.length - 1];
    if (!top) return { colors, visited, dir, turned }; // program ended
    const [f, i0] = top;
    if (i0 >= prog[f].length) { stack.pop(); continue; }
    top[1]++;
    const sl = prog[f][i0]!;
    if (sl.c !== null && sl.c !== colors.get(key(x, y))) continue;
    const k = sl.a[0], n = +sl.a[1];
    if (k === 'c') {
      if (top[1] >= prog[f].length) stack.pop();
      stack.push([n, 0]);
      if (stack.length > 500) return null;
      continue;
    }
    if (k === 'u') {
      const nx = x + DX[d], ny = y + DY[d];
      if (!colors.has(key(nx, ny))) {
        // Freeze the map at the cell cap or when the bounding box would no
        // longer fit the canvas. The judge re-runs the program on the frozen
        // map — loop-walkers may already have collected every star.
        if (colors.size >= params.cells ||
            (nx < minX && maxX - nx + 1 > MAXW) || (nx > maxX && nx - minX + 1 > MAXW) ||
            (ny < minY && maxY - ny + 1 > MAXH) || (ny > maxY && ny - minY + 1 > MAXH)) {
          return { colors, visited, dir, turned };
        }
        colors.set(key(nx, ny), Math.floor(rng() * 3));
        if (nx < minX) minX = nx; if (nx > maxX) maxX = nx;
        if (ny < minY) minY = ny; if (ny > maxY) maxY = ny;
      }
      x = nx; y = ny;
      visited.push(key(x, y));
      sinceNew = 0;
    } else if (k === 'l') { d = (d + 3) % 4; turned = true; }
    else if (k === 'r') { d = (d + 1) % 4; turned = true; }
    else colors.set(key(x, y), n);
    if (++sinceNew > 60) return null; // cycling without exploring
    if (++steps > 3000) return { colors, visited, dir, turned };
  }
  return null;
}

function buildDef(index: number, params: GenParams, prog: Slot[][], t: Trace,
  starKeys: Set<number>, dir: number): Def {
  let minX = 99, minY = 99, maxX = -99, maxY = -99;
  for (const k of t.colors.keys()) {
    minX = Math.min(minX, kx(k)); minY = Math.min(minY, ky(k));
    maxX = Math.max(maxX, kx(k)); maxY = Math.max(maxY, ky(k));
  }
  const m: string[] = [];
  for (let y = minY; y <= maxY; y++) {
    let row = '';
    for (let x = minX; x <= maxX; x++) {
      const k = key(x, y);
      if (!t.colors.has(k)) { row += '.'; continue; }
      const ch = 'pto'[t.colors.get(k)!];
      row += starKeys.has(k) ? ch.toUpperCase() : ch;
    }
    m.push(row);
  }
  const s = prog.map(f =>
    f.map(sl => (sl.c === null ? '' : sl.c + '?') + sl.a).join(' '));
  return {
    name: `Endless ${index + 1}`,
    f: prog.map(p => p.length),
    a: params.actions,
    k: params.conds,
    m,
    r: [0 - minX, 0 - minY, dir],
    s,
  };
}

// Judge with the real engine: the shaping program must win.
function wins(def: Def): boolean {
  const sim = newSim(def);
  const prog = parseProg(def.s, def);
  for (;;) {
    step(sim, prog);
    if (sim.status !== 'ready' && sim.status !== 'run') break;
  }
  return sim.status === 'won';
}

// ---------- archetypes ----------
// Like the hand-made campaign, endless levels come in recognizable puzzle
// families. Consecutive levels rotate through them, so the same command combo
// never repeats ten times in a row. 'ring' and 'snake' maps are built
// geometrically: their turning cells carry the condition color, so a tiny
// condition-gated program laps the whole shape and the solver's uniqueness
// proof stays cheap. 'meander' is the original trace-grown free form.
export type Archetype = 'ring' | 'snake' | 'meander';

export function archetypeFor(index: number, stage: number): Archetype {
  const tier = Math.min(12, Math.floor(index / 10));
  if (tier === 0) return 'meander'; // no conditions yet to drive a shape
  const list: Archetype[] = ['ring', 'snake', 'meander'];
  return list[index % list.length];
}

// The condition color a shape's turning cells use; rotates when the tier
// grants two colors.
function condColor(params: GenParams, index: number): number {
  return params.conds.includes('2') && index % 2 === 1 ? 2 : 0;
}

function gridDef(index: number, params: GenParams, grid: string[],
  w: number, r: [number, number, number], sol: string): Def {
  return {
    name: `Endless ${index + 1}`,
    f: [sol.split(' ').length],
    a: params.actions,
    k: params.conds,
    m: grid,
    r,
    s: [sol],
  };
}

// Rectangle ring: corners carry the condition color, so "u c?r c0" laps it.
function buildRing(rng: Rng, params: GenParams, index: number): Def | null {
  const c = condColor(params, index);
  const cells = params.cells;
  // pick w, h with perimeter 2(w+h)-4 <= cells, w <= 16, h <= 12
  let w = 0, h = 0;
  for (let tries = 0; tries < 40; tries++) {
    w = 3 + Math.floor(rng() * Math.min(10, cells - 2));
    const hMax = Math.min(12, Math.floor((cells + 4) / 2) - w);
    if (hMax >= 3) { h = 3 + Math.floor(rng() * (hMax - 2)); break; }
  }
  if (!w || !h) return null;
  // perimeter walk order, starting top-left going right
  const perim: [number, number][] = [];
  for (let x = 0; x < w; x++) perim.push([x, 0]);
  for (let y = 1; y < h; y++) perim.push([w - 1, y]);
  for (let x = w - 2; x >= 0; x--) perim.push([x, h - 1]);
  for (let y = h - 2; y >= 1; y--) perim.push([0, y]);
  const corners = new Set(['0,0', `${w - 1},0`, `${w - 1},${h - 1}`, `0,${h - 1}`]);
  const others = [0, 1, 2].filter(x => x !== c);
  const grid: string[] = Array.from({ length: h }, () => Array(w).fill('.'));
  for (const [x, y] of perim) {
    grid[y][x] = corners.has(`${x},${y}`) ? 'pto'[c] : 'pto'[others[Math.floor(rng() * others.length)]];
  }
  // stars on perimeter cells; the start cell qualifies (the lap returns to it)
  const idxs = perim.map((_, i) => i);
  for (let i = idxs.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [idxs[i], idxs[j]] = [idxs[j], idxs[i]]; }
  const nStars = Math.min(params.stars, perim.length);
  for (let i = 0; i < nStars; i++) {
    const [x, y] = perim[idxs[i]];
    grid[y][x] = grid[y][x].toUpperCase();
  }
  // robot on a straight, facing along the lap
  let start = Math.floor(rng() * perim.length);
  for (let i = 0; i < perim.length; i++) {
    const [x, y] = perim[(start + i) % perim.length];
    if (!corners.has(`${x},${y}`)) { start = (start + i) % perim.length; break; }
  }
  const [sx, sy] = perim[start];
  const [nx, ny] = perim[(start + 1) % perim.length];
  const d = nx > sx ? 1 : nx < sx ? 3 : ny > sy ? 2 : 0;
  return gridDef(index, params, grid.map(r => r.join('')), w, [sx, sy, d], `u ${c}?r c0`);
}

// Serpentine: rows two apart, joined at alternating ends by connector cells.
// Row-end cells carry the condition color; "u c?r c0" snakes down the map.
function buildSnake(rng: Rng, params: GenParams, index: number): Def | null {
  const c = condColor(params, index);
  const cells = params.cells;
  const rows = 2 + Math.floor(rng() * 4); // 2..5 rows -> height 2*rows-1 <= 11
  const wMax = Math.min(16, Math.floor((cells - rows + 1) / rows));
  if (wMax < 4) return null;
  const w = 4 + Math.floor(rng() * (wMax - 3));
  const others = [0, 1, 2].filter(x => x !== c);
  const grid: string[][] = Array.from({ length: rows * 2 - 1 }, () => Array(w).fill('.'));
  const cellsList: [number, number][] = [];
  for (let i = 0; i < rows; i++) {
    const y = i * 2;
    for (let x = 0; x < w; x++) {
      const end = x === 0 || x === w - 1;
      grid[y][x] = end ? 'pto'[c] : 'pto'[others[Math.floor(rng() * others.length)]];
      cellsList.push([x, y]);
    }
    if (i < rows - 1) { // connector at the alternating far end
      const cx = i % 2 === 0 ? w - 1 : 0;
      grid[y + 1][cx] = 'pto'[others[Math.floor(rng() * others.length)]];
      cellsList.push([cx, y + 1]);
    }
  }
  // stars anywhere except the start cell (the snake never revisits it)
  const starts: [number, number][] = [];
  for (let x = 1; x < w - 1; x++) starts.push([x, 0]);
  if (!starts.length) return null;
  const [sx, sy] = starts[Math.floor(rng() * starts.length)];
  const cand = cellsList.filter(([x, y]) => !(x === sx && y === sy));
  for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
  for (let i = 0; i < Math.min(params.stars, cand.length); i++) {
    const [x, y] = cand[i];
    grid[y][x] = grid[y][x].toUpperCase();
  }
  return gridDef(index, params, grid.map(r => r.join('')), w, [sx, sy, 1], `u ${c}?r c0`);
}


// Traces a single attempt; exported for tests and tuning. `why` receives the
// rejection reason when the attempt fails. `stage` (from the pipeline's
// fallback ladder) only affects which archetypes are eligible.
export function tryGen(index: number, params: GenParams, rng: Rng,
  why?: { reason: string }, stage = 0): Def | null {
  const arch = archetypeFor(index, stage);
  if (arch === 'ring' || arch === 'snake') {
    const def = arch === 'ring' ? buildRing(rng, params, index) : buildSnake(rng, params, index);
    if (!def) { if (why) why.reason = 'trace'; return null; }
    if (!wins(def)) { if (why) why.reason = 'judge'; return null; }
    return def;
  }
  const prog = randomProg(rng, params);
  const t = trace(prog, rng, params);
  if (!t) { if (why) why.reason = 'trace'; return null; }

  // Quality gates — reject degenerate traces before judging.
  // The map must be reasonably large: forces programs that explore.
  const minCells = Math.max(4, Math.floor(params.cells * 0.25));
  if (t.colors.size < minCells) { if (why) why.reason = 'small'; return null; }
  // Mechanics must actually be exercised once their tier grants them: a turn
  // must have fired (no straight-line maps), conditions/paint/helpers must at
  // least appear in the program.
  if (params.tier >= 1 && !t.turned) { if (why) why.reason = 'no-turn'; return null; }
  const tokens = prog.flat().map(sl => (sl.c === null ? '' : sl.c + '?') + sl.a);
  if (params.tier >= 3 && params.conds && !prog.flat().some(sl => sl.c !== null)) {
    if (why) why.reason = 'no-cond'; return null;
  }
  if (params.tier >= 6 && params.actions.includes('p') && !tokens.some(tk => tk[0] === 'p')) {
    if (why) why.reason = 'no-paint'; return null;
  }
  if (params.funcs >= 2 && !tokens.some(tk => tk[0] === 'c' && tk[1] !== '0')) {
    if (why) why.reason = 'no-call'; return null;
  }

  // Star candidates: distinct visited cells. The start cell only qualifies if
  // the trace revisits it (per the engine, it is collected on arrival only).
  const startKey = key(0, 0);
  const arrivals = new Map<number, number>();
  for (const v of t.visited) arrivals.set(v, (arrivals.get(v) || 0) + 1);
  const candidates = [...arrivals.keys()]
    .filter(k => k !== startKey || arrivals.get(k)! >= 2);
  if (candidates.length === 0) return null;
  for (let i = candidates.length - 1; i > 0; i--) { // rng shuffle
    const j = Math.floor(rng() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  // Bounding box must fit the game canvas (16×12, per README).
  let minX = 99, minY = 99, maxX = -99, maxY = -99;
  for (const k of t.colors.keys()) {
    minX = Math.min(minX, kx(k)); minY = Math.min(minY, ky(k));
    maxX = Math.max(maxX, kx(k)); maxY = Math.max(maxY, ky(k));
  }
  if (maxX - minX + 1 > 16 || maxY - minY + 1 > 12) {
    if (why) why.reason = 'bbox';
    return null;
  }

  const starKeys = new Set(candidates.slice(0, Math.min(params.stars, candidates.length)));
  if (starKeys.size === 0) { if (why) why.reason = 'no-stars'; return null; }

  const def = buildDef(index, params, prog, t, starKeys, t.dir);
  if (!wins(def)) { if (why) why.reason = 'judge'; return null; }
  return def;
}

// Deterministic: genLevel(N) always returns the same level. Attempts walk a
// deterministic seed sequence, so no storage is needed for the endless ladder.
export function genLevel(index: number, maxAttempts = 4000): Def {
  const params = tierParams(index);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const seed = ((index * 0x9E3779B9) ^ (attempt * 0x85EBCA6B)) >>> 0;
    const def = tryGen(index, params, mulberry32(seed));
    if (def) return def;
  }
  throw new Error(`genLevel(${index}): no winnable level in ${maxAttempts} attempts`);
}
