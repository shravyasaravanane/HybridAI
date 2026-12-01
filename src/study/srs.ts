/**
 * Flashcards with spaced repetition (Leitner boxes, SM-2-lite grading) and
 * Anki-compatible CSV export. Cards and schedules live in this browser only.
 * Pure date maths on local calendar days ("YYYY-MM-DD"), unit-tested.
 */
import { hashText } from './text';

export interface Card {
  id: string;
  noteId: string;
  noteTitle: string;
  front: string;
  back: string;
  /** Leitner box 1-5: higher = known better = longer interval. */
  box: number;
  /** Next review day, local "YYYY-MM-DD". */
  due: string;
  reviews: number;
  lapses: number;
  created: string;
}

export type Grade = 'again' | 'hard' | 'good' | 'easy';

/** Days until the next review for each box. */
export const INTERVALS = [0, 1, 2, 4, 8, 16];

export function day(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return day(new Date(y, m - 1, d + n));
}

export function newCard(noteId: string, noteTitle: string, front: string, back: string, today: string): Card {
  return { id: hashText(`${noteId}|${front}`), noteId, noteTitle, front, back, box: 1, due: today, reviews: 0, lapses: 0, created: today };
}

/**
 * Again: back to box 1, due today (seen again this session).
 * Hard: same box, due tomorrow. Good: next box. Easy: skip a box.
 */
export function review(c: Card, g: Grade, today: string): Card {
  const box = g === 'again' ? 1 : g === 'hard' ? c.box : g === 'good' ? Math.min(5, c.box + 1) : Math.min(5, c.box + 2);
  const wait = g === 'again' ? 0 : g === 'hard' ? 1 : INTERVALS[box];
  return { ...c, box, due: addDays(today, wait), reviews: c.reviews + 1, lapses: c.lapses + (g === 'again' ? 1 : 0) };
}

export function dueCards(cards: Card[], today: string, noteId?: string): Card[] {
  return cards.filter((c) => c.due <= today && (!noteId || c.noteId === noteId)).sort((a, b) => a.box - b.box || a.due.localeCompare(b.due));
}

/** Adds cards, skipping fronts this note already has. */
export function addCards(deck: Card[], cards: Card[]): { deck: Card[]; added: number } {
  const have = new Set(deck.map((c) => c.id));
  const fresh = cards.filter((c) => !have.has(c.id));
  return { deck: [...deck, ...fresh], added: fresh.length };
}

const csvCell = (s: string) => `"${s.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
// Keep combining marks (\p{M}): Tamil and Hindi vowel signs are part of the word.
const tag = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '_').replace(/^_|_$/g, '').slice(0, 40) || 'tandem';

/**
 * Anki-compatible CSV (File > Import in Anki 2.1.55+ reads the header lines):
 * Front, Back, Tags. Commas, quotes and new lines are escaped.
 */
export function ankiCsv(cards: Card[]): string {
  const lines = ['#separator:Comma', '#html:false', '#columns:Front,Back,Tags', '#tags column:3'];
  for (const c of cards) lines.push([csvCell(c.front), csvCell(c.back), csvCell(`tandem_notes ${tag(c.noteTitle)}`)].join(','));
  return `${lines.join('\n')}\n`;
}
