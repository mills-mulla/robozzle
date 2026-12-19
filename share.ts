// share.ts — pack a level Def into a URL-safe share code and back.
// The code is the JSON of the level's play-relevant fields, base64url-encoded.
// Deliberately dependency-free: btoa/atob exist in every browser and in Bun.
import { Def } from './engine';

interface Packed {
  v: 1;
  f: number[];           // slots per function
  a: string;             // allowed actions
  k: string;             // allowed condition colors
  m: string[];           // map rows
  r: [number, number, number];
}

const toB64Url = (s: string) =>
  btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64Url = (s: string) =>
  decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));

export function encodeDef(def: Def): string {
  const p: Packed = { v: 1, f: def.f, a: def.a, k: def.k, m: def.m, r: def.r };
  return toB64Url(JSON.stringify(p));
}

export function decodeDef(code: string): Def | null {
  try {
    const p = JSON.parse(fromB64Url(code.trim())) as Packed;
    if (p.v !== 1 || !Array.isArray(p.m) || !Array.isArray(p.f) || !Array.isArray(p.r)) return null;
    if (!p.m.every(row => typeof row === 'string' && /^[.ptoPTO]*$/.test(row))) return null;
    if (p.m.length === 0 || p.m.length > 12 || p.m.some(r => r.length > 16)) return null;
    if (!/^[ulrpc]*$/.test(p.a) || !/^[012]*$/.test(p.k)) return null;
    if (p.r.length !== 3 || p.r.some(n => !Number.isInteger(n))) return null;
    return { name: 'Shared level', f: p.f, a: p.a, k: p.k, m: p.m, r: p.r as [number, number, number], s: [] };
  } catch {
    return null;
  }
}

// Full shareable URL for the current document location.
export function shareUrl(code: string): string {
  return `${location.origin}${location.pathname}#L=${code}`;
}

// Pull a share code out of the URL hash, if present.
export function codeFromHash(hash: string): string | null {
  const m = hash.match(/^#L=([A-Za-z0-9_-]+)$/);
  return m ? m[1] : null;
}
