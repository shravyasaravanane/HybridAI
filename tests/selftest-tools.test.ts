import { describe, expect, it } from 'vitest';
import { InferenceMode, type HybridParams } from 'firebase/ai';
import type { ModelFactory, ModelLike } from '../src/ai/engine';
import { RC_DEFAULTS, type AppConfig } from '../src/firebase';
import { QUIZ_SCHEMA } from '../src/study/prompts';
import { CHAT_SCHEMA, FEYNMAN_SCHEMA } from '../src/study/prompts-tier';
import { TOOL_CASES } from '../src/selftest/tools-cases';
import { runSuite, type Env } from '../src/selftest/suite';
import { noteOf } from './helpers/fakeStudent';

const config: AppConfig = {
  cloudModel: 'cloud-test', onDeviceMaxChars: RC_DEFAULTS.on_device_max_chars, privacyShieldEnabled: true, shieldMaxChunks: 4,
  defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {},
};
const first = (note: string) => note.split(/\n+/).map((s) => s.trim()).find((s) => s.length > 20 && !s.startsWith('#')) ?? note;

/** Answers from the note itself, like a careful model. */
function answer(schema: unknown, note: string, prompt: string): unknown {
  if (schema === QUIZ_SCHEMA) {
    const src = first(note).split(/(?<=[.!?])\s+/)[0];
    return /ALL of type "short"/.test(prompt)
      ? { questions: [{ type: 'short', question: 'Explain the first point of the note.', model_answer: src, source: src, topic: 'Basics' }] }
      : { questions: [{ type: 'mcq', question: 'Which statement does the note make?', options: [src.slice(0, 60), 'Something else', 'Neither option', 'None of these'], answer: 0, model_answer: src.slice(0, 60), source: src, topic: 'Basics' }, { type: 'mcq', question: 'Which is the second claim?', options: ['Alpha', 'Beta', 'Gamma', 'Delta'], answer: 1, source: src, topic: 'Basics' }] };
  }
  if (schema === CHAT_SCHEMA) {
    const line = note.split('\n')[0].replace(/^\[S1\] \([^)]*\) /, '');
    return { answer: line, cites: ['S1'], found: true };
  }
  if (schema === FEYNMAN_SCHEMA) return { correct: [{ point: 'You described it', quote: first(note).split(/(?<=[.!?])\s+/)[0] }], missing: [], wrong: [], follow_up: 'What else does the note say?' };
  return { entities: [] };
}

function factory(nano: boolean): ModelFactory {
  return (params: HybridParams): ModelLike => {
    const schema = params.onDeviceParams?.promptOptions?.responseConstraint;
    const source = params.mode === InferenceMode.ONLY_IN_CLOUD ? 'in_cloud' : params.mode === InferenceMode.ONLY_ON_DEVICE ? 'on_device' : nano ? 'on_device' : 'in_cloud';
    const respond = (prompt: string) => {
      if (params.mode === InferenceMode.ONLY_ON_DEVICE && !nano) throw new Error('on-device model is not available');
      const text = JSON.stringify(answer(schema, noteOf(prompt), prompt));
      return { text: () => text, inferenceSource: source };
    };
    return {
      initializeDeviceModel: async () => {},
      generateContent: (async (p: string) => ({ response: respond(p) })) as unknown as ModelLike['generateContent'],
      generateContentStream: (async (p: string) => { const r = respond(p); return { stream: (async function* () { yield { text: r.text, inferenceSource: r.inferenceSource }; })(), response: Promise.resolve(r) }; }) as unknown as ModelLike['generateContentStream'],
    };
  };
}

describe('self-test group H: Tier 1 tools', () => {
  it('with Gemini Nano: mock exam, chat citations, Feynman quotes, readiness and PDF splitting all pass', async () => {
    const env: Env = { deviceStatus: 'available', online: true, config };
    const rows = await runSuite(TOOL_CASES, { baseFactory: factory(true), env, timeoutMs: 20_000 });
    expect(rows.filter((r) => r.status === 'FAIL').map((r) => `${r.id} ${r.reason}`)).toEqual([]);
    const names = rows[0].checks.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['mock exam: sections', 'chat: citations resolve', 'chat: not in your notes', 'feynman: quotes the notes']));
    expect(rows.find((r) => r.id === 'H4')!.checks.find((c) => c.name.startsWith('privacy'))?.status).toBe('PASS');
    expect(rows.find((r) => r.id === 'H5')!.checks.map((c) => c.status)).toEqual(['PASS', 'PASS']);
  }, 60_000);

  it('without Gemini Nano: tool cases take the cloud path and the device-only case is skipped', async () => {
    const env: Env = { deviceStatus: 'unavailable', online: true, config };
    const rows = await runSuite(TOOL_CASES, { baseFactory: factory(false), env, timeoutMs: 20_000 });
    expect(rows.filter((r) => r.status === 'FAIL').map((r) => `${r.id} ${r.reason}`)).toEqual([]);
    expect(rows.find((r) => r.id === 'H4')!.status).toBe('SKIP');
  }, 60_000);
});
