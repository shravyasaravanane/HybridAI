import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import { HybridEngine } from '../src/ai/engine';
import { route, type Routing } from '../src/ai/router';
import type { AppConfig } from '../src/firebase';
import { StudyAI } from '../src/study/runner';
import { EXPLAIN_SEL_SCHEMA } from '../src/study/prompts';
import { buildPrompt } from '../src/ai/tasks';
import { CS_SCHEDULING } from '../src/study/fixtures';
import { fakeStudent, type Call } from './helpers/fakeStudent';

const config: AppConfig = { cloudModel: 'c', onDeviceMaxChars: 6000, privacyShieldEnabled: true, shieldMaxChunks: 4, defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {} };

function make(calls: Call[], routing: Routing, answer: object) {
  const engine = new HybridEngine(null, () => config, fakeStudent({ nano: true, calls, handler: (schema) => (schema === EXPLAIN_SEL_SCHEMA ? answer : { entities: [] }) }));
  return new StudyAI({
    run: (o) => engine.run(o),
    decide: (chars, privateNote) => route({ routing, online: true, device: 'available', chars, maxOnDeviceChars: 6000, privateNote, privacyShieldEnabled: true, cloudEnabled: true }),
    context: (chars) => ({ deviceReady: true, online: true, cloudEnabled: true, fitsOnDevice: chars <= 6000, privacyShieldEnabled: true }),
    budget: () => 6000,
  });
}

const passage = 'Round Robin gives each process a time quantum q. If q is too large, RR behaves like FCFS.';

describe('Explain this (selected text)', () => {
  it('has three styles', () => {
    expect(buildPrompt('explainSel', { title: 'T', body: passage, kind: 'eli5' })).toMatch(/like I am 5/);
    expect(buildPrompt('explainSel', { title: 'T', body: passage, kind: 'analogy' })).toMatch(/analogy/);
    expect(buildPrompt('explainSel', { title: 'T', body: passage })).toMatch(/simple, clear words/);
  });

  it('device-only note: stays on-device; the analogy is kept but not fact-checked; invented facts are flagged', async () => {
    const calls: Call[] = [];
    const ai = make(calls, 'cloud', { explanation: 'Each process gets a turn of length q. Linux picked 100 ms.', analogy: 'Like friends taking turns on a games console for 10 minutes each.' });
    const out = await ai.explainSelection({ id: 'n', title: CS_SCHEDULING.title, body: CS_SCHEDULING.body, private: true }, passage, 'analogy');
    expect(out.analogy).toMatch(/games console/);
    expect(out.unsupported.join()).toMatch(/100/);
    expect(out.unsupported.join()).not.toMatch(/10\b/);
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
  });

  it('only the selected passage is sent, and it is shielded before the cloud', async () => {
    const calls: Call[] = [];
    const ai = make(calls, 'cloud', { explanation: 'Email the TA.' });
    const note = { id: 'n', title: 'Lab', body: `${CS_SCHEDULING.body}\nEmail ta.mo@uni.example`, private: false };
    await ai.explainSelection(note, 'Ask the TA at ta.mo@uni.example about RR quantum choice.', 'simple');
    const cloud = calls.filter((c) => c.mode === InferenceMode.ONLY_IN_CLOUD);
    expect(cloud).toHaveLength(1);
    expect(cloud[0].prompt).not.toContain('ta.mo@uni.example');
    expect(cloud[0].prompt).not.toContain('convoy effect');
  });
});
