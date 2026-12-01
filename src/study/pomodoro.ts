/**
 * Pomodoro timer with study-streak badges. 25-minute focus, 5-minute
 * breaks, a 15-minute break after every 4th focus. The log of finished
 * focus sessions stays in this browser only. Pure and unit-tested.
 */
import { localDay, streakDays } from '../data/streaks';

export type PomoMode = 'focus' | 'short' | 'long';

export const DURATION_MIN: Record<PomoMode, number> = { focus: 25, short: 5, long: 15 };

export interface PomoTimer {
  mode: PomoMode;
  /** Epoch ms when the current period ends (running), or null when paused. */
  endsAt: number | null;
  /** Remaining ms while paused. */
  remainingMs: number;
  /** Focus sessions finished since the last long break. */
  cycle: number;
}

export interface PomoLog {
  /** Finished focus sessions, as local days ("YYYY-MM-DD"), one entry per session. */
  sessions: string[];
}

export const newTimer = (): PomoTimer => ({ mode: 'focus', endsAt: null, remainingMs: DURATION_MIN.focus * 60_000, cycle: 0 });

export function remaining(t: PomoTimer, now: number): number {
  return t.endsAt === null ? t.remainingMs : Math.max(0, t.endsAt - now);
}

export function start(t: PomoTimer, now: number): PomoTimer {
  return t.endsAt !== null ? t : { ...t, endsAt: now + t.remainingMs };
}

export function pause(t: PomoTimer, now: number): PomoTimer {
  return t.endsAt === null ? t : { ...t, endsAt: null, remainingMs: remaining(t, now) };
}

export function reset(t: PomoTimer): PomoTimer {
  return { ...t, endsAt: null, remainingMs: DURATION_MIN[t.mode] * 60_000 };
}

/**
 * Ends the current period (when it ran out, or "Skip"). A finished focus
 * period is logged only if it really ran out (skipping does not count).
 */
export function finish(t: PomoTimer, log: PomoLog, now: number, completed: boolean): { timer: PomoTimer; log: PomoLog } {
  let next: PomoMode;
  let cycle = t.cycle;
  let sessions = log.sessions;
  if (t.mode === 'focus') {
    if (completed) {
      sessions = [...sessions, localDay(new Date(now))];
      cycle += 1;
    }
    next = cycle > 0 && cycle % 4 === 0 && completed ? 'long' : 'short';
  } else {
    next = 'focus';
    if (t.mode === 'long') cycle = 0;
  }
  return { timer: { mode: next, endsAt: null, remainingMs: DURATION_MIN[next] * 60_000, cycle }, log: { sessions: sessions.slice(-2000) } };
}

export function format(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export interface PomoBadge {
  id: string;
  title: string;
  hint: string;
  earned: boolean;
  progress: string;
}

export function pomoBadges(log: PomoLog, today: Date): PomoBadge[] {
  const days = [...new Set(log.sessions)];
  const todayCount = log.sessions.filter((d) => d === localDay(today)).length;
  const bestDay = Math.max(0, ...days.map((d) => log.sessions.filter((x) => x === d).length));
  const streak = streakDays(days, today);
  const total = log.sessions.length;
  return [
    { id: 'first', title: 'First focus', hint: 'Finish one 25-minute session', earned: total >= 1, progress: `${Math.min(total, 1)}/1` },
    { id: 'four', title: 'Full cycle', hint: '4 sessions in one day', earned: bestDay >= 4, progress: `${Math.min(todayCount, 4)}/4 today` },
    { id: 'streak3', title: '3-day study streak', hint: 'Focus on 3 days in a row', earned: streak >= 3, progress: `${Math.min(streak, 3)}/3 days` },
    { id: 'streak7', title: '7-day study streak', hint: 'Focus on 7 days in a row', earned: streak >= 7, progress: `${Math.min(streak, 7)}/7 days` },
    { id: 'twentyfive', title: '25 sessions', hint: 'About 10 hours of focus', earned: total >= 25, progress: `${Math.min(total, 25)}/25` },
  ];
}
