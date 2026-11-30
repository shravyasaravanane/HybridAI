import { describe, expect, it } from 'vitest';
import { pickVoice, speakableText, speechLang, type VoiceLike } from '../src/ui/speech';

const voices: VoiceLike[] = [
  { name: 'Google US English', lang: 'en-US', localService: false },
  { name: 'Microsoft Zira', lang: 'en-US', localService: true },
  { name: 'Microsoft David', lang: 'en-US', localService: true, default: true },
  { name: 'Google français', lang: 'fr-FR', localService: false },
  { name: 'Microsoft Hortense', lang: 'fr-CA', localService: true },
  { name: 'Google हिन्दी', lang: 'hi-IN', localService: false },
];

describe('read aloud', () => {
  it('only ever picks an on-device voice', () => {
    expect(pickVoice(voices, 'en-US')?.name).toBe('Microsoft David'); // local default preferred
    expect(pickVoice(voices, 'fr-FR')?.name).toBe('Microsoft Hortense'); // same base language
    expect(pickVoice(voices, 'hi-IN')).toBeNull(); // only an online voice exists: refuse
    expect(pickVoice([], 'en-US')).toBeNull();
  });

  it('detects the answer language', () => {
    expect(speechLang('Plants use light and water')).toBe('en-US');
    expect(speechLang('Les plantes utilisent la lumière et il faut finir le chapitre')).toBe('fr-FR');
    expect(speechLang('தாவரங்கள் சூரிய ஒளியைப் பயன்படுத்துகின்றன')).toBe('ta-IN');
    expect(speechLang('पौधे सूर्य के प्रकाश से भोजन बनाते हैं')).toBe('hi-IN');
  });

  it('turns Markdown into speakable sentences', () => {
    expect(speakableText('summarize', '- **FCFS** is simple\n- SJF is optimal\n1. Aging fixes `starvation`')).toBe('FCFS is simple. SJF is optimal. Aging fixes starvation');
    expect(speakableText('summarize', 'Fix:\n```js\nx()\n```\nDone')).toBe('Fix: Done');
  });

  it('reads structured results as sentences', () => {
    expect(speakableText('actions', '', { items: [{ task: 'Send proposal', due: 'Friday' }, { task: 'Book demo', owner: 'Daniel' }] }))
      .toBe('2 action items. 1. Send proposal, due Friday. 2. Book demo, owner Daniel.');
    expect(speakableText('tags', '', { title: 'CPU scheduling', tags: ['os', 'exam'] })).toBe('Suggested title: CPU scheduling. Tags: os, exam.');
    expect(speakableText('study', '', { flashcards: [{ front: 'What is SJF?', back: 'Shortest Job First.' }], quiz: [] })).toBe('1 flashcard. Card 1. What is SJF? Answer: Shortest Job First.');
    expect(speakableText('actions', '', { items: [] })).toBe('No action items found.');
  });
});
