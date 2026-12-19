// daily.test.ts — determinism of the date→level mapping and streak logic.
import { describe, test, expect } from 'bun:test';
import {
  utcDayKey, dayNumber, prevDay, dailyIndex, emptyDaily,
  updateStreak, shareText, isSolved, EPOCH,
} from './daily';

describe('daily', () => {
  test('utcDayKey is UTC, not local', () => {
    // 2026-03-08 00:30 UTC is 2026-03-07 in America/New_York; UTC must win.
    expect(utcDayKey(new Date('2026-03-08T00:30:00Z'))).toBe('2026-03-08');
    expect(utcDayKey(new Date('2026-03-08T23:30:00Z'))).toBe('2026-03-08');
  });

  test('dayNumber counts from EPOCH', () => {
    expect(dayNumber(EPOCH)).toBe(0);
    expect(dayNumber('2026-01-02')).toBe(1);
    expect(dayNumber('2026-02-01')).toBe(31);
    expect(dayNumber('2025-12-31')).toBe(-1);
  });

  test('prevDay crosses month and year boundaries', () => {
    expect(prevDay('2026-03-01')).toBe('2026-02-28');
    expect(prevDay('2026-01-01')).toBe('2025-12-31');
    expect(prevDay('2028-03-01')).toBe('2028-02-29'); // leap year
  });

  test('dailyIndex is deterministic and inside a tier band', () => {
    for (let d = 0; d < 400; d++) {
      const key = utcDayKey(new Date(Date.parse(EPOCH + 'T00:00:00Z') + d * 86400000));
      const idx = dailyIndex(key);
      expect(idx).toBe(dailyIndex(key)); // stable across calls
      expect(idx).toBeGreaterThanOrEqual(10); // never tier 0 (no conditions)
      expect(idx % 10).toBeLessThan(10);
      const wd = new Date(key + 'T00:00:00Z').getUTCDay();
      const tiers = [2, 1, 2, 3, 4, 5, 6];
      expect(Math.floor(idx / 10)).toBe(tiers[wd]);
    }
  });

  test('dailyIndex covers more than one level per tier band over time', () => {
    const seen = new Set<number>();
    for (let d = 0; d < 60; d++) {
      const key = utcDayKey(new Date(Date.parse(EPOCH + 'T00:00:00Z') + d * 86400000));
      seen.add(dailyIndex(key));
    }
    expect(seen.size).toBeGreaterThan(20);
  });

  test('first solve starts a streak of 1', () => {
    const s = updateStreak(emptyDaily(), '2026-06-10');
    expect(s).toEqual({ last: '2026-06-10', streak: 1, best: 1, solved: ['2026-06-10'] });
  });

  test('consecutive days extend the streak', () => {
    let s = emptyDaily();
    s = updateStreak(s, '2026-06-10');
    s = updateStreak(s, '2026-06-11');
    s = updateStreak(s, '2026-06-12');
    expect(s.streak).toBe(3);
    expect(s.best).toBe(3);
    expect(s.solved).toHaveLength(3);
  });

  test('a missed day resets the streak but keeps the best', () => {
    let s = emptyDaily();
    for (const k of ['2026-06-10', '2026-06-11', '2026-06-12']) s = updateStreak(s, k);
    s = updateStreak(s, '2026-06-15'); // gap: 13th and 14th missed
    expect(s.streak).toBe(1);
    expect(s.best).toBe(3);
  });

  test('solving the same day twice is a no-op', () => {
    let s = emptyDaily();
    s = updateStreak(s, '2026-06-10');
    const twice = updateStreak(s, '2026-06-10');
    expect(twice).toBe(s); // identical object, nothing re-recorded
  });

  test('yesterday-after-midnight still counts as consecutive', () => {
    let s = emptyDaily();
    s = updateStreak(s, '2026-06-10');
    s = updateStreak(s, '2026-06-11');
    expect(s.streak).toBe(2);
    expect(isSolved(s, '2026-06-11')).toBe(true);
    expect(isSolved(s, '2026-06-12')).toBe(false);
  });

  test('share text mentions the day, steps and streak', () => {
    expect(shareText('2026-06-10', 42, 7))
      .toBe('Zzle daily 2026-06-10 — solved in 42 steps · streak 7');
  });
});
