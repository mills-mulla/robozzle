// solver.test.ts — unit tests for the endless-mode solver (run: npm run test:solver)
import { describe, it, expect } from 'bun:test';
import { mulberry32 } from './rng';
import { solve, programToString } from './solver';
import { levels } from './levels';
import { newSim, step, parseProg, Def } from './engine';

const storedFilled = (d: Def) => d.s.map(line => line.split(' ').filter(Boolean).length);

describe('mulberry32', () => {
  it('is deterministic for a given seed', () => {
    const a = mulberry32(42), b = mulberry32(42);
    const xs = Array.from({ length: 1000 }, a), ys = Array.from({ length: 1000 }, b);
    expect(xs).toEqual(ys);
  });
  it('gives different sequences for different seeds', () => {
    const xs = Array.from({ length: 100 }, mulberry32(1));
    const ys = Array.from({ length: 100 }, mulberry32(2));
    expect(xs).not.toEqual(ys);
  });
  it('stays in [0, 1)', () => {
    for (const x of Array.from({ length: 10000 }, mulberry32(7))) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe('solve', () => {
  it('finds the unique loop solution on a straight line', () => {
    const def: Def = { name: 't', f: [2], a: 'uc', k: '', m: ['pppT'], r: [0, 0, 1], s: [] };
    const r = solve(def);
    expect(r.status).toBe('unique');
    expect(r.minSlots).toBe(2);
    expect(r.winners).toContain('u c0');
  });

  it('collects a star on the start tile via movement, not turns', () => {
    // Before the engine fix, a bare turn "collected" the start star in place.
    // Now the robot must walk away and come back; both the plain return and
    // the tail-call loop win, in both mirror directions.
    const def: Def = { name: 't', f: [4], a: 'ulrc', k: '', m: ['Tpp'], r: [0, 0, 1], s: [] };
    const r = solve(def);
    expect(r.status).toBe('multiple');
    expect(r.minSlots).toBe(4);
    expect(r.winners).toContain('u r r c0');
    expect(r.winners).not.toContain('l');
    expect(r.winners).not.toContain('r');
  });

  it('counts multiple distinct minimal winners (Corner has two)', () => {
    // The purple corner can be negotiated by more than one 3-slot program.
    const def: Def = { name: 't', f: [3], a: 'ulrc', k: '0',
      m: ['pooO', 'o...', 'o...', 'o...'], r: [0, 3, 0], s: [] };
    const r = solve(def);
    expect(r.status).toBe('multiple');
    expect(r.minSlots).toBe(3);
    expect(r.winnerCount).toBe(2);
    expect(r.winners).toContain('u 0?r c0');
  });

  it('reports none for an unreachable star', () => {
    const def: Def = { name: 't', f: [2], a: 'ur', k: '', m: ['p.pT'], r: [0, 0, 1], s: [] };
    const r = solve(def);
    expect(r.status).toBe('none');
    expect(r.minSlots).toBe(null);
  });

  it('uses conditions when the level grants them (Corner shape)', () => {
    const def: Def = { name: 't', f: [3], a: 'ulrc', k: '0',
      m: ['pooO', 'o...', 'o...', 'o...'], r: [0, 3, 0], s: [] };
    const r = solve(def);
    expect(['unique', 'multiple']).toContain(r.status);
    expect(r.minSlots).toBeLessThanOrEqual(3);
    expect(r.winners).toContain('u 0?r c0');
  });

  it('handles a level whose only route needs two functions (Out and back)', () => {
    const def: Def = { name: 't', f: [3, 2], a: 'ulrc', k: '2',
      m: ['OtttttO'], r: [3, 0, 1], s: [] };
    const r = solve(def, { timeBudgetMs: 30_000, maxSims: 400_000 });
    expect(['unique', 'multiple']).toContain(r.status);
    expect(r.minSlots).toBeLessThanOrEqual(5);
  }, 60_000);

  // Acceptance: on the small hand-made levels the solver must find a winning
  // program no longer than the stored reference, within budget.
  for (const i of [0, 1, 2, 3, 4, 5, 6]) {
    it(`matches or beats the stored solution on level ${i + 1} (${levels[i].name})`, () => {
      const d = levels[i];
      const filled = storedFilled(d).reduce((a, b) => a + b, 0);
      const r = solve(d, { maxSlots: filled, timeBudgetMs: 30_000, maxSims: 1_000_000 });
      expect(['unique', 'multiple']).toContain(r.status);
      expect(r.minSlots!).toBeLessThanOrEqual(filled);
      // sanity: the stored solution itself must win through the same engine
      const s = newSim(d);
      for (;;) {
        step(s, parseProg(d.s, d));
        if (s.status !== 'ready' && s.status !== 'run') break;
      }
      expect(s.status).toBe('won');
    }, 60_000);
  }

  it('best-effort report for larger levels (informational)', () => {
    const lines: string[] = [];
    for (const i of [7, 8, 9]) {
      const d = levels[i];
      const filled = storedFilled(d).reduce((a, b) => a + b, 0);
      const r = solve(d, { maxSlots: Math.min(6, filled), timeBudgetMs: 2_000, maxSims: 300_000 });
      lines.push(`L${i + 1} ${d.name}: ${r.status} minSlots=${r.minSlots} ` +
        `winners=${r.winnerCount} sims=${r.sims} ms=${r.ms}`);
    }
    console.log(lines.join('\n'));
    expect(true).toBe(true);
  }, 30_000);
});
