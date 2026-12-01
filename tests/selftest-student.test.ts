import { describe, expect, it } from 'vitest';
import { InferenceMode, type HybridParams } from 'firebase/ai';
import type { ModelFactory, ModelLike } from '../src/ai/engine';
import { RC_DEFAULTS, type AppConfig } from '../src/firebase';
import { DIAGRAM_SCHEMA, EXPLAIN_SCHEMA, QUIZ_SCHEMA, SHEET_SCHEMA } from '../src/study/prompts';
import { ENTITY_SCHEMA } from '../src/ai/privacy';
import { STUDENT_CASES } from '../src/selftest/student';
import { runCase, runSuite, type Env } from '../src/selftest/suite';
import { noteOf, sheetFromNote } from './helpers/fakeStudent';

const config: AppConfig = {
  cloudModel: 'cloud-test', onDeviceMaxChars: RC_DEFAULTS.on_device_max_chars, privacyShieldEnabled: true, shieldMaxChunks: 4,
  defaultRouting: 'auto', announcement: '', cloudEnabled: true, promptTemplates: {},
};

const lines = (n: string) => n.split(/\n+|(?<=[.!?।])\s+/u).map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter((s) => s.length > 8);
const short = (s: string, n = 4) => s.replace(/[^\p{L}\p{M}\p{N}%\s-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, n).join(' ');

/** Answers every student task from the note itself, like a careful model would. */
function answer(schema: unknown, note: string, prompt: string): unknown {
  if (schema === ENTITY_SCHEMA) return { entities: [] };
  if (schema === SHEET_SCHEMA) return sheetFromNote(note);
  const s = lines(note);
  if (schema === QUIZ_SCHEMA) {
    return { questions: s.slice(0, 3).map((x, i) => ({ type: 'mcq', question: `Which ${["first", "second", "third"][i]} statement does the note make?`, options: [short(x, 6), 'Something else', 'Neither option', 'None of these'], answer: 0, model_answer: short(x, 6), source: x, topic: 'Topic', skill: 'recall' })) };
  }
  if (schema === EXPLAIN_SCHEMA) return { why_correct: s[0] ?? 'From the note.', why_wrong: 'That option is not what the note says.' };
  if (schema === DIAGRAM_SCHEMA) {
    if (/PIE CHART/.test(prompt)) {
      const parts = [...note.matchAll(/([\p{L}]+) (\d+)%/gu)].map((m, i) => ({ id: `p${i}`, label: m[1], value: Number(m[2]), source: s.find((x) => x.includes(m[0])) ?? '' }));
      return { title: 'Shares', nodes: parts };
    }
    if (/TIMELINE/.test(prompt)) {
      return { title: 'Timeline', nodes: s.filter((x) => /^\d{4}/.test(x)).map((x, i) => ({ id: `t${i}`, when: x.slice(0, 4), label: short(x.slice(5), 5), source: x })) };
    }
    if (/COMPARE TABLE/.test(prompt)) {
      const vs = note.match(/(\w+) vs (\w+)/i);
      const cols = vs ? [vs[1], vs[2]] : [...new Set(note.match(/\b[A-Z]{3,}\b/g) ?? [])].slice(0, 2);
      return { title: 'Compare', nodes: [], columns: cols, rows: [{ label: 'In the note', cells: cols.map((c) => short(s.find((x) => x.includes(c)) ?? '', 5)) }] };
    }
    const nodes = [{ id: 'root', label: short(s[0] ?? 'Topic', 3), parent: '' }, ...s.slice(1, 6).map((x, i) => ({ id: `n${i}`, label: short(x, 3), parent: 'root', source: x }))];
    return { title: 'Diagram', nodes, links: nodes.slice(2).map((n, i) => ({ from: nodes[i + 1].id, to: n.id, label: 'relates to' })) };
  }
  return {};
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

describe('self-test group G: student mode', () => {
  it('covers every fixture on the hybrid path, six on the cloud path, the long note and a device-only note', () => {
    expect(STUDENT_CASES.length).toBe(16);
    expect(new Set(STUDENT_CASES.map((c) => c.id)).size).toBe(16);
    expect(STUDENT_CASES.every((c) => c.group === 'G Student' && c.task === 'student')).toBe(true);
  });

  it('with Gemini Nano: every case passes and runs on-device (Auto)', async () => {
    const env: Env = { deviceStatus: 'available', online: true, config };
    const rows = await runSuite(STUDENT_CASES, { baseFactory: factory(true), env, timeoutMs: 20_000 });
    const bad = rows.filter((r) => r.status === 'FAIL');
    expect(bad.map((r) => `${r.id} ${r.reason}`)).toEqual([]);
    const autoRows = rows.filter((r) => r.name.endsWith('(Auto)'));
    expect(autoRows.every((r) => r.path === 'on_device')).toBe(true);
    const names = rows[0].checks.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['routing: path', 'sheet: schema', 'sheet: faithful', 'quiz: valid', 'why-not: explanation', 'diagram: valid JSON']));
    const long = rows.find((r) => r.name.startsWith('Very long'))!;
    expect(long.checks.find((c) => c.name === 'sheet: map-reduce')?.status).toBe('PASS');
    const priv = rows.at(-1)!;
    expect(priv.checks.find((c) => c.name === 'privacy: device-only stays on device')?.status).toBe('PASS');
  }, 60_000);

  it('without Gemini Nano: Auto goes to the shielded cloud and the device-only case is skipped', async () => {
    const env: Env = { deviceStatus: 'unavailable', online: true, config };
    const rows = await runSuite(STUDENT_CASES, { baseFactory: factory(false), env, timeoutMs: 20_000 });
    expect(rows.filter((r) => r.status === 'FAIL').map((r) => `${r.id} ${r.reason}`)).toEqual([]);
    expect(rows.filter((r) => r.path !== 'skipped').every((r) => r.path === 'in_cloud')).toBe(true);
    expect(rows.at(-1)!.status).toBe('SKIP');
  }, 60_000);

  it('a model that invents facts is caught by the faithfulness guard, not passed through', async () => {
    const env: Env = { deviceStatus: 'available', online: true, config };
    const lying: ModelFactory = (params) => {
      const base = factory(true)(params);
      const schema = params.onDeviceParams?.promptOptions?.responseConstraint;
      if (schema !== SHEET_SCHEMA) return base;
      return { ...base, generateContent: (async () => ({ response: { text: () => JSON.stringify({ title: 'x', tldr: 'Invented in 1999 by Dijkstra.', exam: ['Worth 42 marks.'] }), inferenceSource: 'on_device' } })) as unknown as ModelLike['generateContent'] };
    };
    const row = await runCase(STUDENT_CASES[0], { baseFactory: lying, env, timeoutMs: 20_000 });
    const sheet = row.checks.find((c) => c.name.startsWith('sheet'))!;
    // Every invented item is removed, so nothing is left: reported as a failure to make a sheet, never as a faithful pass.
    expect(sheet.status).toBe('FAIL');
  }, 30_000);
});
