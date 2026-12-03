/**
 * Flashcards tab: cards come from the note's fact-checked study sheet (so no
 * extra AI call and nothing unverified), reviewed with spaced repetition.
 * Keys: Space/Enter flips, 1-4 grade. Export to Anki CSV.
 */
import { h } from '../../ui/dom';
import { recordActivity } from '../activity';
import type { Sheet } from '../sheet';
import { addCards, ankiCsv, day, dueCards, newCard, review, type Card, type Grade } from '../srs';
import { loadLocal, saveLocal } from '../store';
import { download } from './diagram-svg';
import { currentSheet, generateSheet } from './sheet-view';
import type { StudyCtx } from './shell';

const DECK_KEY = 'deck.v1';

export function loadDeck(): Card[] {
  return loadLocal<Card[]>(DECK_KEY, [], Array.isArray);
}

function saveDeck(deck: Card[]): void {
  saveLocal(DECK_KEY, deck);
}

/** Card pairs from a study sheet: concepts, definitions, formulas, processes, comparisons. */
export function cardsFromSheet(sheet: Sheet): { front: string; back: string }[] {
  return [
    ...sheet.concepts.map((c) => ({ front: c.term, back: c.explain })),
    ...sheet.definitions.map((d) => ({ front: `Define: ${d.term}`, back: d.meaning })),
    ...sheet.formulas.filter((f) => f.meaning).map((f) => ({ front: f.formula, back: f.meaning })),
    ...sheet.processes.map((p) => ({ front: `Steps: ${p.name}`, back: p.steps.map((s, i) => `${i + 1}. ${s}`).join(' ') })),
    ...sheet.comparisons.map((c) => ({ front: c.items, back: c.difference })),
  ];
}

interface ReviewState {
  queue: string[];
  flipped: boolean;
  done: number;
}

let reviewing: ReviewState | null = null;
let keysBound = false;
let ctxRef: StudyCtx | null = null;

export function dueCount(noteId?: string): number {
  return dueCards(loadDeck(), day(new Date()), noteId).length;
}

function grade(g: Grade): void {
  if (!reviewing || !reviewing.flipped) return;
  const deck = loadDeck();
  const id = reviewing.queue[0];
  const today = day(new Date());
  const next = deck.map((c) => (c.id === id ? review(c, g, today) : c));
  saveDeck(next);
  recordActivity('cards', deck.find((c) => c.id === id)?.noteId);
  reviewing.queue.shift();
  // "Again" cards come back at the end of this session.
  if (g === 'again') reviewing.queue.push(id);
  reviewing.flipped = false;
  reviewing.done++;
  ctxRef?.rerender();
}

function bindKeys(): void {
  if (keysBound) return;
  keysBound = true;
  document.addEventListener('keydown', (e) => {
    if (!reviewing || !document.querySelector('.fc-review')) return;
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || e.ctrlKey || e.metaKey) return;
    if ((e.key === ' ' || e.key === 'Enter') && !reviewing.flipped) {
      e.preventDefault();
      reviewing.flipped = true;
      ctxRef?.rerender();
    } else if (reviewing.flipped && /^[1-4]$/.test(e.key)) {
      e.preventDefault();
      grade((['again', 'hard', 'good', 'easy'] as Grade[])[Number(e.key) - 1]);
    }
  });
}

async function addFromNote(ctx: StudyCtx): Promise<void> {
  const note = ctx.note()!;
  let sheet = currentSheet(note);
  if (!sheet) {
    ctx.toast('Making a study sheet first (cards come from its checked facts)…');
    await generateSheet(ctx, note, 'sheet');
    sheet = currentSheet(note);
  }
  if (!sheet) return;
  const today = day(new Date());
  const pairs = cardsFromSheet(sheet);
  if (!pairs.length) return ctx.toast('The study sheet has no concepts or definitions to turn into cards.');
  const { deck, added } = addCards(loadDeck(), pairs.map((p) => newCard(note.id, note.title, p.front, p.back, today)));
  saveDeck(deck);
  ctx.toast(added ? `Added ${added} card${added === 1 ? '' : 's'}. They are due today.` : 'These cards are already in your deck.');
  ctx.rerender();
}

export function renderCardsTab(ctx: StudyCtx): HTMLElement {
  ctxRef = ctx;
  bindKeys();
  const note = ctx.note()!;
  const deck = loadDeck();
  const today = day(new Date());
  const mine = deck.filter((c) => c.noteId === note.id);
  const dueHere = dueCards(deck, today, note.id);
  const dueAll = dueCards(deck, today);

  if (reviewing && reviewing.queue.length) {
    const card = deck.find((c) => c.id === reviewing!.queue[0]);
    if (card) return renderReview(ctx, card, reviewing);
  }
  if (reviewing && !reviewing.queue.length) {
    const n = reviewing.done;
    reviewing = null;
    ctx.toast(`Review done: ${n} card${n === 1 ? '' : 's'}. Nice work.`);
  }

  const start = (cards: Card[]) => { reviewing = { queue: cards.map((c) => c.id), flipped: false, done: 0 }; ctx.rerender(); };
  return h('div', { class: 'cards-tab' },
    h('div', { class: 'fc-stats' },
      h('div', { class: 'fc-stat' }, h('span', { class: 'fc-num' }, String(dueHere.length)), h('span', { class: 'small' }, 'due today (this note)')),
      h('div', { class: 'fc-stat' }, h('span', { class: 'fc-num' }, String(dueAll.length)), h('span', { class: 'small' }, 'due today (all notes)')),
      h('div', { class: 'fc-stat' }, h('span', { class: 'fc-num' }, String(mine.length)), h('span', { class: 'small' }, 'cards from this note'))),
    h('div', { class: 'row gap-s wrap' },
      h('button', { class: 'btn btn-primary btn-small', disabled: !dueHere.length, onclick: () => start(dueHere) }, `Review this note (${dueHere.length})`),
      h('button', { class: 'btn btn-small', disabled: !dueAll.length, onclick: () => start(dueAll) }, `Review all due (${dueAll.length})`),
      h('button', { class: 'btn btn-small', onclick: () => void addFromNote(ctx) }, mine.length ? 'Add new cards from study sheet' : 'Make cards from study sheet')),
    h('p', { class: 'small muted' }, 'Spaced repetition: cards you know come back after 1, 2, 4, 8 and 16 days; cards you miss come back today. Stored in this browser only.'),
    mine.length > 0 && h('details', { class: 'fc-list' },
      h('summary', {}, `Cards from this note (${mine.length})`),
      h('ul', {}, ...mine.map((c) => h('li', {},
        h('span', {}, h('strong', {}, c.front), ` ${c.back}`),
        h('span', { class: 'small muted' }, ` · box ${c.box} · next ${c.due === today ? 'today' : c.due}`),
        h('button', { class: 'btn btn-small btn-ghost', 'aria-label': `Delete card ${c.front}`, onclick: () => { saveDeck(loadDeck().filter((x) => x.id !== c.id)); ctx.rerender(); } }, 'Delete'))))),
    h('div', { class: 'row gap-s wrap' },
      h('button', { class: 'btn btn-small btn-ghost', disabled: !mine.length, onclick: () => download(`${slug(note.title)}-anki.csv`, ankiCsv(mine), 'text/csv') }, 'Export this note to Anki (CSV)'),
      h('button', { class: 'btn btn-small btn-ghost', disabled: !deck.length, onclick: () => download('tandem-notes-anki.csv', ankiCsv(deck), 'text/csv') }, 'Export all cards (CSV)')),
  );
}

function renderReview(ctx: StudyCtx, card: Card, r: ReviewState): HTMLElement {
  const btn = (g: Grade, key: number, label: string, hint: string) =>
    h('button', { class: `btn btn-small fc-grade fc-${g}`, onclick: () => grade(g) }, h('kbd', {}, String(key)), label, h('span', { class: 'small muted' }, hint));
  return h('div', { class: 'fc-review' },
    h('p', { class: 'small muted' }, `${r.queue.length} left · ${card.noteTitle} · box ${card.box}`),
    h('button', {
      class: `fc-card ${r.flipped ? 'is-flipped' : ''}`, 'aria-live': 'polite', 'data-autofocus': '',
      onclick: () => { r.flipped = !r.flipped; ctx.rerender(); },
    },
    h('span', { class: 'flashcard-kicker' }, r.flipped ? 'Answer' : 'Question'),
    h('span', { class: 'fc-text' }, r.flipped ? card.back : card.front),
    !r.flipped && h('span', { class: 'small muted' }, 'Space or click to flip')),
    r.flipped && h('div', { class: 'fc-grades' }, btn('again', 1, 'Again', 'today'), btn('hard', 2, 'Hard', '1 day'), btn('good', 3, 'Good', 'later'), btn('easy', 4, 'Easy', 'much later')),
    h('button', { class: 'btn btn-small btn-ghost', onclick: () => { reviewing = null; ctx.rerender(); } }, 'Stop reviewing'));
}

const slug = (t: string) => t.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'note';
