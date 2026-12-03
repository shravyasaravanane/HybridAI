/**
 * Quiz tab: generate (5/10/15, easy/medium/hard), answer one question at a
 * time (keys 1-4 and Enter), "Why not?" explanations generated on demand
 * through the router and cached in this browser, AI marking for short
 * answers, results by topic, "Retry only my mistakes" and adaptive re-asking.
 */
import { friendlyError, type RunResult } from '../../ai/engine';
import { h } from '../../ui/dom';
import {
  advance, answer, formatTime, gradeChoice, gradeShort, mistakesQuiz, newSession, results,
  type Answer, type Difficulty, type QuizQ, type QuizSession, type Rejection,
} from '../quiz';
import type { Explanation, StudyNote } from '../runner';
import { loadLocal, saveLocal } from '../store';
import { hashText } from '../text';
import { recordActivity } from '../activity';
import { loadTopics, recordQuizTopics, weakSpots, type TopicStat } from '../weak';
import { latency, receipts, segmented, skeleton, sourceBadges, type StudyCtx } from './shell';

type Phase = 'setup' | 'loading' | 'running' | 'done';

interface ExplainState {
  kind: 'why' | 'differently' | 'example';
  loading?: boolean;
  data?: Explanation;
  result?: RunResult;
  error?: string;
}

interface QuizView {
  phase: Phase;
  count: 5 | 10 | 15;
  difficulty: Difficulty;
  focus?: string[];
  stage?: string;
  session?: QuizSession;
  results: RunResult[];
  rejected: Rejection[];
  error?: string;
  /** Feedback for the question just answered. */
  last?: { q: QuizQ; a: Answer; covered?: string[]; missed?: string[]; showWhy?: boolean; explain?: ExplainState };
  marking?: boolean;
  draft: string;
  /** Rapid quiz (night-before): epoch ms when time runs out. */
  deadline?: number;
}

const views = new Map<string, QuizView>();
let ctxRef: StudyCtx | null = null;
let keysBound = false;

function view(noteId: string): QuizView {
  let v = views.get(noteId);
  if (!v) {
    v = { phase: 'setup', count: 5, difficulty: 'medium', results: [], rejected: [], draft: '' };
    views.set(noteId, v);
  }
  return v;
}

/** Starts a quiz (also used by Weak spots: "Study these"). */
export async function startQuiz(ctx: StudyCtx, note: StudyNote, opts?: { focus?: string[]; questions?: QuizQ[]; count?: 5 | 10 | 15; difficulty?: Difficulty; minutes?: number }): Promise<void> {
  const v = view(note.id);
  v.error = undefined;
  v.last = undefined;
  v.focus = opts?.focus;
  if (opts?.count) v.count = opts.count;
  if (opts?.difficulty) v.difficulty = opts.difficulty;
  v.deadline = undefined;
  const minutes = opts?.minutes;
  const armTimer = () => { if (minutes) { v.deadline = Date.now() + minutes * 60_000; tickDeadline(ctx, note, v); } };
  if (opts?.questions?.length) {
    v.session = newSession(opts.questions);
    v.phase = 'running';
    armTimer();
    ctx.rerender();
    return focusQuestion();
  }
  v.phase = 'loading';
  v.stage = 'Writing questions from your note…';
  v.results = [];
  ctx.setBusy(true);
  ctx.rerender();
  try {
    const run = await ctx.ai.quiz(note, { count: v.count, difficulty: v.difficulty, focus: opts?.focus });
    v.results = run.results;
    v.rejected = run.rejected;
    v.session = newSession(run.data);
    v.phase = 'running';
    armTimer();
  } catch (err) {
    v.error = friendlyError(err);
    v.phase = 'setup';
  } finally {
    ctx.setBusy(false);
    ctx.rerender();
  }
  if (v.phase === 'running') focusQuestion();
}

/** Moves focus to the first answer, so keys 1-4 work straight away (they are ignored while typing in the note). */
function focusQuestion(): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('.quiz-card [data-autofocus]')?.focus());
}

let deadlineTimer: number | undefined;
const clockLeft = (t: number) => { const sec = Math.max(0, Math.ceil((t - Date.now()) / 1000)); return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`; };

/** Rapid quiz countdown: when time runs out the quiz ends and shows results. */
function tickDeadline(ctx: StudyCtx, note: StudyNote, v: QuizView): void {
  clearInterval(deadlineTimer);
  deadlineTimer = window.setInterval(() => {
    if (!v.deadline || v.phase !== 'running' || !v.session) { clearInterval(deadlineTimer); return; }
    const el = document.querySelector('.quiz-deadline');
    if (el) el.textContent = clockLeft(v.deadline);
    if (Date.now() >= v.deadline) {
      clearInterval(deadlineTimer);
      v.session = { ...v.session, finishedAt: Date.now() };
      v.phase = 'done';
      v.last = undefined;
      recordQuizTopics(note.id, note.title, results(v.session));
      ctx.toast('Time is up: here are your results.');
      ctx.rerender();
    }
  }, 1000);
}

/** The questions of this note's current or last quiz (for sharing as a peer quiz). */
export function quizQuestions(noteId: string): QuizQ[] {
  return views.get(noteId)?.session?.questions.filter((q) => !q.retryOf) ?? [];
}

export function setQuizStage(noteId: string, stage: string): boolean {
  const v = views.get(noteId);
  if (v?.phase !== 'loading') return false;
  v.stage = stage;
  return true;
}

function current(v: QuizView): QuizQ | undefined {
  return v.session && v.session.pos < v.session.questions.length ? v.session.questions[v.session.pos] : undefined;
}

async function choose(ctx: StudyCtx, note: StudyNote, v: QuizView, choice: number): Promise<void> {
  const q = current(v);
  if (!q || v.last || !v.session) return;
  const a = gradeChoice(q, choice);
  v.session = answer(v.session, a);
  v.last = { q, a, showWhy: !a.correct };
  ctx.rerender();
  if (!a.correct) {
    await explain(ctx, note, v, 'why');
    void improveRetry(ctx, note, v, q);
  }
}

async function submitShort(ctx: StudyCtx, note: StudyNote, v: QuizView): Promise<void> {
  const q = current(v);
  const text = v.draft.trim();
  if (!q || v.last || !v.session || !text) return;
  v.marking = true;
  ctx.setBusy(true);
  ctx.rerender();
  try {
    const { data, result } = await ctx.ai.mark(note, q, text);
    v.results.push(result);
    const a = gradeShort(q, text, data);
    v.session = answer(v.session, a);
    v.last = { q, a, covered: data.covered, missed: data.missed, showWhy: !a.correct };
    v.draft = '';
  } catch (err) {
    ctx.toast(`Could not mark that answer: ${friendlyError(err)}`);
  } finally {
    v.marking = false;
    ctx.setBusy(false);
    ctx.rerender();
  }
  if (v.last && !v.last.a.correct) await explain(ctx, note, v, 'why');
}

const chosenText = (q: QuizQ, a: Answer) => (q.type === 'short' ? a.text ?? '' : q.options[a.choice ?? -1] ?? '');

async function explain(ctx: StudyCtx, note: StudyNote, v: QuizView, kind: ExplainState['kind']): Promise<void> {
  const last = v.last;
  if (!last) return;
  const chosen = last.a.correct ? '(answered correctly)' : chosenText(last.q, last.a);
  const key = `explain.${hashText(`${last.q.id}|${chosen}|${kind}`)}`;
  const cached = loadLocal<Explanation | null>(key, null, (x) => Boolean(x && typeof x === 'object' && 'correct' in (x as object)));
  if (cached) {
    last.explain = { kind, data: cached };
    return ctx.rerender();
  }
  last.explain = { kind, loading: true };
  ctx.setBusy(true);
  ctx.rerender();
  try {
    const { data, result } = await ctx.ai.explain(note, last.q, chosen, kind);
    v.results.push(result);
    saveLocal(key, data);
    if (v.last === last) last.explain = { kind, data, result };
  } catch (err) {
    if (v.last === last) last.explain = { kind, error: friendlyError(err) };
  } finally {
    ctx.setBusy(false);
    ctx.rerender();
  }
}

/** Replaces the queued re-ask with a re-worded version when the model can write one. */
async function improveRetry(ctx: StudyCtx, note: StudyNote, v: QuizView, q: QuizQ): Promise<void> {
  const reworded = await ctx.ai.reword(note, q);
  if (!reworded || !v.session) return;
  const id = `${q.retryOf ?? q.id}~r`;
  const at = v.session.questions.findIndex((x) => x.id === id);
  if (at > v.session.pos) v.session.questions[at] = { ...reworded, id, retryOf: q.retryOf ?? q.id };
}

function next(ctx: StudyCtx, note: StudyNote, v: QuizView): void {
  if (!v.session || !v.last) return;
  v.session = advance(v.session);
  v.last = undefined;
  if (v.session.finishedAt) {
    v.phase = 'done';
    const r = results(v.session);
    recordQuizTopics(note.id, note.title, r);
    recordActivity('quiz', note.id, r.total);
  }
  ctx.rerender();
  requestAnimationFrame(() => document.querySelector<HTMLElement>('.quiz-card [data-autofocus]')?.focus());
}

/** Keys 1-4 answer, Enter goes on (bound once; only acts while a quiz question is on screen). */
function bindKeys(): void {
  if (keysBound) return;
  keysBound = true;
  document.addEventListener('keydown', (e) => {
    const ctx = ctxRef;
    const card = document.querySelector('.quiz-card');
    if (!ctx || !card || e.ctrlKey || e.metaKey || e.altKey) return;
    const note = ctx.note();
    if (!note) return;
    const v = view(note.id);
    const target = e.target as HTMLElement;
    const typing = target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable;
    const q = current(v);
    if (!typing && q && !v.last && q.type !== 'short' && /^[1-4]$/.test(e.key)) {
      const i = Number(e.key) - 1;
      if (i < q.options.length) {
        e.preventDefault();
        void choose(ctx, note, v, i);
      }
    } else if (e.key === 'Enter' && v.last && !typing && !(target.tagName === 'BUTTON' && !target.classList.contains('quiz-next'))) {
      e.preventDefault();
      next(ctx, note, v);
    }
  });
}

export function renderQuizTab(ctx: StudyCtx): HTMLElement {
  ctxRef = ctx;
  bindKeys();
  const note = ctx.note()!;
  const v = view(note.id);
  if (v.phase === 'loading') return h('div', { class: 'quiz-tab' }, skeleton(v.stage ?? 'Writing questions…'));
  if (v.phase === 'running' && v.session) return h('div', { class: 'quiz-tab' }, renderQuestion(ctx, note, v));
  if (v.phase === 'done' && v.session) return h('div', { class: 'quiz-tab' }, renderResults(ctx, note, v));
  return h('div', { class: 'quiz-tab' }, renderSetup(ctx, note, v));
}

function renderSetup(ctx: StudyCtx, note: StudyNote, v: QuizView): HTMLElement {
  return h('div', { class: 'quiz-setup' },
    h('div', { class: 'study-controls' },
      h('span', { class: 'field-label' }, 'Questions'),
      segmented<'5' | '10' | '15'>('Number of questions', [['5', '5'], ['10', '10'], ['15', '15']], String(v.count) as '5', (c) => { v.count = Number(c) as 5; ctx.rerender(); })),
    h('div', { class: 'study-controls' },
      h('span', { class: 'field-label' }, 'Difficulty'),
      segmented<Difficulty>('Difficulty', [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']], v.difficulty, (d) => { v.difficulty = d; ctx.rerender(); })),
    h('p', { class: 'small muted' }, 'Multiple choice, true/false and short answers, with a mix of recall and "apply it" questions. Every question carries a quote from your note; questions the note does not support are thrown away.'),
    v.error && h('p', { class: 'error' }, v.error),
    h('button', { class: 'btn btn-primary', onclick: () => void startQuiz(ctx, note) }, 'Start quiz'),
    renderWeakSpots(ctx, note));
}

/** Weak-spot tracker: topics this student keeps missing (this browser only), with a targeted quiz. */
function renderWeakSpots(ctx: StudyCtx, note: StudyNote): HTMLElement {
  const all = weakSpots(loadTopics());
  const here = all.filter((t) => t.noteId === note.id).slice(0, 5);
  const elsewhere = all.filter((t) => t.noteId !== note.id);
  const row = (t: TopicStat) => {
    const pct = Math.round((t.correct / t.total) * 100);
    return h('li', { class: 'topic-row' }, h('span', { class: 'topic-name' }, t.topic),
      h('span', { class: 'topic-bar', role: 'img', 'aria-label': `${pct}% correct over ${t.total} answers` }, h('span', { class: 'is-low', style: { width: `${Math.max(4, pct)}%` } })),
      h('span', { class: 'small' }, `${pct}% · ${t.misses} missed`));
  };
  return h('section', { class: 'weak-spots', 'aria-label': 'Weak spots' },
    h('h4', {}, h('span', { class: 'sticker sticker-amber' }, 'Weak spots'), ' Topics you keep missing'),
    here.length
      ? h('ul', { class: 'weak-list' }, ...here.map(row))
      : h('p', { class: 'small muted' }, 'None yet for this note. Topics below 70% after at least 2 answers show up here.'),
    here.length > 0 && h('button', { class: 'btn btn-small btn-primary', onclick: () => void startQuiz(ctx, note, { focus: here.map((t) => t.topic) }) }, `Study these (${here.length})`),
    elsewhere.length > 0 && h('p', { class: 'small muted' }, `Also weak in other notes: ${elsewhere.slice(0, 4).map((t) => `${t.topic} (${t.noteTitle})`).join(', ')}.`),
    h('p', { class: 'small muted' }, 'Kept in this browser only: topic names and counts, never your answers.'));
}

function renderQuestion(ctx: StudyCtx, note: StudyNote, v: QuizView): HTMLElement {
  const s = v.session!;
  const q = current(v)!;
  const last = v.last;
  const answered = Boolean(last);
  const total = s.questions.length;
  const head = h('div', { class: 'quiz-progress' },
    v.deadline && h('span', { class: 'mock-timer quiz-deadline', role: 'timer', 'aria-label': 'Time left' }, clockLeft(v.deadline)),
    h('span', { class: 'small' }, `Question ${s.pos + 1} of ${total}`),
    q.retryOf && h('span', { class: 'sticker sticker-amber' }, 'Second chance'),
    h('span', { class: 'quiz-tags small muted' }, `${q.topic} · ${q.skill === 'apply' ? 'apply it' : 'recall'}`),
    h('div', { class: 'quiz-bar', 'aria-hidden': 'true' }, h('span', { style: { width: `${(s.pos / total) * 100}%` } })));

  let body: HTMLElement;
  if (q.type === 'short') {
    const ta = h('textarea', {
      class: 'quiz-short', rows: 3, placeholder: 'Type your answer… (Enter to submit, Shift+Enter for a new line)', 'aria-label': 'Your answer',
      disabled: answered || v.marking, 'data-autofocus': '', value: answered ? last!.a.text ?? '' : v.draft,
      oninput: (e: Event) => { v.draft = (e.target as HTMLTextAreaElement).value; },
      onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submitShort(ctx, note, v); } },
    });
    body = h('div', { class: 'quiz-short-wrap' }, ta,
      !answered && h('button', { class: 'btn btn-primary btn-small', disabled: v.marking, onclick: () => void submitShort(ctx, note, v) }, v.marking ? 'Marking…' : 'Check answer'));
  } else {
    body = h('div', { class: 'quiz-options', role: 'group', 'aria-label': 'Answer options' }, ...q.options.map((opt, i) => {
      const state = !answered ? '' : i === q.answer ? 'is-correct' : i === last!.a.choice ? 'is-wrong' : 'is-dim';
      return h('button', {
        class: `quiz-option ${state}`, disabled: answered, 'data-autofocus': i === 0 ? '' : undefined,
        'aria-label': `${i + 1}: ${opt}${state === 'is-correct' ? ' (correct answer)' : state === 'is-wrong' ? ' (your answer, wrong)' : ''}`,
        onclick: () => void choose(ctx, note, v, i),
      }, h('kbd', {}, String(i + 1)), h('span', {}, opt));
    }));
  }

  return h('article', { class: 'quiz-card run', 'aria-live': 'polite' },
    head,
    h('h3', { class: 'quiz-question' }, q.question),
    body,
    last && renderFeedback(ctx, note, v, last),
    last && h('div', { class: 'row gap-s quiz-nav' },
      h('button', { class: 'btn btn-primary quiz-next', onclick: () => next(ctx, note, v) }, s.pos + 1 >= total ? 'See results' : 'Next question'),
      h('span', { class: 'small muted' }, 'or press Enter')),
    !last && h('p', { class: 'small muted quiz-keys' }, q.type === 'short' ? 'Answer in your own words.' : `Press 1-${q.options.length} to answer.`));
}

function renderFeedback(ctx: StudyCtx, note: StudyNote, v: QuizView, last: NonNullable<QuizView['last']>): HTMLElement {
  const { q, a } = last;
  const parts: (HTMLElement | null | false)[] = [];
  if (a.correct) {
    parts.push(h('p', { class: 'quiz-verdict is-right', role: 'status' }, '✓ Correct.',
      q.type === 'short' && a.score < 1 ? ` ${Math.round(a.score * 100)}% credit.` : '',
      !last.showWhy && h('button', { class: 'btn btn-small btn-ghost', onclick: () => { last.showWhy = true; ctx.rerender(); } }, 'Why?')));
  } else {
    parts.push(h('p', { class: 'quiz-verdict is-wrong', role: 'status' }, q.type === 'short' && a.score > 0 ? `Partly there: ${Math.round(a.score * 100)}% credit.` : '✗ Not quite.'));
  }
  if (q.type === 'short' && (a.feedback || last.covered?.length || last.missed?.length)) {
    parts.push(h('div', { class: 'quiz-mark' },
      a.feedback && h('p', {}, a.feedback),
      last.covered?.length ? h('p', { class: 'small' }, h('strong', {}, 'You covered: '), last.covered.join('; ')) : null,
      last.missed?.length ? h('p', { class: 'small' }, h('strong', {}, 'You missed: '), last.missed.join('; ')) : null));
  }
  if (last.showWhy) {
    const ex = last.explain;
    parts.push(h('section', { class: `why-panel ${a.correct ? 'is-right' : ''}`, 'aria-label': a.correct ? 'Why this is correct' : 'Why not?' },
      h('h4', {}, a.correct ? 'Why?' : 'Why not?'),
      h('p', {}, h('strong', {}, 'Correct answer: '), q.modelAnswer),
      !a.correct && q.type !== 'short' && h('p', {}, h('strong', {}, 'You chose: '), chosenText(q, a)),
      ex?.loading && skeleton('Explaining with your note…'),
      ex?.error && h('p', { class: 'error' }, ex.error),
      ex?.data?.correct && h('p', {}, h('strong', {}, 'Why it is correct: '), ex.data.correct),
      !a.correct && ex?.data?.wrong && h('p', {}, h('strong', {}, q.type === 'short' ? 'What was missing: ' : 'Why your choice is wrong: '), ex.data.wrong),
      ex?.data?.example && h('p', {}, h('strong', {}, 'Example: '), ex.data.example),
      ex?.data?.unsupported.length ? h('p', { class: 'small flag-line' }, h('span', { class: 'flag-chip' }, 'check this'), ` Mentions something not in your notes: ${ex.data.unsupported.join(', ')}.`) : null,
      h('div', { class: 'verify-src' }, h('span', { class: 'verify-label' }, 'From your note'),
        h('button', { class: 'verify-quote', onclick: () => ctx.jumpTo(q.source) }, `"${q.source}"`)),
      h('div', { class: 'row gap-s wrap' },
        (!ex || (!ex.loading && ex.kind !== 'why')) && a.correct && h('button', { class: 'btn btn-small', onclick: () => void explain(ctx, note, v, 'why') }, 'Explain why'),
        h('button', { class: 'btn btn-small', disabled: ex?.loading, onclick: () => void explain(ctx, note, v, 'differently') }, 'Explain it differently'),
        h('button', { class: 'btn btn-small', disabled: ex?.loading, onclick: () => void explain(ctx, note, v, 'example') }, 'Give me an example')),
      ex?.result && h('div', { class: 'why-path' }, sourceBadges(ctx, [ex.result.source]), receipts(ctx, [ex.result]))));
  }
  return h('div', { class: 'quiz-feedback' }, ...parts);
}

function renderResults(ctx: StudyCtx, note: StudyNote, v: QuizView): HTMLElement {
  const r = results(v.session!);
  const history = loadLocal<{ at: number; percent: number }[]>(`quizlog.${note.id}`, [], Array.isArray);
  return h('article', { class: 'run quiz-results' },
    h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, 'Quiz results'),
      v.results.length > 0 && sourceBadges(ctx, v.results.map((x) => x.source)),
      v.results.length > 0 && h('span', { class: 'latency' }, `AI time ${latency(v.results)}`)),
    h('div', { class: 'quiz-score-big' },
      h('span', { class: 'quiz-score-num' }, `${Number.isInteger(r.score) ? r.score : r.score.toFixed(2)}/${r.total}`),
      h('span', { class: 'sticker sticker-lime' }, `${r.percent}%`),
      h('span', { class: 'small muted' }, `in ${formatTime(r.timeMs)}`)),
    r.topics.length > 0 && h('div', { class: 'topic-bars' }, h('h4', {}, 'By topic'), ...r.topics.map((t) => {
      const pct = Math.round((t.correct / t.total) * 100);
      return h('div', { class: 'topic-row' }, h('span', { class: 'topic-name' }, t.topic),
        h('span', { class: 'topic-bar', role: 'img', 'aria-label': `${pct}% correct` }, h('span', { class: pct < 60 ? 'is-low' : '', style: { width: `${pct}%` } })),
        h('span', { class: 'small' }, `${pct}%`));
    })),
    r.missed.length > 0 && h('details', { class: 'missed', open: true }, h('summary', {}, `Questions you missed (${r.missed.length})`),
      h('ol', {}, ...r.missed.map(({ q, a }) => h('li', {}, h('p', {}, q.question),
        h('p', { class: 'small' }, h('strong', {}, 'Correct: '), q.modelAnswer, q.type !== 'short' ? h('span', { class: 'muted' }, ` · you chose: ${chosenText(q, a) || '(no answer)'}`) : null),
        h('button', { class: 'verify-quote small', onclick: () => ctx.jumpTo(q.source) }, `"${q.source}"`))))),
    v.rejected.length > 0 && h('p', { class: 'small muted' }, `${v.rejected.length} generated question${v.rejected.length === 1 ? ' was' : 's were'} thrown away because your note did not support ${v.rejected.length === 1 ? 'it' : 'them'}.`),
    history.length > 1 && h('p', { class: 'small muted' }, `Past scores on this note: ${history.slice(-5).map((x) => `${x.percent}%`).join(' → ')}`),
    h('div', { class: 'row gap-s wrap' },
      r.missed.length > 0 && h('button', { class: 'btn btn-primary', onclick: () => void startQuiz(ctx, note, { questions: mistakesQuiz(r) }) }, 'Retry only my mistakes'),
      h('button', { class: 'btn', onclick: () => { v.phase = 'setup'; v.session = undefined; ctx.rerender(); } }, 'New quiz')),
    v.results.length > 0 && receipts(ctx, v.results),
  );
}

