/**
 * Tier 3 logic (pure where possible, unit-tested):
 *  - peer quiz links: quiz data lives in the URL fragment (#peer=…), which is never
 *    sent to any server; scored in the browser
 *  - study pack: a file with notes and their local study data, export and import
 *  - focus: XP, daily goals and streaks (local only), Web Audio ambient sound
 *  - accessibility settings and the ADHD-friendly chunked view
 *  - exports: Markdown, Quizlet (tab-separated)
 *  - on-device speech recognition detection (processLocally only)
 */
import type { QuizQ } from './quiz';
import type { Sheet } from './sheet';
import { LIST_KEYS, SECTION_LABELS, itemText } from './sheet';
import { sentences } from './text';
import { localDay, streakDays } from '../data/streaks';

// ---------------------------------------------------------------------------
// Peer quiz link (URL fragment, no server)
// ---------------------------------------------------------------------------

export interface PeerQuiz {
  v: 1;
  title: string;
  q: { t: 'mcq' | 'tf'; q: string; o: string[]; a: number; s: string }[];
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

/** Only choice questions travel (short answers need AI marking). */
export function encodePeerQuiz(title: string, questions: QuizQ[]): string {
  const data: PeerQuiz = { v: 1, title: title.slice(0, 80), q: questions.filter((x) => x.type !== 'short').slice(0, 20).map((x) => ({ t: x.type as 'mcq' | 'tf', q: x.question, o: x.options, a: x.answer, s: x.source })) };
  return b64url(new TextEncoder().encode(JSON.stringify(data)));
}

export function decodePeerQuiz(fragment: string): PeerQuiz | null {
  try {
    const raw = fragment.replace(/^#?peer=/, '');
    const d = JSON.parse(new TextDecoder().decode(fromB64url(raw))) as PeerQuiz;
    if (d?.v !== 1 || !Array.isArray(d.q)) return null;
    const q = d.q.filter((x) => typeof x?.q === 'string' && Array.isArray(x.o) && x.o.length >= 2 && x.o.length <= 4 && Number.isInteger(x.a) && x.a >= 0 && x.a < x.o.length).slice(0, 20);
    return q.length ? { v: 1, title: String(d.title ?? 'Quiz').slice(0, 80), q } : null;
  } catch {
    return null;
  }
}

export function scorePeer(quiz: PeerQuiz, answers: number[]): { score: number; total: number } {
  return { score: quiz.q.reduce((s, x, i) => s + (answers[i] === x.a ? 1 : 0), 0), total: quiz.q.length };
}

// ---------------------------------------------------------------------------
// Study pack file
// ---------------------------------------------------------------------------

export interface StudyPack {
  format: 'tandem-study-pack';
  version: 1;
  exported: string;
  notes: { title: string; body: string }[];
  /** localStorage study entries (key without the tandem.study. prefix → value). */
  study: Record<string, unknown>;
}

export function buildPack(notes: { title: string; body: string }[], study: Record<string, unknown>, now = new Date()): StudyPack {
  return { format: 'tandem-study-pack', version: 1, exported: now.toISOString(), notes: notes.map((n) => ({ title: n.title, body: n.body })), study };
}

export function parsePack(text: string): StudyPack | { error: string } {
  try {
    const p = JSON.parse(text) as StudyPack;
    if (p?.format !== 'tandem-study-pack' || p.version !== 1) return { error: 'This is not a Tandem Notes study pack.' };
    if (!Array.isArray(p.notes) || p.notes.some((n) => typeof n?.title !== 'string' || typeof n?.body !== 'string')) return { error: 'The pack has damaged notes.' };
    if (p.notes.some((n) => n.body.length > 180_000)) return { error: 'A note in this pack is too large.' };
    const study = p.study && typeof p.study === 'object' && !Array.isArray(p.study) ? p.study : {};
    // Only known study keys are restored (never arbitrary storage).
    const allowed = /^(deck\.v1|topics\.v1|courses\.v1|planner\.v1|quizlog\..+|sheet\..+|diagram\..+)$/;
    return { ...p, study: Object.fromEntries(Object.entries(study).filter(([k]) => allowed.test(k))) };
  } catch {
    return { error: 'The file could not be read as a study pack.' };
  }
}

// ---------------------------------------------------------------------------
// Focus: XP, daily goals, streaks
// ---------------------------------------------------------------------------

export interface FocusLog {
  /** Local day → XP earned and focus minutes. */
  days: Record<string, { xp: number; minutes: number }>;
  goalMinutes: number;
}

export const XP = { focusSession: 25, quizAnswer: 2, card: 1, sheet: 5, mock: 10 } as const;

export function addXp(log: FocusLog, xp: number, minutes: number, when: Date): FocusLog {
  const d = localDay(when);
  const cur = log.days[d] ?? { xp: 0, minutes: 0 };
  return { ...log, days: { ...log.days, [d]: { xp: cur.xp + xp, minutes: cur.minutes + minutes } } };
}

export function focusSummary(log: FocusLog, today: Date): { todayXp: number; todayMinutes: number; goalMet: boolean; totalXp: number; level: number; nextLevelAt: number; goalStreak: number } {
  const d = localDay(today);
  const t = log.days[d] ?? { xp: 0, minutes: 0 };
  const totalXp = Object.values(log.days).reduce((s, x) => s + x.xp, 0);
  // Levels get slowly longer: level n needs 100 * n XP more than level n-1.
  let level = 1;
  let need = 100;
  let acc = 0;
  while (totalXp >= acc + need) { acc += need; level++; need = 100 * level; }
  const goalDays = Object.entries(log.days).filter(([, x]) => x.minutes >= log.goalMinutes).map(([k]) => k);
  return { todayXp: t.xp, todayMinutes: t.minutes, goalMet: t.minutes >= log.goalMinutes, totalXp, level, nextLevelAt: acc + need, goalStreak: streakDays(goalDays, today) };
}

/** Ambient sound made on this device with Web Audio (no audio files, nothing streamed). */
export function startAmbient(kind: 'brown' | 'rain', volume = 0.15): () => void {
  const Ctx = (window as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return () => {};
  const ctx = new Ctx();
  const len = ctx.sampleRate * 4;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02; // brown noise: integrated white noise
    data[i] = kind === 'brown' ? last * 3.5 : white * 0.4;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = kind === 'rain' ? 'highpass' : 'lowpass';
  filter.frequency.value = kind === 'rain' ? 1200 : 500;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start();
  return () => { src.stop(); void ctx.close(); };
}

// ---------------------------------------------------------------------------
// Accessibility settings
// ---------------------------------------------------------------------------

export interface A11ySettings {
  dyslexic: boolean;
  textScale: number;
  highContrast: boolean;
  chunked: boolean;
}

export const A11Y_DEFAULT: A11ySettings = { dyslexic: false, textScale: 1, highContrast: false, chunked: false };

export function applyA11y(s: A11ySettings, root: HTMLElement = document.documentElement): void {
  root.toggleAttribute('data-dyslexic', s.dyslexic);
  root.toggleAttribute('data-high-contrast', s.highContrast);
  root.style.setProperty('--text-scale', String(Math.min(1.6, Math.max(0.9, s.textScale))));
}

/** ADHD-friendly view: the note in small chunks of a few sentences. */
export function chunkNote(body: string, perChunk = 3): string[][] {
  const s = sentences(body);
  const out: string[][] = [];
  for (let i = 0; i < s.length; i += perChunk) out.push(s.slice(i, i + perChunk));
  return out;
}

/** Word boundaries for highlighting during read-aloud: start index of each word. */
export function wordStarts(text: string): number[] {
  return [...text.matchAll(/\S+/g)].map((m) => m.index ?? 0);
}

export function wordAt(text: string, charIndex: number): { start: number; end: number } {
  const starts = wordStarts(text);
  let start = 0;
  for (const s of starts) if (s <= charIndex) start = s;
  const end = text.slice(start).search(/\s|$/);
  return { start, end: start + (end < 0 ? text.length - start : end) };
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export function noteToMarkdown(note: { title: string; body: string }, sheet?: Sheet | null): string {
  const out = [`# ${note.title || 'Untitled'}`, '', note.body.trim()];
  if (sheet) {
    out.push('', '---', '', '## Study sheet');
    if (sheet.tldr) out.push('', `**TL;DR:** ${sheet.tldr}`);
    for (const k of LIST_KEYS) {
      const items = sheet[k] as unknown[];
      if (!items.length) continue;
      out.push('', `### ${SECTION_LABELS[k]}`, ...items.map((i) => `- ${itemText(k, i)}`));
    }
  }
  return `${out.join('\n')}\n`;
}

/** Quizlet import format: term TAB definition, one card per line (tabs and new lines removed from fields). */
export function quizletTsv(cards: { front: string; back: string }[]): string {
  const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ').trim();
  return `${cards.map((c) => `${clean(c.front)}\t${clean(c.back)}`).join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// On-device speech recognition (processLocally only)
// ---------------------------------------------------------------------------

export type VoiceSupport = 'ready' | 'downloadable' | 'unavailable' | 'no-api';

interface SRStatic {
  new (): unknown;
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
}

export function speechRecognitionClass(w: unknown = typeof window === 'undefined' ? undefined : window): SRStatic | undefined {
  const x = w as { SpeechRecognition?: SRStatic; webkitSpeechRecognition?: SRStatic } | undefined;
  return x?.SpeechRecognition ?? x?.webkitSpeechRecognition;
}

/**
 * Voice notes run only if the browser can recognise speech ON THIS DEVICE
 * (SpeechRecognition.available({ processLocally: true })). Older engines that
 * stream audio to a server are never used.
 */
export async function voiceSupport(lang: string, SR = speechRecognitionClass()): Promise<VoiceSupport> {
  if (!SR || typeof SR.available !== 'function') return 'no-api';
  try {
    const s = await SR.available({ langs: [lang], processLocally: true });
    return s === 'available' ? 'ready' : s === 'downloadable' || s === 'downloading' ? 'downloadable' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}
