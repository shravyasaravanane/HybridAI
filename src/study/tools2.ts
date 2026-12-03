/**
 * Tier 2-3 tools on StudyAI.call (the existing router, fallback chain and
 * Privacy Shield) and StudyAI.imageCall (on-device only). Each validates the
 * model's JSON and checks it: code traces against real output (JavaScript),
 * arithmetic and method quotes for worked solutions, source quotes for viva
 * questions, no new or lost facts after cleanup, acronyms that really spell
 * the terms, and no ghost-writing from the essay coach.
 */
import type { RunResult } from '../ai/engine';
import { checkFacts, quoteInSource } from './faithful';
import { acronymMatches, isJavaScript, runJavaScript, sameOutput, type RunOutcome } from './local-tools';
import { checkArithmetic } from './problems';
import { IMAGE_NOTES_SCHEMA } from './prompts-tier2';
import { TIER2_TASKS } from './prompts-tier2';
import type { StudyAI, StudyNote } from './runner';
import { norm, plain } from './text';

const s = (v: unknown, max = 800) => (typeof v === 'string' ? plain(v).slice(0, max) : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const strs = (v: unknown, n = 12, max = 400) => arr(v).map((x) => s(x, max)).filter(Boolean).slice(0, n);

// ---------------------------------------------------------------------------
// Code tracer
// ---------------------------------------------------------------------------

export interface Trace {
  language: string;
  lines: { line: number; explain: string }[];
  steps: { line: number; vars: { name: string; value: string }[] }[];
  output: string;
}

export function normalizeTrace(raw: unknown, codeLines: number): Trace | null {
  const o = rec(raw);
  const lineOk = (n: unknown) => typeof n === 'number' && n >= 1 && n <= codeLines;
  const lines = arr(o.lines).map(rec).filter((l) => lineOk(l.line) && s(l.explain)).map((l) => ({ line: l.line as number, explain: s(l.explain, 300) })).slice(0, 80);
  const steps = arr(o.steps).map(rec).filter((x) => lineOk(x.line)).map((x) => ({
    line: x.line as number,
    vars: arr(x.vars).map(rec).map((v) => ({ name: s(v.name, 40), value: typeof v.value === 'string' ? v.value.slice(0, 80) : String(v.value ?? '') })).filter((v) => v.name).slice(0, 12),
  })).slice(0, 120);
  if (!lines.length) return null;
  return { language: s(o.language, 30) || 'code', lines, steps, output: typeof o.output === 'string' ? o.output.slice(0, 2000) : '' };
}

export interface TraceRun {
  trace: Trace;
  results: RunResult[];
  /** For JavaScript: the real output from running it on this device, and whether the trace matched. */
  real?: RunOutcome;
  matches?: boolean;
}

export async function traceCode(ai: StudyAI, note: StudyNote, code: string, run: (c: string) => Promise<RunOutcome> = runJavaScript): Promise<TraceRun> {
  const n = code.split('\n').length;
  const numbered = code.split('\n').map((l, i) => `${i + 1}| ${l}`).join('\n');
  const results: RunResult[] = [];
  let trace: Trace | null = null;
  for (const strict of [false, true]) {
    const r = await ai.call('trace', note, { body: numbered, strict }, (d) => (normalizeTrace(d, n) ? null : 'no line explanations'));
    results.push(r);
    trace = normalizeTrace(r.data, n);
    if (!trace || !isJavaScript(code, trace.language)) break;
    const real = await run(code);
    const matches = real.ok && sameOutput(trace.output, real.output);
    if (matches || strict) return { trace, results, real, matches };
  }
  return { trace: trace!, results };
}

// ---------------------------------------------------------------------------
// Worked solutions with a hint ladder
// ---------------------------------------------------------------------------

export interface Solution {
  hints: string[];
  partial: string[];
  steps: string[];
  answer: string;
  methodQuote: string;
  mathIssues: string[];
  results: RunResult[];
}

export async function solveWithHints(ai: StudyAI, note: StudyNote, problem: string): Promise<Solution> {
  const idx = ai.index(note);
  const results: RunResult[] = [];
  let best: Solution | null = null;
  for (const strict of [false, true]) {
    const r = await ai.call('solve', note, { body: ai.sectionFor(note, problem), question: `PROBLEM: ${problem}`, strict }, (d) => (strs(rec(d).steps).length && s(rec(d).answer) ? null : 'no solution'));
    results.push(r);
    const o = rec(r.data);
    const sol: Solution = {
      hints: strs(o.hints, 3), partial: strs(o.partial, 3), steps: strs(o.steps, 12), answer: s(o.answer, 300),
      methodQuote: quoteInSource(s(o.method_quote), idx) ?? '', mathIssues: [], results,
    };
    sol.mathIssues = checkArithmetic([...sol.partial, ...sol.steps, sol.answer].join('\n'));
    best = sol;
    if (!sol.mathIssues.length) break;
  }
  return best!;
}

// ---------------------------------------------------------------------------
// Viva mode
// ---------------------------------------------------------------------------

export interface VivaTurn {
  question: string;
  source: string;
  answer?: string;
  feedback?: string;
  score?: number;
}

export async function vivaRound(ai: StudyAI, note: StudyNote, round: number, last?: VivaTurn): Promise<{ next: VivaTurn; feedback: string; score: number; result: RunResult }> {
  const idx = ai.index(note);
  const input = round === 1 || !last ? 'ROUND: 1' : `ROUND: ${round}\nLAST QUESTION: ${last.question}\nSTUDENT ANSWER: ${last.answer ?? ''}`;
  let lastErr: unknown;
  for (const strict of [false, true]) {
    try {
      const r = await ai.call('viva', note, { body: last ? ai.sectionFor(note, last.source) : ai.sections(note)[0].text, question: input, strict },
        (d) => (s(rec(d).next_question) && quoteInSource(s(rec(d).source), idx) ? null : 'question without a source in the note'));
      const o = rec(r.data);
      const score = Math.min(1, Math.max(0, Number(o.score) || 0));
      return { next: { question: s(o.next_question, 400), source: quoteInSource(s(o.source), idx)! }, feedback: s(o.feedback, 500), score: Math.round(score * 4) / 4, result: r };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

export function vivaSummary(turns: VivaTurn[]): { average: number; strongest?: VivaTurn; weakest?: VivaTurn } {
  const scored = turns.filter((t) => typeof t.score === 'number');
  if (!scored.length) return { average: 0 };
  const sorted = [...scored].sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
  return { average: Math.round((scored.reduce((x, t) => x + (t.score ?? 0), 0) / scored.length) * 100), strongest: sorted[sorted.length - 1], weakest: sorted[0] };
}

// ---------------------------------------------------------------------------
// Messy notes cleanup (tidy or Cornell)
// ---------------------------------------------------------------------------

export interface Cleanup {
  text: string;
  expansions: { short: string; long: string }[];
  added: string[];
  lost: string[];
  results: RunResult[];
}

/** Numbers that must survive a cleanup. */
const NUMS = /\d[\d,]*(?:\.\d+)?/g;

export async function cleanupNote(ai: StudyAI, note: StudyNote, kind: 'tidy' | 'cornell'): Promise<Cleanup> {
  const idx = ai.index(note);
  const results: RunResult[] = [];
  let best: Cleanup | null = null;
  for (const strict of [false, true]) {
    const r = await ai.call('cleanup', note, { kind, strict }, (d) => (s(rec(d).text, 200_000) ? null : 'no text'));
    results.push(r);
    const o = rec(r.data);
    const text = typeof o.text === 'string' ? o.text.replace(/\*\*/g, '').trim() : '';
    const before = new Set((note.body.match(NUMS) ?? []).map((n) => n.replace(/,/g, '')));
    const after = new Set((text.match(NUMS) ?? []).map((n) => n.replace(/,/g, '')));
    const c: Cleanup = {
      text,
      expansions: arr(o.expansions).map(rec).map((e) => ({ short: s(e.short, 30), long: s(e.long, 80) })).filter((e) => e.short && e.long),
      added: checkFacts(text, idx).unsupported,
      lost: [...before].filter((n) => !after.has(n)).map((n) => `number ${n}`),
      results,
    };
    if (!best || c.added.length + c.lost.length < best.added.length + best.lost.length) best = c;
    if (!c.added.length && !c.lost.length) break;
  }
  return { ...best!, results };
}

// ---------------------------------------------------------------------------
// Mnemonics and analogies
// ---------------------------------------------------------------------------

export interface MemoryAids {
  mnemonics: { terms: string[]; kind: string; mnemonic: string; valid: boolean }[];
  analogies: { term: string; analogy: string }[];
  result: RunResult;
}

export async function mnemonics(ai: StudyAI, note: StudyNote, terms: string[]): Promise<MemoryAids> {
  const r = await ai.call('mnemonic', note, { body: ai.sectionFor(note, terms[0] ?? ''), question: `TERMS: ${terms.join(', ')}` }, (d) => (Array.isArray(rec(d).mnemonics) ? null : 'no mnemonics'));
  const o = rec(r.data);
  return {
    mnemonics: arr(o.mnemonics).map(rec).map((m) => {
      const t = strs(m.terms, 10, 60);
      const kind = s(m.kind, 20).toLowerCase();
      const mnemonic = s(m.mnemonic, 300);
      return { terms: t, kind, mnemonic, valid: Boolean(mnemonic) && acronymMatches(t, mnemonic, kind) };
    }).filter((m) => m.mnemonic),
    analogies: arr(o.analogies).map(rec).map((a) => ({ term: s(a.term, 60), analogy: s(a.analogy, 400) })).filter((a) => a.term && a.analogy),
    result: r,
  };
}

// ---------------------------------------------------------------------------
// Image to notes (on-device only)
// ---------------------------------------------------------------------------

export async function imageToNotes(ai: StudyAI, image: { mimeType: string; data: string }): Promise<{ title: string; text: string; unclear: string[]; latencyMs: number }> {
  const prompt = TIER2_TASKS.imagenotes.instructions({ title: '', body: '' }).join('\n');
  const r = await ai.imageCall(prompt, image, IMAGE_NOTES_SCHEMA);
  const o = rec(r.data);
  const text = typeof o.text === 'string' ? o.text.trim() : '';
  if (!text) throw new Error('No text could be read from this image.');
  return { title: s(o.title, 120) || 'Notes from a photo', text, unclear: strs(o.unclear, 20, 60), latencyMs: r.latencyMs };
}

// ---------------------------------------------------------------------------
// Essay coach (coaching only)
// ---------------------------------------------------------------------------

export interface EssayFeedback {
  strengths: string[];
  improvements: { issue: string; quote: string; suggestion: string }[];
  rubric: { criterion: string; met: string; comment: string }[];
  outline: string[];
  questions: string[];
  /** Suggestions dropped because they were rewritten prose rather than advice. */
  dropped: number;
  results: RunResult[];
}

/** A "suggestion" longer than the student's own quoted sentence, or a full paragraph, is ghost-writing: drop it. */
export function looksLikeGhostwriting(suggestion: string, quote: string): boolean {
  const words = suggestion.split(/\s+/).length;
  return words > 60 || (quote.length > 20 && norm(suggestion).length > norm(quote).length * 1.6 && !/[?]|\b(try|consider|could|might|add|explain|cite|link|show|clarify|cut|move)\b/i.test(suggestion));
}

export async function essayCoach(ai: StudyAI, note: StudyNote, brief: string): Promise<EssayFeedback> {
  const r = await ai.call('essay', note, { question: brief ? `ASSIGNMENT AND RUBRIC: ${brief}` : undefined }, (d) => (Array.isArray(rec(d).improvements) ? null : 'no feedback'));
  const o = rec(r.data);
  let dropped = 0;
  const improvements = arr(o.improvements).map(rec).map((i) => ({ issue: s(i.issue, 300), quote: s(i.quote, 300), suggestion: s(i.suggestion, 600) }))
    .filter((i) => {
      if (!i.issue || !i.suggestion) return false;
      if (looksLikeGhostwriting(i.suggestion, i.quote)) { dropped++; return false; }
      return true;
    });
  return {
    strengths: strs(o.strengths, 6), improvements,
    rubric: arr(o.rubric).map(rec).map((x) => ({ criterion: s(x.criterion, 120), met: s(x.met, 10).toLowerCase(), comment: s(x.comment, 300) })).filter((x) => x.criterion),
    outline: strs(o.outline, 12, 200), questions: strs(o.questions, 4, 300), dropped, results: [r],
  };
}

/** Reference formatter: formats ONLY what the student typed; never looks anything up. */
export interface RefInput {
  authors: string;
  year: string;
  title: string;
  source: string;
  url?: string;
}

export function formatReference(r: RefInput, style: 'apa' | 'harvard' | 'mla'): string {
  const authors = r.authors.split(/\s*;\s*|\s+and\s+/).map((a) => a.trim()).filter(Boolean);
  const fmtApa = (a: string) => { const [last, ...first] = a.split(/,\s*/); return first.length ? `${last}, ${first.join(' ').split(/\s+/).map((x) => `${x[0]}.`).join(' ')}` : a; };
  const url = r.url ? ` ${r.url}` : '';
  const apaNames = authors.map(fmtApa);
  const apaList = apaNames.length > 1 ? `${apaNames.slice(0, -1).join(', ')}, & ${apaNames[apaNames.length - 1]}` : apaNames.join('');
  if (style === 'apa') return `${apaList} (${r.year || 'n.d.'}). ${r.title}. ${r.source}.${url}`.replace(/\.\./g, '.');
  if (style === 'harvard') return `${authors.map(fmtApa).join(', ')} (${r.year || 'n.d.'}) ${r.title}. ${r.source}.${url ? ` Available at:${url}` : ''}`.replace(/\.\./g, '.');
  return `${authors.length ? `${authors[0]}${authors.length > 1 ? ', et al' : ''}. ` : ''}"${r.title}." ${r.source}, ${r.year || 'n.d.'}.${url}`.replace(/\.\./g, '.');
}
