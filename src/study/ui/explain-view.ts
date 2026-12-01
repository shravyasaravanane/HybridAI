/** "Explain this" section (More tab): explain the selected passage simply, like I'm 5, or with an analogy. */
import { friendlyError, type RunResult } from '../../ai/engine';
import { h } from '../../ui/dom';
import { receipts, segmented, skeleton, sourceBadges, type StudyCtx } from './shell';

type Kind = 'simple' | 'eli5' | 'analogy';

interface State {
  kind: Kind;
  loading?: boolean;
  passage?: string;
  out?: { explanation: string; analogy: string; unsupported: string[]; result: RunResult };
  error?: string;
}

const st: State = { kind: 'simple' };

async function run(ctx: StudyCtx, passage: string): Promise<void> {
  const note = ctx.note();
  if (!note) return;
  st.loading = true;
  st.error = undefined;
  st.out = undefined;
  st.passage = passage;
  ctx.setBusy(true);
  ctx.rerender();
  try {
    st.out = await ctx.ai.explainSelection(note, passage, st.kind);
  } catch (err) {
    st.error = friendlyError(err);
  } finally {
    st.loading = false;
    ctx.setBusy(false);
    ctx.rerender();
  }
}

export function renderExplainSection(ctx: StudyCtx): HTMLElement {
  const sel = ctx.selection().trim();
  const passage = sel || st.passage || '';
  return h('div', { class: 'explain-sel' },
    sel
      ? h('blockquote', { class: 'ex-passage' }, sel.length > 400 ? `${sel.slice(0, 400)}…` : sel)
      : h('p', { class: 'small muted' }, st.passage ? 'Showing your last explanation. Select new text in the note to explain something else.' : 'Select a sentence or paragraph in your note (at least a few words), then come back here.'),
    h('div', { class: 'study-controls' },
      segmented<Kind>('Explanation style', [['simple', 'Simple'], ['eli5', "Like I'm 5"], ['analogy', 'With an analogy']], st.kind, (k) => { st.kind = k; ctx.rerender(); }, st.loading),
      h('button', { class: 'btn btn-primary btn-small', disabled: !passage || st.loading, onclick: () => void run(ctx, passage) }, 'Explain this')),
    st.loading && skeleton('Explaining…'),
    st.error && h('p', { class: 'error' }, st.error),
    st.out && h('article', { class: 'run ex-out' },
      h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, st.kind === 'eli5' ? "Like you're 5" : st.kind === 'analogy' ? 'With an analogy' : 'Explained simply'), sourceBadges(ctx, [st.out.result.source])),
      h('p', { class: 'ex-text' }, st.out.explanation),
      st.out.analogy && h('p', { class: 'ex-analogy' }, h('span', { class: 'sticker sticker-amber' }, 'Analogy'), ' ', st.out.analogy, h('span', { class: 'small muted' }, ' (a comparison to help you remember, not a fact from your notes)')),
      st.out.unsupported.length > 0 && h('p', { class: 'small flag-line' }, h('span', { class: 'flag-chip' }, 'check this'), ` Mentions something not in your notes: ${st.out.unsupported.join(', ')}.`),
      h('div', { class: 'ex-receipt' }, receipts(ctx, [st.out.result]))));
}
