/**
 * Tier 2 views (More tab): code tracer, worked solutions with a hint ladder,
 * viva, cloze + blurting, notes cleanup (diff + Undo), mnemonics, image to
 * notes. Every AI result shows its path badge and privacy receipt.
 */
import { friendlyError, type RunResult } from '../../ai/engine';
import { h } from '../../ui/dom';
import { recordActivity } from '../activity';
import { compareBlurt, diffLines, extractCode, keyTerms, makeCloze } from '../local-tools';
import { addCards, day, newCard } from '../srs';
import { cleanupNote, imageToNotes, mnemonics, solveWithHints, traceCode, vivaRound, vivaSummary, type Cleanup, type MemoryAids, type Solution, type TraceRun, type VivaTurn } from '../tools2';
import { loadDeck } from './cards-view';
import { saveLocal } from '../store';
import { currentSheet } from './sheet-view';
import { receipts, skeleton, sourceBadges, segmented, type StudyCtx } from './shell';

/** Runs one async AI action with busy/error state and a rerender. */
async function act<T>(ctx: StudyCtx, st: { loading?: boolean; error?: string }, fn: () => Promise<T>): Promise<T | undefined> {
  st.loading = true;
  st.error = undefined;
  ctx.setBusy(true);
  ctx.rerender();
  try {
    return await fn();
  } catch (err) {
    st.error = friendlyError(err);
    return undefined;
  } finally {
    st.loading = false;
    ctx.setBusy(false);
    ctx.rerender();
  }
}

const path = (ctx: StudyCtx, results: RunResult[]) => h('div', { class: 'row gap-s' }, sourceBadges(ctx, results.map((r) => r.source)));
const errorLine = (e?: string) => e && h('p', { class: 'error' }, e);

// ---------------------------------------------------------------------------
// Code tracer
// ---------------------------------------------------------------------------

const code: { loading?: boolean; error?: string; src: string; run?: TraceRun; guess: string; revealed: boolean } = { src: '', guess: '', revealed: false };

export function renderCodeSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  if (!code.src) code.src = extractCode(ctx.selection() || (note.body.includes('```') ? note.body : ''));
  const r = code.run;
  return h('div', { class: 'tool' },
    h('p', { class: 'small muted' }, 'Paste or select a short program. You get a line-by-line explanation and a table of variable values. Predict the output first: the answer stays hidden until you check. JavaScript is also run on this device to verify the trace.'),
    h('textarea', { class: 'quiz-short code-input', rows: 8, spellcheck: 'false', 'aria-label': 'Code to trace', value: code.src, placeholder: 'let total = 0;\nfor (let i = 1; i <= 3; i++) total += i;\nconsole.log(total);', oninput: (e: Event) => { code.src = (e.target as HTMLTextAreaElement).value; } }),
    h('button', { class: 'btn btn-primary btn-small', disabled: code.loading, onclick: () => { if (!code.src.trim()) return ctx.toast('Paste or select some code first.'); void act(ctx, code, async () => { code.revealed = false; code.guess = ''; code.run = await traceCode(ctx.ai, note, code.src.trim()); recordActivity('other', note.id); }); } }, 'Trace it'),
    code.loading && skeleton('Tracing line by line…'),
    errorLine(code.error),
    r && h('article', { class: 'run tool-out' },
      h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, `Trace · ${r.trace.language}`), path(ctx, r.results)),
      h('ol', { class: 'trace-lines' }, ...code.src.trim().split('\n').map((line, i) => {
        const ex = r.trace.lines.find((l) => l.line === i + 1);
        return h('li', {}, h('code', {}, line || ' '), ex && h('span', { class: 'small muted' }, ` ${ex.explain}`));
      })),
      r.trace.steps.length > 0 && h('div', { class: 'table-wrap' }, h('table', { class: 'log trace-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Step'), h('th', {}, 'Line'), ...varNames(r).map((n) => h('th', {}, h('code', {}, n))))),
        h('tbody', {}, ...r.trace.steps.map((st, i) => h('tr', {}, h('td', {}, String(i + 1)), h('td', {}, String(st.line)),
          ...varNames(r).map((n) => h('td', {}, h('code', {}, st.vars.find((v) => v.name === n)?.value ?? '')))))))),
      h('div', { class: 'predict' },
        h('label', { class: 'demo-label' }, 'Predict the output'),
        h('textarea', { class: 'quiz-short code-input', rows: 2, value: code.guess, oninput: (e: Event) => { code.guess = (e.target as HTMLTextAreaElement).value; } }),
        !code.revealed
          ? h('button', { class: 'btn btn-small', onclick: () => { code.revealed = true; ctx.rerender(); } }, 'Check my prediction')
          : h('div', { class: 'why-panel' },
            h('p', {}, h('strong', {}, 'Output: '), h('code', { class: 'code-out' }, r.trace.output || '(prints nothing)')),
            code.guess.trim() && h('p', {}, code.guess.trim() === r.trace.output.trim() ? '✓ Your prediction matches.' : '✗ Not quite: compare line by line above.'),
            r.real && h('p', { class: `small ${r.matches ? 'ok-line' : 'flag-line'}` },
              r.matches ? '✓ Verified: running it on this device prints the same.' : `⚠ Running it on this device printed: ${r.real.ok ? r.real.output || '(nothing)' : `an error (${r.real.error})`}. Trust the real output.`),
            !r.real && h('p', { class: 'small muted' }, 'Not run here (only JavaScript can be run safely in the browser). Check by running it yourself.'))),
      receipts(ctx, r.results)));
}

const varNames = (r: TraceRun) => [...new Set(r.trace.steps.flatMap((s) => s.vars.map((v) => v.name)))].slice(0, 8);

// ---------------------------------------------------------------------------
// Worked solutions: hint → partial → full
// ---------------------------------------------------------------------------

const solve: { loading?: boolean; error?: string; problem: string; sol?: Solution; rung: number } = { problem: '', rung: 0 };

export function renderSolveSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  if (!solve.problem && ctx.selection()) solve.problem = ctx.selection();
  const s = solve.sol;
    return h('div', { class: 'tool' },
    h('p', { class: 'small muted' }, 'Stuck on a problem? Climb the hint ladder: three hints, then the first steps, then the full worked solution. Uses only the methods in your note; maths is written as plain text.'),
    h('textarea', { class: 'quiz-short', rows: 3, 'aria-label': 'Problem', value: solve.problem, placeholder: 'e.g. Find f\'(x) for f(x) = x^2 at x = 5', oninput: (e: Event) => { solve.problem = (e.target as HTMLTextAreaElement).value; } }),
    h('button', { class: 'btn btn-primary btn-small', disabled: solve.loading, onclick: () => { if (!solve.problem.trim()) return ctx.toast('Type or select a problem first.'); void act(ctx, solve, async () => { solve.rung = 0; solve.sol = await solveWithHints(ctx.ai, note, solve.problem.trim()); }); } }, 'Prepare the hint ladder'),
    solve.loading && skeleton('Working it out…'),
    errorLine(solve.error),
    s && h('article', { class: 'run tool-out' },
      h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, 'Hint ladder'), path(ctx, s.results), h('span', { class: 'small muted' }, `Solved ${s.results[s.results.length - 1].source === 'on_device' ? 'on this device' : 'in the cloud'}`)),
      h('ol', { class: 'ladder' },
        ...s.hints.slice(0, Math.min(3, solve.rung)).map((x, i) => h('li', {}, h('strong', {}, `Hint ${i + 1}: `), x)),
        solve.rung >= 4 && h('li', {}, h('strong', {}, 'First steps: '), h('ol', { class: 'problem-steps' }, ...s.partial.map((x) => h('li', {}, x)))),
        solve.rung >= 5 && h('li', {}, h('strong', {}, 'Full solution: '), h('ol', { class: 'problem-steps' }, ...s.steps.map((x) => h('li', {}, x))), h('p', { class: 'problem-answer' }, h('span', { class: 'sticker sticker-lime' }, 'Answer'), ' ', s.answer))),
      solve.rung < 5 && h('button', { class: 'btn btn-small', onclick: () => { solve.rung = nextRung(solve.rung, s.hints.length); ctx.rerender(); } }, `Show ${rungLabel(nextRung(solve.rung, s.hints.length))}`),
      solve.rung >= 5 && s.mathIssues.length > 0 && h('p', { class: 'small flag-line' }, h('span', { class: 'flag-chip' }, 'check the maths'), ` ${s.mathIssues.join('; ')}`),
      s.methodQuote && h('p', { class: 'small muted' }, 'Method from your note: ', h('button', { class: 'verify-quote', onclick: () => ctx.jumpTo(s.methodQuote) }, `"${s.methodQuote}"`)),
      receipts(ctx, s.results)));
}

/** Ladder: hints 1..n (n <= 3), then 4 = first steps, then 5 = full solution. */
export function nextRung(rung: number, hints: number): number {
  return rung < Math.min(3, hints) ? rung + 1 : rung < 4 ? 4 : 5;
}
const rungLabel = (r: number) => (r <= 3 ? `hint ${r}` : r === 4 ? 'the first steps' : 'the full solution');

// ---------------------------------------------------------------------------
// Viva: 5 rounds
// ---------------------------------------------------------------------------

const viva: { loading?: boolean; error?: string; noteId?: string; turns: VivaTurn[]; draft: string; results: RunResult[]; done: boolean } = { turns: [], draft: '', results: [], done: false };
const ROUNDS = 5;

async function vivaNext(ctx: StudyCtx): Promise<void> {
  const note = ctx.note()!;
  const last = viva.turns[viva.turns.length - 1];
  if (last && !last.answer) last.answer = viva.draft.trim();
  viva.draft = '';
  await act(ctx, viva, async () => {
    const r = await vivaRound(ctx.ai, note, viva.turns.length + 1, last);
    viva.results.push(r.result);
    if (last) { last.feedback = r.feedback; last.score = r.score; }
    if (viva.turns.length >= ROUNDS) viva.done = true;
    else viva.turns.push(r.next);
    recordActivity('other', note.id);
  });
}

export function renderVivaSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  if (viva.noteId !== note.id) Object.assign(viva, { noteId: note.id, turns: [], draft: '', results: [], done: false, error: undefined });
  const cur = viva.turns[viva.turns.length - 1];
  const sum = viva.done ? vivaSummary(viva.turns) : null;
  return h('div', { class: 'tool' },
    h('p', { class: 'small muted' }, `An oral-exam drill: ${ROUNDS} rounds. Each round you answer in your own words, get feedback, and the next question is a little harder.`),
    !viva.turns.length && h('button', { class: 'btn btn-primary btn-small', disabled: viva.loading, onclick: () => void vivaNext(ctx) }, 'Start the viva'),
    viva.turns.length > 0 && h('ol', { class: 'viva-log' }, ...viva.turns.map((t, i) => h('li', { class: 'viva-turn' },
      h('p', { class: 'chat-q' }, `Q${i + 1}. ${t.question}`),
      t.answer && h('p', { class: 'viva-a' }, t.answer),
      t.feedback !== undefined && h('p', { class: 'small' }, h('strong', {}, `${Math.round((t.score ?? 0) * 100)}% · `), t.feedback || 'No feedback.',
        ' ', h('button', { class: 'verify-quote small', onclick: () => ctx.jumpTo(t.source) }, `"${t.source}"`))))),
    cur && !viva.done && !cur.answer && h('div', { class: 'chat-compose' },
      h('textarea', { class: 'quiz-short', rows: 3, 'aria-label': 'Your answer', value: viva.draft, oninput: (e: Event) => { viva.draft = (e.target as HTMLTextAreaElement).value; } }),
      h('button', { class: 'btn btn-primary', disabled: viva.loading, onclick: () => { if (viva.draft.trim()) void vivaNext(ctx); } }, viva.turns.length >= ROUNDS ? 'Finish' : 'Answer')),
    viva.loading && skeleton('The examiner is thinking…'),
    errorLine(viva.error),
    sum && h('div', { class: 'why-panel' }, h('h4', {}, 'Viva summary'),
      h('p', {}, h('strong', {}, `Average ${sum.average}%`), ` over ${ROUNDS} rounds.`),
      sum.weakest && h('p', { class: 'small' }, h('strong', {}, 'Revisit: '), sum.weakest.question),
      h('button', { class: 'btn btn-small', onclick: () => { Object.assign(viva, { turns: [], results: [], done: false }); ctx.rerender(); } }, 'New viva')),
    viva.results.length > 0 && h('div', {}, path(ctx, viva.results), receipts(ctx, viva.results)));
}

// ---------------------------------------------------------------------------
// Cloze cards and blurting (no AI)
// ---------------------------------------------------------------------------

const recall: { mode: 'cloze' | 'blurt'; blurt: string; checked: boolean } = { mode: 'blurt', blurt: '', checked: false };

export function renderRecallSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const sheet = currentSheet(note);
  const terms = sheet ? [...sheet.concepts.map((c) => c.term), ...sheet.definitions.map((d) => d.term)] : keyTerms(note.body);
  const head = segmented<'blurt' | 'cloze'>('Recall mode', [['blurt', 'Blurting'], ['cloze', 'Cloze cards']], recall.mode, (m) => { recall.mode = m; ctx.rerender(); });
  if (recall.mode === 'cloze') {
    const cards = makeCloze(note.body, terms);
    return h('div', { class: 'tool' }, head,
      h('p', { class: 'small muted' }, 'Fill-in-the-blank cards made from your own sentences (on this device, no AI).'),
      cards.length ? h('ol', { class: 'cloze-list' }, ...cards.map((c) => h('li', {}, c.front, h('details', {}, h('summary', {}, 'Show'), h('strong', {}, c.back))))) : h('p', { class: 'muted small' }, 'Not enough full sentences in this note.'),
      cards.length > 0 && h('button', { class: 'btn btn-small btn-primary', onclick: () => {
        const today = day(new Date());
        const { deck, added } = addCards(loadDeck(), cards.map((c) => newCard(note.id, note.title, c.front, c.back, today)));
        saveLocal('deck.v1', deck);
        ctx.toast(added ? `Added ${added} cloze card${added === 1 ? '' : 's'} to Flashcards.` : 'These cloze cards are already in your deck.');
      } }, `Add ${cards.length} to Flashcards`));
  }
  const res = recall.checked ? compareBlurt(recall.blurt, terms, note.body) : null;
  return h('div', { class: 'tool' }, head,
    h('p', { class: 'small muted' }, 'Close your notes in your head: write everything you remember about this topic, then compare. Checked on this device against the note\'s key terms.'),
    h('textarea', { class: 'quiz-short', rows: 7, 'aria-label': 'Everything you remember', value: recall.blurt, placeholder: 'Write everything you remember…', oninput: (e: Event) => { recall.blurt = (e.target as HTMLTextAreaElement).value; recall.checked = false; } }),
    h('button', { class: 'btn btn-primary btn-small', onclick: () => { if (recall.blurt.trim().length < 10) return ctx.toast('Write a little more first.'); recall.checked = true; recordActivity('other', note.id); ctx.rerender(); } }, 'Compare with my note'),
    res && h('div', { class: 'why-panel' },
      h('h4', {}, `You recalled ${res.percent}% of the key terms`),
      h('p', { class: 'small' }, h('strong', {}, 'Remembered: '), res.remembered.join(', ') || 'none yet'),
      res.missed.length > 0 && h('div', {}, h('strong', { class: 'small' }, 'Missed:'), h('ul', { class: 'small' }, ...res.missed.map((m) => h('li', {}, m.term, m.sentence && h('button', { class: 'verify-quote', onclick: () => ctx.jumpTo(m.sentence) }, ` "${m.sentence}"`)))))));
}

// ---------------------------------------------------------------------------
// Messy notes cleanup: tidy or Cornell, diff view, apply, Undo
// ---------------------------------------------------------------------------

const clean: { loading?: boolean; error?: string; kind: 'tidy' | 'cornell'; out?: Cleanup; undo?: { noteId: string; body: string } } = { kind: 'tidy' };

export function renderCleanupSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const out = clean.out;
  return h('div', { class: 'tool' },
    segmented<'tidy' | 'cornell'>('Cleanup style', [['tidy', 'Tidy'], ['cornell', 'Cornell format']], clean.kind, (k) => { clean.kind = k; ctx.rerender(); }),
    h('p', { class: 'small muted' }, 'Adds headings and bullets, expands abbreviations, or rewrites into Cornell format (cues, notes, summary). Every fact is kept: added or lost facts are flagged. You see a diff before anything changes, and can undo.'),
    h('button', { class: 'btn btn-primary btn-small', disabled: clean.loading, onclick: () => void act(ctx, clean, async () => { clean.out = await cleanupNote(ctx.ai, note, clean.kind); }) }, 'Clean up this note'),
    clean.undo && clean.undo.noteId === note.id && h('button', { class: 'btn btn-small', onclick: () => { ctx.setNoteBody(clean.undo!.body); clean.undo = undefined; ctx.toast('Restored the original note.'); ctx.rerender(); } }, 'Undo cleanup'),
    clean.loading && skeleton('Tidying…'),
    errorLine(clean.error),
    out && h('article', { class: 'run tool-out' },
      h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, 'Proposed cleanup'), path(ctx, out.results)),
      (out.added.length > 0 || out.lost.length > 0) && h('p', { class: 'small flag-line' }, h('span', { class: 'flag-chip' }, 'check this'),
        out.added.length ? ` Not in your note: ${out.added.join(', ')}.` : '', out.lost.length ? ` Missing from the cleanup: ${out.lost.join(', ')}.` : ''),
      out.expansions.length > 0 && h('p', { class: 'small' }, h('strong', {}, 'Expanded: '), out.expansions.map((e) => `${e.short} → ${e.long}`).join('; ')),
      h('pre', { class: 'diff', 'aria-label': 'Changes: removed lines start with minus, added lines with plus' },
        ...diffLines(note.body, out.text).map((d) => h('span', { class: `diff-${d.kind}` }, `${d.kind === 'add' ? '+ ' : d.kind === 'del' ? '- ' : '  '}${d.text}\n`))),
      h('div', { class: 'row gap-s' },
        h('button', { class: 'btn btn-primary btn-small', onclick: () => { clean.undo = { noteId: note.id, body: note.body }; ctx.setNoteBody(out.text); clean.out = undefined; ctx.toast('Note updated. Undo is available.'); ctx.rerender(); } }, 'Apply to my note'),
        h('button', { class: 'btn btn-small btn-ghost', onclick: () => { clean.out = undefined; ctx.rerender(); } }, 'Discard')),
      receipts(ctx, out.results)));
}

// ---------------------------------------------------------------------------
// Mnemonics and analogies
// ---------------------------------------------------------------------------

const mem: { loading?: boolean; error?: string; terms: string; out?: MemoryAids } = { terms: '' };

export function renderMemorySection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  if (!mem.terms) mem.terms = ctx.selection().slice(0, 120) || keyTerms(note.body, 4).join(', ');
  const o = mem.out;
  return h('div', { class: 'tool' },
    h('p', { class: 'small muted' }, 'Memory aids for terms you keep forgetting: acronyms, silly sentences, rhymes and everyday analogies. They are memory tricks, not facts; acronyms are checked to really spell your terms.'),
    h('input', { class: 'tag-input wide', value: mem.terms, 'aria-label': 'Terms, separated by commas', oninput: (e: Event) => { mem.terms = (e.target as HTMLInputElement).value; } }),
    h('button', { class: 'btn btn-primary btn-small', disabled: mem.loading, onclick: () => { if (!mem.terms.trim()) return ctx.toast('Type some terms first.'); void act(ctx, mem, async () => { mem.out = await mnemonics(ctx.ai, note, mem.terms.split(/\s*,\s*/).filter(Boolean).slice(0, 8)); }); } }, 'Make memory aids'),
    mem.loading && skeleton('Thinking up memory aids…'),
    errorLine(mem.error),
    o && h('article', { class: 'run tool-out' },
      h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, 'Memory aids'), path(ctx, [o.result])),
      h('ul', { class: 'memo-list' }, ...o.mnemonics.map((m) => h('li', {}, h('span', { class: 'sticker sticker-lime' }, m.kind || 'aid'), ' ', h('strong', {}, m.mnemonic), h('span', { class: 'small muted' }, ` · ${m.terms.join(', ')}`),
        !m.valid && h('span', { class: 'flag-chip' }, ' letters do not match')))),
      o.analogies.length > 0 && h('ul', { class: 'memo-list' }, ...o.analogies.map((a) => h('li', {}, h('strong', {}, `${a.term}: `), a.analogy))),
      receipts(ctx, [o.result])));
}

// ---------------------------------------------------------------------------
// Image to notes (Gemini Nano on this device only)
// ---------------------------------------------------------------------------

const img: { loading?: boolean; error?: string; preview?: string; out?: { title: string; text: string; unclear: string[]; latencyMs: number }; deviceOnly: boolean } = { deviceOnly: true };

export function renderImageSection(ctx: StudyCtx): HTMLElement {
  const ready = ctx.deviceReady();
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg', hidden: true, onchange: async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!f) return;
    const dataUrl = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
    img.preview = dataUrl;
    await act(ctx, img, async () => { img.out = await imageToNotes(ctx.ai, { mimeType: f.type, data: dataUrl.split(',')[1] }); });
  } }) as HTMLInputElement;
  return h('div', { class: 'tool' },
    h('p', { class: 'small muted' }, 'Photograph a whiteboard, slide or page and turn it into editable notes. Images cannot be redacted, so they are read only by Gemini Nano on this device and never sent anywhere.'),
    !ready && h('div', { class: 'study-offline' },
      h('strong', {}, 'Not available on this device. '),
      'Image to notes needs Gemini Nano with image input: desktop Chrome 139 or newer (Windows 10/11, macOS 13+, Linux or Chromebook Plus), the model downloaded, and image input enabled (Chrome flag "prompt-api-for-gemini-nano-multimodal-input"). JPEG and PNG only. It is never sent to the cloud instead.'),
    h('button', { class: 'btn btn-primary btn-small', disabled: !ready || img.loading, onclick: () => input.click() }, 'Choose a photo (JPEG or PNG)'), input,
    img.preview && h('img', { class: 'img-preview', src: img.preview, alt: 'The photo being read' }),
    img.loading && skeleton('Reading the photo on this device…'),
    errorLine(img.error),
    img.out && h('article', { class: 'run tool-out' },
      h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, 'Read from the photo'), ctx.badge('on_device'), h('span', { class: 'latency' }, `${img.out.latencyMs} ms`)),
      h('input', { class: 'tag-input wide', value: img.out.title, 'aria-label': 'Title', oninput: (e: Event) => { img.out!.title = (e.target as HTMLInputElement).value; } }),
      h('textarea', { class: 'quiz-short', rows: 10, 'aria-label': 'Text read from the photo (editable)', value: img.out.text, oninput: (e: Event) => { img.out!.text = (e.target as HTMLTextAreaElement).value; } }),
      img.out.unclear.length > 0 && h('p', { class: 'small flag-line' }, h('span', { class: 'flag-chip' }, 'unclear'), ` Could not read: ${img.out.unclear.join(', ')}`),
      h('label', { class: 'verify-toggle' }, h('input', { type: 'checkbox', checked: img.deviceOnly, onchange: (e: Event) => { img.deviceOnly = (e.target as HTMLInputElement).checked; } }), h('span', {}, 'Save as a device-only note')),
      h('button', { class: 'btn btn-primary btn-small', onclick: () => void ctx.createNote(img.out!.title, img.out!.text, img.deviceOnly).then(() => { ctx.toast('Saved as a new note.'); img.out = undefined; img.preview = undefined; ctx.rerender(); }) }, 'Save as a note'),
      h('p', { class: 'receipt-mini small' }, 'Privacy receipt: read by Gemini Nano on this device. Nothing was uploaded.')));
}
