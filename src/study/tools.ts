/**
 * Tier 1-3 study tools built on StudyAI.call (the existing router, fallback
 * chain and Privacy Shield). Each tool validates the model's JSON, checks
 * facts against the notes, retries once with stricter rules, and drops or
 * flags what is still unsupported.
 */
import type { RunResult } from '../ai/engine';
import { checkFacts, indexSource, quoteInSource } from './faithful';
import { buildIndex, contextText, enoughEvidence, search, type Hit, type RNote } from './retrieval';
import type { StudyAI, StudyNote } from './runner';
import { plain } from './text';

const s = (v: unknown, max = 600) => (typeof v === 'string' ? plain(v).slice(0, max) : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

// ---------------------------------------------------------------------------
// Chat with all my notes
// ---------------------------------------------------------------------------

export interface ChatAnswer {
  found: boolean;
  answer: string;
  citations: Hit[];
  /** Facts in the answer not found in the cited sentences (shown as a warning). */
  unsupported: string[];
  /** Matching sentences from device-only notes that were left out because they could not run on this device. */
  privateLeftOut: number;
  results: RunResult[];
  reason?: 'no-match' | 'private-only' | 'model-said-no';
}

/** Removes "[S3]" style markers a model may still put in the text. */
export const stripCites = (t: string) => t.replace(/\s*\[?\bS\d+\]?(?=[\s.,;:)]|$)/g, '').replace(/\s+([.,;:])/g, '$1').trim();

/**
 * Answers a question from ALL notes. Retrieval runs locally. If any matching
 * sentence is from a device-only note, the whole request is device-only (the
 * router keeps it on Gemini Nano). If that is impossible here, those
 * sentences are left out and the student is told.
 */
export async function chatWithNotes(ai: StudyAI, question: string, notes: RNote[]): Promise<ChatAnswer> {
  const empty = (reason: ChatAnswer['reason'], privateLeftOut = 0): ChatAnswer => ({ found: false, answer: '', citations: [], unsupported: [], privateLeftOut, results: [], reason });
  let hits = search(buildIndex(notes), question, 8);
  if (!enoughEvidence(hits, question)) return empty('no-match');
  let privateLeftOut = 0;
  if (hits.some((h) => h.private)) {
    const chars = contextText(hits).length + question.length;
    if (ai.routeFor(chars, true).blocked) {
      privateLeftOut = hits.filter((h) => h.private).length;
      hits = hits.filter((h) => !h.private).map((h, i) => ({ ...h, id: `S${i + 1}` }));
      if (!enoughEvidence(hits, question)) return empty('private-only', privateLeftOut);
    }
  }
  const note: StudyNote = { id: 'chat', title: 'Your notes', body: contextText(hits), private: hits.some((h) => h.private) };
  const ids = new Set(hits.map((h) => h.id));
  const results: RunResult[] = [];
  let last: ChatAnswer | null = null;
  for (const strict of [false, true]) {
    const r = await ai.call('chat', note, { question: `QUESTION: ${question}`, strict }, (d) => (typeof rec(d).answer === 'string' && Array.isArray(rec(d).cites) ? null : 'no answer'));
    results.push(r);
    const d = rec(r.data);
    const cites = [...new Set(arr(d.cites).map((c) => String(c).replace(/[^S\d]/g, '')))].filter((c) => ids.has(c));
    const answer = stripCites(s(d.answer, 1200));
    if (d.found === false || !answer || !cites.length) {
      last = { ...empty('model-said-no', privateLeftOut), results };
      if (d.found === false) return last;
      continue;
    }
    const cited = hits.filter((h) => cites.includes(h.id));
    const unsupported = checkFacts(answer, indexSource(cited.map((h) => `${h.noteTitle}\n${h.text}`).join('\n'))).unsupported;
    last = { found: true, answer, citations: cited, unsupported, privateLeftOut, results };
    if (!unsupported.length) return last;
  }
  return last!;
}

// ---------------------------------------------------------------------------
// Feynman mode
// ---------------------------------------------------------------------------

export interface FeynmanPoint {
  point: string;
  quote: string;
  why?: string;
}

export interface FeynmanFeedback {
  correct: FeynmanPoint[];
  missing: FeynmanPoint[];
  wrong: FeynmanPoint[];
  followUp: string;
  /** Points dropped because their quote was not in the note. */
  dropped: number;
  results: RunResult[];
}

export function normalizeFeynman(raw: unknown, idx: ReturnType<typeof indexSource>): Omit<FeynmanFeedback, 'results'> {
  const o = rec(raw);
  let dropped = 0;
  const list = (v: unknown, withWhy = false): FeynmanPoint[] => arr(v).map(rec).flatMap((x) => {
    const point = s(x.point, 300);
    const quote = quoteInSource(s(x.quote, 500), idx);
    if (!point) return [];
    if (!quote) { dropped++; return []; }
    return [{ point, quote, ...(withWhy && s(x.why) ? { why: s(x.why, 300) } : {}) }];
  }).slice(0, 8);
  return { correct: list(o.correct), missing: list(o.missing), wrong: list(o.wrong, true), followUp: s(o.follow_up, 300), dropped };
}

/** Checks a student's own explanation of a concept against the note. Every point quotes the note. */
export async function feynman(ai: StudyAI, note: StudyNote, concept: string, explanation: string): Promise<FeynmanFeedback> {
  const idx = ai.index(note);
  const body = ai.sectionFor(note, concept);
  const results: RunResult[] = [];
  let best: Omit<FeynmanFeedback, 'results'> | null = null;
  for (const strict of [false, true]) {
    const r = await ai.call('feynman', note, { body, question: `CONCEPT: ${concept}\nSTUDENT EXPLANATION: ${explanation}`, strict }, (d) => (Array.isArray(rec(d).correct) ? null : 'no feedback'));
    results.push(r);
    const f = normalizeFeynman(r.data, idx);
    if (!best || f.dropped < best.dropped) best = f;
    if (!f.dropped && f.correct.length + f.missing.length + f.wrong.length > 0) break;
  }
  return { ...best!, results };
}

// ---------------------------------------------------------------------------
// Night-before: likely exam questions
// ---------------------------------------------------------------------------

export interface LikelyQ {
  question: string;
  why: string;
  source: string;
}

export async function likelyQuestions(ai: StudyAI, note: StudyNote, count = 6): Promise<{ data: LikelyQ[]; results: RunResult[]; dropped: number }> {
  const idx = ai.index(note);
  const parts = ai.sections(note);
  const results: RunResult[] = [];
  const out: LikelyQ[] = [];
  let dropped = 0;
  for (let i = 0; i < Math.min(parts.length, 3) && out.length < count; i++) {
    for (const strict of [false, true]) {
      const r = await ai.call('likely', note, { body: parts[i].text, count: Math.ceil(count / Math.min(parts.length, 3)), strict }, (d) => (Array.isArray(rec(d).questions) ? null : 'no questions'));
      results.push(r);
      const before = out.length;
      for (const q of arr(rec(r.data).questions).map(rec)) {
        const question = s(q.question, 300);
        const source = quoteInSource(s(q.source), idx);
        const facts = checkFacts(question, idx);
        if (!question || !source || !facts.ok) { dropped++; continue; }
        if (!out.some((x) => x.question === question)) out.push({ question, why: s(q.why, 200), source });
      }
      if (out.length > before) break;
    }
  }
  return { data: out.slice(0, count), results, dropped };
}
