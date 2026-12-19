// gen.test.ts — endless-mode generator tests (run: npm run test:gen)
import { describe, it, expect } from 'bun:test';
import { genLevel, tierParams } from './gen';
import { mulberry32 } from './rng';
import { levels } from './levels';
import { newSim, step, parseProg, Def } from './engine';
import { connected } from './memlevels';

// Generate once, reuse across tests.
const N = 200;
const defs: Def[] = [];
{
  const t0 = Date.now();
  for (let i = 0; i < N; i++) defs.push(genLevel(i));
  console.log(`generated ${N} levels in ${Date.now() - t0}ms`);
}

function mapStats(d: Def) {
  const w = Math.max(...d.m.map(r => r.length));
  const cells: Set<number> = new Set();
  let stars = 0;
  d.m.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch !== '.') cells.add(y * w + x);
    if (ch !== '.' && ch === ch.toUpperCase()) stars++;
  }));
  return { w, h: d.m.length, cells, stars };
}

function wins(d: Def): boolean {
  const sim = newSim(d);
  const prog = parseProg(d.s, d);
  for (;;) {
    step(sim, prog);
    if (sim.status !== 'ready' && sim.status !== 'run') break;
  }
  return sim.status === 'won';
}

describe('genLevel determinism', () => {
  it('produces identical levels for the same index', () => {
    for (const i of [0, 1, 7, 23, 64, 99, 150, 199]) {
      expect(JSON.stringify(genLevel(i))).toBe(JSON.stringify(defs[i]));
    }
  });
  it('gives different levels for different indices', () => {
    expect(JSON.stringify(defs[0])).not.toBe(JSON.stringify(defs[1]));
    expect(JSON.stringify(defs[100])).not.toBe(JSON.stringify(defs[101]));
  });
});

describe('genLevel validity', () => {
  it('respects the tier curve', () => {
    expect(tierParams(0).tier).toBe(0);
    expect(tierParams(0).slots).toBeLessThan(tierParams(60).slots);
    expect(tierParams(60).funcs).toBe(1);
    expect(tierParams(70).funcs).toBe(2);
    expect(tierParams(100).funcs).toBe(3);
    expect(tierParams(0).conds).toBe('');         // tier 0: no conditions
    expect(tierParams(10).conds).toBe('0');       // tier 1: conditions granted
    expect(tierParams(50).actions).not.toContain('p'); // no paint at tier 5...
    expect(tierParams(60).actions).toContain('p');     // ...paint from tier 6
    expect(tierParams(200).tier).toBe(12);         // curve saturates
  });

  for (let i = 0; i < N; i++) {
    it(`level ${i} is structurally valid and winnable`, () => {
      const d = defs[i];
      const { w, h, cells, stars } = mapStats(d);
      expect(w).toBeLessThanOrEqual(16);
      expect(h).toBeLessThanOrEqual(12);
      expect(stars).toBeGreaterThanOrEqual(1);
      expect(connected(w, cells)).toBe(true);           // one connected path
      expect(d.m[d.r[1]][d.r[0]]).not.toBe('.');        // robot on the path
      expect(wins(d)).toBe(true);                        // engine-judged winnable
    });
  }

  it('stays inside the engine limits', () => {
    for (const d of defs) {
      const sim = newSim(d);
      const prog = parseProg(d.s, d);
      for (;;) {
        step(sim, prog);
        if (sim.status !== 'ready' && sim.status !== 'run') break;
      }
      expect(sim.status).toBe('won'); // not 'loop': within 3000 steps / 500 depth
      expect(sim.steps).toBeLessThanOrEqual(3000);
    }
  });
});

describe('rng', () => {
  it('mulberry32 is still deterministic after gen changes', () => {
    const a = Array.from({ length: 100 }, mulberry32(123));
    const b = Array.from({ length: 100 }, mulberry32(123));
    expect(a).toEqual(b);
  });
});

describe('hand-made levels untouched', () => {
  it('campaign still has 50 levels with solutions', () => {
    expect(levels.length).toBe(50);
    expect(levels.every(d => d.s.length === d.f.length)).toBe(true);
  });
});
