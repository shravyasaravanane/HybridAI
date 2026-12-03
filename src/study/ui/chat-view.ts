/**
 * Chat with all my notes: local retrieval, answers that cite exact sentences
 * and note names, "Not in your notes" when they do not say. Device-only notes
 * are only ever answered on this device. History stays in this browser.
 */
import { friendlyError, type RunResult } from '../../ai/engine';
import { h } from '../../ui/dom';
import { recordActivity } from '../activity';
import { loadLocal, saveLocal } from '../store';
import { chatWithNotes, type ChatAnswer } from '../tools';
import { receipts, skeleton, sourceBadges, type StudyCtx } from './shell';

interface Turn {
  q: string;
  a: Omit<ChatAnswer, 'results'>;
  at: number;
  results?: RunResult[];
  error?: string;
}

const KEY = 'chat.v1';
let turns: Turn[] = loadLocal<Turn[]>(KEY, [], Array.isArray);
let draft = '';
let busy = false;

function persist(): void {
  saveLocal(KEY, turns.slice(-40).map(({ results: _r, ...t }) => t));
}

async function ask(ctx: StudyCtx, q: string): Promise<void> {
  const question = q.trim();
  if (!question || busy) return;
  busy = true;
  draft = '';
  const turn: Turn = { q: question, a: { found: false, answer: '', citations: [], unsupported: [], privateLeftOut: 0 }, at: Date.now() };
  turns.push(turn);
  ctx.setBusy(true);
  ctx.rerender();
  try {
    const notes = ctx.notes().filter((n) => n.body.trim());
    const { results, ...a } = await chatWithNotes(ctx.ai, question, notes);
    turn.a = a;
    turn.results = results;
    recordActivity('chat');
  } catch (err) {
    turn.error = friendlyError(err);
  } finally {
    busy = false;
    ctx.setBusy(false);
    persist();
    ctx.rerender();
    requestAnimationFrame(() => document.querySelector('.chat-log')?.lastElementChild?.scrollIntoView({ block: 'nearest' }));
  }
}

export function renderChatTab(ctx: StudyCtx): HTMLElement {
  const input = h('textarea', {
    class: 'quiz-short chat-input', rows: 2, placeholder: 'Ask anything about your notes… (Enter to send)', 'aria-label': 'Question about your notes', value: draft,
    oninput: (e: Event) => { draft = (e.target as HTMLTextAreaElement).value; },
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(ctx, draft); } },
  });
  return h('div', { class: 'chat-tab' },
    h('p', { class: 'small muted' }, 'Searches all your notes on this device, then answers only from the sentences it found, with citations. Device-only notes are only ever answered on this device.'),
    turns.length
      ? h('ol', { class: 'chat-log', 'aria-live': 'polite' }, ...turns.map((t, i) => renderTurn(ctx, t, i === turns.length - 1)))
      : h('div', { class: 'output-empty' }, h('p', {}, h('strong', {}, 'Ask your notes.')), h('p', { class: 'muted small' }, 'For example: "What fixes starvation?" or "When did the Salt March start?"')),
    h('div', { class: 'chat-compose' }, input,
      h('button', { class: 'btn btn-primary', disabled: busy, onclick: () => void ask(ctx, draft) }, 'Ask')),
    turns.length > 0 && h('button', { class: 'btn btn-small btn-ghost', onclick: () => { turns = []; persist(); ctx.rerender(); } }, 'Clear chat history'));
}

function renderTurn(ctx: StudyCtx, t: Turn, last: boolean): HTMLElement {
  const a = t.a;
  let body: HTMLElement;
  if (t.error) body = h('p', { class: 'error' }, t.error);
  else if (last && busy) body = skeleton('Searching your notes and answering…');
  else if (!a.found) {
    body = h('div', {},
      h('p', { class: 'chat-none' }, h('span', { class: 'flag-chip' }, 'not in your notes'), ' ',
        a.reason === 'private-only' ? 'The only matching sentences are in device-only notes, and Gemini Nano is not available here, so they were not used.' : 'Your notes do not seem to answer that.'),
      a.privateLeftOut > 0 && a.reason !== 'private-only' ? h('p', { class: 'small muted' }, `${a.privateLeftOut} matching sentence(s) in device-only notes were left out (they never go to the cloud).`) : null);
  } else {
    body = h('div', {},
      h('p', { class: 'chat-answer' }, a.answer),
      a.unsupported.length > 0 && h('p', { class: 'small flag-line' }, h('span', { class: 'flag-chip' }, 'check this'), ` Not in the cited sentences: ${a.unsupported.join(', ')}.`),
      h('ol', { class: 'chat-cites', 'aria-label': 'Sources' }, ...a.citations.map((c) => h('li', {},
        h('button', { class: 'verify-quote', title: `Open "${c.noteTitle}" at this sentence`, onclick: () => ctx.openNote(c.noteId, c.text) }, `"${c.text}"`),
        h('span', { class: 'small muted' }, ` · ${c.noteTitle}${c.private ? ' 🔒' : ''}`)))),
      a.privateLeftOut > 0 && h('p', { class: 'small muted' }, `${a.privateLeftOut} matching sentence(s) in device-only notes were left out (they never go to the cloud).`));
  }
  return h('li', { class: 'chat-turn' },
    h('p', { class: 'chat-q' }, t.q),
    h('div', { class: 'chat-a' },
      t.results?.length ? h('div', { class: 'row gap-s' }, sourceBadges(ctx, t.results.map((r) => r.source))) : null,
      body,
      t.results?.length ? receipts(ctx, t.results) : null));
}
