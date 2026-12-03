import { describe, expect, it } from 'vitest';
import { InferenceMode, type HybridParams } from 'firebase/ai';
import { acronymMatches, buildSession, compareBlurt, diffLines, extractCode, isJavaScript, keyTerms, makeCloze, RUNNER_SOURCE, sameOutput } from '../src/study/local-tools';
import { cleanupNote, essayCoach, formatReference, imageToNotes, looksLikeGhostwriting, mnemonics, solveWithHints, traceCode, vivaRound, vivaSummary } from '../src/study/tools2';
import { nextRung } from '../src/study/ui/tier2-views';
import { CLEANUP_SCHEMA, ESSAY_SCHEMA, MNEMONIC_SCHEMA, SOLVE_SCHEMA, TRACE_SCHEMA, VIVA_SCHEMA } from '../src/study/prompts-tier2';
import { HybridEngine, type ModelLike } from '../src/ai/engine';
import { route } from '../src/ai/router';
import type { AppConfig } from '../src/firebase';
import { StudyAI } from '../src/study/runner';
import { CS_SCHEDULING, MATHS_DERIVATION, MESSY_LECTURE } from '../src/study/fixtures';
import { fakeStudent, type Call } from './helpers/fakeStudent';

/** Runs the worker's runner code synchronously (same source the browser worker uses). */
function runHere(code: string): Promise<{ ok: boolean; output: string; error?: string }> {
  return new Promise((resolve) => {
    const self = { onmessage: null as null | ((e: { data: string }) => void), postMessage: (m: { ok: boolean; output: string; error?: string }) => resolve(m) };
    new Function('self', RUNNER_SOURCE)(self);
    self.onmessage!({ data: code });
  });
}

const config: AppConfig = { cloudModel: 'c', onDeviceMaxChars: 6000, privacyShieldEnabled: true, shieldMaxChunks: 4, defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {} };
function make(calls: Call[], handler: (schema: unknown, note: string, prompt: string) => unknown, opts: { nano?: boolean; routing?: 'auto' | 'cloud' } = {}) {
  const nano = opts.nano ?? true;
  const engine = new HybridEngine(null, () => config, fakeStudent({ nano, calls, handler }));
  return { engine, ai: new StudyAI({
    run: (o) => engine.run(o),
    image: (p, i, s) => engine.imageOnDevice(p, i, s),
    decide: (chars, privateNote) => route({ routing: opts.routing ?? 'auto', online: true, device: nano ? 'available' : 'unavailable', chars, maxOnDeviceChars: 6000, privateNote, privacyShieldEnabled: true, cloudEnabled: true }),
    context: (chars) => ({ deviceReady: nano, online: true, cloudEnabled: true, fitsOnDevice: chars <= 6000, privacyShieldEnabled: true }),
    budget: () => 6000,
  }) };
}
const note = (f: { id: string; title: string; body: string }, priv = false) => ({ id: f.id, title: f.title, body: f.body, private: priv });

describe('local tools (no AI)', () => {
  it('runs JavaScript in the sandboxed runner and compares output', async () => {
    expect(await runHere('let t = 0; for (let i = 1; i <= 3; i++) t += i; console.log(t); console.log("done", [1, 2]);')).toEqual({ ok: true, output: '6\ndone [1,2]' });
    expect((await runHere('fetch("x")')).ok).toBe(false);
    expect((await runHere('throw new Error("boom")')).error).toBe('boom');
    expect(sameOutput('6\ndone \n\n', '6\ndone')).toBe(true);
    expect(isJavaScript('let x = 1;\nconsole.log(x);')).toBe(true);
    expect(isJavaScript('def f():\n  print(1)')).toBe(false);
    expect(extractCode('Intro\n```js\nconsole.log(1)\n```\nmore')).toBe('console.log(1)');
  });

  it('diffs lines', () => {
    expect(diffLines('a\nb\nc', 'a\nB\nc\nd')).toEqual([{ kind: 'same', text: 'a' }, { kind: 'del', text: 'b' }, { kind: 'add', text: 'B' }, { kind: 'same', text: 'c' }, { kind: 'add', text: 'd' }]);
  });

  it('makes cloze cards and compares blurting', () => {
    const cards = makeCloze(CS_SCHEDULING.body, ['convoy effect', 'Aging']);
    expect(cards.length).toBeGreaterThan(3);
    expect(cards.some((c) => c.back.toLowerCase() === 'convoy effect' && c.front.includes('_____'))).toBe(true);
    const r = compareBlurt('Round robin uses a quantum. Aging fixes starvation.', ['Round Robin', 'Aging', 'convoy effect'], CS_SCHEDULING.body);
    expect(r.remembered).toEqual(['Round Robin', 'Aging']);
    expect(r.missed[0]).toMatchObject({ term: 'convoy effect' });
    expect(r.missed[0].sentence).toMatch(/convoy effect/);
    expect(r.percent).toBe(67);
    expect(keyTerms(MESSY_LECTURE.body).length).toBeGreaterThan(3);
  });

  it('builds an "I have N minutes" session that fits the time', () => {
    const s = buildSession({ minutes: 25, dueCards: 12, weakTopics: ['RR'], hasSheet: false });
    expect(s.map((b) => b.kind)).toEqual(['cards', 'weak-quiz', 'sheet', 'quiz']);
    expect(s.reduce((t, b) => t + b.minutes, 0)).toBe(25);
    expect(buildSession({ minutes: 10, dueCards: 0, weakTopics: [], hasSheet: true }).reduce((t, b) => t + b.minutes, 0)).toBe(10);
  });

  it('checks acronyms and climbs the hint ladder one rung at a time', () => {
    expect(acronymMatches(['Prophase', 'Metaphase', 'Anaphase', 'Telophase'], 'PMAT', 'acronym')).toBe(true);
    expect(acronymMatches(['Prophase', 'Metaphase', 'Anaphase', 'Telophase'], 'Please Make Another Toast', 'sentence')).toBe(true);
    expect(acronymMatches(['Prophase', 'Metaphase'], 'MP', 'acronym')).toBe(false);
    expect([0, 1, 2, 3, 4].map((r) => nextRung(r, 3))).toEqual([1, 2, 3, 4, 5]);
    expect([0, 1, 4].map((r) => nextRung(r, 1))).toEqual([1, 4, 5]);
  });

  it('formats references from typed details only', () => {
    const ref = { authors: 'Silberschatz, Abraham; Galvin, Peter', year: '2018', title: 'Operating System Concepts', source: 'Wiley' };
    expect(formatReference(ref, 'apa')).toBe('Silberschatz, A., & Galvin, P. (2018). Operating System Concepts. Wiley.');
    expect(formatReference({ ...ref, year: '' }, 'harvard')).toMatch(/\(n\.d\.\)/);
  });
});

describe('Tier 2 tools through the real engine and router', () => {
  it('code tracer: verifies JavaScript against a real run and retries when the trace is wrong', async () => {
    const calls: Call[] = [];
    let n = 0;
    const { ai } = make(calls, (schema) => (schema === TRACE_SCHEMA ? { language: 'javascript', lines: [{ line: 1, explain: 'start at 0' }, { line: 3, explain: 'print' }], steps: [{ line: 1, vars: [{ name: 't', value: '0' }] }], output: n++ === 0 ? '5' : '6' } : { entities: [] }));
    const code = 'let t = 0;\nfor (let i = 1; i <= 3; i++) t += i;\nconsole.log(t);';
    const r = await traceCode(ai, note(CS_SCHEDULING, true), code, runHere);
    expect(calls.filter((c) => c.schema === TRACE_SCHEMA)).toHaveLength(2);
    expect(r).toMatchObject({ matches: true, real: { ok: true, output: '6' } });
    expect(calls.every((c) => c.mode === InferenceMode.ONLY_ON_DEVICE)).toBe(true);
  });

  it('hint ladder: keeps the method quote from the note and retries wrong arithmetic', async () => {
    const calls: Call[] = [];
    let n = 0;
    const { ai } = make(calls, (schema) => (schema === SOLVE_SCHEMA ? { hints: ['Use the derivative rule', 'Differentiate x^2', 'Plug in 5'], partial: ["f'(x) = 2x"], steps: ["f'(x) = 2x", n++ ? '2 * 5 = 10' : '2 * 5 = 12'], answer: '10', method_quote: "Step 4: let h -> 0, so f'(x) = 2x." } : { entities: [] }));
    const s = await solveWithHints(ai, note(MATHS_DERIVATION), "Find f'(5) for f(x) = x^2");
    expect(s.mathIssues).toEqual([]);
    expect(s.methodQuote).toMatch(/Step 4/);
    expect(calls.filter((c) => c.schema === SOLVE_SCHEMA)).toHaveLength(2);
    expect(calls.find((c) => c.schema === SOLVE_SCHEMA)!.prompt).toContain("INPUT:\nPROBLEM: Find f'(5)");
  });

  it('viva: every question quotes the note; the summary averages the rounds', async () => {
    const calls: Call[] = [];
    const { ai } = make(calls, (schema) => (schema === VIVA_SCHEMA ? { feedback: 'Good.', score: 0.8, next_question: 'What does aging fix?', source: 'Aging fixes starvation by slowly raising the priority of waiting processes.' } : { entities: [] }));
    const r1 = await vivaRound(ai, note(CS_SCHEDULING), 1);
    expect(r1.next.source).toMatch(/Aging fixes starvation/);
    const r2 = await vivaRound(ai, note(CS_SCHEDULING), 2, { ...r1.next, answer: 'Starvation' });
    expect(r2.score).toBe(0.75);
    expect(vivaSummary([{ question: 'a', source: 's', score: 1 }, { question: 'b', source: 's', score: 0.5 }]).average).toBe(75);
    const bad = make([], (schema) => (schema === VIVA_SCHEMA ? { next_question: 'Who invented RR?', source: 'Invented in 1962 by IBM.' } : { entities: [] })).ai;
    await expect(vivaRound(bad, note(CS_SCHEDULING), 1)).rejects.toThrow(/source/);
  });

  it('cleanup: flags lost numbers and added facts', async () => {
    const calls: Call[] = [];
    const { ai } = make(calls, (schema) => (schema === CLEANUP_SCHEMA ? { text: '# TCP vs UDP\n- TCP is reliable (handshake SYN, SYN-ACK, ACK)\n- HTTPS uses port 8443', expansions: [{ short: 'ctrl', long: 'control' }] } : { entities: [] }));
    const c = await cleanupNote(ai, note(MESSY_LECTURE), 'tidy');
    expect(c.added).toContain('number 8443');
    expect(c.lost).toEqual(expect.arrayContaining(['number 443', 'number 53']));
    expect(calls.filter((x) => x.schema === CLEANUP_SCHEMA)).toHaveLength(2);
  });

  it('mnemonics: an acronym that does not spell the terms is marked invalid', async () => {
    const { ai } = make([], (schema) => (schema === MNEMONIC_SCHEMA ? { mnemonics: [{ terms: ['Prophase', 'Metaphase', 'Anaphase', 'Telophase'], kind: 'acronym', mnemonic: 'PMAT' }, { terms: ['G1', 'S'], kind: 'acronym', mnemonic: 'XY' }], analogies: [{ term: 'Mitosis', analogy: 'Like photocopying a book.' }] } : { entities: [] }));
    const m = await mnemonics(ai, note(CS_SCHEDULING), ['Prophase', 'Metaphase']);
    expect(m.mnemonics.map((x) => x.valid)).toEqual([true, false]);
    expect(m.analogies).toHaveLength(1);
  });

  it('essay coach: coaching only; rewritten paragraphs are dropped', async () => {
    const long = 'In conclusion, the scheduler is a vital part of every modern operating system because it decides which process runs next and therefore shapes the performance and fairness that users experience every single day across all of their devices, and this essay has shown why that matters so much in practice today.';
    const { ai } = make([], (schema) => (schema === ESSAY_SCHEMA ? { strengths: ['Clear thesis'], improvements: [{ issue: 'Vague claim', quote: 'Scheduling is important.', suggestion: 'Could you cite the convoy effect example?' }, { issue: 'Weak ending', quote: 'In the end it matters.', suggestion: long }], outline: ['Thesis', 'FCFS'], questions: ['Why?'] } : { entities: [] }));
    const f = await essayCoach(ai, note({ id: 'e', title: 'Essay', body: 'Scheduling is important. In the end it matters.' }), '');
    expect(f.improvements.map((i) => i.issue)).toEqual(['Vague claim']);
    expect(f.dropped).toBe(1);
    expect(looksLikeGhostwriting('Try adding a source.', 'x')).toBe(false);
  });

  it('image to notes: on-device only; refused (no model call at all) without Gemini Nano', async () => {
    const calls: Call[] = [];
    const { ai } = make(calls, () => ({ title: 'Board', text: '- Paging uses frames', unclear: [] }));
    const r = await imageToNotes(ai, { mimeType: 'image/png', data: 'iVBORw0KGgo=' });
    expect(r.text).toMatch(/Paging/);
    expect(calls).toHaveLength(1);
    expect(calls[0].mode).toBe(InferenceMode.ONLY_ON_DEVICE);
    const none: Call[] = [];
    const off = make(none, () => ({}), { nano: false }).ai;
    await expect(imageToNotes(off, { mimeType: 'image/png', data: 'x' })).rejects.toThrow(/only on this device/);
    expect(none).toHaveLength(0);
  });

  it('image to notes: an answer that did not come from the device is rejected', async () => {
    const engine = new HybridEngine(null, () => config, (params: HybridParams): ModelLike => ({
      initializeDeviceModel: async () => {},
      generateContentStream: (async () => { throw new Error('unused'); }) as unknown as ModelLike['generateContentStream'],
      generateContent: (async () => ({ response: { text: () => '{"title":"x","text":"y"}', inferenceSource: 'in_cloud' } })) as unknown as ModelLike['generateContent'],
      ...{ _mode: params.mode },
    }));
    await expect(engine.imageOnDevice('read', { mimeType: 'image/png', data: 'x' }, {})).rejects.toThrow(/not processed on this device/);
    await expect(engine.imageOnDevice('read', { mimeType: 'image/gif', data: 'x' }, {})).rejects.toThrow(/JPEG and PNG/);
  });
});
