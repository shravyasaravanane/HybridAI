import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import { buildIndex, contextText, enoughEvidence, search } from '../src/study/retrieval';
import { chatWithNotes, stripCites } from '../src/study/tools';
import { BIO_CELL_CYCLE, CS_SCHEDULING, ECON_SUPPLY_DEMAND, HISTORY_TIMELINE } from '../src/study/fixtures';
import { HybridEngine } from '../src/ai/engine';
import { route } from '../src/ai/router';
import type { AppConfig } from '../src/firebase';
import { StudyAI } from '../src/study/runner';
import { CHAT_SCHEMA } from '../src/study/prompts-tier';
import { fakeStudent, noteOf, type Call } from './helpers/fakeStudent';

const notes = [
  { id: 'cs', title: CS_SCHEDULING.title, body: CS_SCHEDULING.body, private: false },
  { id: 'bio', title: BIO_CELL_CYCLE.title, body: BIO_CELL_CYCLE.body, private: false },
  { id: 'econ', title: ECON_SUPPLY_DEMAND.title, body: ECON_SUPPLY_DEMAND.body, private: false },
  { id: 'hist', title: HISTORY_TIMELINE.title, body: HISTORY_TIMELINE.body, private: true },
];

describe('local retrieval', () => {
  const index = buildIndex(notes);

  it('ranks the right sentence first across notes', () => {
    expect(search(index, 'How is starvation fixed?')[0].text).toMatch(/Aging fixes starvation/);
    expect(search(index, 'what does p53 do')[0].noteId).toBe('bio');
    expect(search(index, 'equilibrium price coffee')[0].noteId).toBe('econ');
    expect(search(index, 'Salt March')[0]).toMatchObject({ noteId: 'hist', private: true, id: 'S1' });
  });

  it('knows when the notes do not answer', () => {
    expect(enoughEvidence(search(index, 'Who painted the Mona Lisa?'), 'Who painted the Mona Lisa?')).toBe(false);
    expect(enoughEvidence(search(index, 'convoy effect'), 'convoy effect')).toBe(true);
    expect(contextText(search(index, 'convoy effect', 1))).toMatch(/^\[S1\] \(OS Lecture 7: CPU scheduling\) .*convoy effect/);
  });

  it('removes citation markers from answer text', () => {
    expect(stripCites('Aging fixes it [S1]. It raises priority S2.')).toBe('Aging fixes it. It raises priority.');
  });
});

describe('chat through the real engine and router', () => {
  const config: AppConfig = { cloudModel: 'c', onDeviceMaxChars: 6000, privacyShieldEnabled: true, shieldMaxChunks: 4, defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {} };
  // Answers with the first sentence it was given, citing S1.
  const handler = (schema: unknown, note: string) => {
    if (schema !== CHAT_SCHEMA) return { entities: [] };
    const first = note.split('\n')[0]?.replace(/^\[S1\] \([^)]*\) /, '') ?? '';
    return { answer: first, cites: ['S1'], found: true };
  };
  const make = (nano: boolean, calls: Call[], h = handler) => {
    const engine = new HybridEngine(null, () => config, fakeStudent({ nano, calls, handler: h }));
    return new StudyAI({
      run: (o) => engine.run(o),
      decide: (chars, privateNote) => route({ routing: 'auto', online: true, device: nano ? 'available' : 'unavailable', chars, maxOnDeviceChars: 6000, privateNote, privacyShieldEnabled: true, cloudEnabled: true }),
      context: (chars) => ({ deviceReady: nano, online: true, cloudEnabled: true, fitsOnDevice: chars <= 6000, privacyShieldEnabled: true }),
      budget: () => 6000,
    });
  };

  it('answers with citations that resolve to real sentences in real notes', async () => {
    const calls: Call[] = [];
    const a = await chatWithNotes(make(true, calls), 'How is starvation fixed?', notes);
    expect(a.found).toBe(true);
    expect(a.citations[0]).toMatchObject({ noteId: 'cs' });
    expect(notes.find((n) => n.id === a.citations[0].noteId)!.body).toContain(a.citations[0].text);
    expect(a.unsupported).toEqual([]);
  });

  it('says "not in your notes" without calling any model when nothing matches', async () => {
    const calls: Call[] = [];
    const a = await chatWithNotes(make(true, calls), 'Who painted the Mona Lisa?', notes);
    expect(a).toMatchObject({ found: false, reason: 'no-match' });
    expect(calls).toHaveLength(0);
  });

  it('device-only matches: answered only on-device with Gemini Nano', async () => {
    const calls: Call[] = [];
    const a = await chatWithNotes(make(true, calls), 'When did the Salt March start?', notes);
    expect(a.found).toBe(true);
    expect(a.citations[0].private).toBe(true);
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
  });

  it('device-only matches without Gemini Nano are left out, never sent to the cloud', async () => {
    const calls: Call[] = [];
    const a = await chatWithNotes(make(false, calls), 'When did the Salt March start?', notes);
    expect(a.privateLeftOut).toBeGreaterThan(0);
    for (const c of calls) expect(noteOf(c.prompt)).not.toMatch(/Salt March|Dandi/);
  });

  it('an invented fact triggers a stricter retry and is flagged if it stays', async () => {
    const calls: Call[] = [];
    const a = await chatWithNotes(make(true, calls, (schema) => (schema === CHAT_SCHEMA ? { answer: 'Aging was invented in 1971.', cites: ['S1'], found: true } : { entities: [] })), 'How is starvation fixed?', notes);
    expect(calls.filter((c) => c.schema === CHAT_SCHEMA)).toHaveLength(2);
    expect(a.unsupported).toContain('number 1971');
  });
});
