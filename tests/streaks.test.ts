import { describe, expect, it } from 'vitest';
import { badgeViews, EMPTY_STREAKS, loadStreaks, localDay, recordRun, saveStreaks, STREAKS_KEY, streakDays, type RunFacts, type StreakState } from '../src/data/streaks';

const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);
const run = (s: StreakState, f: Partial<RunFacts>) => recordRun(s, { uploaded: false, onDevice: true, offline: false, at: day(2026, 12, 1), ...f });

describe('privacy streak badges', () => {
  it('"Zero uploads" after 5 answers in a row with nothing uploaded', () => {
    let s = { ...EMPTY_STREAKS };
    for (let i = 0; i < 4; i++) {
      const r = run(s, {});
      s = r.state;
      expect(r.earned).not.toContain('zero-uploads');
    }
    const r = run(s, {});
    expect(r.earned).toContain('zero-uploads');
    expect(run(r.state, {}).earned).not.toContain('zero-uploads'); // only once
  });

  it('an upload resets the run (a failed cloud attempt counts as an upload)', () => {
    let s = { ...EMPTY_STREAKS };
    for (let i = 0; i < 4; i++) s = run(s, {}).state;
    s = run(s, { uploaded: true, onDevice: true }).state;
    expect(s.privateRun).toBe(0);
    expect(s.bestPrivateRun).toBe(4);
  });

  it('"Offline hero" needs an on-device answer while offline, with no upload', () => {
    expect(run(EMPTY_STREAKS, { offline: false }).earned).not.toContain('offline-hero');
    expect(run(EMPTY_STREAKS, { offline: true, onDevice: false }).earned).not.toContain('offline-hero');
    expect(run(EMPTY_STREAKS, { offline: true }).earned).toContain('offline-hero');
  });

  it('"7-day private streak" counts consecutive local days of on-device use', () => {
    let s = { ...EMPTY_STREAKS };
    let earned: string[] = [];
    for (let d = 1; d <= 7; d++) {
      const r = run(s, { at: day(2026, 12, d) });
      s = r.state;
      earned = r.earned;
    }
    expect(earned).toContain('week-streak');
    expect(streakDays(s.days, day(2026, 12, 7))).toBe(7);
  });

  it('a missed day breaks the streak; yesterday still counts until today ends', () => {
    const days = ['2026-12-01', '2026-12-02', '2026-12-04', '2026-12-05'];
    expect(streakDays(days, day(2026, 12, 5))).toBe(2);
    expect(streakDays(days, day(2026, 12, 6))).toBe(2); // used yesterday
    expect(streakDays(days, day(2026, 12, 7))).toBe(0);
    // cloud-only days never count
    expect(run(EMPTY_STREAKS, { onDevice: false, uploaded: true }).state.days).toEqual([]);
  });

  it('streaks cross month boundaries in local time', () => {
    expect(streakDays(['2026-11-30', '2026-12-01'], day(2026, 12, 1))).toBe(2);
    expect(localDay(day(2026, 1, 5, 23))).toBe('2026-01-05');
  });

  it('badge views show progress and earned state', () => {
    const v = badgeViews({ ...EMPTY_STREAKS, privateRun: 3, days: ['2026-12-01'], earned: { 'offline-hero': 1 } }, day(2026, 12, 1));
    expect(v.map((b) => [b.id, b.earned, b.progress])).toEqual([
      ['zero-uploads', false, '3/5 in a row'],
      ['offline-hero', true, '0/1 offline answer'],
      ['week-streak', false, '1/7 days'],
    ]);
  });

  it('stored locally, validated on load, survives blocked storage', () => {
    const m = new Map<string, string>();
    const kv = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    const s = run(EMPTY_STREAKS, { offline: true }).state;
    saveStreaks(s, kv);
    expect(loadStreaks(kv)).toEqual(s);
    m.set(STREAKS_KEY, JSON.stringify({ v: 1, days: ['bad', '2026-12-01'], privateRun: -3, earned: { hacked: 1, 'zero-uploads': 'x' } }));
    expect(loadStreaks(kv)).toEqual({ v: 1, days: ['2026-12-01'], privateRun: 0, bestPrivateRun: 0, offlineAnswers: 0, earned: {} });
    const throwing = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(loadStreaks(throwing)).toEqual(EMPTY_STREAKS);
    expect(() => saveStreaks(s, throwing)).not.toThrow();
  });
});
