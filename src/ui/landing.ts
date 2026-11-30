/**
 * Which note /app/ opens on (pure, tested).
 *  1. The user's last-opened note, if it still exists.
 *  2. Otherwise the "Lecture 7" demo note, so "Try the app" lands on the
 *     Summarize experience.
 *  3. Otherwise the most recent note.
 * `final` tells the caller the choice will not improve as more notes load
 * (notes arrive in batches: device-only first, then Firestore, then seeding).
 */
export const LANDING_TITLE_PREFIX = 'Lecture 7';

export interface LandingPick {
  id: string | null;
  final: boolean;
}

export function pickInitialNote(
  notes: { id: string; title: string }[],
  lastOpenedId: string | null,
  cloudLoaded: boolean,
): LandingPick {
  if (lastOpenedId && notes.some((n) => n.id === lastOpenedId)) return { id: lastOpenedId, final: true };
  const lecture = notes.find((n) => n.title.startsWith(LANDING_TITLE_PREFIX));
  if (lecture) return { id: lecture.id, final: true };
  return { id: notes[0]?.id ?? null, final: cloudLoaded && notes.length > 0 };
}
