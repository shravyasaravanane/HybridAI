/**
 * Local study tools that need no AI (pure, unit-tested):
 *  - JavaScript runner for the code tracer: runs the student's snippet in a
 *    throwaway Web Worker (no DOM, no network access granted, killed after a
 *    timeout) so the traced output can be checked against what really prints
 *  - line diff for the notes cleanup view
 *  - cloze cards and the blurting comparison
 *  - the "I have N minutes" session builder
 *  - acronym check for mnemonics
 */
import { contentWords, norm, sentences, stem } from './text';

// ---------------------------------------------------------------------------
// Code runner (JavaScript only)
// ---------------------------------------------------------------------------

/** The code that runs inside the worker (also used directly by tests). */
export const RUNNER_SOURCE = `
self.onmessage = (e) => {
  const out = [];
  const fmt = (v) => typeof v === 'string' ? v : (() => { try { return JSON.stringify(v); } catch { return String(v); } })();
  const console = { log: (...a) => out.push(a.map(fmt).join(' ')), info: (...a) => out.push(a.map(fmt).join(' ')), warn: (...a) => out.push(a.map(fmt).join(' ')), error: (...a) => out.push(a.map(fmt).join(' ')) };
  try {
    // No access to fetch / XMLHttpRequest / importScripts from the snippet.
    new Function('console', 'fetch', 'XMLHttpRequest', 'importScripts', 'WebSocket', '"use strict";\\n' + e.data)(console, undefined, undefined, undefined, undefined);
    self.postMessage({ ok: true, output: out.join('\\n') });
  } catch (err) {
    self.postMessage({ ok: false, output: out.join('\\n'), error: String(err && err.message || err) });
  }
};`;

export interface RunOutcome {
  ok: boolean;
  output: string;
  error?: string;
}

/** Runs JavaScript in a disposable worker with a time limit. */
export function runJavaScript(code: string, timeoutMs = 2000): Promise<RunOutcome> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([RUNNER_SOURCE], { type: 'text/javascript' }));
    const w = new Worker(url);
    const done = (r: RunOutcome) => { clearTimeout(t); w.terminate(); URL.revokeObjectURL(url); resolve(r); };
    const t = setTimeout(() => done({ ok: false, output: '', error: `Stopped after ${timeoutMs / 1000} s (infinite loop?)` }), timeoutMs);
    w.onmessage = (e) => done(e.data as RunOutcome);
    w.onerror = (e) => { e.preventDefault(); done({ ok: false, output: '', error: e.message }); };
    w.postMessage(code);
  });
}

export function isJavaScript(code: string, language = ''): boolean {
  if (/^(js|javascript|ts|typescript|node)/i.test(language.trim())) return !/^ts|typescript/i.test(language.trim()) || !/:\s*(number|string|boolean)\b/.test(code);
  return /console\.log\(|\b(let|const|function)\b[\s\S]*[;{]/.test(code) && !/^\s*(def |import |#include|public class)/m.test(code);
}

/** Compares predicted and real output, ignoring trailing spaces and blank lines. */
export function sameOutput(a: string, b: string): boolean {
  const clean = (s: string) => s.replace(/\r/g, '').split('\n').map((l) => l.trimEnd()).join('\n').trim();
  return clean(a) === clean(b);
}

/** Pulls the first code block out of a note (``` fenced or indented), else the selection is used as is. */
export function extractCode(text: string): string {
  const fenced = text.match(/```[a-z]*\n([\s\S]*?)```/i);
  if (fenced) return fenced[1].trimEnd();
  return text.trim();
}

// ---------------------------------------------------------------------------
// Line diff (cleanup view)
// ---------------------------------------------------------------------------

export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  text: string;
}

/** Longest-common-subsequence line diff. */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  const n = x.length;
  const m = y.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ kind: 'same', text: x[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: 'del', text: x[i++] });
    else out.push({ kind: 'add', text: y[j++] });
  }
  while (i < n) out.push({ kind: 'del', text: x[i++] });
  while (j < m) out.push({ kind: 'add', text: y[j++] });
  return out;
}

// ---------------------------------------------------------------------------
// Cloze cards and blurting
// ---------------------------------------------------------------------------

export interface Cloze {
  front: string;
  back: string;
  sentence: string;
}

/**
 * Cloze cards from note sentences: hides one key term per sentence (a given
 * key term if present, else the longest technical-looking word).
 */
export function makeCloze(text: string, keyTerms: string[] = [], max = 12): Cloze[] {
  const out: Cloze[] = [];
  const terms = [...keyTerms].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const s of sentences(text)) {
    if (s.length < 25 || s.length > 260) continue;
    let hide = terms.find((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(s));
    if (!hide) {
      const words = s.match(/[\p{L}][\p{L}\p{M}\d-]{4,}/gu) ?? [];
      const technical = words.filter((w) => /[A-Z]{2,}|\d/.test(w) || w.length >= 8).sort((a, b) => b.length - a.length);
      hide = technical[0];
    }
    if (!hide) continue;
    const re = new RegExp(`\\b${hide.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const m = s.match(re);
    if (!m) continue;
    out.push({ front: s.replace(re, '_____'), back: m[0], sentence: s });
    if (out.length >= max) break;
  }
  return out;
}

export interface BlurtResult {
  remembered: string[];
  missed: { term: string; sentence: string }[];
  percent: number;
}

/**
 * Blurting: the student writes everything they remember; we compare it with
 * the key terms of the note (stems, so "processes" matches "process").
 */
export function compareBlurt(blurt: string, terms: string[], noteText: string): BlurtResult {
  const have = new Set(contentWords(blurt).map(stem));
  const uniq = [...new Map(terms.filter(Boolean).map((t) => [norm(t), t])).values()];
  const remembered: string[] = [];
  const missed: BlurtResult['missed'] = [];
  const sents = sentences(noteText);
  for (const t of uniq) {
    const ws = contentWords(t).map(stem);
    if (ws.length && ws.every((w) => have.has(w))) remembered.push(t);
    else missed.push({ term: t, sentence: sents.find((s) => norm(s).includes(norm(t))) ?? '' });
  }
  return { remembered, missed, percent: uniq.length ? Math.round((remembered.length / uniq.length) * 100) : 0 };
}

/** Key terms of a note when no study sheet exists: frequent technical words and "X:" headings. */
export function keyTerms(text: string, max = 15): string[] {
  const counts = new Map<string, { w: string; n: number }>();
  for (const w of text.match(/\b[\p{L}][\p{L}\p{M}\d-]{3,}\b/gu) ?? []) {
    const k = w.toLowerCase();
    if (contentWords(w).length === 0) continue;
    const e = counts.get(k) ?? { w, n: 0 };
    e.n += /[A-Z]{2,}/.test(w) ? 2 : 1;
    counts.set(k, e);
  }
  const heads = [...text.matchAll(/^\s*(?:[-*•]\s*)?([\p{L}][\p{L}\p{M}\d ()-]{2,40}):/gmu)].map((m) => m[1].trim());
  const freq = [...counts.values()].filter((e) => e.n >= 2 && e.w.length >= 4).sort((a, b) => b.n - a.n).map((e) => e.w);
  return [...new Set([...heads, ...freq])].slice(0, max);
}

// ---------------------------------------------------------------------------
// "I have N minutes"
// ---------------------------------------------------------------------------

export interface SessionInput {
  minutes: number;
  dueCards: number;
  weakTopics: string[];
  hasSheet: boolean;
}

export interface SessionBlock {
  kind: 'cards' | 'weak-quiz' | 'quiz' | 'sheet' | 'blurt';
  minutes: number;
  label: string;
}

/** A focused plan that fits the time: due cards first, then weak spots, then a short quiz, then recall. */
export function buildSession(s: SessionInput): SessionBlock[] {
  let left = Math.max(5, Math.min(180, Math.round(s.minutes)));
  const out: SessionBlock[] = [];
  const add = (b: SessionBlock) => { if (left >= b.minutes && b.minutes > 0) { out.push(b); left -= b.minutes; } };
  if (s.dueCards) add({ kind: 'cards', minutes: Math.min(Math.ceil(s.dueCards / 4), Math.ceil(left * 0.4)), label: `Review ${s.dueCards} due flashcard${s.dueCards === 1 ? '' : 's'}` });
  if (s.weakTopics.length && left >= 6) add({ kind: 'weak-quiz', minutes: Math.min(10, left), label: `Quiz on your weak spots: ${s.weakTopics.slice(0, 3).join(', ')}` });
  if (!s.hasSheet && left >= 5) add({ kind: 'sheet', minutes: 5, label: 'Read a quick study sheet of this note' });
  if (left >= 6) add({ kind: 'quiz', minutes: Math.min(10, left), label: 'Short quiz on this note' });
  if (left >= 3) add({ kind: 'blurt', minutes: Math.min(5, left), label: 'Blurt: write what you remember, then compare' });
  if (left > 0 && out.length) out[out.length - 1].minutes += left;
  return out;
}

// ---------------------------------------------------------------------------
// Mnemonics
// ---------------------------------------------------------------------------

/** An acronym or first-letter sentence must spell the terms' first letters, in order. */
export function acronymMatches(terms: string[], mnemonic: string, kind: string): boolean {
  if (kind !== 'acronym' && kind !== 'sentence') return true;
  const want = terms.map((t) => t.trim()[0]?.toLowerCase()).join('');
  const got = kind === 'acronym'
    ? mnemonic.replace(/[^\p{L}]/gu, '').slice(0, want.length).toLowerCase()
    : (mnemonic.match(/[\p{L}][\p{L}'-]*/gu) ?? []).map((w) => w[0].toLowerCase()).join('').slice(0, want.length);
  return want.length > 0 && got === want;
}
