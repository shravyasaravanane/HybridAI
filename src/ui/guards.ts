/** Input checks shared by the app and the self-test (pure). */

/** Returns a user-facing reason the AI should not run on this text, or null if it can. */
export function inputProblem(body: string): string | null {
  if (!body.trim()) return 'Write something first.';
  return null;
}
