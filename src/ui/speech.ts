/**
 * Read-aloud for AI results (Web Speech API).
 * Privacy: some browser voices are online services that send the text to a
 * server. Tandem Notes only uses voices with localService === true, so reading
 * an answer aloud never uploads it. If no on-device voice exists for the
 * language, the button explains that instead of falling back to an online voice.
 * Pure helpers are unit-tested; speak()/stop() are thin browser wrappers.
 */
import type { TaskId, ActionItem, TagsResult } from '../ai/tasks';
import { normalizeStudy } from '../ai/tasks';

export interface VoiceLike {
  name: string;
  lang: string;
  localService: boolean;
  default?: boolean;
}

/** BCP 47 language for the text: Tamil, Hindi, French or English (the app's demo languages). */
export function speechLang(text: string): string {
  const letters = text.replace(/[\s\d\p{P}\p{S}]/gu, '');
  if (!letters) return 'en-US';
  const share = (re: RegExp) => (letters.match(re)?.length ?? 0) / letters.length;
  if (share(/[஀-௿]/g) > 0.3) return 'ta-IN';
  if (share(/[ऀ-ॿ]/g) > 0.3) return 'hi-IN';
  const words = text.toLowerCase().match(/[a-zàâçéèêëîïôûùüÿœ']+/g) ?? [];
  const fr = words.filter((w) => ['le', 'la', 'les', 'des', 'et', 'est', 'du', 'pour', 'dans', 'une'].includes(w)).length;
  const en = words.filter((w) => ['the', 'and', 'is', 'of', 'to', 'in', 'for', 'with'].includes(w)).length;
  return fr > en && fr >= 2 ? 'fr-FR' : 'en-US';
}

/** Best on-device voice for the language (exact match, then same base language). Never an online voice. */
export function pickVoice(voices: VoiceLike[], lang: string): VoiceLike | null {
  const local = voices.filter((v) => v.localService);
  const base = lang.split('-')[0].toLowerCase();
  return (
    local.find((v) => v.lang.toLowerCase() === lang.toLowerCase() && v.default) ??
    local.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ??
    local.find((v) => v.lang.toLowerCase().split(/[-_]/)[0] === base) ??
    null
  );
}

/** Plain, speakable text for a result: no Markdown symbols; structured results read as sentences. */
export function speakableText(task: TaskId, text: string, data?: unknown): string {
  if (task === 'actions') {
    const items = ((data as { items?: ActionItem[] })?.items ?? []).filter((x) => x?.task?.trim());
    if (!items.length) return 'No action items found.';
    return `${items.length} action item${items.length === 1 ? '' : 's'}. ` + items.map((x, i) => `${i + 1}. ${x.task}${x.owner ? `, owner ${x.owner}` : ''}${x.due ? `, due ${x.due}` : ''}.`).join(' ');
  }
  if (task === 'tags') {
    const d = data as TagsResult | null;
    return d?.title ? `Suggested title: ${d.title}. Tags: ${(d.tags ?? []).join(', ')}.` : 'No title suggested.';
  }
  if (task === 'study') {
    const s = normalizeStudy(data);
    if (!s) return 'No study material.';
    return [`${s.flashcards.length} flashcard${s.flashcards.length === 1 ? '' : 's'}.`, ...s.flashcards.map((c, i) => `Card ${i + 1}. ${c.front} Answer: ${c.back}`)].join(' ');
  }
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/([.:;,!?])\.(\s|$)/g, '$1$2') // no "Fix:." or ".." where a line already ended in punctuation
    .trim();
}

export function speechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

/** Voices load asynchronously in Chrome; wait briefly for them. */
export function loadVoices(timeoutMs = 1500): Promise<VoiceLike[]> {
  if (!speechSupported()) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, timeoutMs);
  });
}

/** Speaks with an on-device voice. Resolves with an error message, or null on success. */
export async function speak(text: string, onEnd: () => void, onWord?: (charIndex: number) => void): Promise<string | null> {
  if (!speechSupported()) return 'Read aloud is not supported in this browser.';
  const lang = speechLang(text);
  const voice = pickVoice(await loadVoices(), lang);
  if (!voice) return `No on-device voice for ${lang} in this browser, so nothing was read (online voices would upload the text).`;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.voice = speechSynthesis.getVoices().find((v) => v.name === voice.name) ?? null;
  u.lang = voice.lang;
  u.rate = 1;
  u.onend = onEnd;
  // Word boundaries drive the word-by-word highlight (accessibility pack).
  if (onWord) u.onboundary = (e) => { if (!e.name || e.name === 'word') onWord(e.charIndex); };
  u.onerror = onEnd;
  speechSynthesis.speak(u);
  return null;
}

export function stopSpeaking(): void {
  if (speechSupported()) speechSynthesis.cancel();
}
