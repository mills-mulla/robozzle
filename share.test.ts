// share.test.ts — share-code round-trips and malformed-input rejection.
import { describe, test, expect } from 'bun:test';
import { encodeDef, decodeDef, codeFromHash } from './share';

const level = {
  name: 'Corner', f: [3], a: 'ulrc', k: '0',
  m: ['pooO', 'o...', 'o...', 'o...'],
  r: [0, 3, 0], s: ['u 0?r c0'],
};

describe('share codes', () => {
  test('encode → decode round-trips the play-relevant fields', () => {
    const back = decodeDef(encodeDef(level))!;
    expect(back).toEqual({ name: 'Shared level', f: level.f, a: level.a, k: level.k, m: level.m, r: level.r, s: [] });
  });

  test('codes are URL-safe: no +, / or =', () => {
    expect(encodeDef(level)).not.toMatch(/[+/=]/);
  });

  test('editor-built 16×12 maps round-trip', () => {
    const big = {
      name: 'x', f: [10], a: 'ulrpc', k: '012',
      m: Array.from({ length: 12 }, (_, y) =>
        Array.from({ length: 16 }, (_, x) => 'ptoPTO.'[(x * 7 + y * 3) % 7]).join('')),
      r: [15, 11, 2], s: [],
    };
    expect(decodeDef(encodeDef(big))!.m).toEqual(big.m);
  });

  test('garbage is rejected, not thrown', () => {
    expect(decodeDef('not a code')).toBeNull();
    expect(decodeDef('')).toBeNull();
    expect(decodeDef(encodeDef(level).slice(0, -4) + '!!!!')).toBeNull();
  });

  test('structurally invalid payloads are rejected', () => {
    const bad = (o: object) => encodeDef.length && btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_');
    expect(decodeDef(bad({ v: 2, f: [1], a: 'u', k: '', m: ['p'], r: [0, 0, 0] }))).toBeNull(); // version
    expect(decodeDef(bad({ v: 1, f: [1], a: 'ux', k: '', m: ['p'], r: [0, 0, 0] }))).toBeNull(); // bad action
    expect(decodeDef(bad({ v: 1, f: [1], a: 'u', k: '', m: ['pz'], r: [0, 0, 0] }))).toBeNull(); // bad map char
    expect(decodeDef(bad({ v: 1, f: [1], a: 'u', k: '', m: [Array(20).fill('p').join('')], r: [0, 0, 0] }))).toBeNull(); // too wide
    expect(decodeDef(bad({ v: 1, f: [1], a: 'u', k: '', m: ['p'], r: [0, 0] }))).toBeNull(); // short robot
  });

  test('codeFromHash extracts #L= codes', () => {
    const code = encodeDef(level);
    expect(codeFromHash(`#L=${code}`)).toBe(code);
    expect(codeFromHash('#')).toBeNull();
    expect(codeFromHash('#L=')).toBeNull();
    expect(codeFromHash(`#L=${code};evil()`)).toBeNull();
  });
});
