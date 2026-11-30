/**
 * Privacy streak badges, stored in this browser only (localStorage), never
 * synced. Pure logic + injectable storage, unit-tested.
 *  - Zero uploads: 5 AI answers in a row where nothing left the device
 *    (uses the receipt's truth: a failed cloud attempt counts as an upload).
 *  - Offline hero: an AI answer completed on-device while offline (real or simulated).
 *  - 7-day private streak: on-device AI used on 7 consecutive local days.
 */
export const STREAKS_KEY = 'tandem.streaks.v1';
export const ZERO_UPLOADS_TARGET = 5;
export const STREAK_DAYS_TARGET = 7;

export type BadgeId = 'zero-uploads' | 'offline-hero' | 'week-streak';

export interface StreakState {
  v: 1;
  /** Local dates (YYYY-MM-DD) with at least one on-device answer, newest last, max 60. */
  days: string[];
  /** Current run of answers with no upload. */
  privateRun: number;
  bestPrivateRun: number;
  offlineAnswers: number;
  earned: Partial<Record<BadgeId, number>>;
}

export interface RunFacts {
  /** Something (a prompt) may have left the device for this answer. */
  uploaded: boolean;
  /** The answer came from Gemini Nano. */
  onDevice: boolean;
  /** The app was offline (real or simulated) at the time. */
  offline: boolean;
  /** When it happened (local time is used for days). */
  at: Date;
}

export const EMPTY_STREAKS: StreakState = { v: 1, days: [], privateRun: 0, bestPrivateRun: 0, offlineAnswers: 0, earned: {} };

export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function prevDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return localDay(new Date(y, m - 1, d - 1));
}

/** Consecutive days with on-device use, ending today or yesterday (a streak survives until a day is missed). */
export function streakDays(days: string[], today: Date): number {
  const set = new Set(days);
  let cursor = localDay(today);
  if (!set.has(cursor)) cursor = prevDay(cursor);
  let n = 0;
  while (set.has(cursor)) { n++; cursor = prevDay(cursor); }
  return n;
}

/** Applies one AI answer; returns the new state and any badges earned just now. */
export function recordRun(state: StreakState, f: RunFacts): { state: StreakState; earned: BadgeId[] } {
  const s: StreakState = { ...state, days: [...state.days], earned: { ...state.earned } };
  s.privateRun = f.uploaded ? 0 : s.privateRun + 1;
  s.bestPrivateRun = Math.max(s.bestPrivateRun, s.privateRun);
  if (f.onDevice) {
    const d = localDay(f.at);
    if (s.days[s.days.length - 1] !== d && !s.days.includes(d)) s.days = [...s.days, d].sort().slice(-60);
  }
  if (f.onDevice && f.offline && !f.uploaded) s.offlineAnswers++;

  const earned: BadgeId[] = [];
  const earn = (id: BadgeId, cond: boolean) => {
    if (cond && !s.earned[id]) { s.earned[id] = f.at.getTime(); earned.push(id); }
  };
  earn('zero-uploads', s.privateRun >= ZERO_UPLOADS_TARGET);
  earn('offline-hero', s.offlineAnswers >= 1);
  earn('week-streak', streakDays(s.days, f.at) >= STREAK_DAYS_TARGET);
  return { state: s, earned };
}

export interface BadgeView {
  id: BadgeId;
  title: string;
  description: string;
  earned: boolean;
  progress: string;
}

export function badgeViews(s: StreakState, today: Date): BadgeView[] {
  const days = streakDays(s.days, today);
  return [
    { id: 'zero-uploads', title: 'Zero uploads', description: `${ZERO_UPLOADS_TARGET} answers in a row where nothing left your device`, earned: Boolean(s.earned['zero-uploads']), progress: `${Math.min(s.privateRun, ZERO_UPLOADS_TARGET)}/${ZERO_UPLOADS_TARGET} in a row` },
    { id: 'offline-hero', title: 'Offline hero', description: 'An AI answer on Gemini Nano while offline', earned: Boolean(s.earned['offline-hero']), progress: `${Math.min(s.offlineAnswers, 1)}/1 offline answer` },
    { id: 'week-streak', title: '7-day private streak', description: `On-device AI on ${STREAK_DAYS_TARGET} days in a row`, earned: Boolean(s.earned['week-streak']), progress: `${Math.min(days, STREAK_DAYS_TARGET)}/${STREAK_DAYS_TARGET} days` },
  ];
}

type KV = Pick<Storage, 'getItem' | 'setItem'>;
const store = (): KV | null => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};

export function loadStreaks(kv: KV | null = store()): StreakState {
  try {
    const o = JSON.parse(kv?.getItem(STREAKS_KEY) ?? 'null') as Partial<StreakState> | null;
    if (!o || o.v !== 1) return { ...EMPTY_STREAKS };
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
    return {
      v: 1,
      days: Array.isArray(o.days) ? o.days.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(-60) : [],
      privateRun: num(o.privateRun),
      bestPrivateRun: num(o.bestPrivateRun),
      offlineAnswers: num(o.offlineAnswers),
      earned: Object.fromEntries(Object.entries(o.earned ?? {}).filter(([k, v]) => ['zero-uploads', 'offline-hero', 'week-streak'].includes(k) && typeof v === 'number')),
    };
  } catch {
    return { ...EMPTY_STREAKS };
  }
}

export function saveStreaks(s: StreakState, kv: KV | null = store()): void {
  try { kv?.setItem(STREAKS_KEY, JSON.stringify(s)); } catch { /* storage blocked: badges just won't persist */ }
}
