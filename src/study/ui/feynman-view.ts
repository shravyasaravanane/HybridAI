/**
 * Feynman mode (More tab): explain a concept in your own words; the AI lists
 * what you got right, what is missing and what is wrong, each with a quote
 * from your note, then asks one follow-up question.
 */
import { friendlyError, type RunResult } from '../../ai/engine';
import { h } from '../../ui/dom';
import { recordActivity } from '../activity';
import { feynman, type FeynmanFeedback, type FeynmanPoint } from '../tools';
import { currentSheet } from './sheet-view';
import { receipts, skeleton, sourceBadges, type StudyCtx } from './shell';

const st: { noteId?: string; concept: string; text: string; loading?: boolean; out?: FeynmanFeedback; error?: string; rounds: number } = { concept: '', text: '', rounds: 0 };

async function check(ctx: StudyCtx): Promise<void> {
  const note = ctx.note();
  if (!note || !st.concept.trim() || st.text.trim().length < 15) return ctx.toast('Name the concept and explain it in at least a sentence.');
  st.loading = true;
  st.error = undefined;
  ctx.setBusy(true);
  ctx.rerender();
  try {
    st.out = await feynman(ctx.ai, note, st.concept.trim(), st.text.trim());
    st.rounds++;
    recordActivity('feynman', note.id);
  } catch (err) {
    st.error = friendlyError(err);
  } finally {
    st.loading = false;
    ctx.setBusy(false);
    ctx.rerender();
  }
}

export function renderFeynmanSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  if (st.noteId !== note.id) Object.assign(st, { noteId: note.id, concept: '', text: '', out: undefined, error: undefined, rounds: 0 });
  const sheet = currentSheet(note);
  const suggestions = sheet ? sheet.concepts.map((c) => c.term).slice(0, 8) : [];
  const out = st.out;
  return h('div', { class: 'feynman' },
    h('p', { class: 'small muted' }, 'Teach it back: explain a concept as if to a friend. You get what you got right, what is missing and what is wrong, each with the sentence from your note, then one follow-up question.'),
    h('label', { class: 'pl-field' }, h('span', { class: 'field-label' }, 'Concept'),
      h('input', { class: 'tag-input', value: st.concept, maxlength: 80, placeholder: 'e.g. Round Robin', list: 'feynman-concepts', oninput: (e: Event) => { st.concept = (e.target as HTMLInputElement).value; } }),
      suggestions.length > 0 && h('datalist', { id: 'feynman-concepts' }, ...suggestions.map((s) => h('option', { value: s })))),
    h('textarea', { class: 'quiz-short', rows: 5, 'aria-label': 'Your explanation', placeholder: 'Explain it in your own words…', value: st.text, oninput: (e: Event) => { st.text = (e.target as HTMLTextAreaElement).value; } }),
    h('button', { class: 'btn btn-primary btn-small', disabled: st.loading, onclick: () => void check(ctx) }, st.rounds ? 'Check my new explanation' : 'Check my explanation'),
    st.loading && skeleton('Comparing your explanation with your note…'),
    st.error && h('p', { class: 'error' }, st.error),
    out && h('article', { class: 'run feynman-out' },
      h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, `Feedback · round ${st.rounds}`), sourceBadges(ctx, out.results.map((r: RunResult) => r.source))),
      group(ctx, 'What you got right', 'is-right', out.correct),
      group(ctx, 'What is missing', 'is-missing', out.missing),
      group(ctx, 'What is wrong', 'is-wrong', out.wrong),
      !out.correct.length && !out.missing.length && !out.wrong.length && h('p', { class: 'muted small' }, 'No feedback could be matched to sentences in your note. Try a more specific concept.'),
      out.dropped > 0 && h('p', { class: 'small muted' }, `${out.dropped} point${out.dropped === 1 ? ' was' : 's were'} dropped because the quote was not in your note.`),
      out.followUp && h('div', { class: 'why-panel' }, h('h4', {}, 'Follow-up question'), h('p', {}, out.followUp),
        h('button', { class: 'btn btn-small', onclick: () => { st.text = `${st.text.trim()}\n\n${out.followUp}\n`; ctx.rerender(); requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.feynman textarea')?.focus()); } }, 'Answer it in my explanation')),
      receipts(ctx, out.results)));
}

function group(ctx: StudyCtx, title: string, cls: string, pts: FeynmanPoint[]): HTMLElement | null {
  if (!pts.length) return null;
  return h('section', { class: `fey-group ${cls}` }, h('h4', {}, title, h('span', { class: 'count' }, String(pts.length))),
    h('ul', {}, ...pts.map((p) => h('li', {}, p.point, p.why ? h('span', { class: 'small muted' }, ` (${p.why})`) : null,
      h('div', { class: 'verify-src' }, h('span', { class: 'verify-label' }, 'Your note'), h('button', { class: 'verify-quote', onclick: () => ctx.jumpTo(p.quote) }, `"${p.quote}"`))))));
}
