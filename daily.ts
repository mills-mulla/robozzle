// daily.ts — daily challenge: a date-derived level plus streak bookkeeping.
// Pure module: no DOM and no storage. The UI derives today's key, generates
// the level through the endless pipeline, and persists the streak state.
//
// Determinism: the level index is a pure function of the UTC date, so every
// player gets the same puzzle on the same day. Difficulty follows the UTC
// weekday — fresh week on Monday, hardest on Saturday, relaxed Sunday.
import { PipelineResult } from './pipeline';

// Day 0 for the daily counter.
export const EPOCH = '2026-01-01';

// Difficulty tier per UTC weekday (Sun..Sat). Tier N means indexes N*10..N*10+9
// of the endless ladder, so dailies stay inside the solver-proven bands.
const WEEK_TIERS = [2, 1, 2, 3, 4, 5, 6];

export function utcDayKey(t: Date = new Date()): string {
  return t.toISOString().slice(0, 10);
}

export function dayNumber(key: string): number {
  return Math.round((Date.parse(key + 'T00:00:00Z') - Date.parse(EPOCH + 'T00:00:00Z')) / 86400000);
}

export function prevDay(key: string): string {
  return utcDayKey(new Date(Date.parse(key + 'T00:00:00Z') - 86400000));
}

// The endless-ladder index for a given day. Deterministic per date.
export function dailyIndex(key: string): number {
  const wd = new Date(key + 'T00:00:00Z').getUTCDay();
  return WEEK_TIERS[wd] * 10 + (((dayNumber(key) * 7 + wd) >>> 0) % 10);
}

export interface DailyState {
  last: string;      // last day a daily was solved
  streak: number;    // consecutive days, broken by missing a day
  best: number;      // longest streak ever
  solved: string[];  // solved day keys, newest last (capped)
}

export const emptyDaily = (): DailyState => ({ last: '', streak: 0, best: 0, solved: [] });

// Record today's solve. Idempotent: solving twice on one day changes nothing.
export function updateStreak(s: DailyState, key: string): DailyState {
  if (s.solved.includes(key)) return s;
  const streak = s.last === prevDay(key) ? s.streak + 1 : 1;
  return {
    last: key,
    streak,
    best: Math.max(s.best, streak),
    solved: [...s.solved, key].slice(-120),
  };
}

export function isSolved(s: DailyState, key: string): boolean {
  return s.solved.includes(key);
}

// Plain-text result for pasting anywhere. Deliberately emoji-free so it
// renders the same in every client.
export function shareText(key: string, steps: number, streak: number): string {
  return `Zzle daily ${key} — solved in ${steps} steps · streak ${streak}`;
}

export interface DailyBuild extends PipelineResult {
  key: string;
  index: number;
}
