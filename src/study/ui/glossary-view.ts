/** Glossary section (More tab): every term across your notes, searchable. Built locally. */
import { h } from '../../ui/dom';
import { buildGlossary, searchGlossary } from '../glossary';
import { cachedSheet, noteHash } from './sheet-view';
import type { StudyCtx } from './shell';

let query = '';

export function renderGlossarySection(ctx: StudyCtx): HTMLElement {
  const notes = ctx.notes().filter((n) => n.body.trim()).map((n) => {
    const c = cachedSheet(n.id);
    return { id: n.id, title: n.title, body: n.body, sheet: c && c.hash === noteHash(n) ? c.sheet : null };
  });
  const all = buildGlossary(notes);
  const withSheet = notes.filter((n) => n.sheet).length;
  const list = h('dl', { class: 'gl-list' });
  const count = h('p', { class: 'small muted', role: 'status', 'aria-live': 'polite' });
  const draw = () => {
    const hits = searchGlossary(all, query);
    count.textContent = `${hits.length} of ${all.length} terms from ${notes.length} notes`;
    list.replaceChildren(...hits.flatMap((e) => [
      h('dt', {}, e.term, h('span', { class: `gl-from gl-${e.from}` }, e.from === 'sheet' ? 'checked' : 'from note')),
      h('dd', {}, e.definition, h('span', { class: 'small muted' }, ` · ${e.notes.map((n) => n.title || 'Untitled').join(', ')}`)),
    ]));
  };
  const search = h('input', {
    class: 'search gl-search', type: 'search', placeholder: 'Search terms and definitions…', 'aria-label': 'Search the glossary', value: query,
    oninput: (e: Event) => { query = (e.target as HTMLInputElement).value; draw(); },
  });
  draw();
  return h('div', { class: 'glossary' },
    search, count,
    all.length ? list : h('p', { class: 'muted small' }, 'No terms yet. Lines like "Osmosis: water moves…" and study sheets add terms here.'),
    h('p', { class: 'small muted' }, `${withSheet} of ${notes.length} notes have a study sheet. Make study sheets for more checked definitions. Built on this device, nothing uploaded.`));
}
