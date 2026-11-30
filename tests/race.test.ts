import { describe, expect, it } from 'vitest';
import { racePositions, raceSummary, raceWinner, type Lane } from '../src/ui/race';

const dev = (latencyMs?: number, failed = false): Lane => ({ label: 'On-device', kind: 'on_device', latencyMs, failed });
const cloud = (latencyMs?: number, failed = false): Lane => ({ label: 'Cloud', kind: 'in_cloud', latencyMs, failed });

describe('route race', () => {
  it('no winner until a lane finishes; then the fastest finisher wins', () => {
    expect(raceWinner([dev(), cloud()])).toBeNull();
    expect(raceWinner([dev(14100), cloud()])).toBe(0);
    expect(raceWinner([dev(14100), cloud(21800)])).toBe(0);
    expect(raceWinner([dev(30000), cloud(21800)])).toBe(1);
  });

  it('a failed lane never wins', () => {
    expect(raceWinner([dev(undefined, true), cloud(21800)])).toBe(1);
    expect(raceWinner([dev(undefined, true), cloud(undefined, true)])).toBeNull();
  });

  it('positions use the real ratio once both finish', () => {
    const p = racePositions([dev(14100), cloud(21800)], 99999);
    expect(p[1].pos).toBe(1);
    expect(p[0].pos).toBeCloseTo(14100 / 21800, 5);
    expect(p.map((x) => x.timeMs)).toEqual([14100, 21800]);
  });

  it('a running lane advances with elapsed time, ahead of a lane that already finished', () => {
    const p = racePositions([dev(5000), cloud()], 8000);
    expect(p[1]).toEqual({ timeMs: 8000, pos: 1 });
    expect(p[0].pos).toBeCloseTo(5000 / 8000, 5);
  });

  it('summarises with the real numbers', () => {
    expect(raceSummary([dev(14100), cloud()])).toBeNull();
    expect(raceSummary([dev(14100), cloud(21800)])).toBe('On-device won by 7.7 s (1.5x faster)');
    expect(raceSummary([dev(undefined, true), cloud(2000)])).toBe('Cloud finished; the other lane failed.');
    expect(raceSummary([dev(undefined, true), cloud(undefined, true)])).toBe('Both lanes failed.');
  });
});
