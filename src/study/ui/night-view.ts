/**
 * Night-before mode (More tab): for this note or its course, the likely exam
 * questions (each with its source sentence), a one-page crash sheet you can
 * print, and a 15-minute rapid quiz.
 */
import { friendlyError, type RunResult } from '../../ai/engine';
import { h } from '../../ui/dom';
import { courseNote, courseOf, loadCourses } from '../courses';
import type { StudyNote } from '../runner';
import { likelyQuestions, type LikelyQ } from '../tools';
import { buildCheatSheet, printCheatSheet } from './cheat-view';
import { currentSheet, generateSheet } from './sheet-view';
import { receipts, segmented, setStudyTab, skeleton, sourceBadges, type StudyCtx } from './shell';
import { startQuiz } from './quiz-view';

const st: { key?: string; scope: 'note' | 'course'; loading?: boolean; likely?: LikelyQ[]; dropped: number; results: RunResult[]; error?: string } = { scope: 'note', dropped: 0, results: [] };

function target(ctx: StudyCtx): StudyNote {
  const note = ctx.note()!;
  const course = courseOf(note.id, loadCourses());
  return st.scope === 'course' && course ? courseNote(course, ctx.notes()) : note;
}

async function getLikely(ctx: StudyCtx): Promise<void> {
  const t = target(ctx);
  st.loading = true;
  st.error = undefined;
  ctx.setBusy(true);
  ctx.rerender();
  try {
    const r = await likelyQuestions(ctx.ai, t, 6);
    Object.assign(st, { likely: r.data, dropped: r.dropped, results: r.results, key: t.id });
  } catch (err) {
    st.error = friendlyError(err);
  } finally {
    st.loading = false;
    ctx.setBusy(false);
    ctx.rerender();
  }
}

export function renderNightSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const course = courseOf(note.id, loadCourses());
  const t = target(ctx);
  if (st.key && st.key !== t.id) Object.assign(st, { likely: undefined, results: [], key: undefined });
  const sheet = currentSheet(note);
  return h('div', { class: 'night' },
    h('p', { class: 'night-hero' }, h('span', { class: 'sticker sticker-lime' }, 'Exam tomorrow?'), ' Three things, in this order: know what will be asked, read one page, test yourself for 15 minutes. Then sleep.'),
    course && segmented<'note' | 'course'>('Scope', [['note', 'This note'], ['course', `Course: ${course.name}`]], st.scope, (s) => { st.scope = s; ctx.rerender(); }),

    h('section', { class: 'night-step' }, h('h4', {}, '1 · Likely exam questions'),
      st.loading ? skeleton('Finding what your notes stress…') : h('button', { class: 'btn btn-small btn-primary', onclick: () => void getLikely(ctx) }, st.likely ? 'Find them again' : 'Find likely questions'),
      st.error && h('p', { class: 'error' }, st.error),
      st.likely && h('div', {},
        h('div', { class: 'row gap-s' }, sourceBadges(ctx, st.results.map((r) => r.source))),
        st.likely.length
          ? h('ol', { class: 'night-list' }, ...st.likely.map((q) => h('li', {}, h('strong', {}, q.question), q.why && h('span', { class: 'small muted' }, ` · ${q.why}`),
            h('div', { class: 'verify-src' }, h('span', { class: 'verify-label' }, 'From your notes'), h('button', { class: 'verify-quote', onclick: () => ctx.jumpTo(q.source) }, `"${q.source}"`)))))
          : h('p', { class: 'muted small' }, 'No questions could be matched to sentences in your notes.'),
        st.dropped > 0 && h('p', { class: 'small muted' }, `${st.dropped} suggestion${st.dropped === 1 ? ' was' : 's were'} dropped (not supported by your notes).`),
        receipts(ctx, st.results))),

    h('section', { class: 'night-step' }, h('h4', {}, '2 · One-page crash sheet'),
      sheet
        ? h('div', { class: 'row gap-s wrap' },
          h('button', { class: 'btn btn-small btn-primary', onclick: () => printCheatSheet(buildCheatSheet(note, sheet)) }, 'Print / Save as PDF'),
          h('button', { class: 'btn btn-small', onclick: () => { setStudyTab('sheet'); ctx.rerender(); } }, 'Read it on screen'))
        : h('button', { class: 'btn btn-small btn-primary', onclick: () => void generateSheet(ctx, note, 'sheet') }, 'Make the crash sheet')),

    h('section', { class: 'night-step' }, h('h4', {}, '3 · 15-minute rapid quiz'),
      h('p', { class: 'small muted' }, '10 easy-to-medium questions against the clock. When time is up, you see your results.'),
      h('button', { class: 'btn btn-small btn-primary', onclick: () => { void startQuiz(ctx, note, { count: 10, difficulty: 'easy', minutes: 15 }); setStudyTab('quiz'); ctx.rerender(); } }, 'Start the 15-minute quiz')));
}
