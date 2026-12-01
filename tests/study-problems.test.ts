import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import { checkArithmetic, evalArithmetic, isQuantitative, normalizeProblems } from '../src/study/problems';
import { indexSource } from '../src/study/faithful';
import { CS_SCHEDULING, HISTORY_TIMELINE, MATHS_DERIVATION } from '../src/study/fixtures';
import { HybridEngine } from '../src/ai/engine';
import { route } from '../src/ai/router';
import type { AppConfig } from '../src/firebase';
import { StudyAI } from '../src/study/runner';
import { PROBLEMS_SCHEMA } from '../src/study/prompts';
import { fakeStudent, type Call } from './helpers/fakeStudent';

describe('practice problems', () => {
  it('spots quantitative notes', () => {
    expect(isQuantitative(MATHS_DERIVATION.body)).toBe(true);
    expect(isQuantitative(CS_SCHEDULING.body)).toBe(true);
    expect(isQuantitative(HISTORY_TIMELINE.body)).toBe(false);
  });

  it('evaluates arithmetic without eval and re-checks the steps', () => {
    expect(evalArithmetic('(0 + 24 + 27) / 3')).toBe(17);
    expect(evalArithmetic('2 * -3 + 10')).toBe(4);
    expect(evalArithmetic('alert(1)')).toBeNull();
    expect(checkArithmetic('Average = (0 + 24 + 27) / 3 = 17')).toEqual([]);
    expect(checkArithmetic('Slope at x = 4: 2 * 4 = 9')).toEqual(['2 * 4 = 9 (it is 8)']);
    expect(checkArithmetic('Mean is 10 / 3 = 3.33')).toEqual([]);
    expect(checkArithmetic('f(x) = 2x so at x = 5 the slope is 10')).toEqual([]);
  });

  it('keeps problems whose method is quoted from the note', () => {
    const idx = indexSource(MATHS_DERIVATION.body);
    const { problems, rejected } = normalizeProblems({ problems: [
      { problem: 'Find the slope of f(x) = x^2 at x = 5.', steps: ['f\'(x) = 2x', '2 * 5 = 11'], answer: '10', based_on: 'Step 4: let h -> 0, so f\'(x) = 2x.' },
      { problem: 'Integrate x^2.', steps: ['Use the power rule for integrals', 'x^3 / 3'], answer: 'x^3/3 + C', based_on: 'Integration reverses differentiation.' },
      { problem: 'Half done', steps: ['one'], answer: '1', based_on: 'Check: at x = 3 the slope of the tangent is 6.' },
    ] }, idx);
    expect(problems).toHaveLength(1);
    expect(problems[0].mathIssues).toEqual(['2 * 5 = 11 (it is 10)']);
    expect(rejected.map((r) => r.split(':').pop()?.trim())).toEqual(['its method is not quoted from the note', 'incomplete']);
  });

  it('device-only note: practice problems are generated on-device only', async () => {
    const config: AppConfig = { cloudModel: 'c', onDeviceMaxChars: 6000, privacyShieldEnabled: true, shieldMaxChunks: 4, defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {} };
    const calls: Call[] = [];
    const engine = new HybridEngine(null, () => config, fakeStudent({ nano: true, calls, handler: (schema) => (schema === PROBLEMS_SCHEMA
      ? { problems: [{ problem: 'Slope of x^2 at x = 7?', steps: ['f\'(x) = 2x', '2 * 7 = 14'], answer: '14', based_on: 'Check: at x = 3 the slope of the tangent is 6.' }] }
      : { entities: [] }) }));
    const ai = new StudyAI({
      run: (o) => engine.run(o),
      decide: (chars, privateNote) => route({ routing: 'cloud', online: true, device: 'available', chars, maxOnDeviceChars: 6000, privateNote, privacyShieldEnabled: true, cloudEnabled: true }),
      context: (chars) => ({ deviceReady: true, online: true, cloudEnabled: true, fitsOnDevice: chars <= 6000, privacyShieldEnabled: true }),
      budget: () => 6000,
    });
    const run = await ai.problems({ id: 'm', title: MATHS_DERIVATION.title, body: MATHS_DERIVATION.body, private: true });
    expect(run.data[0].mathIssues).toEqual([]);
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
  });
});
