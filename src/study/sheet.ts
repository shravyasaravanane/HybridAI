/**
 * Study sheet model: validation of model JSON, merging of map-reduce
 * sections, and the faithfulness filter. Pure and unit-tested.
 */
import { checkFacts, termSupported, type SourceIndex } from './faithful';
import { norm, plain, words } from './text';

export interface Concept { term: string; explain: string }
export interface Definition { term: string; meaning: string }
export interface Formula { formula: string; meaning: string }
export interface Process { name: string; steps: string[] }
export interface Comparison { items: string; difference: string }

export interface Sheet {
  title: string;
  tldr: string;
  points: string[];
  concepts: Concept[];
  definitions: Definition[];
  formulas: Formula[];
  examples: string[];
  processes: Process[];
  comparisons: Comparison[];
  exam: string[];
  questions: string[];
}

export type SheetListKey = Exclude<keyof Sheet, 'title' | 'tldr'>;
export const LIST_KEYS: SheetListKey[] = ['points', 'concepts', 'definitions', 'formulas', 'examples', 'processes', 'comparisons', 'exam', 'questions'];

export const SECTION_LABELS: Record<SheetListKey, string> = {
  points: 'Key points',
  concepts: 'Key concepts',
  definitions: 'Definitions',
  formulas: 'Formulas & rules',
  examples: 'Worked examples',
  processes: 'Step-by-step processes',
  comparisons: 'Comparisons',
  exam: 'Likely exam points',
  questions: 'Open questions',
};

export const emptySheet = (title = ''): Sheet => ({
  title, tldr: '', points: [], concepts: [], definitions: [], formulas: [], examples: [], processes: [], comparisons: [], exam: [], questions: [],
});

const s = (v: unknown, max = 400): string => (typeof v === 'string' ? plain(v).slice(0, max) : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const strings = (v: unknown, cap = 12) => [...new Set(arr(v).map((x) => s(x)).filter(Boolean))].slice(0, cap);

/** Keeps only well-formed parts of the model's JSON. Returns null when nothing usable remains. */
export function normalizeSheet(raw: unknown): Sheet | null {
  const o = rec(raw);
  const sheet: Sheet = {
    title: s(o.title, 120),
    tldr: s(o.tldr, 400),
    points: strings(o.points, 8),
    concepts: arr(o.concepts).map(rec).map((c) => ({ term: s(c.term, 80), explain: s(c.explain) })).filter((c) => c.term && c.explain).slice(0, 15),
    definitions: arr(o.definitions).map(rec).map((c) => ({ term: s(c.term, 80), meaning: s(c.meaning) })).filter((c) => c.term && c.meaning).slice(0, 15),
    formulas: arr(o.formulas).map(rec).map((c) => ({ formula: s(c.formula, 160), meaning: s(c.meaning) })).filter((c) => c.formula).slice(0, 10),
    examples: strings(o.examples, 8),
    processes: arr(o.processes).map(rec).map((p) => ({ name: s(p.name, 100), steps: strings(p.steps, 12) })).filter((p) => p.name && p.steps.length >= 2).slice(0, 6),
    comparisons: arr(o.comparisons).map(rec).map((c) => ({ items: s(c.items, 120), difference: s(c.difference) })).filter((c) => c.items && c.difference).slice(0, 8),
    exam: strings(o.exam, 8),
    questions: strings(o.questions, 6),
  };
  const hasBody = Boolean(sheet.tldr) || LIST_KEYS.some((k) => sheet[k].length > 0);
  return hasBody ? sheet : null;
}

/** Validation hook for the engine: a reason when the output is unusable. */
export function sheetProblem(data: unknown): string | null {
  return normalizeSheet(data) ? null : 'no study sheet content';
}

/** Every string in an item (for fact checks and Verify). */
export function itemText(key: SheetListKey, item: unknown): string {
  if (typeof item === 'string') return item;
  const r = rec(item);
  if (key === 'processes') return [r.name, ...arr(r.steps)].join('. ');
  return Object.values(r).filter((x) => typeof x === 'string').join(': ');
}

/** The term-like part of an item that must appear in the note. */
function itemTerm(key: SheetListKey, item: unknown): string | null {
  const r = rec(item);
  if (key === 'concepts' || key === 'definitions') return String(r.term ?? '');
  return null;
}

export interface Flagged {
  section: SheetListKey | 'tldr';
  text: string;
  reasons: string[];
}

/**
 * Splits a sheet into supported items and flagged ones (facts not in the
 * note). Open questions are exempt from the fact check: they ask, not claim.
 */
export function auditSheet(sheet: Sheet, idx: SourceIndex): { clean: Sheet; flagged: Flagged[] } {
  const flagged: Flagged[] = [];
  const clean: Sheet = { ...sheet };
  const tl = checkFacts(sheet.tldr, idx);
  if (!tl.ok) {
    flagged.push({ section: 'tldr', text: sheet.tldr, reasons: tl.unsupported });
    clean.tldr = '';
  }
  for (const key of LIST_KEYS) {
    const kept: unknown[] = [];
    for (const item of sheet[key] as unknown[]) {
      const text = itemText(key, item);
      const reasons = key === 'questions' ? [] : [...checkFacts(text, idx).unsupported];
      const term = itemTerm(key, item);
      if (term && !termSupported(term, idx)) reasons.unshift(`term "${term}" is not in the note`);
      if (reasons.length) flagged.push({ section: key, text, reasons });
      else kept.push(item);
    }
    (clean as unknown as Record<string, unknown[]>)[key] = kept;
  }
  return { clean, flagged };
}

const keyOf = (item: unknown): string => {
  const r = rec(item);
  const main = typeof item === 'string' ? item : String(r.term ?? r.formula ?? r.name ?? r.items ?? '');
  return norm(main);
};

function similar(a: string, b: string): boolean {
  if (a === b) return true;
  const wa = new Set(words(a));
  const wb = new Set(words(b));
  if (!wa.size || !wb.size) return false;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return inter / Math.min(wa.size, wb.size) >= 0.8 && Math.min(wa.size, wb.size) >= 2;
}

/** Map-reduce "reduce" step: merges section sheets, de-duplicating repeated items. */
export function mergeSheets(parts: Sheet[], title: string): Sheet {
  // The note's own title is always used: a model-written title is never fact-checked.
  if (parts.length === 1) return { ...parts[0], title: title || parts[0].title };
  const out = emptySheet(title);
  out.tldr = parts.map((p) => p.tldr).filter(Boolean).slice(0, 3).join(' ');
  for (const key of LIST_KEYS) {
    const seen: string[] = [];
    const list = out[key] as unknown[];
    for (const p of parts) {
      for (const item of p[key] as unknown[]) {
        const k = keyOf(item);
        if (!k || seen.some((x) => similar(x, k))) continue;
        seen.push(k);
        list.push(item);
      }
    }
  }
  return out;
}

export function sheetSize(sheet: Sheet): number {
  return LIST_KEYS.reduce((n, k) => n + sheet[k].length, sheet.tldr ? 1 : 0);
}

/** Plain-text version (copy, read aloud, cheat sheet). */
export function sheetToText(sheet: Sheet): string {
  const lines = [sheet.title, sheet.tldr && `TL;DR: ${sheet.tldr}`];
  for (const key of LIST_KEYS) {
    const items = sheet[key] as unknown[];
    if (!items.length) continue;
    lines.push('', SECTION_LABELS[key].toUpperCase());
    for (const item of items) {
      if (key === 'processes') {
        const p = item as Process;
        lines.push(`- ${p.name}`, ...p.steps.map((st, i) => `  ${i + 1}. ${st}`));
      } else lines.push(`- ${itemText(key, item)}`);
    }
  }
  return lines.filter((x) => x !== '' && x !== undefined && x !== null).join('\n').replace(/\n(?=[A-Z &]+\n)/g, '\n\n');
}
