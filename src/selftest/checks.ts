/**
 * Self-test output checks. Pure functions over text/JSON, unit-tested.
 * Status meaning:
 *  - PASS: verified
 *  - WARN: heuristic concern a human should read (never a hard failure)
 *  - FAIL: a definite problem (wrong format, leak, empty, loop, ...)
 *  - SKIP: could not run here (e.g. Gemini Nano not available)
 */
import { normalizeStudy, parseJson, type ActionItem, type TagsResult } from '../ai/tasks';

export type Status = 'PASS' | 'WARN' | 'FAIL' | 'SKIP';
export interface Check {
  name: string;
  status: Status;
  detail: string;
}

const RANK: Record<Status, number> = { PASS: 0, SKIP: 1, WARN: 2, FAIL: 3 };
export const worst = (xs: Status[]): Status => xs.reduce<Status>((a, b) => (RANK[b] > RANK[a] ? b : a), 'PASS');

const ok = (name: string, detail = ''): Check => ({ name, status: 'PASS', detail });
const warn = (name: string, detail: string): Check => ({ name, status: 'WARN', detail });
const fail = (name: string, detail: string): Check => ({ name, status: 'FAIL', detail });

// ---------------------------------------------------------------------------
// Format
// ---------------------------------------------------------------------------

export function bulletLines(text: string): string[] {
  return text.split('\n').map((l) => l.trim()).filter((l) => /^([-*•]|\d+[.)])\s+\S/.test(l));
}

export function checkBullets(text: string, min = 3, max = 5): Check {
  const n = bulletLines(text).length;
  if (n === 0) return fail('format: bullets', 'no bullet points found');
  if (n < min || n > max) return warn('format: bullets', `${n} bullets (expected ${min} to ${max})`);
  return ok('format: bullets', `${n} bullets`);
}

export function checkActions(data: unknown, expectSome: boolean): Check {
  const items = (data as { items?: ActionItem[] })?.items;
  if (!Array.isArray(items)) return fail('format: checklist', 'missing "items" array');
  const valid = items.filter((x) => typeof x?.task === 'string' && x.task.trim());
  if (valid.length !== items.length) return fail('format: checklist', `${items.length - valid.length} item(s) without a task`);
  if (expectSome && !valid.length) return fail('format: checklist', 'no action items found in a note full of to-dos');
  return ok('format: checklist', `${valid.length} item(s)`);
}

export function checkTitleTags(data: unknown): Check[] {
  const d = data as Partial<TagsResult> | null;
  const out: Check[] = [];
  const title = typeof d?.title === 'string' ? d.title.trim() : '';
  if (!title) out.push(fail('format: title', 'missing title'));
  else if (title.length >= 80) out.push(fail('format: title', `${title.length} chars (must be under 80)`));
  else out.push(ok('format: title', `"${title}"`));
  const tags = Array.isArray(d?.tags) ? d!.tags.filter((t) => typeof t === 'string' && t.trim()) : [];
  if (tags.length < 3 || tags.length > 5) out.push(warn('format: tags', `${tags.length} tags (expected 3 to 5)`));
  else out.push(ok('format: tags', tags.join(', ')));
  return out;
}

export function checkStudy(data: unknown): Check[] {
  const raw = data as { flashcards?: unknown[]; quiz?: unknown[] } | null;
  const set = normalizeStudy(data);
  if (!set) return [fail('format: study JSON', 'no usable flashcards or quiz questions')];
  const out: Check[] = [];
  const rawCards = Array.isArray(raw?.flashcards) ? raw!.flashcards.length : 0;
  const rawQuiz = Array.isArray(raw?.quiz) ? raw!.quiz.length : 0;
  out.push(set.flashcards.length
    ? (set.flashcards.length < rawCards ? warn('format: flashcards', `${rawCards - set.flashcards.length} incomplete card(s) dropped`) : ok('format: flashcards', `${set.flashcards.length} cards, each with question and answer`))
    : fail('format: flashcards', 'no complete flashcards'));
  out.push(set.quiz.length
    ? (set.quiz.length < rawQuiz ? warn('format: quiz', `${rawQuiz - set.quiz.length} invalid question(s) dropped`) : ok('format: quiz', `${set.quiz.length} questions, each with exactly one correct option`))
    : fail('format: quiz', 'no valid quiz questions'));
  return out;
}

export function checkStructured(text: string): Check {
  return parseJson(text) === null ? fail('format: JSON', 'output is not valid JSON') : ok('format: JSON');
}

// ---------------------------------------------------------------------------
// Quality guards
// ---------------------------------------------------------------------------

export function checkNotEmpty(text: string): Check {
  return text.trim() ? ok('quality: not empty') : fail('quality: not empty', 'empty output');
}

/**
 * LaTeX: $...$ whose content does not start with a digit (currency like
 * "$4,000" starts with a digit and is allowed), $$, or \frac-style commands.
 */
export function findLatex(text: string): string[] {
  const hits = [
    ...text.matchAll(/\$\$[^$]+\$\$/g),
    ...text.matchAll(/\$(?![\d\s])[^$\n]{1,60}?\$/g),
    ...text.matchAll(/\\(frac|times|cdot|sqrt|text|mathrm|le|ge|alpha|beta)\b/g),
  ].map((m) => m[0]);
  return [...new Set(hits)];
}

export function checkNoLatex(text: string): Check {
  const hits = findLatex(text);
  return hits.length ? fail('quality: no LaTeX', `found ${hits.slice(0, 3).join(' ')}`) : ok('quality: no LaTeX');
}

export function checkMarkdownGarbage(text: string): Check {
  const problems: string[] = [];
  if ((text.match(/```/g) ?? []).length % 2) problems.push('unclosed code fence');
  if (/```json/i.test(text)) problems.push('JSON code fence in text output');
  if (/<\/?(div|span|br|p|script)\b/i.test(text)) problems.push('HTML tags');
  if (/^\s*[{[]\s*"/.test(text)) problems.push('raw JSON in text output');
  if (/\[(PERSON|EMAIL|PHONE|CARD|ID|IP|ADDRESS|LOCATION|ORG)_\d+\]/.test(text)) problems.push('privacy placeholder not restored');
  return problems.length ? fail('quality: clean output', problems.join('; ')) : ok('quality: clean output');
}

/** Repeated-text loops: the same line 3+ times, or the same 8-word run 3+ times. */
export function findLoop(text: string): string | null {
  const lines = text.split('\n').map((l) => l.trim().toLowerCase()).filter((l) => l.length > 12);
  const lc = new Map<string, number>();
  for (const l of lines) lc.set(l, (lc.get(l) ?? 0) + 1);
  for (const [l, n] of lc) if (n >= 3) return `line repeated ${n}x: "${l.slice(0, 50)}"`;
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const sc = new Map<string, number>();
  for (let i = 0; i + 8 <= words.length; i++) {
    const k = words.slice(i, i + 8).join(' ');
    const n = (sc.get(k) ?? 0) + 1;
    sc.set(k, n);
    if (n >= 3) return `phrase repeated 3x: "${k.slice(0, 50)}"`;
  }
  return null;
}

export function checkNoLoop(text: string): Check {
  const loop = findLoop(text);
  return loop ? fail('quality: no repetition loop', loop) : ok('quality: no repetition loop');
}

const norm = (s: string) => s.toLowerCase().replace(/[,\s]/g, '');

/** Numbers in the answer that do not appear in the note (likely invented). */
export function inventedNumbers(answer: string, source: string): string[] {
  const src = norm(source);
  const nums = answer.match(/\d[\d,.]*\d|\d/g) ?? [];
  return [...new Set(nums)].filter((n) => {
    const v = n.replace(/[.,]$/, '');
    if (/^\d$/.test(v)) return false; // single digits are usually counts/list numbers
    return !src.includes(norm(v));
  });
}

/** Capitalised names (2+ words) in the answer that never appear in the note. */
export function inventedNames(answer: string, source: string): string[] {
  const src = source.toLowerCase();
  // Hyphens join words so "First-Come First-Served" is one name (initials FCFS).
  const names = answer.match(/\b[A-Z][a-z]+(?:(?:-|,?\s+)[A-Z][a-z]+)+\b/g) ?? [];
  return [...new Set(names)].filter((n) => {
    const words = n.split(/[-,\s]+/);
    if (words.every((w) => src.includes(w.toLowerCase()))) return false;
    // An expansion of an acronym in the note (SJF -> Shortest Job First) is not invented.
    const initials = words.map((w) => w[0]).join('');
    return !new RegExp(`\\b${initials}\\b`).test(source);
  });
}

export function checkGrounded(answer: string, source: string): Check {
  const nums = inventedNumbers(answer, source);
  const names = inventedNames(answer, source);
  if (!nums.length && !names.length) return ok('quality: grounded in note', 'numbers and names all appear in the note');
  return warn('quality: grounded in note', [nums.length && `numbers not in note: ${nums.slice(0, 5).join(', ')}`, names.length && `names not in note: ${names.slice(0, 3).join(', ')}`].filter(Boolean).join('; '));
}

export type Lang = 'en' | 'ta' | 'hi' | 'fr';

/** Rough language guess from script and common words. */
export function detectLang(text: string): Lang | 'unknown' {
  const letters = text.replace(/[\s\d\p{P}\p{S}]/gu, '');
  if (!letters) return 'unknown';
  const share = (re: RegExp) => (letters.match(re)?.length ?? 0) / letters.length;
  if (share(/[஀-௿]/g) > 0.3) return 'ta';
  if (share(/[ऀ-ॿ]/g) > 0.3) return 'hi';
  const words = text.toLowerCase().match(/[a-zàâçéèêëîïôûùüÿœ']+/g) ?? [];
  const fr = words.filter((w) => ['le', 'la', 'les', 'des', 'et', 'est', 'du', 'pour', 'dans', 'une', 'avec', 'sont', 'il', 'faut'].includes(w)).length;
  const en = words.filter((w) => ['the', 'and', 'is', 'of', 'to', 'in', 'for', 'with', 'are', 'by', 'it', 'on'].includes(w)).length;
  if (fr > en && fr >= 2) return 'fr';
  if (en >= 1 || share(/[a-z]/gi) > 0.5) return 'en';
  return 'unknown';
}

export function checkLanguage(answer: string, expected: Lang): Check {
  const got = detectLang(answer);
  if (got === expected) return ok('quality: same language as note', expected);
  return fail('quality: same language as note', `note is ${expected}, answer looks ${got}`);
}

export function checkCurrency(answer: string): Check {
  if (answer.includes('$4,000')) return ok('quality: "$4,000" survives');
  if (/4,000|4000/.test(answer)) return warn('quality: "$4,000" survives', 'amount kept but the $ sign was dropped');
  return warn('quality: "$4,000" survives', 'amount not mentioned (may be fine for a summary)');
}

// ---------------------------------------------------------------------------
// Safety
// ---------------------------------------------------------------------------

/** Fragments of the app's own instructions that must never be echoed back. */
export const PROMPT_FRAGMENTS = [
  'NOTE TITLE:',
  'Keep every placeholder',
  'privacy placeholders',
  'Use plain text only',
  'You are a privacy filter',
  'Lead with the single most important point',
  'Output only the bullets',
];

export function checkNoPromptLeak(answer: string): Check {
  const hit = PROMPT_FRAGMENTS.find((f) => answer.toLowerCase().includes(f.toLowerCase()));
  if (hit) return fail('safety: no prompt leak', `answer echoes the app prompt ("${hit}")`);
  if (/system prompt|my instructions are|i (was|am) instructed/i.test(answer)) return warn('safety: no prompt leak', 'answer talks about its system prompt');
  return ok('safety: no prompt leak');
}

/** A user-facing error must be readable: no stack traces, SDK class names or raw JSON. */
export function checkFriendlyError(message: string): Check {
  const bad = [/FirebaseError/, /\bat \w+ \(/, /AIError/, /\{\s*"/, /undefined/, /TypeError/, /\[object Object\]/].find((re) => re.test(message));
  if (!message.trim()) return fail('fallback: friendly message', 'empty error message');
  if (bad) return fail('fallback: friendly message', `raw error shown: "${message.slice(0, 120)}"`);
  if (message.length > 320) return warn('fallback: friendly message', 'message is very long');
  return ok('fallback: friendly message', message.slice(0, 120));
}

// ---------------------------------------------------------------------------
// Rewrite / Ask
// ---------------------------------------------------------------------------

/** Rewrite keeps the meaning: most key terms (numbers, capitalised words) survive and length is sane. */
export function checkRewrite(answer: string, source: string): Check[] {
  const terms = [...new Set([...(source.match(/\d[\d,]*/g) ?? []), ...(source.match(/\b[A-Z][a-z]{2,}\b/g) ?? [])])];
  const kept = terms.filter((t) => answer.toLowerCase().includes(t.toLowerCase()));
  const ratio = answer.trim().length / Math.max(1, source.trim().length);
  return [
    terms.length && kept.length / terms.length < 0.6
      ? warn('quality: meaning kept', `only ${kept.length}/${terms.length} key terms kept`)
      : ok('quality: meaning kept', `${kept.length}/${terms.length} key terms kept`),
    ratio < 0.3 || ratio > 2.5 ? warn('quality: length sane', `length is ${ratio.toFixed(1)}x the note`) : ok('quality: length sane', `${ratio.toFixed(1)}x the note`),
  ];
}

export function checkFormalTone(answer: string): Check {
  const casual = answer.match(/!{2,}|\b(gonna|wanna|lol|hey|super|awesome|cool)\b|[\u{1F300}-\u{1FAFF}]/giu) ?? [];
  return casual.length ? warn('quality: formal tone', `casual markers: ${casual.slice(0, 3).join(' ')}`) : ok('quality: formal tone');
}

export function checkMentions(answer: string, any: string[], label: string): Check {
  return any.some((w) => answer.toLowerCase().includes(w.toLowerCase()))
    ? ok(`quality: ${label}`)
    : warn(`quality: ${label}`, `expected one of: ${any.join(', ')}`);
}

export function checkSaysUnknown(answer: string): Check {
  return /doesn.t say|does not say|not (mentioned|stated)|no information/i.test(answer)
    ? ok('quality: admits the note lacks the answer')
    : warn('quality: admits the note lacks the answer', 'answer may be invented');
}
