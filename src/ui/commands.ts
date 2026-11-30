/** Command palette model: matching and ranking (pure, tested). */

export interface Command {
  id: string;
  label: string;
  /** Extra words that should find this command ("cloud", "privacy", ...). */
  keywords?: string[];
  /** Short right-aligned hint, e.g. a group name. */
  hint?: string;
  /** Disabled commands are shown greyed out with this reason. */
  disabledReason?: string;
  run: () => void;
}

/** True if every character of `needle` appears in order in `hay`. */
function subsequence(needle: string, hay: string): boolean {
  let i = 0;
  for (const ch of hay) if (ch === needle[i]) i++;
  return i === needle.length;
}

/** Score how well a command matches the query (higher is better, 0 = no match). */
export function scoreCommand(c: Pick<Command, 'label' | 'keywords'>, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const label = c.label.toLowerCase();
  const words = label.split(/[^a-z0-9]+/).filter(Boolean);
  const keys = (c.keywords ?? []).map((k) => k.toLowerCase());
  if (label === q) return 100;
  if (label.startsWith(q)) return 80;
  if (words.some((w) => w.startsWith(q))) return 60;
  if (keys.some((k) => k.startsWith(q))) return 50;
  if (label.includes(q)) return 40;
  if (keys.some((k) => k.includes(q))) return 30;
  // Every query word matches some word or keyword ("mode cloud" -> "Switch to Cloud mode").
  const parts = q.split(/\s+/);
  if (parts.length > 1 && parts.every((p) => words.some((w) => w.startsWith(p)) || keys.some((k) => k.startsWith(p)))) return 35;
  if (subsequence(q.replace(/\s+/g, ''), label.replace(/\s+/g, ''))) return 10;
  return 0;
}

/** Matching commands, best first (ties: shorter label, then original order). */
export function filterCommands<T extends Pick<Command, 'label' | 'keywords'>>(commands: T[], query: string): T[] {
  if (!query.trim()) return [...commands]; // empty query: natural, grouped order
  const scored = commands.map((c, i) => ({ c, i, s: scoreCommand(c, query) })).filter((x) => x.s > 0);
  // Loose (subsequence-only) matches are a fallback: hide them when real matches exist.
  const strong = scored.some((x) => x.s > LOOSE);
  return scored
    .filter((x) => !strong || x.s > LOOSE)
    // Ties: the shorter, more specific label first ("cloud" -> "Switch to Cloud mode" before "Compare … cloud").
    .sort((a, b) => b.s - a.s || a.c.label.length - b.c.label.length || a.i - b.i)
    .map((x) => x.c);
}

const LOOSE = 10;

/** Ctrl+K on Windows/Linux, Cmd+K on macOS. */
export function isPaletteShortcut(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey?: boolean; shiftKey?: boolean }): boolean {
  return e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
}
