/** Practice problems section (More tab): similar worked problems, solution revealed step by step. */
import { friendlyError, type RunResult } from '../../ai/engine';
import { h } from '../../ui/dom';
import { isQuantitative, type Problem } from '../problems';
import { receipts, skeleton, sourceBadges, type StudyCtx } from './shell';

interface State {
  noteId?: string;
  loading?: boolean;
  problems: Problem[];
  shown: number[];
  results: RunResult[];
  rejected: string[];
  error?: string;
}

const st: State = { problems: [], shown: [], results: [], rejected: [] };

async function generate(ctx: StudyCtx): Promise<void> {
  const note = ctx.note();
  if (!note) return;
  Object.assign(st, { noteId: note.id, loading: true, error: undefined, problems: [], shown: [], results: [], rejected: [] });
  ctx.setBusy(true);
  ctx.rerender();
  try {
    const run = await ctx.ai.problems(note, 3);
    Object.assign(st, { problems: run.data, shown: run.data.map(() => 0), results: run.results, rejected: run.rejected });
  } catch (err) {
    st.error = friendlyError(err);
  } finally {
    st.loading = false;
    ctx.setBusy(false);
    ctx.rerender();
  }
}

export function renderProblemsSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const mine = st.noteId === note.id;
  const quantitative = isQuantitative(note.body);
  return h('div', { class: 'problems' },
    !quantitative && h('p', { class: 'small muted' }, 'Works best on maths, science and computer-science notes with formulas or worked examples.'),
    h('div', { class: 'row gap-s wrap' },
      h('button', { class: 'btn btn-primary btn-small', disabled: st.loading, onclick: () => void generate(ctx) }, mine && st.problems.length ? 'New problems' : 'Make 3 practice problems'),
      h('span', { class: 'small muted' }, 'New numbers, same method as your note.')),
    mine && st.loading && skeleton('Writing problems…'),
    mine && st.error && h('p', { class: 'error' }, st.error),
    mine && st.problems.length > 0 && h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, 'Practice'), sourceBadges(ctx, st.results.map((r) => r.source))),
    ...(mine ? st.problems.map((p, i) => {
      const shown = st.shown[i] ?? 0;
      const all = shown > p.steps.length;
      return h('article', { class: 'problem-card' },
        h('h4', {}, `Problem ${i + 1}`),
        h('p', { class: 'problem-q' }, p.problem),
        h('p', { class: 'small muted' }, 'Method from your note: ', h('button', { class: 'verify-quote', onclick: () => ctx.jumpTo(p.basedOn) }, `"${p.basedOn}"`)),
        shown > 0 && h('ol', { class: 'problem-steps' }, ...p.steps.slice(0, shown).map((s) => h('li', {}, s))),
        all && h('p', { class: 'problem-answer' }, h('span', { class: 'sticker sticker-lime' }, 'Answer'), ' ', p.answer),
        all && p.mathIssues.length > 0 && h('p', { class: 'small flag-line' }, h('span', { class: 'flag-chip' }, 'check the maths'), ` ${p.mathIssues.join('; ')}`),
        h('div', { class: 'row gap-s wrap' },
          !all && h('button', { class: 'btn btn-small', onclick: () => { st.shown[i] = shown + 1; ctx.rerender(); } }, shown === 0 ? 'Show first step' : shown >= p.steps.length ? 'Show answer' : 'Next step'),
          !all && h('button', { class: 'btn btn-small btn-ghost', onclick: () => { st.shown[i] = p.steps.length + 1; ctx.rerender(); } }, 'Show full solution')));
    }) : []),
    mine && st.rejected.length > 0 && h('p', { class: 'small muted' }, `${st.rejected.length} problem${st.rejected.length === 1 ? ' was' : 's were'} dropped because the method was not from your note.`),
    mine && st.results.length > 0 && receipts(ctx, st.results),
    h('p', { class: 'small muted' }, 'AI-written practice: the method is checked against your note and simple arithmetic is re-checked on this device, but work through it yourself.'));
}
