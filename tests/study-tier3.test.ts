import { describe, expect, it } from 'vitest';
import { addXp, buildPack, chunkNote, decodePeerQuiz, encodePeerQuiz, focusSummary, noteToMarkdown, parsePack, quizletTsv, scorePeer, voiceSupport, wordAt } from '../src/study/tier3';
import { emptySheet } from '../src/study/sheet';
import type { QuizQ } from '../src/study/quiz';

const q = (over: Partial<QuizQ>): QuizQ => ({ id: 'x', type: 'mcq', question: 'Qué arregla la inanición?', options: ['Aging', 'FCFS', 'SJF', 'RR'], answer: 0, modelAnswer: 'Aging', source: 'Aging fixes starvation.', topic: 'T', skill: 'recall', ...over });

describe('peer quiz link (URL fragment)', () => {
  it('round-trips questions, including non-ASCII text, and drops short answers', () => {
    const frag = encodePeerQuiz('ஒளிச்சேர்க்கை quiz', [q({}), q({ id: 'y', type: 'tf', question: 'True?', options: ['True', 'False'], answer: 1 }), q({ id: 'z', type: 'short', options: [], answer: -1 })]);
    expect(frag).toMatch(/^[A-Za-z0-9_-]+$/);
    const d = decodePeerQuiz(`#peer=${frag}`)!;
    expect(d.title).toBe('ஒளிச்சேர்க்கை quiz');
    expect(d.q.map((x) => x.t)).toEqual(['mcq', 'tf']);
    expect(scorePeer(d, [0, 0])).toEqual({ score: 1, total: 2 });
  });

  it('rejects damaged or hostile links', () => {
    expect(decodePeerQuiz('#peer=not-base64!!')).toBeNull();
    const bad = btoa(JSON.stringify({ v: 1, title: 'x', q: [{ q: 'a', o: ['a'], a: 5 }] }));
    expect(decodePeerQuiz(bad)).toBeNull();
  });
});

describe('study pack file', () => {
  it('exports notes and study data, and imports only known study keys', () => {
    const pack = buildPack([{ title: 'OS', body: 'Aging fixes starvation.' }], { 'deck.v1': [], 'sheet.n1': { x: 1 } }, new Date('2026-12-03T10:00:00Z'));
    const text = JSON.stringify({ ...pack, study: { ...pack.study, 'evil.key': 1, 'tandem.theme': 'dark' } });
    const back = parsePack(text);
    expect('error' in back).toBe(false);
    if (!('error' in back)) {
      expect(back.notes).toEqual([{ title: 'OS', body: 'Aging fixes starvation.' }]);
      expect(Object.keys(back.study).sort()).toEqual(['deck.v1', 'sheet.n1']);
    }
    expect(parsePack('{"format":"other"}')).toEqual({ error: 'This is not a Tandem Notes study pack.' });
    expect(parsePack('nope')).toEqual({ error: 'The file could not be read as a study pack.' });
  });
});

describe('focus: XP, levels, daily goal streak', () => {
  it('adds XP and minutes per local day and computes level and goal streak', () => {
    let log = { days: {}, goalMinutes: 50 };
    log = addXp(log, 25, 25, new Date(2026, 11, 2, 9));
    log = addXp(log, 25, 25, new Date(2026, 11, 2, 15));
    log = addXp(log, 130, 50, new Date(2026, 11, 3, 9));
    const f = focusSummary(log, new Date(2026, 11, 3, 18));
    expect(f).toMatchObject({ todayXp: 130, todayMinutes: 50, goalMet: true, totalXp: 180, level: 2, nextLevelAt: 300, goalStreak: 2 });
  });
});

describe('accessibility and exports', () => {
  it('finds the word being spoken and chunks the note', () => {
    expect(wordAt('Round Robin uses a quantum', 7)).toEqual({ start: 6, end: 11 });
    expect(chunkNote('One. Two. Three. Four.', 3)).toEqual([['One.', 'Two.', 'Three.'], ['Four.']]);
  });

  it('writes Markdown with the study sheet and Quizlet tab-separated cards', () => {
    const md = noteToMarkdown({ title: 'OS', body: 'Body.' }, { ...emptySheet('OS'), tldr: 'Short.', concepts: [{ term: 'Aging', explain: 'Raises priority.' }] });
    expect(md).toBe('# OS\n\nBody.\n\n---\n\n## Study sheet\n\n**TL;DR:** Short.\n\n### Key concepts\n- Aging: Raises priority.\n');
    expect(quizletTsv([{ front: 'A\tB', back: 'line\nbreak' }])).toBe('A B\tline break\n');
  });
});

describe('voice notes: on-device recognition only', () => {
  it('is ready only when the browser recognises speech on this device', async () => {
    const seen: unknown[] = [];
    const SR = Object.assign(function () {} as unknown as { new (): unknown }, { available: async (o: unknown) => { seen.push(o); return 'available'; } });
    expect(await voiceSupport('ta-IN', SR)).toBe('ready');
    expect(seen).toEqual([{ langs: ['ta-IN'], processLocally: true }]);
    const dl = Object.assign(function () {} as unknown as { new (): unknown }, { available: async () => 'downloadable' });
    expect(await voiceSupport('en-US', dl)).toBe('downloadable');
    // An engine without on-device support (no available()) is never used: it would send audio to a server.
    expect(await voiceSupport('en-US', function () {} as unknown as { new (): unknown })).toBe('no-api');
    expect(await voiceSupport('en-US', undefined)).toBe('no-api');
  });
});
