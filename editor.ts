// editor.ts — level editor state, validation and map building. Pure: no DOM.
// The UI (game.ts) paints on the game canvas and calls into this module.
//
// A level under construction is a fixed 16×12 character grid (the engine's
// canvas), a robot start and a direction. Playable levels always get the full
// palette (moves, turns, paint, calls, all conditions) and one 10-slot
// function, so anything the player builds is actually programmable.
import { Def, newSim, step, parseProg } from './engine';
import { solve } from './solver';

export const EDW = 16, EDH = 12;

export interface EdState {
  grid: string[][];              // EDH rows of EDW chars: '.', 'pto' or upper
  rx: number; ry: number; rd: number; // robot
}

export function newEd(): EdState {
  return {
    grid: Array.from({ length: EDH }, () => Array(EDW).fill('.')),
    rx: 1, ry: EDH - 2, rd: 1,
  };
}

export function cloneEd(ed: EdState): EdState {
  return { grid: ed.grid.map(r => [...r]), rx: ed.rx, ry: ed.ry, rd: ed.rd };
}

// Click cycling for the paint tool: empty → purple → teal → orange → empty.
const CYCLE: Record<string, string> = { '.': 'p', p: 't', t: 'o', o: '.' };

export function paint(ed: EdState, x: number, y: number): void {
  if (x < 0 || y < 0 || x >= EDW || y >= EDH) return;
  ed.grid[y][x] = CYCLE[ed.grid[y][x]] ?? '.';
}

export function toggleStar(ed: EdState, x: number, y: number): void {
  if (x < 0 || y < 0 || x >= EDW || y >= EDH) return;
  const ch = ed.grid[y][x];
  if (ch === '.') return; // stars sit on tiles
  ed.grid[y][x] = ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase();
}

export function placeRobot(ed: EdState, x: number, y: number): void {
  if (x < 0 || y < 0 || x >= EDW || y >= EDH) return;
  if (ed.rx === x && ed.ry === y) ed.rd = (ed.rd + 1) % 4; // same cell: rotate
  else { ed.rx = x; ed.ry = y; }
}

export function clearAll(ed: EdState): void {
  ed.grid.forEach(r => r.fill('.'));
  ed.rx = 1; ed.ry = EDH - 2; ed.rd = 1;
}

// Build a playable Def. Returns null while the map has no tiles at all.
export function buildDef(ed: EdState, name = 'Custom level'): Def | null {
  const m = ed.grid.map(r => r.join(''));
  if (!m.some(row => /[pto]/i.test(row))) return null;
  return {
    name, f: [10], a: 'ulrpc', k: '012', m,
    r: [ed.rx, ed.ry, ed.rd], s: [],
  };
}

export interface Verdict {
  status: 'unique' | 'multiple' | 'none' | 'budget' | 'invalid';
  minSlots: number | null;
  winner: string | null;   // "action tokens", one string per function
  message: string;
}

// Judge a level with the exhaustive solver. Budgets are wall-clock-capped
// here (unlike the endless pipeline) because player maps can be arbitrary.
export function judge(def: Def, maxSlots = 8): Verdict {
  if (!def.m.some(row => /[PTO]/.test(row))) {
    return { status: 'invalid', minSlots: null, winner: null, message: 'Place at least one star first.' };
  }
  const res = solve(def, {
    maxSlots, maxSims: 60_000, timeBudgetMs: 4000,
    dedupe: 'trace', maxWinners: 2, stopAtMultiple: true,
  });
  switch (res.status) {
    case 'unique':
      return { status: 'unique', minSlots: res.minSlots, winner: res.winners[0],
        message: `Solvable — a unique shortest program of ${res.minSlots} slot${res.minSlots === 1 ? '' : 's'} wins.` };
    case 'multiple':
      return { status: 'multiple', minSlots: res.minSlots, winner: res.winners[0],
        message: `Solvable — ${res.minSlots} slots, but several shortest programs exist.` };
    case 'none':
      return { status: 'none', minSlots: null, winner: null,
        message: `No winning program of up to ${maxSlots} slots was found. Make the path simpler or add turns.` };
    default:
      return { status: 'budget', minSlots: null, winner: null,
        message: 'The search ran out of budget before deciding — the level may still be solvable.' };
  }
}

// Play a winner back through the real engine — used to sanity-check verdicts.
export function winnerWins(def: Def, winner: string): boolean {
  const rows = winner.split(' | ').map(r => r.trim()).filter(Boolean);
  const f = def.f.map((n, i) => Math.max(n, rows[i]?.split(' ').length ?? 0));
  const d: Def = { ...def, f };
  const sim = newSim(d);
  const prog = parseProg(rows, d);
  for (;;) {
    step(sim, prog);
    if (sim.status !== 'ready' && sim.status !== 'run') break;
  }
  return sim.status === 'won';
}
