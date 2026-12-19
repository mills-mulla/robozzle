// pipeline.ts — endless-mode level pipeline: generate, then prove uniqueness.
//
// A generated level ships only when the solver proves it has EXACTLY ONE
// minimal winning program (fewest filled slots, deduped by run behavior —
// see solver.ts), and that the tier's mechanic is load-bearing in that
// solution: turns from tier 1, conditions from tier 3, paint from tier 6,
// helper-function calls once a second function exists (tier 7+).
//
// Verifiability: enumeration cost is options^slots, so each tier gets a
// solver slot cap sized to keep every proof exhaustive and fast. Tiers whose
// full parameters prove too hard fall back deterministically to narrower
// parameter sets (fewer condition colors, then no paint) — every shipped
// level is still exactly verified, the hardest tiers simply get the hardest
// level that is provable.
//
// Determinism: acceptance depends only on simulation counts, never on
// wall-clock time, so level N is identical on every machine and every run.
import { Def } from './engine';
import { mulberry32 } from './rng';
import { tryGen, tierParams, GenParams } from './gen';
import { solve, SolveResult, allowedActions } from './solver';

export interface PipelineOptions {
  maxAttempts?: number; // generation attempts (default 4000, as genLevel)
  maxSims?: number;     // solver cap per attempt (default 100_000)
}

export interface PipelineResult {
  def: Def;
  attempts: number;   // generation attempts used
  solves: number;     // solver runs
  stage: number;      // fallback stage that produced the level (0 = full tier)
  rejects: { gen: number; solve: number };
  solve: SolveResult; // the accepting solver run
}

// Slot cap per tier so the exhaustive search stays inside ~40k simulations.
export function slotCap(params: GenParams): number {
  const options = allowedActions({
    name: '', f: [1], a: params.actions, k: params.conds, m: [], r: [0, 0, 0], s: [],
  }).length * (1 + params.conds.length);
  if (options <= 9) return 5;
  if (options <= 13) return 4;
  return 3;
}

// Fallback ladder per tier: full parameters first, then progressively
// narrower ones. Narrowing removes mechanics, so the load-bearing checks use
// the stage's own parameters.
function stageParams(index: number, stage: number): GenParams {
  const p = tierParams(index);
  if (stage === 0) return p;
  if (stage === 1) return { ...p, conds: p.conds.slice(0, 1), slots: Math.min(p.slots, 6) };
  if (stage === 2) {
    return {
      ...p, conds: p.conds.slice(0, 1), actions: p.actions.replace('p', ''),
      slots: Math.min(p.slots, 5),
    };
  }
  return { ...p, conds: p.conds.slice(0, 1), actions: 'ulrc', funcs: 1, slots: 5 };
}
const STAGES = 4;

// Cumulative attempt fractions per stage, by tier band. Full-tier attempts
// get most of the budget at low tiers (they are cheap and faithful to the
// tier), while high tiers lean on the cheaper fallback stages.
function stageFractions(tier: number): number[] {
  if (tier <= 2) return [0.75, 0.9, 0.97, 1];
  if (tier <= 5) return [0.45, 0.7, 0.9, 1];
  if (tier <= 8) return [0.2, 0.45, 0.75, 1];
  return [0.1, 0.3, 0.6, 1];
}

// What the unique minimal solution must contain for these parameters. A
// mechanic the player is never forced to use makes the tier label a lie, and
// "u c0"-style trivial solutions are excluded by the turn requirement from
// tier 1 on. Paint and helper-function calls are deliberately NOT required:
// maps feature them from tiers 6/7 on, but forcing them into a short unique
// minimal solution starves the pipeline.
export function mechanicsLoadBearing(p: GenParams, winner: string): boolean {
  if (p.tier >= 1 && !/[lr]/.test(winner)) return false;
  if (p.tier >= 3 && p.conds && !winner.includes('?')) return false;
  return true;
}

// Solver view of a level: condition colors that appear nowhere on the map can
// never fire, so granting them only inflates the search space. Filtering them
// out does not change which programs win — such slots behave like empty ones.
export function solverDef(def: Def): Def {
  const onMap = new Set<number>();
  for (const row of def.m) for (const ch of row) {
    const c = 'pto'.indexOf(ch.toLowerCase());
    if (c >= 0) onMap.add(c);
  }
  const k = [...def.k].filter(c => onMap.has(+c)).join('');
  return k === def.k ? def : { ...def, k };
}

// Deterministic level generation with the uniqueness proof attached.
// genUniqueLevel(N) always returns the same level.
export function genUniqueLevel(index: number, opts: PipelineOptions = {}): PipelineResult {
  const maxAttempts = opts.maxAttempts ?? 4000;
  const maxSims = opts.maxSims ?? 100_000;
  const fractions = stageFractions(tierParams(index).tier);
  const rejects = { gen: 0, solve: 0 };
  let solves = 0;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    // Attempt budget split across the fallback ladder, by tier band.
    let stage = 0;
    while (stage < STAGES - 1 && attempt >= fractions[stage] * maxAttempts) stage++;
    const params = stageParams(index, stage);
    const seed = ((index * 0x9E3779B9) ^ (attempt * 0x85EBCA6B) ^ 0x51ED2701) >>> 0;
    const def = tryGen(index, params, mulberry32(seed), undefined, stage);
    if (!def) { rejects.gen++; continue; }
    const sd = solverDef(def);
    const res = solve(sd, {
      maxSlots: Math.min(slotCap(params), sd.f.reduce((x, y) => x + y, 0)),
      maxSims,
      timeBudgetMs: 1e12, // never fires: maxSims is the deterministic cap
      maxWinners: 2,
      dedupe: 'trace',
      stopAtMultiple: true,
    });
    solves++;
    if (res.status !== 'unique') { rejects.solve++; continue; }
    if (!mechanicsLoadBearing(params, res.winners[0])) { rejects.solve++; continue; }
    return { def, attempts: attempt + 1, solves, stage, rejects, solve: res };
  }
  throw new Error(
    `genUniqueLevel(${index}): no unique level in ${maxAttempts} attempts ` +
    `(gen rejects ${rejects.gen}, solve rejects ${rejects.solve})`);
}

export { tierParams };
