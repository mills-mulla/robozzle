// rng.ts — deterministic seeded PRNG. All endless-mode generation takes an
// Rng parameter (never Math.random) so level N is reproducible from seed N
// on any machine.
export type Rng = () => number; // uniform in [0, 1)

// Mulberry32: 32-bit state, tiny, good enough distribution for level generation.
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
