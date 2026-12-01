/**
 * Faithfulness guard: every number, name, date, formula and key term in an AI
 * study result must appear in the student's own note. Pure and unit-tested.
 *
 * It is deliberately strict about facts (numbers, names, formulas) and lenient
 * about wording (explanations may paraphrase). Anything it cannot find is
 * reported, so the caller can retry with stricter rules and then drop or flag
 * the item as "not in your notes".
 */
import { compact, contentWords, norm, sentences, stem, words } from './text';

export interface SourceIndex {
  text: string;
  compact: string;
  numbers: Set<string>;
  words: Set<string>;
  stems: Set<string>;
  sentences: string[];
}

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const NUMBER_WORDS: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  twice: '2', double: '2', half: '0.5', once: '1',
};

function numbersIn(s: string): string[] {
  // Tamil and Devanagari digits count as numbers too.
  const ascii = s.normalize('NFKC').replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0xbe6));
  return (ascii.match(NUMBER) ?? []).map((n) => n.replace(/,/g, '').replace(/\.0+$/, ''));
}

export function indexSource(source: string): SourceIndex {
  const w = words(source);
  const numbers = new Set(numbersIn(source));
  for (const x of w) if (NUMBER_WORDS[x]) numbers.add(NUMBER_WORDS[x]);
  return {
    text: norm(source),
    compact: compact(source),
    numbers,
    words: new Set(w),
    stems: new Set(w.map(stem)),
    sentences: sentences(source),
  };
}

const knownWord = (idx: SourceIndex, w: string) => idx.words.has(w) || idx.stems.has(stem(w)) || (w.endsWith('s') && idx.words.has(w.slice(0, -1)));

// Capitalised words that are usually just sentence furniture, not facts.
const COMMON_CAPS = new Set(
  ('The A An In On At For To Of And Or But If When While This That These Those It Its They Their We You Your Use Uses Using Used Example Examples ' +
    'Note Notes Step Steps First Second Third Then Next Finally Also However Because Both Each Every Key Main Rule Rules Exam Tip Definition Formula ' +
    'Process Compare Comparison Summary Overview Question Questions Answer True False Yes No Why What How Which Who Where Avoid Too Small Large High Low ' +
    'Higher Lower More Less Most Least New Old Good Bad Simple Explain Means Mean Is Are Can Could Should Must May Might Will Would Not None All Some ' +
    'Many Few One Two Three Four Five Lecture Week Day Today Tomorrow Unit Chapter Section Part Topic Topics Term Terms Concept Concepts Likely Important').split(' '),
);

/** Proper names / acronyms worth checking: capitalised words that are not sentence furniture. */
function nameTokens(s: string): string[] {
  const out: string[] = [];
  const text = s.normalize('NFKC');
  for (const m of text.matchAll(/[\p{Lu}][\p{L}\p{M}'-]*/gu)) {
    const bare = m[0].replace(/['-]+$/, '');
    if (bare.length < 2 || COMMON_CAPS.has(bare)) continue;
    const acronym = /^[\p{Lu}\d]{2,}$/u.test(bare);
    // A capital at the start of a sentence is grammar, not a name (acronyms are always checked).
    const before = text.slice(0, m.index).trimEnd();
    if (!acronym && (!before || /[.!?:;(•"'“-]$/.test(before))) continue;
    out.push(bare.toLowerCase());
  }
  return out;
}

const FORMULA = /[A-Za-z0-9)\]][^\n=<>≤≥]{0,40}\s*(?:=|≤|≥|<=|>=|≈|∝)\s*[^\n,;]{1,60}/g;

/** Formula-like spans such as "W = T - B" or "Ed = %ΔQ / %ΔP". */
export function formulasIn(s: string): string[] {
  return (s.match(FORMULA) ?? []).map((f) => trimFormula(f.trim())).filter((f) => /[A-Za-z0-9]/.test(f));
}

/**
 * Drops the prose in front of an equation: "Step 2 explicitly states that f(x+h) - f(x) = 2xh"
 * → "f(x+h) - f(x) = 2xh". The left side keeps only formula-like tokens (symbols,
 * digits, short names, anything with brackets), walking back from the "=".
 */
function trimFormula(f: string): string {
  const at = f.search(/=|≤|≥|<=|>=|≈|∝/);
  if (at < 0) return f;
  const left = f.slice(0, at).trimEnd().split(/\s+/);
  const keep: string[] = [];
  for (let i = left.length - 1; i >= 0; i--) {
    const t = left[i];
    const formulaish = /[\d()[\]^*/+\-%Δ|']/.test(t) || t.length <= 2 || /^(?:lim|log|ln|sin|cos|tan|exp|max|min)$/i.test(t);
    if (!formulaish) break;
    keep.unshift(t);
  }
  return keep.length ? `${keep.join(' ')} ${f.slice(at)}` : f.slice(at);
}

function formulaSupported(f: string, idx: SourceIndex): boolean {
  const c = compact(f).replace(/[.;:]+$/, '');
  if (idx.compact.includes(c)) return true;
  // Reordered or re-spaced: every symbol-token (variables and numbers) must be in the note.
  const toks = f.normalize('NFKC').match(/[\p{L}\p{N}%Δ]+/gu) ?? [];
  return toks.length > 0 && toks.every((t) => {
    const lower = t.toLowerCase();
    return idx.compact.includes(lower) || knownWord(idx, lower);
  });
}

export interface FactCheck {
  ok: boolean;
  /** Facts that are not in the note, e.g. ['number 42', 'name Dijkstra']. */
  unsupported: string[];
}

/** Checks the facts inside one generated string against the note. */
export function checkFacts(s: string, idx: SourceIndex): FactCheck {
  const unsupported: string[] = [];
  for (const n of numbersIn(s)) if (!idx.numbers.has(n)) unsupported.push(`number ${n}`);
  // Whole words only: "CFS" must not match inside "FCFS".
  for (const name of nameTokens(s)) if (!knownWord(idx, name)) unsupported.push(`name ${name}`);
  for (const f of formulasIn(s)) if (!formulaSupported(f, idx)) unsupported.push(`formula ${f}`);
  return { ok: unsupported.length === 0, unsupported: [...new Set(unsupported)] };
}

/** A term (concept name, glossary entry) must be in the note: verbatim, or all its content words. */
export function termSupported(term: string, idx: SourceIndex): boolean {
  const t = norm(term).replace(/[.:;]+$/, '');
  if (!t) return false;
  if (idx.text.includes(t)) return true;
  const cw = contentWords(term);
  const ws = cw.length ? cw : words(term);
  return ws.length > 0 && ws.every((w) => knownWord(idx, w) || idx.text.includes(w));
}

/**
 * Best-matching source sentence for a generated point ("Verify" toggle).
 * Scores sentences by shared content words (stems), weighted toward rarer words.
 * Returns null when nothing in the note matches well enough.
 */
export function findSource(point: string, idx: SourceIndex, minScore = 0.25): { sentence: string; score: number } | null {
  const pw = [...new Set(contentWords(point).map(stem))];
  if (!pw.length || !idx.sentences.length) return null;
  let best: { sentence: string; score: number } | null = null;
  for (const s of idx.sentences) {
    const sw = new Set(contentWords(s).map(stem));
    if (!sw.size) continue;
    let hit = 0;
    for (const w of pw) if (sw.has(w)) hit++;
    // Shared numbers are strong evidence.
    const nums = numbersIn(point).filter((n) => numbersIn(s).includes(n)).length;
    // One shared word is not evidence when the point has several ("quantum" alone is not a match).
    if (hit + nums < 2 && pw.length > 2) continue;
    const score = (hit + nums) / Math.min(pw.length, sw.size + 1);
    if (!best || score > best.score) best = { sentence: s, score };
  }
  return best && best.score >= minScore ? { sentence: best.sentence, score: Math.min(1, best.score) } : null;
}

/** Is this quote really in the note (allowing small differences in spacing and punctuation)? */
export function quoteInSource(quote: string, idx: SourceIndex): string | null {
  const q = norm(quote).replace(/^["'“]+|["'”.]+$/g, '').trim();
  if (q.length < 8) return null;
  if (idx.text.includes(q)) return idx.sentences.find((s) => norm(s).includes(q.slice(0, 40))) ?? quote.trim();
  // Formulas are often re-spaced ("(x + h)^2" vs "(x+h)^2") or lose a "Step 1:" label: compare without spaces.
  const qc = compact(quote).replace(/^["'“]+|["'”.]+$/g, '').replace(/^step\d+[:.]/, '');
  if (qc.length >= 12 && idx.compact.includes(qc)) {
    return idx.sentences.find((s) => compact(s).includes(qc.slice(0, 24)) || qc.includes(compact(s).slice(0, 24))) ?? quote.trim();
  }
  const match = findSource(quote, idx, 0.6);
  return match ? match.sentence : null;
}
