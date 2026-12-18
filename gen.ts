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
// at tier 12. Kept deliberately small so the Phase 3 uniqueness solver stays
// exhaustive (maps <= ~34 cells, <= 8 slots).
export function tierParams(index: number): GenParams {
  const tier = Math.min(12, Math.floor(index / 10));
  const funcs = tier < 7 ? 1 : tier < 10 ? 2 : 3;
  const slots = Math.min(8, 2 + tier);
  let actions = 'uc';
  if (tier >= 1) actions = 'ulrc';
  if (tier >= 5) actions += 'p';
  const conds = tier === 0 ? '' : tier < 3 ? '0' : tier < 5 ? '02' : '012';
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
      const w: [string, number][] = [['u', 7]];
      if (params.actions.includes('l')) w.push(['l', 1.5]);
      if (params.actions.includes('r')) w.push(['r', 1.5]);
      if (params.actions.includes('p')) w.push(['p0', 0.4], ['p1', 0.4], ['p2', 0.4]);
      if (params.actions.includes('c')) {
        for (let j = 0; j < F; j++) {
          // tail calls into function 0 keep loops alive; other calls are rarer
          w.push(['c' + j, last && j === 0 ? 5 : 0.5]);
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
  let dir = Math.floor(rng() * 4);
  let minX = 0, minY = 0, maxX = 0, maxY = 0;
  colors.set(key(0, 0), Math.floor(rng() * 3));
  const stack: number[][] = [[0, 0]];
  const visited: number[] = [];
  let steps = 0, turned = false;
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
      const nx = x + DX[dir], ny = y + DY[dir];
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
    } else if (k === 'l') { dir = (dir + 3) % 4; turned = true; }
    else if (k === 'r') { dir = (dir + 1) % 4; turned = true; }
    else colors.set(key(x, y), n);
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

// Traces a single attempt; exported for tests and tuning. `why` receives the
// rejection reason when the attempt fails.
export function tryGen(index: number, params: GenParams, rng: Rng,
  why?: { reason: string }): Def | null {
  const prog = randomProg(rng, params);
  const t = trace(prog, rng, params);
  if (!t) { if (why) why.reason = 'trace'; return null; }

  // Quality gates — reject degenerate traces before judging.
  // The map must be reasonably large: forces programs that explore.
  const minCells = Math.max(4, Math.floor(params.cells * 0.4));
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
