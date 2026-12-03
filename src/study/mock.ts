/**
 * Mock exam: a timed, sectioned paper built from the student's notes.
 *   Section A  multiple choice   1 mark each   (marked on this device)
 *   Section B  short answer      3 marks each  (AI-marked against a model answer, partial credit)
 *   Section C  problems          5 marks each  (worked problems for quantitative notes,
 *                                               "apply it" questions otherwise; AI-marked)
 * Every question keeps its source quote. Pure helpers are unit-tested; the
 * AI calls go through StudyAI (the existing router).
 */
import type { Problem } from './problems';
import type { QuizQ, QuizResults } from './quiz';

export type Section = 'A' | 'B' | 'C';

export const SECTION_LABEL: Record<Section, string> = { A: 'Section A · Multiple choice', B: 'Section B · Short answer', C: 'Section C · Problems' };
export const MARKS: Record<Section, number> = { A: 1, B: 3, C: 5 };
/** Suggested minutes per question, used for the timer. */
export const MINUTES: Record<Section, number> = { A: 1.5, B: 4, C: 8 };

export interface MockQ {
  id: string;
  section: Section;
  question: string;
  /** Section A only. */
  options?: string[];
  answer?: number;
  /** Mark scheme: the model answer (and steps for problems). */
  modelAnswer: string;
  steps?: string[];
  source: string;
  topic: string;
  marks: number;
}

export interface MockAnswer {
  qid: string;
  choice?: number;
  text?: string;
  awarded: number;
  feedback?: string;
  covered?: string[];
  missed?: string[];
}

export type MockSize = 'short' | 'standard' | 'long';
export const SIZES: Record<MockSize, Record<Section, number>> = {
  short: { A: 4, B: 2, C: 1 },
  standard: { A: 6, B: 3, C: 2 },
  long: { A: 10, B: 4, C: 3 },
};

export function fromQuiz(q: QuizQ, section: Section): MockQ {
  return {
    id: `${section}-${q.id}`, section, question: q.question,
    options: section === 'A' ? q.options : undefined, answer: section === 'A' ? q.answer : undefined,
    modelAnswer: q.modelAnswer, source: q.source, topic: q.topic, marks: MARKS[section],
  };
}

export function fromProblem(p: Problem, i: number): MockQ {
  return {
    id: `C-p${i}-${p.problem.length}`, section: 'C', question: p.problem, modelAnswer: p.answer, steps: p.steps,
    source: p.basedOn, topic: 'Problem solving', marks: MARKS.C,
  };
}

export function totalMinutes(qs: MockQ[]): number {
  return Math.max(5, Math.ceil(qs.reduce((s, q) => s + MINUTES[q.section], 0)));
}

/** Section A is marked locally: full marks or none. */
export function markChoice(q: MockQ, choice: number | undefined): MockAnswer {
  return { qid: q.id, choice, awarded: choice !== undefined && choice === q.answer ? q.marks : 0 };
}

/** AI score 0..1 → marks, rounded to half marks. Blank answers get 0 without asking the AI. */
export function marksFrom(q: MockQ, score: number): number {
  const s = Number.isFinite(score) ? Math.min(1, Math.max(0, score)) : 0;
  return Math.round(s * q.marks * 2) / 2;
}

export interface MockResults {
  awarded: number;
  total: number;
  percent: number;
  sections: { section: Section; awarded: number; total: number }[];
  topics: { topic: string; awarded: number; total: number }[];
  mistakes: { q: MockQ; a: MockAnswer | undefined }[];
  timeMs: number;
}

export function mockResults(qs: MockQ[], answers: MockAnswer[], timeMs: number): MockResults {
  const by = new Map(answers.map((a) => [a.qid, a]));
  const sections = (['A', 'B', 'C'] as Section[]).map((section) => {
    const list = qs.filter((q) => q.section === section);
    return { section, awarded: list.reduce((s, q) => s + (by.get(q.id)?.awarded ?? 0), 0), total: list.reduce((s, q) => s + q.marks, 0) };
  }).filter((s) => s.total > 0);
  const topicMap = new Map<string, { topic: string; awarded: number; total: number }>();
  for (const q of qs) {
    const t = topicMap.get(q.topic) ?? { topic: q.topic, awarded: 0, total: 0 };
    t.awarded += by.get(q.id)?.awarded ?? 0;
    t.total += q.marks;
    topicMap.set(q.topic, t);
  }
  const awarded = sections.reduce((s, x) => s + x.awarded, 0);
  const total = sections.reduce((s, x) => s + x.total, 0);
  return {
    awarded, total, percent: total ? Math.round((awarded / total) * 100) : 0, sections,
    topics: [...topicMap.values()].sort((a, b) => a.awarded / a.total - b.awarded / b.total),
    mistakes: qs.filter((q) => (by.get(q.id)?.awarded ?? 0) < q.marks).map((q) => ({ q, a: by.get(q.id) })),
    timeMs,
  };
}

/** Converts mock results into quiz-style topic results, so weak spots and readiness learn from mocks too. */
export function asQuizResults(r: MockResults): QuizResults {
  return {
    score: r.awarded, total: r.total, percent: r.percent, timeMs: r.timeMs, missed: [],
    // Topic accuracy in "questions": a topic's marks as a fraction of its available marks, counted per mark.
    topics: r.topics.map((t) => ({ topic: t.topic, correct: t.awarded, total: t.total })),
  };
}
