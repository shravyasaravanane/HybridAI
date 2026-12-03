/**
 * Local study activity log for the revision heatmap and readiness: counts per
 * day and kind only (never content). This browser only.
 */
import { addDays, day } from './srs';
import { loadLocal, saveLocal } from './store';
import { addXp, XP, type FocusLog } from './tier3';

export type ActivityKind = 'quiz' | 'cards' | 'sheet' | 'focus' | 'mock' | 'chat' | 'feynman' | 'other';

export interface ActivityLog {
  /** "YYYY-MM-DD" → kind → count. */
  days: Record<string, Partial<Record<ActivityKind, number>>>;
  /** Note ids touched per day (for "this course was revised"). */
  notes?: Record<string, string[]>;
}

const KEY = 'activity.v1';
export const loadActivity = (): ActivityLog => loadLocal<ActivityLog>(KEY, { days: {} }, (v) => Boolean(v && typeof v === 'object' && (v as ActivityLog).days));

/** Pure: adds one event. */
export function addActivity(log: ActivityLog, kind: ActivityKind, when: Date, noteId?: string, n = 1): ActivityLog {
  const d = day(when);
  const days = { ...log.days, [d]: { ...log.days[d], [kind]: (log.days[d]?.[kind] ?? 0) + n } };
  const notes = { ...(log.notes ?? {}) };
  if (noteId) notes[d] = [...new Set([...(notes[d] ?? []), noteId])];
  // Keep about a year.
  const cutoff = addDays(d, -400);
  for (const k of Object.keys(days)) if (k < cutoff) delete days[k];
  for (const k of Object.keys(notes)) if (k < cutoff) delete notes[k];
  return { days, notes };
}

export const FOCUS_KEY = 'focus.v1';
const XP_PER: Record<ActivityKind, number> = { quiz: XP.quizAnswer, cards: XP.card, sheet: XP.sheet, focus: XP.focusSession, mock: XP.mock, chat: 1, feynman: 3, other: 2 };
export const loadFocus = (): FocusLog => loadLocal<FocusLog>(FOCUS_KEY, { days: {}, goalMinutes: 50 }, (v) => Boolean(v && typeof v === 'object' && (v as FocusLog).days));

export function recordActivity(kind: ActivityKind, noteId?: string, n = 1): void {
  saveLocal(KEY, addActivity(loadActivity(), kind, new Date(), noteId, n));
  // XP and focus minutes for focus mode (local only).
  saveLocal(FOCUS_KEY, addXp(loadFocus(), XP_PER[kind] * n, kind === 'focus' ? 25 * n : 0, new Date()));
}

export const total = (e: Partial<Record<ActivityKind, number>> | undefined) => Object.values(e ?? {}).reduce((s, x) => s + (x ?? 0), 0);

export interface HeatCell {
  date: string;
  count: number;
  /** 0 (none) to 4 (busiest). */
  level: number;
}

/**
 * Week columns (Monday first) ending this week, for a GitHub-style heatmap.
 * Optional noteIds limits the counts to days when those notes were studied.
 */
export function heatmap(log: ActivityLog, today: string, weeks = 12, noteIds?: string[]): HeatCell[][] {
  const [y, m, d] = today.split('-').map(Number);
  const dow = (new Date(y, m - 1, d).getDay() + 6) % 7; // Monday = 0
  const start = addDays(today, -dow - (weeks - 1) * 7);
  const counts: number[] = [];
  const cells: HeatCell[] = [];
  for (let i = 0; i < weeks * 7; i++) {
    const date = addDays(start, i);
    let count = date <= today ? total(log.days[date]) : 0;
    if (noteIds && count) count = (log.notes?.[date] ?? []).some((n) => noteIds.includes(n)) ? count : 0;
    counts.push(count);
    cells.push({ date, count, level: 0 });
  }
  const max = Math.max(1, ...counts);
  for (const c of cells) c.level = c.count === 0 ? 0 : Math.min(4, Math.ceil((c.count / max) * 4));
  const cols: HeatCell[][] = [];
  for (let w = 0; w < weeks; w++) cols.push(cells.slice(w * 7, w * 7 + 7));
  return cols;
}

/** Days with any activity in the last n days (including today). */
export function activeDays(log: ActivityLog, today: string, n: number, noteIds?: string[]): number {
  let k = 0;
  for (let i = 0; i < n; i++) {
    const d = addDays(today, -i);
    if (!total(log.days[d])) continue;
    if (noteIds && !(log.notes?.[d] ?? []).some((x) => noteIds.includes(x))) continue;
    k++;
  }
  return k;
}
