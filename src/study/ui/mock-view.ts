/**
 * Mock exam tab: pick this note or its course, pick a length, sit a timed,
 * sectioned paper, submit (or run out of time), get marks with partial credit
 * and feedback, the mark scheme, a topic breakdown and "Retry my mistakes".
 */
import { friendlyError, type RunResult } from '../../ai/engine';
import { h } from '../../ui/dom';
import { recordActivity } from '../activity';
import { courseNote, courseOf, loadCourses } from '../courses';
import {
  asQuizResults, fromProblem, fromQuiz, markChoice, marksFrom, mockResults, SECTION_LABEL, SIZES, totalMinutes,
  type MockAnswer, type MockQ, type MockSize, type Section,
} from '../mock';
import { isQuantitative } from '../problems';
import type { StudyNote } from '../runner';
import { formatTime } from '../quiz';
import { recordQuizTopics } from '../weak';
import { latency, receipts, segmented, skeleton, sourceBadges, type StudyCtx } from './shell';

interface Exam {
  scopeId: string;
  note: StudyNote;
  qs: MockQ[];
  drafts: Record<string, { choice?: number; text?: string }>;
  startedAt: number;
  endsAt: number;
  answers?: MockAnswer[];
  finishedAt?: number;
  marking?: string;
  results: RunResult[];
}

const st: { size: MockSize; scope: 'note' | 'course'; loading?: string; error?: string; exam?: Exam } = { size: 'standard', scope: 'note' };
let timer: number | undefined;

export function setMockStage(stage: string): boolean {
  if (!st.loading) return false;
  st.loading = stage;
  return true;
}

function target(ctx: StudyCtx): StudyNote {
  const note = ctx.note()!;
  const course = courseOf(note.id, loadCourses());
  return st.scope === 'course' && course ? courseNote(course, ctx.notes()) : note;
}

async function build(ctx: StudyCtx, retry?: MockQ[]): Promise<void> {
  const note = target(ctx);
  clearInterval(timer);
  st.error = undefined;
  const results: RunResult[] = [];
  if (retry) return begin(ctx, note, retry, results);
  st.loading = 'Writing Section A (multiple choice)…';
  ctx.setBusy(true);
  ctx.rerender();
  try {
    const n = SIZES[st.size];
    const a = await ctx.ai.quiz(note, { count: n.A, difficulty: 'medium', only: 'mcq' });
    results.push(...a.results);
    st.loading = 'Writing Section B (short answer)…';
    ctx.rerender();
    const b = await ctx.ai.quiz(note, { count: n.B, difficulty: 'medium', only: 'short' });
    results.push(...b.results);
    st.loading = 'Writing Section C (problems)…';
    ctx.rerender();
    let c: MockQ[] = [];
    if (isQuantitative(note.body)) {
      try {
        const p = await ctx.ai.problems(note, n.C);
        results.push(...p.results);
        c = p.data.slice(0, n.C).map(fromProblem);
      } catch {
        c = [];
      }
    }
    if (c.length < n.C) {
      const extra = await ctx.ai.quiz(note, { count: n.C - c.length, difficulty: 'hard', only: 'short' });
      results.push(...extra.results);
      c.push(...extra.data.map((q) => fromQuiz(q, 'C')));
    }
    const qs = [...a.data.map((q) => fromQuiz(q, 'A')), ...b.data.map((q) => fromQuiz(q, 'B')), ...c];
    begin(ctx, note, qs, results);
  } catch (err) {
    st.error = friendlyError(err);
  } finally {
    st.loading = undefined;
    ctx.setBusy(false);
    ctx.rerender();
  }
}

function begin(ctx: StudyCtx, note: StudyNote, qs: MockQ[], results: RunResult[]): void {
  const now = Date.now();
  st.exam = { scopeId: note.id, note, qs, drafts: {}, startedAt: now, endsAt: now + totalMinutes(qs) * 60_000, results };
  clearInterval(timer);
  timer = window.setInterval(() => {
    const e = st.exam;
    if (!e || e.answers) return clearInterval(timer);
    const left = e.endsAt - Date.now();
    const el = document.querySelector('.mock-timer');
    if (el) el.textContent = clock(left);
    if (left <= 0) void submit(ctx, true);
  }, 1000);
  ctx.rerender();
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

async function submit(ctx: StudyCtx, timeUp = false): Promise<void> {
  const e = st.exam;
  if (!e || e.answers || e.marking) return;
  if (!timeUp && e.qs.some((q) => !answered(e, q)) && !confirm('Some questions are unanswered. Submit anyway?')) return;
  clearInterval(timer);
  e.finishedAt = Date.now();
  const answers: MockAnswer[] = [];
  const written = e.qs.filter((q) => q.section !== 'A');
  ctx.setBusy(true);
  let i = 0;
  for (const q of e.qs) {
    const d = e.drafts[q.id] ?? {};
    if (q.section === 'A') { answers.push(markChoice(q, d.choice)); continue; }
    const text = (d.text ?? '').trim();
    if (!text) { answers.push({ qid: q.id, text, awarded: 0, feedback: 'No answer given.' }); continue; }
    e.marking = `Marking written answer ${++i} of ${written.filter((x) => (e.drafts[x.id]?.text ?? '').trim()).length}…`;
    ctx.rerender();
    try {
      const model = q.steps?.length ? `${q.modelAnswer}. Method: ${q.steps.join(' ')}` : q.modelAnswer;
      const { data, result } = await ctx.ai.mark(e.note, { id: q.id, type: 'short', question: q.question, options: [], answer: -1, modelAnswer: model, source: q.source, topic: q.topic, skill: 'apply' }, text);
      e.results.push(result);
      answers.push({ qid: q.id, text, awarded: marksFrom(q, data.score), feedback: data.feedback, covered: data.covered, missed: data.missed });
    } catch (err) {
      answers.push({ qid: q.id, text, awarded: 0, feedback: `Could not mark automatically (${friendlyError(err)}). Compare with the mark scheme.` });
    }
  }
  e.answers = answers;
  e.marking = undefined;
  ctx.setBusy(false);
  const r = mockResults(e.qs, answers, e.finishedAt - e.startedAt);
  // Weak spots and readiness learn from mock exams (topic names and counts only).
  if (!e.scopeId.startsWith('course:')) recordQuizTopics(e.scopeId, e.note.title, asQuizResults(r));
  recordActivity('mock', e.scopeId.startsWith('course:') ? undefined : e.scopeId, e.qs.length);
  if (timeUp) ctx.toast('Time is up: your exam was submitted.');
  ctx.rerender();
}

const answered = (e: Exam, q: MockQ) => (q.section === 'A' ? e.drafts[q.id]?.choice !== undefined : Boolean(e.drafts[q.id]?.text?.trim()));

export function renderMockTab(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const course = courseOf(note.id, loadCourses());
  const e = st.exam;
  if (st.loading) return h('div', { class: 'mock-tab' }, skeleton(st.loading));
  if (e && !e.answers) return h('div', { class: 'mock-tab' }, renderPaper(ctx, e));
  if (e?.answers) return h('div', { class: 'mock-tab' }, renderResults(ctx, e));
  const qs = SIZES[st.size];
  return h('div', { class: 'mock-tab' },
    h('div', { class: 'study-controls' }, h('span', { class: 'field-label' }, 'Paper'),
      segmented<MockSize>('Exam length', [['short', 'Short'], ['standard', 'Standard'], ['long', 'Long']], st.size, (s) => { st.size = s; ctx.rerender(); })),
    course && h('div', { class: 'study-controls' }, h('span', { class: 'field-label' }, 'Covers'),
      segmented<'note' | 'course'>('Exam scope', [['note', 'This note'], ['course', `Course: ${course.name}`]], st.scope, (s) => { st.scope = s; ctx.rerender(); })),
    h('p', { class: 'small muted' }, `Section A: ${qs.A} multiple choice (1 mark each) · Section B: ${qs.B} short answers (3 marks) · Section C: ${qs.C} problems (5 marks). About ${Math.round(qs.A * 1.5 + qs.B * 4 + qs.C * 8)} minutes. Written answers are marked against a model answer with partial credit.`),
    st.error && h('p', { class: 'error' }, st.error),
    h('button', { class: 'btn btn-primary', onclick: () => void build(ctx) }, 'Write my mock exam'));
}

function renderPaper(ctx: StudyCtx, e: Exam): HTMLElement {
  const sections = (['A', 'B', 'C'] as Section[]).filter((s) => e.qs.some((q) => q.section === s));
  const done = e.qs.filter((q) => answered(e, q)).length;
  let n = 0;
  return h('article', { class: 'run mock-paper' },
    h('div', { class: 'run-head mock-head' },
      h('span', { class: 'run-label' }, `Mock exam · ${e.note.title}`),
      h('span', { class: 'mock-timer', role: 'timer', 'aria-label': 'Time left' }, clock(e.endsAt - Date.now())),
      h('span', { class: 'small muted' }, `${done}/${e.qs.length} answered`)),
    ...sections.map((s) => h('section', { class: 'mock-sec' },
      h('h4', {}, SECTION_LABEL[s], h('span', { class: 'small muted' }, ` · ${e.qs.filter((q) => q.section === s).reduce((t, q) => t + q.marks, 0)} marks`)),
      ...e.qs.filter((q) => q.section === s).map((q) => {
        n++;
        const d = e.drafts[q.id] ?? (e.drafts[q.id] = {});
        return h('div', { class: 'mock-q' },
          h('p', { class: 'mock-qtext' }, h('strong', {}, `${n}. `), q.question, h('span', { class: 'mock-marks' }, ` [${q.marks}]`)),
          q.section === 'A'
            ? h('div', { class: 'quiz-options', role: 'radiogroup', 'aria-label': `Question ${n} options` }, ...q.options!.map((o, i) => h('button', {
              class: `quiz-option ${d.choice === i ? 'is-picked' : ''}`, role: 'radio', 'aria-checked': String(d.choice === i),
              onclick: () => { d.choice = i; ctx.rerender(); },
            }, h('kbd', {}, String.fromCharCode(65 + i)), h('span', {}, o))))
            : h('textarea', { class: 'quiz-short', rows: q.section === 'C' ? 5 : 3, 'aria-label': `Answer to question ${n}`, value: d.text ?? '',
              placeholder: q.section === 'C' ? 'Show your working…' : 'Your answer…', oninput: (ev: Event) => { d.text = (ev.target as HTMLTextAreaElement).value; } }));
      }))),
    e.marking ? skeleton(e.marking) : h('div', { class: 'row gap-s wrap mock-foot' },
      h('button', { class: 'btn btn-primary', onclick: () => void submit(ctx) }, 'Submit exam'),
      h('button', { class: 'btn btn-ghost', onclick: () => { if (confirm('Abandon this mock exam?')) { clearInterval(timer); st.exam = undefined; ctx.rerender(); } } }, 'Abandon')));
}

function renderResults(ctx: StudyCtx, e: Exam): HTMLElement {
  const r = mockResults(e.qs, e.answers!, (e.finishedAt ?? Date.now()) - e.startedAt);
  const by = new Map(e.answers!.map((a) => [a.qid, a]));
  return h('article', { class: 'run quiz-results mock-results' },
    h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, 'Mock exam results'),
      e.results.length > 0 && sourceBadges(ctx, e.results.map((x) => x.source)),
      e.results.length > 0 && h('span', { class: 'latency' }, `AI time ${latency(e.results)}`)),
    h('div', { class: 'quiz-score-big' },
      h('span', { class: 'quiz-score-num' }, `${r.awarded}/${r.total}`),
      h('span', { class: 'sticker sticker-lime' }, `${r.percent}%`),
      h('span', { class: 'small muted' }, `in ${formatTime(r.timeMs)}`)),
    h('div', { class: 'topic-bars' }, h('h4', {}, 'By section'), ...r.sections.map((s) => bar(SECTION_LABEL[s.section], s.awarded, s.total))),
    h('div', { class: 'topic-bars' }, h('h4', {}, 'By topic'), ...r.topics.map((t) => bar(t.topic, t.awarded, t.total))),
    h('details', { class: 'missed', open: true }, h('summary', {}, 'Mark scheme and feedback'),
      h('ol', {}, ...e.qs.map((q) => {
        const a = by.get(q.id);
        return h('li', {},
          h('p', {}, q.question, h('strong', { class: 'mock-marks' }, ` ${a?.awarded ?? 0}/${q.marks}`)),
          q.section === 'A'
            ? h('p', { class: 'small' }, h('strong', {}, 'Answer: '), q.options![q.answer!], a?.choice !== undefined && a.choice !== q.answer ? h('span', { class: 'muted' }, ` · you chose ${q.options![a.choice]}`) : null)
            : h('div', { class: 'small' },
              h('p', {}, h('strong', {}, 'Mark scheme: '), q.modelAnswer),
              q.steps?.length ? h('ol', { class: 'problem-steps' }, ...q.steps.map((s) => h('li', {}, s))) : null,
              a?.text ? h('p', {}, h('strong', {}, 'Your answer: '), a.text) : null,
              a?.feedback ? h('p', {}, h('strong', {}, 'Feedback: '), a.feedback) : null,
              a?.missed?.length ? h('p', {}, h('strong', {}, 'Missing: '), a.missed.join('; ')) : null),
          h('button', { class: 'verify-quote small', onclick: () => ctx.jumpTo(q.source) }, `"${q.source}"`));
      }))),
    h('div', { class: 'row gap-s wrap' },
      r.mistakes.length > 0 && h('button', { class: 'btn btn-primary', onclick: () => void build(ctx, r.mistakes.map((m) => m.q)) }, `Retry my mistakes (${r.mistakes.length})`),
      h('button', { class: 'btn', onclick: () => { st.exam = undefined; ctx.rerender(); } }, 'New mock exam')),
    e.results.length > 0 && receipts(ctx, e.results));
}

function bar(label: string, got: number, of: number): HTMLElement {
  const pct = of ? Math.round((got / of) * 100) : 0;
  return h('div', { class: 'topic-row' }, h('span', { class: 'topic-name' }, label),
    h('span', { class: 'topic-bar', role: 'img', 'aria-label': `${got} of ${of} marks` }, h('span', { class: pct < 60 ? 'is-low' : '', style: { width: `${pct}%` } })),
    h('span', { class: 'small' }, `${got}/${of}`));
}
