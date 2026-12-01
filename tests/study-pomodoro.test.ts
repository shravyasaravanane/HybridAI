import { describe, expect, it } from 'vitest';
import { finish, format, newTimer, pause, pomoBadges, remaining, reset, start } from '../src/study/pomodoro';

const T0 = new Date(2026, 11, 1, 9, 0).getTime();
const MIN = 60_000;

describe('pomodoro timer', () => {
  it('starts, pauses and resumes without losing time', () => {
    let t = start(newTimer(), T0);
    expect(remaining(t, T0 + 10 * MIN)).toBe(15 * MIN);
    t = pause(t, T0 + 10 * MIN);
    expect(remaining(t, T0 + 60 * MIN)).toBe(15 * MIN);
    t = start(t, T0 + 60 * MIN);
    expect(remaining(t, T0 + 65 * MIN)).toBe(10 * MIN);
    expect(format(remaining(t, T0 + 65 * MIN))).toBe('10:00');
    expect(remaining(reset(t), T0)).toBe(25 * MIN);
  });

  it('alternates focus and breaks; a long break after the 4th session; skips do not count', () => {
    let t = newTimer();
    let log = { sessions: [] as string[] };
    const modes: string[] = [];
    for (let i = 0; i < 8; i++) {
      ({ timer: t, log } = finish(t, log, T0 + i * 30 * MIN, true));
      modes.push(t.mode);
    }
    expect(modes).toEqual(['short', 'focus', 'short', 'focus', 'short', 'focus', 'long', 'focus']);
    expect(log.sessions).toHaveLength(4);
    const skipped = finish(newTimer(), { sessions: [] }, T0, false);
    expect(skipped.log.sessions).toEqual([]);
    expect(skipped.timer.mode).toBe('short');
  });

  it('earns study-streak badges from local days', () => {
    const log = { sessions: ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-01', '2026-12-01', '2026-12-01'] };
    const b = Object.fromEntries(pomoBadges(log, new Date(2026, 11, 1)).map((x) => [x.id, x.earned]));
    expect(b).toEqual({ first: true, four: true, streak3: true, streak7: false, twentyfive: false });
    expect(pomoBadges({ sessions: [] }, new Date(2026, 11, 1)).every((x) => !x.earned)).toBe(true);
  });
});
