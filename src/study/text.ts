/**
 * Text helpers shared by the study features (pure, Unicode-aware, unit-tested).
 * They work for English, Hindi, Tamil, French and other scripts: words are
 * sequences of Unicode letters, marks and digits.
 */

/** Lowercased, NFKC-normalised text with straight quotes and single spaces. */
export function norm(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‛`´]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Same as norm() with every space removed (for formula comparison). */
export function compact(s: string): string {
  return norm(s).replace(/\s+/g, '');
}

const WORD = /[\p{L}\p{M}\p{N}]+(?:['-][\p{L}\p{M}\p{N}]+)*/gu;

export function words(s: string): string[] {
  return norm(s).match(WORD) ?? [];
}

const STOP = new Set(
  ('a an the and or but if of to in on at by for with from into onto over under as is are was were be been being it its this that these those ' +
    'there their they them he she his her we our you your i me my not no yes do does did so than then such can could may might must will would ' +
    'should shall which who whom whose what when where why how all any each both few more most other some only own same too very also just about ' +
    'le la les des et est du pour dans une un de en que qui il elle').split(' '),
);

/** Content words (no stop words, length > 2, or any non-Latin word). */
export function contentWords(s: string): string[] {
  return words(s).filter((w) => !STOP.has(w) && (w.length > 2 || /[^\x00-\x7f]/.test(w)));
}

/** A crude, language-neutral stem: first 6 letters of a Latin word, the whole word otherwise. */
export function stem(w: string): string {
  return /^[a-z]+$/.test(w) ? w.slice(0, Math.max(4, Math.min(6, w.length - 1))) : w;
}

/** Splits text into sentences / bullet lines (keeps Hindi danda and Tamil text intact). */
export function sentences(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?।])\s+(?=[^\s])/u))
    .map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/** Stable short hash (FNV-1a) for cache keys. Not cryptographic. */
export function hashText(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Removes Markdown/LaTeX debris from model strings: "**x**" → "x", "$q$" → "q" (keeps "$4,000"). */
export function plain(s: string): string {
  return s
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|$|[.,;:])/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\$(?!\d)([^$\n]{1,40})\$/g, '$1')
    .replace(/\\(?:text|mathrm|mathbf)\{([^}]*)\}/g, '$1')
    .replace(/^\s*#+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}
