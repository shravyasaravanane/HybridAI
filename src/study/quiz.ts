/**
 * Quiz model: validation of generated questions (one correct option, a source
 * quote that really is in the note, an answer supported by the note), grading,
 * per-topic results, "retry only my mistakes" and adaptive re-asking.
 * Pure and unit-tested.
 */
import { checkFacts, quoteInSource, type SourceIndex } from './faithful';
import { hashText, norm, plain } from './text';

export type QType = 'mcq' | 'tf' | 'short';
export type Difficulty = 'easy' | 'medium' | 'hard';

export interface QuizQ {
  id: string;
  type: QType;
  question: string;
  /** 4 options for mcq, ['True', 'False'] for tf, [] for short answer. */
  options: string[];
  /** Index of the correct option (mcq / tf). */
  answer: number;
  /** Model answer (short answer; also the correct option's text for others). */
  modelAnswer: string;
  /** Sentence from the note that supports the answer (always present). */
  source: string;
  topic: string;
  skill: 'recall' | 'apply';
  /** Set when this question is a re-worded retry of a missed one. */
  retryOf?: string;
}

export interface Rejection {
  question: string;
  reason: string;
}

const s = (v: unknown, max = 300) => (typeof v === 'string' ? plain(v).slice(0, max) : '');
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

const TRUE_WORDS = ['true', 'vrai', 'सही', 'सत्य', 'உண்மை', 'சரி'];
const FALSE_WORDS = ['false', 'faux', 'गलत', 'असत्य', 'தவறு', 'பொய்'];

/**
 * Keeps only questions that are well-formed AND grounded in the note.
 * Rejected questions are returned with a reason (shown in the self-test).
 */
export function normalizeQuiz(raw: unknown, idx: SourceIndex): { questions: QuizQ[]; rejected: Rejection[] } {
  const list = Array.isArray(rec(raw).questions) ? (rec(raw).questions as unknown[]) : [];
  const questions: QuizQ[] = [];
  const rejected: Rejection[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const q = rec(item);
    const question = s(q.question);
    const reject = (reason: string) => rejected.push({ question: question || '(empty)', reason });
    if (!question) { reject('no question text'); continue; }
    const key = norm(question);
    if (seen.has(key)) { reject('duplicate question'); continue; }
    let type = s(q.type, 10).toLowerCase() as QType;
    let options = (Array.isArray(q.options) ? q.options : []).map((o) => s(o, 160)).filter(Boolean);
    let answer = typeof q.answer === 'number' ? Math.trunc(q.answer) : typeof q.answer === 'string' && /^\d$/.test(q.answer) ? Number(q.answer) : -1;
    const modelAnswerRaw = s(q.model_answer ?? q.modelAnswer, 400);

    if (type !== 'mcq' && type !== 'tf' && type !== 'short') type = options.length === 2 ? 'tf' : options.length ? 'mcq' : 'short';
    if (type === 'tf') {
      // Normalise to True/False whatever language the labels are in.
      const t = options.findIndex((o) => TRUE_WORDS.includes(norm(o)));
      const f = options.findIndex((o) => FALSE_WORDS.includes(norm(o)));
      if (options.length !== 2 || t < 0 || f < 0 || answer < 0 || answer > 1) {
        const ans = norm(modelAnswerRaw);
        if (TRUE_WORDS.includes(ans)) answer = 0;
        else if (FALSE_WORDS.includes(ans)) answer = 1;
        else if (answer >= 0 && answer <= 1 && t >= 0 && f >= 0) answer = answer === t ? 0 : 1;
        else { reject('true/false question without a clear answer'); continue; }
      } else answer = answer === t ? 0 : 1;
      options = ['True', 'False'];
    }
    if (type === 'mcq') {
      if (options.length !== 4) { reject(`needs exactly 4 options (got ${options.length})`); continue; }
      if (new Set(options.map(norm)).size !== 4) { reject('options repeat'); continue; }
      if (answer < 0 || answer > 3) { reject('no valid correct option'); continue; }
    }
    if (type === 'short') {
      options = [];
      answer = -1;
      if (!modelAnswerRaw) { reject('short answer without a model answer'); continue; }
    }
    const modelAnswer = type === 'short' ? modelAnswerRaw : options[answer];

    const source = quoteInSource(s(q.source, 500), idx);
    if (!source) { reject('source quote is not in the note'); continue; }
    const facts = checkFacts(`${question} ${type === 'tf' ? '' : modelAnswer}`, idx);
    if (!facts.ok) { reject(`answer not supported by the note (${facts.unsupported.join(', ')})`); continue; }

    seen.add(key);
    questions.push({
      id: hashText(`${key}|${modelAnswer}`),
      type,
      question,
      options,
      answer,
      modelAnswer,
      source,
      topic: s(q.topic, 60) || 'General',
      skill: norm(s(q.skill, 10)) === 'apply' ? 'apply' : 'recall',
    });
  }
  return { questions, rejected };
}

// ---------------------------------------------------------------------------
// Session, grading and results
// ---------------------------------------------------------------------------

export interface Answer {
  qid: string;
  /** Chosen option (mcq / tf). */
  choice?: number;
  /** Typed answer (short). */
  text?: string;
  /** 0 to 1 (partial credit for short answers). */
  score: number;
  correct: boolean;
  feedback?: string;
}

export interface QuizSession {
  questions: QuizQ[];
  answers: Answer[];
  /** Index of the current question. */
  pos: number;
  startedAt: number;
  finishedAt?: number;
  /** Adaptive retries already scheduled (question ids). */
  requeued: string[];
}

export function newSession(questions: QuizQ[], now = Date.now()): QuizSession {
  return { questions: [...questions], answers: [], pos: 0, startedAt: now, requeued: [] };
}

export function gradeChoice(q: QuizQ, choice: number): Answer {
  const correct = choice === q.answer;
  return { qid: q.id, choice, score: correct ? 1 : 0, correct };
}

/** Partial credit from the AI marker, clamped to 0, 0.25, 0.5, 0.75 or 1. */
export function gradeShort(q: QuizQ, text: string, mark: { score: number; feedback?: string }): Answer {
  const score = Math.round(Math.min(1, Math.max(0, Number.isFinite(mark.score) ? mark.score : 0)) * 4) / 4;
  return { qid: q.id, text, score, correct: score >= 0.75, feedback: mark.feedback };
}

/**
 * Records an answer. A wrong answer schedules the question to come back later
 * in this session (3 questions later, or at the end) in new wording, once.
 */
export function answer(session: QuizSession, a: Answer, reworded?: QuizQ): QuizSession {
  const q = session.questions[session.pos];
  const next: QuizSession = { ...session, answers: [...session.answers, a], questions: [...session.questions], requeued: [...session.requeued] };
  const original = q.retryOf ?? q.id;
  if (!a.correct && !next.requeued.includes(original)) {
    const again: QuizQ = { ...(reworded ?? reshuffle(q)), id: `${original}~r`, retryOf: original };
    next.questions.splice(Math.min(next.pos + 4, next.questions.length), 0, again);
    next.requeued.push(original);
  }
  return next;
}

export function advance(session: QuizSession, now = Date.now()): QuizSession {
  const pos = session.pos + 1;
  return pos >= session.questions.length ? { ...session, pos, finishedAt: now } : { ...session, pos };
}

/** Same question with its options in a new order (the correct index follows). */
export function reshuffle(q: QuizQ, rand: () => number = Math.random): QuizQ {
  if (q.type !== 'mcq') return { ...q };
  const order = [0, 1, 2, 3];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order.every((v, i) => v === i)) order.push(order.shift()!);
  return { ...q, options: order.map((i) => q.options[i]), answer: order.indexOf(q.answer) };
}

export interface TopicScore {
  topic: string;
  correct: number;
  total: number;
}

export interface QuizResults {
  score: number;
  total: number;
  percent: number;
  timeMs: number;
  topics: TopicScore[];
  missed: { q: QuizQ; a: Answer }[];
}

/** Results count each original question once (its first attempt); re-asked questions are practice. */
export function results(session: QuizSession, now = Date.now()): QuizResults {
  const byId = new Map(session.questions.map((q) => [q.id, q]));
  const firsts = session.answers.filter((a) => !byId.get(a.qid)?.retryOf);
  const topics = new Map<string, TopicScore>();
  let score = 0;
  const missed: QuizResults['missed'] = [];
  for (const a of firsts) {
    const q = byId.get(a.qid)!;
    score += a.score;
    const t = topics.get(q.topic) ?? { topic: q.topic, correct: 0, total: 0 };
    t.total += 1;
    t.correct += a.score;
    topics.set(q.topic, t);
    if (!a.correct) missed.push({ q, a });
  }
  const total = firsts.length;
  return {
    score,
    total,
    percent: total ? Math.round((score / total) * 100) : 0,
    timeMs: (session.finishedAt ?? now) - session.startedAt,
    topics: [...topics.values()].sort((x, y) => x.correct / x.total - y.correct / y.total),
    missed,
  };
}

/** "Retry only my mistakes": the missed questions, options reshuffled, as a fresh session. */
export function mistakesQuiz(r: QuizResults, rand?: () => number): QuizQ[] {
  return r.missed.map(({ q }) => ({ ...reshuffle(q, rand), retryOf: undefined }));
}

export function formatTime(ms: number): string {
  const sec = Math.round(ms / 1000);
  return sec < 60 ? `${sec} s` : `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, '0')} s`;
}

/** Normalises the AI marker's JSON for a short answer. */
export function normalizeMark(raw: unknown): { score: number; covered: string[]; missed: string[]; feedback: string } | null {
  const o = rec(raw);
  const score = typeof o.score === 'number' ? o.score : Number(o.score);
  if (!Number.isFinite(score)) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => s(x, 200)).filter(Boolean).slice(0, 5) : []);
  const pct = score > 1 && score <= 100 ? score / 100 : score;
  return { score: Math.min(1, Math.max(0, pct)), covered: list(o.covered), missed: list(o.missed), feedback: s(o.feedback, 400) };
}

/** Normalises a "Why not?" explanation. */
export function normalizeExplain(raw: unknown): { correct: string; wrong: string; example: string } | null {
  const o = rec(raw);
  const out = { correct: s(o.why_correct ?? o.correct, 600), wrong: s(o.why_wrong ?? o.wrong, 600), example: s(o.example, 600) };
  return out.correct || out.wrong || out.example ? out : null;
}
