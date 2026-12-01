import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import { coverageKey, splitSections } from '../src/study/chunk';
import { checkFacts, findSource, indexSource, quoteInSource, termSupported } from '../src/study/faithful';
import { auditSheet, emptySheet, mergeSheets, normalizeSheet, sheetToText } from '../src/study/sheet';
import { plain, sentences } from '../src/study/text';
import { buildPrompt, TASKS } from '../src/ai/tasks';
import { HybridEngine } from '../src/ai/engine';
import { route, type Routing } from '../src/ai/router';
import type { AppConfig } from '../src/firebase';
import { StudyAI, type StudyNote } from '../src/study/runner';
import { CS_SCHEDULING, ECON_SUPPLY_DEMAND, HINDI_NOTE, longFixture, MATHS_DERIVATION, TAMIL_NOTE } from '../src/study/fixtures';
import { fakeStudent, sheetFromNote, type Call } from './helpers/fakeStudent';
import { SHEET_SCHEMA, STRICT_RULE } from '../src/study/prompts';

const BUDGET = 2000;
const config: AppConfig = {
  cloudModel: 'cloud-test', onDeviceMaxChars: BUDGET, privacyShieldEnabled: true, shieldMaxChunks: 4,
  defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {},
};

function makeAi(opts: { nano: boolean; routing: Routing; online?: boolean; handler: Parameters<typeof fakeStudent>[0]['handler']; calls: Call[] }) {
  const online = opts.online ?? true;
  const engine = new HybridEngine(null, () => config, fakeStudent({ nano: opts.nano, handler: opts.handler, calls: opts.calls }));
  return new StudyAI({
    run: (o) => engine.run(o),
    decide: (chars, privateNote) => route({
      routing: opts.routing, online, device: opts.nano ? 'available' : 'unavailable', chars, maxOnDeviceChars: BUDGET,
      privateNote, privacyShieldEnabled: true, cloudEnabled: true,
    }),
    context: (chars) => ({ deviceReady: opts.nano, online, cloudEnabled: true, fitsOnDevice: chars <= BUDGET, privacyShieldEnabled: true }),
    budget: () => BUDGET,
  });
}

const note = (f: { id: string; title: string; body: string }, priv = false): StudyNote => ({ id: f.id, title: f.title, body: f.body, private: priv });

describe('map-reduce chunking', () => {
  it('keeps a short note as one section', () => {
    expect(splitSections('Short note.', 1000)).toEqual([{ text: 'Short note.' }]);
  });

  it('splits a 3x-budget note into sections that each fit, losing nothing', () => {
    const long = longFixture(BUDGET);
    expect(long.body.length).toBeGreaterThanOrEqual(BUDGET * 3);
    const parts = splitSections(long.body, BUDGET - 100);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    for (const p of parts) expect(p.text.length).toBeLessThanOrEqual(BUDGET - 100);
    expect(coverageKey(parts.map((p) => p.text).join(''))).toBe(coverageKey(long.body));
    expect(parts.some((p) => p.heading?.startsWith('Part'))).toBe(true);
  });

  it('hard-splits a single giant sentence instead of truncating it', () => {
    const giant = 'x'.repeat(2500);
    const parts = splitSections(giant, 1000);
    expect(parts.map((p) => p.text).join('')).toBe(giant);
  });
});

describe('faithfulness guard', () => {
  const cs = indexSource(`${CS_SCHEDULING.title}\n${CS_SCHEDULING.body}`);
  const econ = indexSource(ECON_SUPPLY_DEMAND.body);

  it('accepts facts that are in the note', () => {
    expect(checkFacts('Rule of thumb: 80% of CPU bursts should be shorter than q.', cs).ok).toBe(true);
    expect(checkFacts('With FCFS the average waiting time is 17; SJF gives 3.', cs).ok).toBe(true);
    expect(checkFacts('Equilibrium: P = 20 and Q = 60.', econ).ok).toBe(true);
    expect(checkFacts('The cart pays $4,000 per semester.', econ).ok).toBe(true);
    expect(checkFacts('Elasticity is Ed = %ΔQ / %ΔP.', econ).ok).toBe(true);
  });

  it('flags invented numbers, names and formulas', () => {
    expect(checkFacts('The average waiting time is 42 ms.', cs).unsupported).toContain('number 42');
    expect(checkFacts('This algorithm was proposed by Dijkstra.', cs).unsupported).toContain('name dijkstra');
    expect(checkFacts('Equilibrium is P = 35.', econ).ok).toBe(false);
    expect(checkFacts('Linux uses CFS for this.', cs).unsupported.join()).toMatch(/linux|cfs/);
  });

  it('does not treat a capital at the start of a sentence as a name', () => {
    expect(checkFacts('Shorter jobs finish first under SJF.', cs).ok).toBe(true);
  });

  it('checks terms and works in Tamil and Hindi', () => {
    expect(termSupported('Round Robin', cs)).toBe(true);
    expect(termSupported('Multilevel feedback queue', cs)).toBe(false);
    const ta = indexSource(TAMIL_NOTE.body);
    expect(termSupported('கால்வின் சுழற்சி', ta)).toBe(true);
    const hi = indexSource(HINDI_NOTE.body);
    expect(checkFacts('संविधान 26 जनवरी 1950 को लागू हुआ।', hi).ok).toBe(true);
    expect(checkFacts('संविधान 1952 में लागू हुआ।', hi).ok).toBe(false);
  });

  it('finds the source sentence for a point (Verify)', () => {
    expect(findSource('Aging raises the priority of waiting processes to stop starvation', cs)?.sentence).toMatch(/Aging fixes starvation/);
    expect(findSource('Quantum computers use qubits', cs)).toBeNull();
    expect(quoteInSource('If q is too large, RR behaves like FCFS.', cs)).toMatch(/RR behaves like FCFS/);
    expect(quoteInSource('Round Robin was invented in 1962.', cs)).toBeNull();
  });

  it('splits sentences in several scripts', () => {
    expect(sentences('पहला वाक्य। दूसरा वाक्य।')).toHaveLength(2);
    expect(sentences('- one\n- two. three')).toEqual(['one', 'two.', 'three']);
  });
});

describe('study sheet validation', () => {
  it('cleans Markdown and LaTeX but keeps currency', () => {
    expect(plain('**FCFS** uses $q$ and costs $4,000')).toBe('FCFS uses q and costs $4,000');
  });

  it('keeps well-formed parts and drops the rest', () => {
    const s = normalizeSheet({
      title: 'T', tldr: 'One line.', concepts: [{ term: 'A', explain: 'B' }, { term: '', explain: 'x' }, 'junk'],
      processes: [{ name: 'P', steps: ['only one'] }, { name: 'Q', steps: ['a', 'b'] }], exam: ['x', 'x'],
    });
    expect(s?.concepts).toEqual([{ term: 'A', explain: 'B' }]);
    expect(s?.processes).toEqual([{ name: 'Q', steps: ['a', 'b'] }]);
    expect(s?.exam).toEqual(['x']);
    expect(normalizeSheet({ title: 'empty' })).toBeNull();
    expect(normalizeSheet('nope')).toBeNull();
  });

  it('audits a sheet against the note', () => {
    const idx = indexSource(MATHS_DERIVATION.body);
    const sheet = { ...emptySheet('Derivative'), tldr: "The derivative of x^2 is 2x.", exam: ['At x = 3 the slope is 6.', 'At x = 5 the slope is 10.'], concepts: [{ term: 'Chain rule', explain: 'Differentiate the outside.' }] };
    const { clean, flagged } = auditSheet(sheet, idx);
    expect(clean.exam).toEqual(['At x = 3 the slope is 6.']);
    expect(clean.concepts).toEqual([]);
    expect(flagged.map((f) => f.reasons.join())).toEqual(expect.arrayContaining([expect.stringMatching(/number 5|number 10/), expect.stringMatching(/Chain rule/)]));
  });

  it('merges sections and removes duplicates', () => {
    const a = { ...emptySheet(), tldr: 'A.', concepts: [{ term: 'Aging', explain: 'Fixes starvation.' }], exam: ['RR quantum is on the midterm'] };
    const b = { ...emptySheet(), tldr: 'B.', concepts: [{ term: 'aging', explain: 'Raises priority.' }, { term: 'SJF', explain: 'Shortest first.' }], exam: ['The RR quantum is on the midterm'] };
    const m = mergeSheets([a, b], 'Notes');
    expect(m.title).toBe('Notes');
    expect(m.concepts.map((c) => c.term)).toEqual(['Aging', 'SJF']);
    expect(m.exam).toHaveLength(1);
    expect(sheetToText(m)).toContain('KEY CONCEPTS');
  });

  it('is a student task with one schema on-device and in the cloud, in the note language', () => {
    expect(TASKS.sheet.schema).toBe(SHEET_SCHEMA);
    const p = buildPrompt('sheet', { title: 'T', body: 'Body text.', level: 'quick' });
    expect(p).toMatch(/QUICK/);
    expect(p).toMatch(/same language as the note/);
    expect(buildPrompt('sheet', { title: 'T', body: 'x', strict: true })).toContain(STRICT_RULE);
  });
});

describe('StudyAI through the real engine and router', () => {
  const faithful = (schema: unknown, n: string) => (schema === SHEET_SCHEMA ? sheetFromNote(n) : {});

  it('device-only long note in Cloud mode: map-reduce entirely on-device, nothing uploaded', async () => {
    const calls: Call[] = [];
    const ai = makeAi({ nano: true, routing: 'cloud', handler: faithful, calls });
    const long = longFixture(BUDGET);
    const run = await ai.sheet(note(long, true), 'sheet');
    expect(run.sections).toBeGreaterThanOrEqual(3);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
    expect(run.results.every((r) => r.source === 'on_device' && r.cloudPrompt === undefined)).toBe(true);
  });

  it('a device-only note that is too long for one call is summarized in sections instead of being blocked', async () => {
    const calls: Call[] = [];
    const ai = makeAi({ nano: true, routing: 'auto', handler: faithful, calls });
    const run = await ai.sheet(note(longFixture(BUDGET), true), 'quick');
    expect(run.data.tldr.length).toBeGreaterThan(0);
  });

  it('retries once with stricter rules when the answer has facts that are not in the note, then drops them', async () => {
    const calls: Call[] = [];
    const handler = (_schema: unknown, n: string, prompt: string) => {
      const s = sheetFromNote(n);
      // The first answer invents a date; even the strict retry keeps one invented number.
      return prompt.includes(STRICT_RULE)
        ? { ...s, exam: [...(s.exam as string[]), 'Worth 25 marks.'] }
        : { ...s, tldr: 'Round Robin was invented in 1962.', exam: [...(s.exam as string[]), 'Worth 25 marks.'] };
    };
    const ai = makeAi({ nano: true, routing: 'auto', handler, calls });
    const run = await ai.sheet(note(CS_SCHEDULING), 'sheet');
    expect(calls.filter((c) => c.prompt.includes(STRICT_RULE))).toHaveLength(1);
    expect(run.strictRetries).toBe(1);
    expect(JSON.stringify(run.data)).not.toContain('1962');
    expect(JSON.stringify(run.data)).not.toContain('25 marks');
    expect(run.flagged.map((f) => f.text)).toContain('Worth 25 marks.');
  });

  it('invalid on-device output falls back to the shielded cloud (existing chain)', async () => {
    const calls: Call[] = [];
    const pii = { id: 'pii', title: 'Tutor call', body: 'Email the tutor at sam.lee@uni.example about SJF. SJF gives the minimum average waiting time.' };
    const handler = (schema: unknown, n: string, _p: string, mode: InferenceMode) =>
      schema !== SHEET_SCHEMA ? { entities: [] } : mode === InferenceMode.ONLY_ON_DEVICE ? { title: 'x' } : sheetFromNote(n);
    const ai = makeAi({ nano: true, routing: 'auto', handler, calls });
    const run = await ai.sheet(note(pii), 'quick');
    expect(run.results[0].source).toBe('in_cloud');
    expect(run.results[0].fellBack).toBe(true);
    const cloud = calls.filter((c) => c.mode === InferenceMode.ONLY_IN_CLOUD);
    expect(cloud.length).toBeGreaterThan(0);
    expect(cloud.every((c) => !c.prompt.includes('sam.lee@uni.example'))).toBe(true);
    // The email is restored locally in the answer.
    expect(JSON.stringify(run.data)).toContain('sam.lee@uni.example');
  });

  it('invalid output on a device-only note never falls back to the cloud', async () => {
    const calls: Call[] = [];
    const ai = makeAi({ nano: true, routing: 'auto', handler: () => ({ title: 'x' }), calls });
    await expect(ai.sheet(note(CS_SCHEDULING, true), 'quick')).rejects.toThrow(/validation/);
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
  });

  it('offline: runs on-device only', async () => {
    const calls: Call[] = [];
    const ai = makeAi({ nano: true, routing: 'auto', online: false, handler: faithful, calls });
    await ai.sheet(note(ECON_SUPPLY_DEMAND), 'sheet');
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
  });
});

describe('maths notation (from the real-model self-test)', () => {
  const math = indexSource(`${MATHS_DERIVATION.title}\n${MATHS_DERIVATION.body}`);

  it('finds re-spaced formula quotes and quotes without the "Step 1:" label', () => {
    expect(quoteInSource('f(x + h) = (x + h)^2 = x^2 + 2xh + h^2.', math)).toMatch(/Step 1/);
    expect(quoteInSource('Step 2: f(x+h) - f(x) = 2xh + h^2', math)).toMatch(/2xh \+ h\^2/);
    expect(quoteInSource('f(x+h) - f(x) = 5xh', math)).toBeNull();
  });

  it('does not read prose in front of an equation as part of the formula', () => {
    expect(checkFacts('Step 2 explicitly states that f(x+h) - f(x) = 2xh + h^2.', math).ok).toBe(true);
    expect(checkFacts('The note says that f(x+h) - f(x) = 3xh.', math).ok).toBe(false);
  });
});
