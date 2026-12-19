// solver.ts — exhaustive search for minimal winning programs. Pure, no DOM.
//
// Programs are searched in COMPACT form: each function holds only its filled
// slots, in order. engine.step uses prog[f].length as the function's slot
// count, so a compact program runs under the real engine's rules — including
// the tail-call rule, since a call in the compact function's last position is
// exactly "a call in the last slot". This is exact for generated levels
// (gen.ts sets def.f to the winner's shape) and for the hand-made levels,
// whose stored solutions fill their slots contiguously.
//
// Minimality: iterative deepening on the total number of filled slots. The
// first size k with any winner is the minimum; enumeration at that size is
// exhaustive, so the winner count is exact (uniqueness check for gen.ts).

import { Def, Slot, newSim, step } from './engine';

export interface SolveOptions {
  maxSlots?: number;     // cap on filled slots (default: sum of def.f)
  maxSims?: number;      // cap on simulations (default 200_000)
  timeBudgetMs?: number; // wall-clock cap (default 10_000)
  maxWinners?: number;   // cap on collected distinct winners (default 1000)
  dedupe?: 'string' | 'trace'; // how distinct winners are told apart
  stopAtMultiple?: boolean;    // stop enumerating once 2 distinct winners exist
}

export interface SolveResult {
  status: 'unique' | 'multiple' | 'none' | 'budget';
  minSlots: number | null;      // filled slots in the smallest winning programs
  winners: string[];            // "action tokens", one string per program
  winnerCount: number;          // distinct minimal winners (capped by maxWinners)
  winnersTruncated: boolean;
  winnerShape: number[] | null; // slots per function of the first winner
  sims: number;
  ms: number;
}

// Actions granted by def.a, in canonical order. 'c' grants calls to every
// function; 'p' grants all three paint colors (mirrors the UI palette).
export function allowedActions(def: Def): string[] {
  const out: string[] = [];
  if (def.a.includes('u')) out.push('u');
  if (def.a.includes('l')) out.push('l');
  if (def.a.includes('r')) out.push('r');
  if (def.a.includes('p')) out.push('p0', 'p1', 'p2');
  if (def.a.includes('c')) for (let f = 0; f < def.f.length; f++) out.push('c' + f);
  return out;
}

export function programToString(prog: Slot[][]): string {
  return prog.map(f =>
    f.map(s => (s && s.a ? (s.c === null ? '' : s.c + '?') + s.a : '')).filter(Boolean).join(' ')
  ).join(' | ');
}

export function solve(def: Def, opts: SolveOptions = {}): SolveResult {
  const F = def.f.length;
  const actions = allowedActions(def);
  const conds: (number | null)[] = [null, ...[...def.k].map(Number)];
  const optA: string[] = [], optC: (number | null)[] = [];
  for (const a of actions) for (const c of conds) { optA.push(a); optC.push(c); }

  const totalSlots = def.f.reduce((x, y) => x + y, 0);
  const maxSlots = Math.min(opts.maxSlots ?? totalSlots, totalSlots);
  const maxSims = opts.maxSims ?? 200_000;
  const timeBudgetMs = opts.timeBudgetMs ?? 10_000;
  const maxWinners = opts.maxWinners ?? 1000;
  const dedupe = opts.dedupe ?? 'string';
  const stopAtMultiple = opts.stopAtMultiple ?? false;

  const t0 = Date.now();
  const lens = new Array<number>(F).fill(0);
  const prog: Slot[][] = def.f.map(n => new Array(n));
  const seen = new Set<string>();
  const winners: string[] = [];
  let sims = 0, budgetHit = false, stopped = false, truncated = false;
  let foundAtK: number | null = null, winnerShape: number[] | null = null;

  // One Sim, reset in place per candidate — newSim per simulation dominates
  // the runtime otherwise.
  const sim = newSim(def);
  const pristineBoard = sim.board.map(r => [...r]);
  const pristineStars = [...sim.stars];
  const startX = sim.x, startY = sim.y, startD = sim.d;

  function resetSim() {
    for (let y = 0; y < pristineBoard.length; y++) {
      const p = pristineBoard[y], r = sim.board[y];
      for (let x = 0; x < p.length; x++) r[x] = p[x];
    }
    sim.stars.clear();
    for (const st of pristineStars) sim.stars.add(st);
    sim.stack.length = 0;
    sim.stack.push([0, 0]);
    sim.x = startX; sim.y = startY; sim.d = startD;
    sim.steps = 0; sim.status = 'ready'; sim.active = null;
  }

  function simulate(): boolean {
    resetSim();
    for (;;) {
      step(sim, prog);
      if (sim.status === 'won') return true;
      if (sim.status !== 'run') return false;
    }
  }

  // Behavioral fingerprint of a winning run: the robot's position, direction
  // and the painted cell value after every visible action. Two programs with
  // the same fingerprint play identically — e.g. a slot with a condition that
  // never fires is behaviorally an empty slot, and "l r" cancels itself. Such
  // variants must not count as extra solutions when uniqueness is judged.
  function traceFingerprint(): string {
    const probe = newSim(def);
    const parts: string[] = [];
    for (;;) {
      step(probe, prog);
      if (probe.status !== 'run' && probe.status !== 'ready') break;
      parts.push(probe.x + ',' + probe.y + ',' + probe.d + ',' + probe.board[probe.y][probe.x]);
    }
    parts.push(probe.status);
    return parts.join(';');
  }

  function recordWinner() {
    if (winnerShape === null) winnerShape = [...lens];
    const str = dedupe === 'trace' ? traceFingerprint() : programToString(prog);
    if (seen.has(str)) return;
    seen.add(str);
    if (winners.length < maxWinners) winners.push(programToString(prog));
    else truncated = true;
    if (stopAtMultiple && seen.size >= 2) stopped = true;
  }

  function enumAssign(f: number, i: number): void {
    if (budgetHit || stopped) return;
    if (sims >= maxSims || ((sims & 255) === 0 && Date.now() - t0 > timeBudgetMs)) {
      budgetHit = true;
      return;
    }
    while (f < F && i >= lens[f]) { f++; i = 0; }
    if (f === F) {
      sims++;
      if (simulate()) recordWinner();
      return;
    }
    for (let o = 0; o < optA.length; o++) {
      prog[f][i] = { c: optC[o], a: optA[o] };
      enumAssign(f, i + 1);
      if (budgetHit || stopped) return;
    }
  }

  function enumLens(f: number, remaining: number): void {
    if (budgetHit || stopped) return;
    if (f === F) {
      if (remaining !== 0) return;
      enumAssign(0, 0);
      return;
    }
    const cap = Math.min(def.f[f], remaining);
    const lo = f === 0 ? 1 : 0; // function 0 needs at least one slot to run
    for (let mf = lo; mf <= cap; mf++) {
      lens[f] = mf;
      prog[f].length = mf;
      enumLens(f + 1, remaining - mf);
      if (budgetHit || stopped) return;
    }
  }

  for (let k = 1; k <= maxSlots && !budgetHit && !stopped; k++) {
    enumLens(0, k);
    if (seen.size > 0 && !budgetHit) { foundAtK = k; break; }
  }

  const count = seen.size;
  let status: SolveResult['status'];
  if (count > 0) status = budgetHit ? 'budget' : count === 1 ? 'unique' : 'multiple';
  else status = budgetHit ? 'budget' : 'none';

  return {
    status,
    minSlots: foundAtK,
    winners,
    winnerCount: count,
    winnersTruncated: truncated,
    winnerShape,
    sims,
    ms: Date.now() - t0,
  };
}
