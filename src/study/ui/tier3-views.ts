/**
 * Tier 3 views (More tab): voice notes (on-device recognition only), essay
 * coach + outline + rubric + reference formatter (coaching only), sharing
 * (study pack file, peer quiz link), accessibility pack, exports, and the
 * focus additions (ambient sound, XP, daily goal) shown with the Pomodoro.
 */
import { friendlyError } from '../../ai/engine';
import { h } from '../../ui/dom';
import { speak, stopSpeaking, speechSupported } from '../../ui/speech';
import { loadFocus, FOCUS_KEY } from '../activity';
import { ankiCsv } from '../srs';
import { loadLocal, saveLocal, studyKeys, STUDY_PREFIX } from '../store';
import { A11Y_DEFAULT, applyA11y, buildPack, chunkNote, decodePeerQuiz, encodePeerQuiz, scorePeer, focusSummary, noteToMarkdown, parsePack, quizletTsv, speechRecognitionClass, startAmbient, voiceSupport, wordAt, type A11ySettings, type VoiceSupport } from '../tier3';
import { essayCoach, formatReference, type EssayFeedback, type RefInput } from '../tools2';
import { INTEGRITY_RULE } from '../prompts-tier2';
import { cardsFromSheet, loadDeck } from './cards-view';
import { download } from './diagram-svg';
import { quizQuestions } from './quiz-view';
import { currentSheet } from './sheet-view';
import { receipts, segmented, skeleton, sourceBadges, type StudyCtx } from './shell';

// ---------------------------------------------------------------------------
// Voice notes: on-device speech recognition only
// ---------------------------------------------------------------------------

const voice: { lang: string; support?: VoiceSupport; listening: boolean; text: string; rec?: { stop: () => void }; error?: string } = { lang: 'en-US', listening: false, text: '' };

export function renderVoiceSection(ctx: StudyCtx): HTMLElement {
  if (!voice.support) void voiceSupport(voice.lang).then((s) => { voice.support = s; ctx.rerender(); });
  const s = voice.support;
  const why: Record<VoiceSupport, string> = {
    ready: 'Ready: speech is recognised on this device. Audio never leaves it.',
    downloadable: 'This browser can recognise speech on this device after a one-time language download.',
    unavailable: 'On-device speech recognition is not available for this language here. Voice input stays off, because the alternative sends your audio to a server.',
    'no-api': 'This browser has no on-device speech recognition (SpeechRecognition with processLocally). Voice input stays off, because older speech engines send your audio to a server. Typing works as usual.',
  };
  const start = () => {
    const SR = speechRecognitionClass();
    if (!SR) return;
    const rec = new SR() as { lang: string; continuous: boolean; interimResults: boolean; processLocally: boolean; start: () => void; stop: () => void; onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void; onerror: (e: { error: string }) => void; onend: () => void };
    rec.lang = voice.lang;
    rec.continuous = true;
    rec.interimResults = false;
    rec.processLocally = true; // never stream audio to a server
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) voice.text += `${e.results[i][0].transcript.trim()}\n`;
      ctx.rerender();
    };
    rec.onerror = (e) => { voice.error = e.error === 'language-not-supported' ? 'This language pack is not on this device yet.' : `Recognition stopped (${e.error}).`; voice.listening = false; ctx.rerender(); };
    rec.onend = () => { voice.listening = false; ctx.rerender(); };
    rec.start();
    voice.rec = rec;
    voice.listening = true;
    voice.error = undefined;
    ctx.rerender();
  };
  return h('div', { class: 'tool' },
    h('p', { class: 'small muted' }, 'Speak your lecture notes; the transcript is made on this device and you can edit it before saving. Audio cannot be redacted, so it is never sent anywhere.'),
    h('label', { class: 'pl-field' }, h('span', { class: 'field-label' }, 'Language'),
      h('select', { class: 'select', onchange: (e: Event) => { voice.lang = (e.target as HTMLSelectElement).value; voice.support = undefined; ctx.rerender(); } },
        ...[['en-US', 'English'], ['en-GB', 'English (UK)'], ['en-IN', 'English (India)'], ['hi-IN', 'Hindi'], ['ta-IN', 'Tamil'], ['fr-FR', 'French']].map(([v, l]) => h('option', { value: v, selected: v === voice.lang }, l)))),
    h('p', { class: s === 'ready' ? 'small ok-line' : 'study-offline' }, s ? why[s] : 'Checking on-device speech recognition…'),
    s === 'downloadable' && h('button', { class: 'btn btn-small', onclick: async () => {
      const SR = speechRecognitionClass();
      try { await SR?.install?.({ langs: [voice.lang], processLocally: true }); } catch { /* install needs a click; errors shown below */ }
      voice.support = await voiceSupport(voice.lang);
      ctx.rerender();
    } }, 'Download the language for on-device use'),
    h('div', { class: 'row gap-s' },
      h('button', { class: `btn btn-primary btn-small ${voice.listening ? 'is-speaking' : ''}`, disabled: s !== 'ready', onclick: () => (voice.listening ? voice.rec?.stop() : start()) }, voice.listening ? '⏹ Stop' : '🎙 Start dictating')),
    voice.error && h('p', { class: 'error' }, voice.error),
    h('textarea', { class: 'quiz-short', rows: 8, 'aria-label': 'Transcript (editable)', value: voice.text, placeholder: 'Your transcript appears here…', oninput: (e: Event) => { voice.text = (e.target as HTMLTextAreaElement).value; } }),
    h('button', { class: 'btn btn-small', onclick: () => { if (!voice.text.trim()) return ctx.toast('Nothing to save yet.'); void ctx.createNote(`Voice notes ${new Date().toLocaleDateString()}`, voice.text.trim(), true).then(() => { voice.text = ''; ctx.toast('Saved as a device-only note.'); ctx.rerender(); }); } }, 'Save as a device-only note'));
}

// ---------------------------------------------------------------------------
// Essay coach (coaching only), outline, rubric, references
// ---------------------------------------------------------------------------

const essay: { loading?: boolean; error?: string; brief: string; out?: EssayFeedback; ref: RefInput; style: 'apa' | 'harvard' | 'mla' } = { brief: '', ref: { authors: '', year: '', title: '', source: '', url: '' }, style: 'apa' };

export function renderEssaySection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const o = essay.out;
  const run = async () => {
    essay.loading = true; essay.error = undefined; ctx.setBusy(true); ctx.rerender();
    try { essay.out = await essayCoach(ctx.ai, note, essay.brief.trim()); } catch (err) { essay.error = friendlyError(err); }
    essay.loading = false; ctx.setBusy(false); ctx.rerender();
  };
  const refField = (k: keyof RefInput, label: string, ph: string) => h('label', { class: 'pl-field' }, h('span', { class: 'field-label' }, label),
    h('input', { class: 'tag-input wide', value: essay.ref[k] ?? '', placeholder: ph, oninput: (e: Event) => { essay.ref[k] = (e.target as HTMLInputElement).value; } }));
  return h('div', { class: 'tool' },
    h('p', { class: 'integrity' }, h('span', { class: 'sticker sticker-amber' }, 'Coaching only'), ' This coach gives feedback and questions on YOUR draft. It never writes or rewrites your assignment for you.'),
    h('p', { class: 'small muted' }, 'The open note is treated as your draft. Add the assignment prompt and rubric (optional) for a rubric check.'),
    h('textarea', { class: 'quiz-short', rows: 3, 'aria-label': 'Assignment prompt and rubric', value: essay.brief, placeholder: 'Assignment prompt and rubric criteria (optional)…', oninput: (e: Event) => { essay.brief = (e.target as HTMLTextAreaElement).value; } }),
    h('button', { class: 'btn btn-primary btn-small', disabled: essay.loading, onclick: () => void run() }, 'Get feedback on my draft'),
    essay.loading && skeleton('Reading your draft…'),
    essay.error && h('p', { class: 'error' }, essay.error),
    o && h('article', { class: 'run tool-out' },
      h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, 'Feedback'), sourceBadges(ctx, o.results.map((r) => r.source))),
      o.strengths.length > 0 && h('section', { class: 'fey-group is-right' }, h('h4', {}, 'What works'), h('ul', {}, ...o.strengths.map((s) => h('li', {}, s)))),
      o.improvements.length > 0 && h('section', { class: 'fey-group is-missing' }, h('h4', {}, 'To improve'), h('ul', {}, ...o.improvements.map((i) => h('li', {}, h('strong', {}, i.issue), i.quote && h('em', { class: 'small' }, ` "${i.quote}"`), h('div', { class: 'small' }, i.suggestion))))),
      o.rubric.length > 0 && h('section', {}, h('h4', {}, 'Rubric check'), h('ul', { class: 'small' }, ...o.rubric.map((r) => h('li', {}, h('span', { class: `rubric-${r.met}` }, r.met || '?'), ` ${r.criterion}: ${r.comment}`)))),
      o.outline.length > 0 && h('section', {}, h('h4', {}, 'Your outline (your points, in order)'), h('ol', { class: 'small' }, ...o.outline.map((x) => h('li', {}, x)))),
      o.questions.length > 0 && h('section', {}, h('h4', {}, 'Questions to push your thinking'), h('ul', { class: 'small' }, ...o.questions.map((x) => h('li', {}, x)))),
      o.dropped > 0 && h('p', { class: 'small muted' }, `${o.dropped} suggestion${o.dropped === 1 ? ' was' : 's were'} removed because ${o.dropped === 1 ? 'it' : 'they'} rewrote your text instead of coaching.`),
      receipts(ctx, o.results)),
    h('details', { class: 'ref-box' }, h('summary', {}, 'Reference formatter'),
      h('p', { class: 'small flag-line' }, h('span', { class: 'flag-chip' }, 'unverified'), ' Formats only the details you type. Nothing is looked up: check every detail against the source.'),
      refField('authors', 'Authors', 'Last, First; Last, First'), refField('year', 'Year', '2018'), refField('title', 'Title', 'Operating System Concepts'), refField('source', 'Publisher / journal', 'Wiley'), refField('url', 'URL', 'optional'),
      segmented<'apa' | 'harvard' | 'mla'>('Style', [['apa', 'APA'], ['harvard', 'Harvard'], ['mla', 'MLA']], essay.style, (st) => { essay.style = st; ctx.rerender(); }),
      h('pre', { class: 'diff' }, formatReference(essay.ref, essay.style)),
      h('button', { class: 'btn btn-small btn-ghost', onclick: () => { void navigator.clipboard?.writeText(formatReference(essay.ref, essay.style)); ctx.toast('Reference copied (unverified).'); } }, 'Copy')),
    h('p', { class: 'small muted' }, INTEGRITY_RULE.replace('You are a writing COACH. ', 'Rule the AI follows: ')));
}

// ---------------------------------------------------------------------------
// Share: study pack file and peer quiz link
// ---------------------------------------------------------------------------

export function renderShareSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const qs = quizQuestions(note.id).filter((q) => q.type !== 'short');
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!f) return;
    const p = parsePack(await f.text());
    if ('error' in p) return ctx.toast(p.error);
    for (const n of p.notes) await ctx.createNote(n.title, n.body, true);
    for (const [k, v] of Object.entries(p.study)) if (!loadLocal(k, null)) saveLocal(k, v);
    ctx.toast(`Imported ${p.notes.length} note${p.notes.length === 1 ? '' : 's'} (as device-only) and their study data.`);
    ctx.rerender();
  } }) as HTMLInputElement;
  return h('div', { class: 'tool' },
    h('section', { class: 'night-step' }, h('h4', {}, 'Study pack file'),
      h('p', { class: 'small muted' }, 'Save this note with its study sheet, diagrams, flashcards and quiz history as one file, to move it to another browser or keep a backup. Nothing is uploaded: you choose where the file goes.'),
      h('div', { class: 'row gap-s wrap' },
        h('button', { class: 'btn btn-small btn-primary', onclick: () => {
          const keys = studyKeys().filter((k) => k.includes(note.id) || ['deck.v1', 'topics.v1'].includes(k));
          const study = Object.fromEntries(keys.map((k) => [k, loadLocal(k, null)]));
          download(`${note.title.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').slice(0, 40) || 'study'}.tandem.json`, JSON.stringify(buildPack([note], study), null, 1), 'application/json');
        } }, 'Export study pack'),
        h('button', { class: 'btn btn-small', onclick: () => fileInput.click() }, 'Import study pack'), fileInput)),
    h('section', { class: 'night-step' }, h('h4', {}, 'Peer quiz link'),
      h('p', { class: 'small muted' }, 'Share your quiz with a friend as a link. The questions live in the part of the link after "#", which browsers never send to any server; your friend answers and is scored in their browser.'),
      note.private
        ? h('p', { class: 'study-offline' }, 'This is a device-only note, so its quiz cannot be shared.')
        : qs.length
          ? h('button', { class: 'btn btn-small btn-primary', onclick: () => {
            const url = `${location.origin}/app/#peer=${encodePeerQuiz(note.title, qs)}`;
            void navigator.clipboard?.writeText(url).then(() => ctx.toast(`Link copied: ${qs.length} questions. It contains the questions and their source quotes.`), () => ctx.toast(url));
          } }, `Copy a link to my quiz (${qs.length} questions)`)
          : h('p', { class: 'small muted' }, 'Take a quiz on this note first (Quiz tab); its multiple-choice and true/false questions can then be shared.')));
}

// ---------------------------------------------------------------------------
// Accessibility pack
// ---------------------------------------------------------------------------

const A11Y_KEY = 'a11y.v1';
export const loadA11y = (): A11ySettings => ({ ...A11Y_DEFAULT, ...loadLocal<Partial<A11ySettings>>(A11Y_KEY, {}, (v) => Boolean(v && typeof v === 'object')) });
const reading: { on: boolean; chunk: number } = { on: false, chunk: 0 };

export function renderA11ySection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const s = loadA11y();
  const set = (patch: Partial<A11ySettings>) => { const n = { ...s, ...patch }; saveLocal(A11Y_KEY, n); applyA11y(n); ctx.rerender(); };
  const toggle = (k: 'dyslexic' | 'highContrast' | 'chunked', label: string) => h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: s[k], onchange: (e: Event) => set({ [k]: (e.target as HTMLInputElement).checked }) }), h('span', { class: 'switch-ui', 'aria-hidden': 'true' }), h('span', {}, label));
  const text = note.body;
  const box = h('p', { class: 'read-box', 'aria-live': 'off' }, text.slice(0, 4000));
  const readAloud = async () => {
    if (reading.on) { stopSpeaking(); reading.on = false; ctx.rerender(); return; }
    reading.on = true;
    const plain = text.slice(0, 4000);
    const u = window.speechSynthesis ? new SpeechSynthesisUtterance(plain) : null;
    if (!u) return ctx.toast('Read aloud is not supported in this browser.');
    // Highlight each word as it is spoken (on-device voices only; see ui/speech.ts).
    const err = await speak(plain, () => { reading.on = false; box.textContent = plain; ctx.rerender(); }, (charIndex) => {
      const w = wordAt(plain, charIndex);
      box.replaceChildren(plain.slice(0, w.start), h('mark', { class: 'read-word' }, plain.slice(w.start, w.end)), plain.slice(w.end));
    });
    if (err) { reading.on = false; ctx.toast(err); }
    ctx.rerender();
  };
  const chunks = s.chunked ? chunkNote(text) : [];
  return h('div', { class: 'tool' },
    h('div', { class: 'demo-switches' }, toggle('dyslexic', 'Dyslexia-friendly font'), toggle('highContrast', 'High contrast'), toggle('chunked', 'Chunked reading view')),
    h('label', { class: 'pl-field' }, h('span', { class: 'field-label' }, 'Text size'),
      h('input', { type: 'range', min: 0.9, max: 1.6, step: 0.1, value: s.textScale, 'aria-label': 'Text size', onchange: (e: Event) => set({ textScale: Number((e.target as HTMLInputElement).value) }) }),
      h('span', { class: 'small' }, `${Math.round(s.textScale * 100)}%`)),
    h('div', { class: 'row gap-s' },
      h('button', { class: `btn btn-small ${reading.on ? 'is-speaking' : ''}`, disabled: !speechSupported(), onclick: () => void readAloud() }, reading.on ? '⏹ Stop reading' : '🔈 Read this note aloud (word by word)'),
      h('span', { class: 'small muted' }, 'On-device voices only.')),
    s.chunked && chunks.length > 0
      ? h('div', { class: 'chunk-view' },
        h('p', { class: 'small muted' }, `Part ${Math.min(reading.chunk + 1, chunks.length)} of ${chunks.length}`),
        h('div', { class: 'chunk' }, ...chunks[Math.min(reading.chunk, chunks.length - 1)].map((x) => h('p', {}, x))),
        h('div', { class: 'row gap-s' },
          h('button', { class: 'btn btn-small', disabled: reading.chunk === 0, onclick: () => { reading.chunk--; ctx.rerender(); } }, '← Previous'),
          h('button', { class: 'btn btn-small btn-primary', disabled: reading.chunk >= chunks.length - 1, onclick: () => { reading.chunk++; ctx.rerender(); } }, 'Next →')))
      : box,
    h('p', { class: 'small muted' }, 'Settings are saved in this browser and apply to the whole app.'));
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export function renderExportSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const sheet = currentSheet(note);
  const mine = loadDeck().filter((c) => c.noteId === note.id);
  const cards = mine.length ? mine.map((c) => ({ front: c.front, back: c.back })) : sheet ? cardsFromSheet(sheet) : [];
  const base = note.title.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').slice(0, 40) || 'note';
  const btn = (label: string, fn: () => void, disabled = false) => h('button', { class: 'btn btn-small', disabled, onclick: fn }, label);
  return h('div', { class: 'tool' },
    h('p', { class: 'small muted' }, 'Everything is generated on this device and saved where you choose.'),
    h('div', { class: 'export-grid' },
      btn('Markdown (.md)', () => download(`${base}.md`, noteToMarkdown(note, sheet), 'text/markdown')),
      btn('PDF (print)', () => window.print()),
      btn(`Anki CSV (${cards.length})`, () => download(`${base}-anki.csv`, ankiCsv(cards.map((c) => ({ id: '', noteId: note.id, noteTitle: note.title, front: c.front, back: c.back, box: 1, due: '', reviews: 0, lapses: 0, created: '' }))), 'text/csv'), !cards.length),
      btn(`Quizlet (${cards.length})`, () => download(`${base}-quizlet.txt`, quizletTsv(cards), 'text/plain'), !cards.length),
      btn('Calendar (.ics)', () => { ctx.toast('Make your plan in the Planner tab, then download the .ics there.'); })),
    !cards.length && h('p', { class: 'small muted' }, 'Make a study sheet or flashcards first for the card exports.'),
    h('p', { class: 'small muted' }, 'Quizlet: choose "Import", paste the file, set "Between term and definition" to Tab.'));
}

// ---------------------------------------------------------------------------
// Focus additions (shown inside the Pomodoro section)
// ---------------------------------------------------------------------------

let stopAmbient: (() => void) | null = null;
let ambientKind: 'off' | 'brown' | 'rain' = 'off';

export function renderFocusExtras(ctx: StudyCtx): HTMLElement {
  const log = loadFocus();
  const f = focusSummary(log, new Date());
  const pct = Math.min(100, Math.round((f.todayMinutes / log.goalMinutes) * 100));
  return h('section', { class: 'focus-extras' },
    h('div', { class: 'home-grid' },
      h('div', { class: 'home-card' }, h('h4', {}, 'Level'), h('p', { class: 'home-big' }, String(f.level)), h('p', { class: 'small muted' }, `${f.totalXp} XP · next level at ${f.nextLevelAt}`)),
      h('div', { class: 'home-card' }, h('h4', {}, 'Daily goal'),
        h('span', { class: 'topic-bar' }, h('span', { style: { width: `${pct}%` } })),
        h('p', { class: 'small' }, `${f.todayMinutes} of `, h('input', { class: 'tag-input mins', type: 'number', min: 10, max: 300, step: 5, value: log.goalMinutes, 'aria-label': 'Daily focus goal in minutes',
          onchange: (e: Event) => { saveLocal(FOCUS_KEY, { ...log, goalMinutes: Math.max(10, Math.min(300, Number((e.target as HTMLInputElement).value) || 50)) }); ctx.rerender(); } }), ' minutes', f.goalMet ? ' ✓' : '')),
      h('div', { class: 'home-card' }, h('h4', {}, 'Goal streak'), h('p', { class: 'home-big' }, String(f.goalStreak)), h('p', { class: 'small muted' }, `day${f.goalStreak === 1 ? '' : 's'} in a row · ${f.todayXp} XP today`))),
    h('div', { class: 'study-controls' }, h('span', { class: 'field-label' }, 'Ambient sound'),
      segmented<'off' | 'brown' | 'rain'>('Ambient sound', [['off', 'Off'], ['brown', 'Brown noise'], ['rain', 'Rain']], ambientKind, (k) => {
        stopAmbient?.(); stopAmbient = null; ambientKind = k;
        if (k !== 'off') stopAmbient = startAmbient(k);
        ctx.rerender();
      })),
    h('p', { class: 'small muted' }, 'Sound is generated in your browser (no audio files, nothing streamed). XP comes from quizzes, flashcards, study sheets, mock exams and focus sessions. All stored in this browser only.'));
}

/** Clears local study data if the student asks (used by Reset demo too). */
export function clearStudyData(): void {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(STUDY_PREFIX)) localStorage.removeItem(k); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Peer quiz: opened from a link (#peer=…), scored in this browser
// ---------------------------------------------------------------------------

export function openPeerQuiz(fragment: string, toast: (m: string) => void): boolean {
  const quiz = decodePeerQuiz(fragment);
  if (!quiz) { toast('That quiz link is damaged or not a Tandem Notes quiz.'); return false; }
  const answers: number[] = [];
  let checked = false;
  const body = h('div', { class: 'imp-body' });
  const draw = () => {
    const r = scorePeer(quiz, answers);
    body.replaceChildren(
      ...quiz.q.map((q, qi) => h('fieldset', { class: 'quiz-q' }, h('legend', {}, `${qi + 1}. ${q.q}`),
        h('div', { class: 'quiz-options' }, ...q.o.map((o, oi) => h('button', {
          class: `quiz-option ${answers[qi] === oi ? 'is-picked' : ''} ${checked ? (oi === q.a ? 'is-correct' : answers[qi] === oi ? 'is-wrong' : '') : ''}`, disabled: checked,
          onclick: () => { answers[qi] = oi; draw(); },
        }, h('kbd', {}, String.fromCharCode(65 + oi)), h('span', {}, o)))),
        checked && q.s && h('p', { class: 'small muted' }, `From the note: "${q.s}"`))),
      checked
        ? h('p', { class: 'quiz-score-big' }, h('span', { class: 'quiz-score-num' }, `${r.score}/${r.total}`))
        : h('button', { class: 'btn btn-primary', onclick: () => { checked = true; draw(); } }, 'Check my answers'));
  };
  const close = () => { backdrop.remove(); history.replaceState(null, '', location.pathname + location.search); };
  const dialog = h('div', { class: 'st imp', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'peer-title' },
    h('div', { class: 'st-head' }, h('div', {}, h('h2', { id: 'peer-title' }, `Quiz: ${quiz.title}`),
      h('p', { class: 'muted small' }, 'Shared by a friend. Answered and scored in your browser; nothing is sent anywhere.')),
      h('button', { class: 'btn btn-ghost', 'aria-label': 'Close quiz', onclick: close }, '✕')),
    body);
  const backdrop = h('div', { class: 'st-backdrop' }, dialog);
  backdrop.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.body.append(backdrop);
  draw();
  return true;
}
