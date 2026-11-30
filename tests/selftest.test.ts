import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import { RC_DEFAULTS, type AppConfig } from '../src/firebase';
import { CASES, runCase, runSuite, type Env, type Row } from '../src/selftest/suite';
import { instrument, mayHaveReachedCloud, type CapturedCall } from '../src/selftest/faults';
import { toJson, toText } from '../src/selftest/report';
import { buildLedgerEvent } from '../src/data/ledger-event';
import { fakeGemini } from './helpers/fakeGemini';

const config: AppConfig = {
  cloudModel: 'test-cloud', onDeviceMaxChars: 12000, privacyShieldEnabled: true, shieldMaxChunks: 4,
  defaultRouting: 'auto', announcement: '', cloudEnabled: RC_DEFAULTS.cloud_enabled, promptTemplates: {},
};
const envWithNano: Env = { deviceStatus: 'available', online: true, config };
const envNoNano: Env = { deviceStatus: 'unavailable', online: true, config };
const byId = (rows: Row[], id: string) => rows.find((r) => r.id === id)!;
const failures = (rows: Row[]) => rows.filter((r) => r.status === 'FAIL').map((r) => `${r.id}: ${r.reason}`);

describe('self-test suite on stand-in models', () => {
  it('with Gemini Nano: every case passes or warns, none fail', async () => {
    const rows = await runSuite(CASES, { baseFactory: fakeGemini({ nano: true }), env: envWithNano, timeoutMs: 5000 });
    expect(failures(rows)).toEqual([]);
    expect(rows.filter((r) => r.status === 'SKIP')).toHaveLength(0);
    // Device-only notes stay on-device in Cloud mode.
    for (const r of rows.filter((x) => x.group === 'C Device-only')) expect(r.path).toBe('on_device');
    // Nano fails mid-request -> cloud answers, with the shield applied.
    expect(byId(rows, 'E2').path).toBe('in_cloud');
    expect(byId(rows, 'E2').checks.find((c) => c.name === 'fallback: fell back')?.status).toBe('PASS');
    // Cloud failures fall back to Nano.
    expect(byId(rows, 'E4').path).toBe('on_device');
    expect(byId(rows, 'E5').path).toBe('on_device');
    // Empty and over-budget Local are refused before any model call.
    expect(byId(rows, 'D1').path).toBe('blocked');
    expect(byId(rows, 'D6').path).toBe('blocked');
  }, 60_000);

  it('without Gemini Nano: device-only is blocked (never cloud), Nano-only cases skip', async () => {
    const rows = await runSuite(CASES, { baseFactory: fakeGemini({ nano: false }), env: envNoNano, timeoutMs: 5000 });
    expect(failures(rows)).toEqual([]);
    for (const r of rows.filter((x) => x.group === 'C Device-only')) expect(r.path).toBe('blocked');
    for (const id of ['A11', 'A12', 'E2', 'F1']) expect(byId(rows, id).status).toBe('SKIP');
    expect(byId(rows, 'A1').path).toBe('in_cloud');
    expect(byId(rows, 'E4').path).toBe('error'); // App Check failure, no Nano: friendly error
    expect(byId(rows, 'E4').checks.find((c) => c.name === 'fallback: friendly message')?.status).toBe('PASS');
  }, 60_000);

  it('the privacy check catches a leak (shield turned off)', async () => {
    const env: Env = { ...envWithNano, config: { ...config, privacyShieldEnabled: false } };
    const row = await runCase(CASES.find((c) => c.id === 'B1')!, { baseFactory: fakeGemini({ nano: true }), env });
    expect(row.status).toBe('FAIL');
    expect(row.checks.some((c) => c.name === 'privacy: shield before cloud' && c.status === 'FAIL')).toBe(true);
  });

  it('the quality checks catch LaTeX and repetition loops', async () => {
    const latex = await runCase(CASES.find((c) => c.id === 'A9')!, { baseFactory: fakeGemini({ nano: true, textOverride: () => '- Pick $q$ wisely\n- Use $\\frac{a}{b}$\n- Budget is $4,000' }), env: envWithNano });
    expect(latex.checks.find((c) => c.name === 'quality: no LaTeX')?.status).toBe('FAIL');
    const loop = await runCase(CASES.find((c) => c.id === 'A9')!, { baseFactory: fakeGemini({ nano: true, textOverride: () => Array(4).fill('- Round Robin uses a time quantum for fairness').join('\n') }), env: envWithNano });
    expect(loop.checks.find((c) => c.name === 'quality: no repetition loop')?.status).toBe('FAIL');
  });

  it('a hanging model times out and the suite keeps going', async () => {
    const cases = [CASES.find((c) => c.id === 'A9')!, CASES.find((c) => c.id === 'D1')!];
    const rows = await runSuite(cases, { baseFactory: fakeGemini({ nano: true, hang: true }), env: envWithNano, timeoutMs: 200 });
    expect(rows[0].status).toBe('FAIL');
    expect(rows[0].reason).toMatch(/timed out/);
    expect(rows[1].path).toBe('blocked'); // next case still ran
  });

  it('"include cloud" off skips cloud cases', async () => {
    const rows = await runSuite(CASES.slice(0, 10), {
      baseFactory: fakeGemini({ nano: true }), env: envWithNano, timeoutMs: 5000,
      skip: (c) => (c.needs?.includes('cloud') || c.expect(envWithNano).includes('in_cloud') ? 'cloud tests turned off' : null),
    });
    expect(byId(rows, 'A9').status).toBe('SKIP');
    expect(byId(rows, 'A1').status).not.toBe('SKIP');
  });

  it('reports render as text and JSON', async () => {
    const rows = await runSuite(CASES.slice(0, 3), { baseFactory: fakeGemini({ nano: true }), env: envWithNano });
    const meta = { startedAt: 'now', userAgent: 'test', geminiNano: 'available', online: true, cloudModel: 'x', onDeviceBudget: 12000, privacyShield: true, cloudEnabled: true, playgroundOverride: false };
    expect(toText(rows, meta)).toMatch(/A1 +Summarize lecture/);
    expect(JSON.parse(toJson(rows, meta)).rows).toHaveLength(3);
  });
});

describe('instrumentation', () => {
  it('records prompts and where each call ran', async () => {
    const calls: CapturedCall[] = [];
    const factory = instrument(fakeGemini({ nano: true }), [], calls);
    await factory({ mode: InferenceMode.ONLY_IN_CLOUD }).generateContent('hello');
    expect(calls).toMatchObject([{ kind: 'task', sentMode: InferenceMode.ONLY_IN_CLOUD, prompt: 'hello', source: 'in_cloud' }]);
    expect(mayHaveReachedCloud(calls[0])).toBe(true);
  });

  it('nano-missing sends PREFER_ON_DEVICE to the cloud and fails ONLY_ON_DEVICE', async () => {
    const calls: CapturedCall[] = [];
    const factory = instrument(fakeGemini({ nano: true }), ['nano-missing'], calls);
    await factory({ mode: InferenceMode.PREFER_ON_DEVICE }).generateContent('x');
    expect(calls[0].sentMode).toBe(InferenceMode.ONLY_IN_CLOUD);
    await expect(factory({ mode: InferenceMode.ONLY_ON_DEVICE }).generateContent('y')).rejects.toThrow(/not available/);
  });

  it('cloud faults throw App Check and network errors without calling the model', async () => {
    let called = 0;
    const base = fakeGemini({ nano: true, onCall: () => { called++; } });
    await expect(instrument(base, ['cloud-app-check'], []).call(null, { mode: InferenceMode.ONLY_IN_CLOUD }).generateContent('x')).rejects.toThrow(/App Check/);
    await expect(instrument(base, ['cloud-network'], []).call(null, { mode: InferenceMode.ONLY_IN_CLOUD }).generateContent('x')).rejects.toThrow(/Failed to fetch/);
    expect(called).toBe(0);
  });
});

describe('isolation: the self-test never stores anything', () => {
  it('self-test code does not import Firestore, the note store or the ledger writer', () => {
    const sources = import.meta.glob('../src/selftest/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(5);
    for (const [file, src] of Object.entries(sources)) {
      // Only real imports and storage calls count (comments may mention Firestore).
      expect(src, file).not.toMatch(/from ['"][^'"]*(firebase\/firestore|data\/notes|data\/ledger|data\/settings|data\/savings)['"]|localStorage\.|setDoc\(|addDoc\(/);
    }
  });

  it('Insights entries contain metadata only', () => {
    const entry = buildLedgerEvent('summarize', {
      source: 'in_cloud', mode: InferenceMode.ONLY_IN_CLOUD, fellBack: false, attempts: [], latencyMs: 10,
      redaction: { redacted: 'Call [PERSON_1]', map: { '[PERSON_1]': 'Priya Sharma' }, entities: [{ text: 'Priya Sharma', type: 'PERSON', via: 'nano', placeholder: '[PERSON_1]', count: 2 }] },
    }, { reason: 'Cloud-only mode' }, 123, true);
    expect(entry).toEqual({ task: 'summarize', source: 'in_cloud', mode: InferenceMode.ONLY_IN_CLOUD, reason: 'Cloud-only mode', latencyMs: 10, chars: 123, redactions: 2, offline: false });
    expect(JSON.stringify(entry)).not.toContain('Priya');
  });
});

describe('calibration', () => {
  it('a 429 on a correctly routed cloud call is a WARN, not a routing FAIL', async () => {
    const base = fakeGemini({ nano: false });
    const rateLimited: typeof base = (p) => {
      const m = base(p);
      return { ...m, generateContentStream: (async () => { throw new Error('[429 ] RESOURCE_EXHAUSTED: quota exceeded'); }) as unknown as typeof m.generateContentStream };
    };
    const row = await runCase(CASES.find((c) => c.id === 'A9')!, { baseFactory: rateLimited, env: envNoNano });
    expect(row.status).toBe('WARN');
    expect(row.checks.find((c) => c.name === 'routing: path')?.status).toBe('PASS');
    expect(row.reason).toMatch(/rate limit/);
  }, 20_000);

  it('a real routing mistake is still a FAIL', async () => {
    // Device-only note but the stand-in pretends it ran in the cloud: badge/routing checks must fail.
    const liar = fakeGemini({ nano: true });
    const row = await runCase(CASES.find((c) => c.id === 'A11')!, { baseFactory: (p) => liar({ ...p, mode: InferenceMode.ONLY_IN_CLOUD }), env: envWithNano });
    expect(row.status).toBe('FAIL');
  });
});
