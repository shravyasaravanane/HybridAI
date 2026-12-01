/**
 * Local-only study storage. Scores, mistakes, decks, schedules, plans and
 * cached study sheets live in this browser's localStorage and are never
 * written to Firestore or Insights. Every access is wrapped: private windows
 * or blocked storage just mean nothing is remembered.
 */
export const STUDY_PREFIX = 'tandem.study.';

export function loadLocal<T>(key: string, fallback: T, valid?: (v: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(STUDY_PREFIX + key);
    if (!raw) return fallback;
    const v = JSON.parse(raw) as unknown;
    return valid && !valid(v) ? fallback : (v as T);
  } catch {
    return fallback;
  }
}

export function saveLocal(key: string, value: unknown): void {
  try {
    localStorage.setItem(STUDY_PREFIX + key, JSON.stringify(value));
  } catch {
    // storage full or blocked: the feature still works for this session
  }
}

export function removeLocal(key: string): void {
  try {
    localStorage.removeItem(STUDY_PREFIX + key);
  } catch {
    // ignore
  }
}

/** All study keys (for "Reset study data"). */
export function studyKeys(): string[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(STUDY_PREFIX)).map((k) => k.slice(STUDY_PREFIX.length));
  } catch {
    return [];
  }
}

/** Where a cached result came from (enough to show its badge and a compact receipt after a reload). */
export interface Provenance {
  sources: ('on_device' | 'in_cloud')[];
  /** Characters that may have left the device (0 = nothing left). */
  charsSent: number;
  redactions: number;
  at: number;
}
