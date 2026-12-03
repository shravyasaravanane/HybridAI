import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import { feynman, likelyQuestions, normalizeFeynman } from '../src/study/tools';
import { indexSource } from '../src/study/faithful';
import { CS_SCHEDULING } from '../src/study/fixtures';
import { HybridEngine } from '../src/ai/engine';
import { route } from '../src/ai/router';
import type { AppConfig } from '../src/firebase';
import { StudyAI } from '../src/study/runner';
import { FEYNMAN_SCHEMA, LIKELY_SCHEMA } from '../src/study/prompts-tier';
import { buildPrompt } from '../src/ai/tasks';
import { fakeStudent, type Call } from './helpers/fakeStudent';

const cs = indexSource(`${CS_SCHEDULING.title}\n${CS_SCHEDULING.body}`);
const GOOD = {
  correct: [{ point: 'Each process gets a time quantum', quote: 'Round Robin gives each process a time quantum q.' }],
  missing: [{ point: 'A large quantum makes it behave like FCFS', quote: 'If q is too large, RR behaves like FCFS.' }],
  wrong: [{ point: 'You said a small quantum is always best', quote: 'If q is too small, context-switch overhead dominates.', why: 'switching costs time' },
    { point: 'Invented', quote: 'Round Robin was invented by IBM in 1968.' }],
  follow_up: 'What happens if q is far larger than every burst?',
};

const config: AppConfig = { cloudModel: 'c', onDeviceMaxChars: 6000, privacyShieldEnabled: true, shieldMaxChunks: 4, defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {} };
function make(calls: Call[], handler: (schema: unknown) => unknown) {
  const engine = new HybridEngine(null, () => config, fakeStudent({ nano: true, calls, handler }));
  return new StudyAI({
    run: (o) => engine.run(o),
    decide: (chars, privateNote) => route({ routing: 'cloud', online: true, device: 'available', chars, maxOnDeviceChars: 6000, privateNote, privacyShieldEnabled: true, cloudEnabled: true }),
    context: (chars) => ({ deviceReady: true, online: true, cloudEnabled: true, fitsOnDevice: chars <= 6000, privacyShieldEnabled: true }),
    budget: () => 6000,
  });
}
const note = { id: 'cs', title: CS_SCHEDULING.title, body: CS_SCHEDULING.body, private: true };

describe('Feynman mode', () => {
  it('keeps only points that quote the note', () => {
    const f = normalizeFeynman(GOOD, cs);
    expect(f.correct).toHaveLength(1);
    expect(f.missing[0].quote).toMatch(/behaves like FCFS/);
    expect(f.wrong).toEqual([{ point: 'You said a small quantum is always best', quote: 'If q is too small, context-switch overhead dominates.', why: 'switching costs time' }]);
    expect(f.dropped).toBe(1);
    expect(f.followUp).toMatch(/larger/);
  });

  it('runs through the router (device-only stays on-device), retries when quotes are invented, sends the explanation in the shielded input', async () => {
    const calls: Call[] = [];
    const ai = make(calls, (schema) => (schema === FEYNMAN_SCHEMA ? GOOD : { entities: [] }));
    const out = await feynman(ai, note, 'Round Robin', 'Every process gets a slice of time; smaller is always better.');
    expect(out.correct.length + out.missing.length + out.wrong.length).toBe(3);
    expect(calls.filter((c) => c.schema === FEYNMAN_SCHEMA)).toHaveLength(2); // one dropped quote → one stricter retry
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
    expect(calls[0].prompt).toMatch(/INPUT:\nCONCEPT: Round Robin\nSTUDENT EXPLANATION:/);
    expect(buildPrompt('feynman', { title: 'T', body: 'x' })).toMatch(/"quote": one sentence copied word for word/);
  });
});

describe('Night-before: likely exam questions', () => {
  it('keeps questions with a real source sentence and no invented facts', async () => {
    const calls: Call[] = [];
    const ai = make(calls, (schema) => (schema === LIKELY_SCHEMA ? { questions: [
      { question: 'Explain the convoy effect in FCFS.', why: 'on the midterm', source: 'Exam: the professor said RR quantum choice and the convoy effect are on the midterm.' },
      { question: 'Compare FCFS and SJF waiting times for P1, P2, P3.', why: 'worked example', source: 'With FCFS the waiting times are 0, 24 and 27, so the average is 17.' },
      { question: 'Describe the 2003 Linux scheduler.', why: 'x', source: 'Linux used O(1) in 2003.' },
    ] } : { entities: [] }));
    const r = await likelyQuestions(ai, note, 6);
    expect(r.data.map((q) => q.question)).toEqual(['Explain the convoy effect in FCFS.', 'Compare FCFS and SJF waiting times for P1, P2, P3.']);
    expect(r.dropped).toBe(1);
  });
});
