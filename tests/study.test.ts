import { describe, expect, it } from 'vitest';
import { InferenceMode, type HybridParams } from 'firebase/ai';
import { buildPrompt, normalizeStudy, STUDY_SCHEMA, TASKS } from '../src/ai/tasks';
import { HybridEngine, type ModelLike } from '../src/ai/engine';
import { route } from '../src/ai/router';
import { RC_DEFAULTS, type AppConfig } from '../src/firebase';

const GOOD = {
  flashcards: [{ front: 'What is FCFS?', back: 'First come, first served.' }, { front: 'Aging', back: 'Fixes starvation.' }],
  quiz: [{ question: 'Which avoids starvation?', options: ['FCFS', 'Aging', 'SJF', 'None'], answer: 1, explain: 'Aging raises priority over time.' }],
};

describe('Study mode task', () => {
  it('is a structured task sharing one schema on-device and in the cloud', () => {
    expect(TASKS.study.structured).toBe(true);
    expect(TASKS.study.schema).toBe(STUDY_SCHEMA);
    const p = buildPrompt('study', { title: 'Lecture 7', body: 'Round Robin uses a time quantum.' });
    expect(p).toMatch(/flashcards/i);
    expect(p).toContain('Round Robin uses a time quantum.');
  });

  it('keeps valid cards and questions', () => {
    expect(normalizeStudy(GOOD)).toEqual(GOOD);
  });

  it('drops incomplete cards and invalid questions', () => {
    const out = normalizeStudy({
      flashcards: [{ front: '  ', back: 'x' }, { front: 'Q', back: 'A' }, 'junk'],
      quiz: [
        { question: 'No options', options: [], answer: 0 },
        { question: 'Bad index', options: ['a', 'b'], answer: 5 },
        { question: 'Duplicate options', options: ['a', 'a'], answer: 0 },
        { question: 'Fine', options: ['a', 'b', 'c'], answer: 2.7 },
      ],
    });
    expect(out?.flashcards).toEqual([{ front: 'Q', back: 'A' }]);
    expect(out?.quiz).toEqual([{ question: 'Fine', options: ['a', 'b', 'c'], answer: 2, explain: undefined }]);
  });

  it('returns null when nothing usable remains', () => {
    expect(normalizeStudy(null)).toBeNull();
    expect(normalizeStudy({ flashcards: [], quiz: [] })).toBeNull();
  });
});

describe('Study mode routing', () => {
  const config: AppConfig = {
    cloudModel: 'test', onDeviceMaxChars: 12000, privacyShieldEnabled: true, shieldMaxChunks: 4,
    defaultRouting: 'auto', announcement: '', cloudEnabled: RC_DEFAULTS.cloud_enabled, promptTemplates: {},
  };
  const modes: InferenceMode[] = [];
  const factory = (p: HybridParams): ModelLike => ({
    initializeDeviceModel: async () => {},
    generateContent: (async () => {
      modes.push(p.mode);
      if (p.mode === InferenceMode.ONLY_IN_CLOUD) throw new Error('cloud must not be used');
      return { response: { text: () => JSON.stringify(GOOD), inferenceSource: 'on_device' } };
    }) as unknown as ModelLike['generateContent'],
    generateContentStream: (async () => { throw new Error('not used'); }) as unknown as ModelLike['generateContentStream'],
  });

  it('a device-only note runs Study mode on-device only', async () => {
    const engine = new HybridEngine(null, () => config, factory);
    const decision = route({ routing: 'cloud', online: true, device: 'available', chars: 100, maxOnDeviceChars: 12000, privateNote: true, privacyShieldEnabled: true });
    const r = await engine.run({
      task: 'study', args: { title: 'Journal', body: 'Private text.' }, decision,
      context: { deviceReady: true, online: true, cloudEnabled: true, fitsOnDevice: true, privacyShieldEnabled: true },
    });
    expect(r.source).toBe('on_device');
    expect(r.cloudPrompt).toBeUndefined();
    expect(modes.every((m) => m === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
    expect(normalizeStudy(r.data)?.quiz).toHaveLength(1);
  });
});
