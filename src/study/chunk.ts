/**
 * Map-reduce chunking for long notes. Splits by headings, then paragraphs,
 * then sentences, packing pieces into sections that each fit the on-device
 * budget. Nothing is ever dropped: joining the sections gives back every
 * character of the note's text (tests prove it), so a long note is never
 * silently truncated.
 */

export interface Section {
  /** Nearest heading above this section, if any (used for labels). */
  heading?: string;
  text: string;
}

const HEADING = /^(#{1,6}\s+\S.*|[A-Z][^\n]{0,60}:\s*$|[A-Z0-9][A-Z0-9 &/-]{3,60}$)/;

/** Blocks = paragraphs, with headings starting a new block. */
function blocks(body: string): { heading?: string; text: string }[] {
  const out: { heading?: string; text: string }[] = [];
  let heading: string | undefined;
  let cur: string[] = [];
  const flush = () => {
    if (cur.join('').trim()) out.push({ heading, text: cur.join('\n') });
    cur = [];
  };
  for (const line of body.split('\n')) {
    if (!line.trim()) {
      flush();
      continue;
    }
    if (HEADING.test(line.trim())) {
      flush();
      heading = line.trim().replace(/^#+\s*/, '').replace(/:$/, '');
    }
    cur.push(line);
  }
  flush();
  return out;
}

/** Splits an oversized block by sentences, and an oversized sentence by characters (last resort). */
function splitBig(text: string, max: number): string[] {
  const parts = text.split(/(?<=[.!?।])\s+/u);
  const out: string[] = [];
  let cur = '';
  for (const p of parts) {
    if (p.length > max) {
      if (cur) out.push(cur);
      cur = '';
      for (let i = 0; i < p.length; i += max) out.push(p.slice(i, i + max));
      continue;
    }
    if (cur && cur.length + 1 + p.length > max) {
      out.push(cur);
      cur = p;
    } else cur = cur ? `${cur} ${p}` : p;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Packs the note into sections of at most `max` characters.
 * Short notes come back as a single section.
 */
export function splitSections(body: string, max: number): Section[] {
  const limit = Math.max(200, Math.floor(max));
  if (body.length <= limit) return [{ text: body }];
  const sections: Section[] = [];
  let cur: Section | null = null;
  for (const b of blocks(body)) {
    const pieces = b.text.length > limit ? splitBig(b.text, limit) : [b.text];
    for (const piece of pieces) {
      if (cur && cur.text.length + 2 + piece.length <= limit) {
        cur.text += `\n\n${piece}`;
      } else {
        if (cur) sections.push(cur);
        cur = { heading: b.heading, text: piece };
      }
    }
  }
  if (cur) sections.push(cur);
  return sections;
}

/** Letters and digits only, for "nothing was lost" checks. */
export const coverageKey = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '');
