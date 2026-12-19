// pipeline.test.ts — endless-mode pipeline: uniqueness proofs and determinism.
import { expect, test } from 'bun:test';
import { genUniqueLevel, mechanicsLoadBearing, solverDef } from './pipeline';
import { solve } from './solver';
import { tierParams } from './gen';
import { newSim, step, parseProg, Def } from './engine';

test('genUniqueLevel is deterministic: same index, identical level', () => {
  const a = genUniqueLevel(3);
  const b = genUniqueLevel(3);
  expect(JSON.stringify(a.def)).toBe(JSON.stringify(b.def));
  expect(a.attempts).toBe(b.attempts);
  expect(a.stage).toBe(b.stage);
}, 30000);

test('shipped levels are winnable with their reference solution', () => {
  for (const index of [0, 4, 12, 33]) {
    const { def } = genUniqueLevel(index);
    const sim = newSim(def);
    const prog = parseProg(def.s, def);
    for (;;) {
      step(sim, prog);
      if (sim.status !== 'ready' && sim.status !== 'run') break;
    }
    expect(sim.status).toBe('won');
  }
}, 60000);

test('shipped levels pass the uniqueness proof again on re-solve', () => {
  for (const index of [0, 12, 63]) {
    const { def, solve: orig } = genUniqueLevel(index);
    const res = solve(solverDef(def), {
      maxSims: 100_000, timeBudgetMs: 1e12, maxWinners: 2,
      dedupe: 'trace', stopAtMultiple: true,
    });
    expect(res.status).toBe('unique');
    expect(res.winners[0]).toBe(orig.winners[0]);
  }
}, 60000);

test('a level with several minimal solutions is rejected (multiple detected)', () => {
  // The start star needs a return visit. "u l l u" and "u r r u" both win,
  // with different run traces, so the solver must report multiple minimal
  // solutions and the pipeline would reject such a level.
  const def: Def = {
    name: 'return', f: [4], a: 'ulr', k: '', m: ['Ppp'], r: [0, 0, 1], s: ['u l l u'],
  };
  const res = solve(def, { maxSims: 5000, dedupe: 'trace', stopAtMultiple: true });
  expect(res.status).toBe('multiple');
});

test('mechanicsLoadBearing enforces the tier ladder', () => {
  const base = tierParams(0);
  expect(mechanicsLoadBearing(base, 'u c0')).toBe(true);      // t0: anything goes
  expect(mechanicsLoadBearing(tierParams(10), 'u c0')).toBe(false); // t1: needs a turn
  expect(mechanicsLoadBearing(tierParams(35), 'u r c0')).toBe(false); // t3: needs a condition
  expect(mechanicsLoadBearing(tierParams(35), 'u 0?r c0')).toBe(true);
  expect(mechanicsLoadBearing(tierParams(10), '0?u c0')).toBe(false); // cond but no turn
}, 10000);

test('high-tier levels still ship inside the attempt budget', () => {
  // Deterministic: if these pass here they pass in CI and everywhere else.
  for (const index of [82, 104, 125]) {
    const r = genUniqueLevel(index);
    expect(r.def.m.length).toBeGreaterThan(0);
    expect(r.solve.status).toBe('unique');
  }
}, 120000);
