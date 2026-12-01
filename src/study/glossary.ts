/**
 * Glossary across all notes: terms and definitions from the fact-checked
 * study sheets, plus "Term: definition" and "X is a …" lines found directly
 * in the notes (local pattern rules, no AI). Searchable. Pure and tested.
 */
import type { Sheet } from './sheet';
import { norm } from './text';

export interface GlossaryEntry {
  term: string;
  definition: string;
  notes: { id: string; title: string }[];
  from: 'sheet' | 'note';
}

export interface GlossaryNote {
  id: string;
  title: string;
  body: string;
  sheet?: Sheet | null;
}

const TERM_LINE = /^\s*(?:(?:[-*•]|\d+[.)])\s*)?([\p{L}\p{N}][\p{L}\p{M}\p{N} ()/'+.-]{1,48}?)\s*(?::|=|—| - )\s+(.{12,300})$/u;
const IS_LINE = /^\s*(?:(?:[-*•]|\d+[.)])\s*)?((?:[\p{Lu}][\p{L}\p{M}\p{N}()/-]*)(?:\s+[\p{L}\p{M}\p{N}()/-]+){0,3})\s+(?:is|are|means|refers to)\s+((?:a|an|the|when|where|how)\b.{8,240})$/u;
const SKIP_TERMS = new Set(['todo', 'to-do', 'tip', 'note', 'notes', 'exam', 'prof', 'prof said', 'step', 'example', 'worked example', 'check', 'goals', 'themes for the essay question', 'case study', 'common mistake']);

/** Candidate term/definition pairs written directly in a note. */
export function termsInNote(body: string): { term: string; definition: string }[] {
  const out: { term: string; definition: string }[] = [];
  for (const raw of body.split('\n')) {
    const m = raw.match(TERM_LINE) ?? raw.match(IS_LINE);
    if (!m) continue;
    const term = m[1].trim().replace(/[.:]+$/, '');
    const definition = m[2].trim();
    const words = term.split(/\s+/).length;
    if (words > 5 || /^\d+$/.test(term) || /^step \d/i.test(term) || SKIP_TERMS.has(norm(term))) continue;
    if (definition.split(/\s+/).length < 3) continue;
    out.push({ term, definition });
  }
  return out;
}

/** Merges terms from every note; sheet definitions win, sources are listed. */
export function buildGlossary(notes: GlossaryNote[]): GlossaryEntry[] {
  const map = new Map<string, GlossaryEntry>();
  const add = (term: string, definition: string, n: GlossaryNote, from: GlossaryEntry['from']) => {
    const key = norm(term).replace(/\s*\(.*\)$/, '');
    if (!key) return;
    const e = map.get(key);
    if (!e) {
      map.set(key, { term, definition, notes: [{ id: n.id, title: n.title }], from });
      return;
    }
    if (!e.notes.some((x) => x.id === n.id)) e.notes.push({ id: n.id, title: n.title });
    if (e.from === 'note' && from === 'sheet') Object.assign(e, { term, definition, from });
  };
  for (const n of notes) {
    for (const c of n.sheet?.definitions ?? []) add(c.term, c.meaning, n, 'sheet');
    for (const c of n.sheet?.concepts ?? []) add(c.term, c.explain, n, 'sheet');
    for (const t of termsInNote(n.body)) add(t.term, t.definition, n, 'note');
  }
  return [...map.values()].sort((a, b) => a.term.localeCompare(b.term, undefined, { sensitivity: 'base' }));
}

/** Search by term first, then by definition. */
export function searchGlossary(entries: GlossaryEntry[], query: string): GlossaryEntry[] {
  const q = norm(query);
  if (!q) return entries;
  const inTerm = entries.filter((e) => norm(e.term).includes(q));
  const inDef = entries.filter((e) => !inTerm.includes(e) && norm(e.definition).includes(q));
  return [...inTerm, ...inDef];
}
