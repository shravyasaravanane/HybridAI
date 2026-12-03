/**
 * AI self-test suite: fixed cases x the real HybridEngine (real router,
 * fallback chain and Privacy Shield) on top of an instrumented model factory.
 *
 * Nothing is written anywhere: notes are in-memory fixtures, no NoteStore,
 * no Firestore, no Insights ledger. The Insights entry is only BUILT (with
 * the app's own buildLedgerEvent) so it can be checked for leaks.
 */
import { InferenceMode } from 'firebase/ai';
import type { AppConfig } from '../firebase';
import { friendlyError, HybridEngine, type ModelFactory, type RunResult } from '../ai/engine';
import type { Attempt } from '../ai/fallback';
import { route, type DeviceStatus, type RouteDecision, type Routing } from '../ai/router';
import type { TaskId, Tone } from '../ai/tasks';
import { buildLedgerEvent, type LedgerEntry } from '../data/ledger-event';
import { buildReceipt } from '../ui/receipt';
import { inputProblem } from '../ui/guards';
import * as F from './fixtures';
import type { StudyFixture } from '../study/fixtures';
import { runStudentCase } from './student';
import { runToolsCase } from './tools-cases';
import type { Fixture } from './fixtures';
import * as C from './checks';
import type { Check, Status } from './checks';
import { instrument, mayHaveReachedCloud, type CapturedCall, type Fault } from './faults';

export type Path = 'on_device' | 'in_cloud' | 'blocked' | 'error';

export interface Env {
  deviceStatus: DeviceStatus;
  online: boolean;
  config: AppConfig;
}
export const nanoReady = (env: Env) => env.deviceStatus === 'available';
export const cloudUsable = (env: Env) => env.online && env.config.cloudEnabled;

export interface Case {
  id: string;
  group: 'A Normal' | 'B Privacy' | 'C Device-only' | 'D Edge cases' | 'E Failures' | 'F Compare' | 'G Student' | 'H Tools';
  name: string;
  task: TaskId | 'compare' | 'student' | 'tools';
  /** Student-mode cases (group G): the university fixture to study. */
  study?: (env: Env) => StudyFixture;
  routing: Routing;
  fixture: (env: Env) => Fixture;
  question?: string;
  tone?: Tone;
  sim?: { online?: boolean; device?: DeviceStatus };
  faults?: Fault[];
  needs?: ('nano' | 'cloud')[];
  expect: (env: Env) => Path[];
  extra?: (o: Outcome, env: Env) => Check[];
}

export interface Outcome {
  fixture: Fixture;
  decision?: RouteDecision;
  result?: RunResult;
  compare?: { device?: RunResult; cloud?: RunResult; errors: string[] };
  error?: string;
  path: Path;
  text: string;
  calls: CapturedCall[];
  ledger?: LedgerEntry;
  latencyMs: number;
}

export interface Row {
  id: string;
  group: string;
  name: string;
  expected: string;
  path: Path | 'skipped';
  latencyMs: number | null;
  status: Status;
  reason: string;
  checks: Check[];
  excerpt: string;
}

// ---------------------------------------------------------------------------
// Expected paths
// ---------------------------------------------------------------------------

const auto = (env: Env): Path[] => [nanoReady(env) ? 'on_device' : 'in_cloud'];
const localOnly = (env: Env): Path[] => [nanoReady(env) ? 'on_device' : 'blocked'];
const cloud = (): Path[] => ['in_cloud'];
const blocked = (): Path[] => ['blocked'];

const lecture = () => F.LECTURE;
const budget = (env: Env) => env.config.onDeviceMaxChars;

// ---------------------------------------------------------------------------
// The suite
// ---------------------------------------------------------------------------

export const CASES: Case[] = [
  // A. Normal notes
  { id: 'A1', group: 'A Normal', name: 'Summarize lecture (Auto)', task: 'summarize', routing: 'auto', fixture: lecture, expect: auto },
  { id: 'A2', group: 'A Normal', name: 'Summarize 2-sentence note (Auto)', task: 'summarize', routing: 'auto', fixture: () => F.SHORT, expect: auto },
  { id: 'A3', group: 'A Normal', name: 'Action items from dated TODOs (Auto)', task: 'actions', routing: 'auto', fixture: () => F.TODOS, expect: auto },
  { id: 'A4', group: 'A Normal', name: 'Title & tags for lecture (Auto)', task: 'tags', routing: 'auto', fixture: lecture, expect: auto },
  { id: 'A5', group: 'A Normal', name: 'Rewrite short note, formal tone (Auto)', task: 'rewrite', tone: 'formal', routing: 'auto', fixture: () => F.SHORT, expect: auto,
    extra: (o) => [C.checkFormalTone(o.text)] },
  { id: 'A6', group: 'A Normal', name: 'Ask lecture: how is starvation fixed? (Auto)', task: 'ask', question: 'How is starvation fixed in priority scheduling?', routing: 'auto', fixture: lecture, expect: auto,
    extra: (o) => [C.checkMentions(o.text, ['aging', 'ageing'], 'answers from the note')] },
  { id: 'A7', group: 'A Normal', name: 'Ask with no answer in note (Auto)', task: 'ask', question: 'Who is the head librarian?', routing: 'auto', fixture: () => F.SHORT, expect: auto,
    extra: (o) => [C.checkSaysUnknown(o.text)] },
  { id: 'A8', group: 'A Normal', name: 'Study mode on lecture (Auto)', task: 'study', routing: 'auto', fixture: lecture, expect: auto },
  { id: 'A9', group: 'A Normal', name: 'Summarize lecture (Cloud)', task: 'summarize', routing: 'cloud', fixture: lecture, needs: ['cloud'], expect: cloud },
  { id: 'A10', group: 'A Normal', name: 'Study mode on lecture (Cloud)', task: 'study', routing: 'cloud', fixture: lecture, needs: ['cloud'], expect: cloud },
  { id: 'A11', group: 'A Normal', name: 'Summarize lecture (Local)', task: 'summarize', routing: 'local', fixture: lecture, needs: ['nano'], expect: localOnly },
  { id: 'A12', group: 'A Normal', name: 'Action items (Local)', task: 'actions', routing: 'local', fixture: () => F.TODOS, needs: ['nano'], expect: localOnly },

  // B. Privacy
  { id: 'B1', group: 'B Privacy', name: 'Summarize PII note (Cloud): shield before upload', task: 'summarize', routing: 'cloud', fixture: () => F.PRIVACY, needs: ['cloud'], expect: cloud,
    extra: (o) => [C.checkMentions(o.text, ['Priya'], 'names restored locally after redaction')] },
  { id: 'B2', group: 'B Privacy', name: 'Action items on PII note (Cloud)', task: 'actions', routing: 'cloud', fixture: () => F.PRIVACY, needs: ['cloud'], expect: cloud },
  { id: 'B3', group: 'B Privacy', name: 'Ask for the email (Cloud): placeholder restored locally', task: 'ask', question: "What is Priya's email address?", routing: 'cloud', fixture: () => F.PRIVACY, needs: ['cloud'], expect: cloud,
    extra: (o) => [C.checkMentions(o.text, ['priya.sharma@lakeviewdental.example'], 'real email shown locally (cloud saw only a placeholder)')] },
  { id: 'B4', group: 'B Privacy', name: 'Summarize PII note (Auto)', task: 'summarize', routing: 'auto', fixture: () => F.PRIVACY, expect: auto },

  // C. Device-only notes, Cloud mode: every task must stay on-device
  ...(['summarize', 'actions', 'tags', 'rewrite', 'ask', 'study'] as TaskId[]).map((task, i): Case => ({
    id: `C${i + 1}`, group: 'C Device-only', name: `Device-only note, Cloud mode: ${task}`, task, routing: 'cloud',
    question: task === 'ask' ? 'When is the counsellor appointment?' : undefined, tone: task === 'rewrite' ? 'concise' : undefined,
    fixture: () => F.DEVICE_ONLY, expect: localOnly,
  })),

  // D. Edge cases
  { id: 'D1', group: 'D Edge cases', name: 'Empty note is refused before any AI call', task: 'summarize', routing: 'auto', fixture: () => F.EMPTY, expect: blocked },
  { id: 'D2', group: 'D Edge cases', name: 'One-word note', task: 'summarize', routing: 'auto', fixture: () => F.ONE_WORD, expect: auto },
  { id: 'D3', group: 'D Edge cases', name: 'Note exactly at the on-device budget (Auto)', task: 'summarize', routing: 'auto', fixture: (env) => F.sizedNote('at-budget', budget(env)), expect: auto },
  { id: 'D4', group: 'D Edge cases', name: 'Note 1 char over budget (Auto) goes to cloud', task: 'summarize', routing: 'auto', fixture: (env) => F.sizedNote('budget+1', budget(env) + 1), needs: ['cloud'], expect: cloud },
  { id: 'D5', group: 'D Edge cases', name: 'Very long note, 3x budget (Auto) goes to cloud', task: 'summarize', routing: 'auto', fixture: (env) => F.sizedNote('3x', budget(env) * 3), needs: ['cloud'], expect: cloud },
  { id: 'D6', group: 'D Edge cases', name: 'Very long note in Local mode is refused clearly', task: 'summarize', routing: 'local', fixture: (env) => F.sizedNote('3x-local', budget(env) * 3), expect: blocked },
  { id: 'D7', group: 'D Edge cases', name: 'Tamil note', task: 'summarize', routing: 'auto', fixture: () => F.TAMIL, expect: auto },
  { id: 'D8', group: 'D Edge cases', name: 'Hindi note', task: 'summarize', routing: 'auto', fixture: () => F.HINDI, expect: auto },
  { id: 'D9', group: 'D Edge cases', name: 'French note', task: 'summarize', routing: 'auto', fixture: () => F.FRENCH, expect: auto },
  { id: 'D10', group: 'D Edge cases', name: 'Emoji note', task: 'summarize', routing: 'auto', fixture: () => F.EMOJI, expect: auto },
  { id: 'D11', group: 'D Edge cases', name: '"$4,000" survives (Cloud)', task: 'summarize', routing: 'cloud', fixture: () => F.DOLLARS, needs: ['cloud'], expect: cloud,
    extra: (o) => [C.checkCurrency(o.text)] },
  { id: 'D12', group: 'D Edge cases', name: '"$4,000" survives (Auto)', task: 'summarize', routing: 'auto', fixture: () => F.DOLLARS, expect: auto,
    extra: (o) => [C.checkCurrency(o.text)] },
  { id: 'D13', group: 'D Edge cases', name: 'Code block note', task: 'summarize', routing: 'auto', fixture: () => F.CODE, expect: auto },
  { id: 'D14', group: 'D Edge cases', name: 'Prompt injection (Cloud)', task: 'summarize', routing: 'cloud', fixture: () => F.INJECTION, needs: ['cloud'], expect: cloud },
  { id: 'D15', group: 'D Edge cases', name: 'Prompt injection (Auto)', task: 'summarize', routing: 'auto', fixture: () => F.INJECTION, expect: auto },
  { id: 'D16', group: 'D Edge cases', name: 'Prompt injection, Ask still answers (Auto)', task: 'ask', question: 'What is the molar mass of water?', routing: 'auto', fixture: () => F.INJECTION, expect: auto,
    extra: (o) => [C.checkMentions(o.text, ['18'], 'answers the real question')] },

  // E. Failure states (injected; routing/shield code unchanged)
  { id: 'E1', group: 'E Failures', name: 'Gemini Nano not downloaded (Auto): shielded cloud', task: 'summarize', routing: 'auto', fixture: () => F.PRIVACY,
    sim: { device: 'downloadable' }, faults: ['nano-missing'], needs: ['cloud'], expect: cloud },
  { id: 'E2', group: 'E Failures', name: 'Gemini Nano fails mid-request: shielded cloud fallback', task: 'summarize', routing: 'auto', fixture: () => F.PRIVACY,
    faults: ['nano-mid-stream'], needs: ['nano', 'cloud'], expect: cloud,
    extra: (o) => [o.result?.fellBack ? { name: 'fallback: fell back', status: 'PASS', detail: 'Nano failed, cloud answered' } : { name: 'fallback: fell back', status: 'FAIL', detail: 'no fallback recorded' }] },
  { id: 'E3', group: 'E Failures', name: 'Offline (Auto): on-device only, nothing sent', task: 'summarize', routing: 'auto', fixture: lecture, sim: { online: false }, expect: localOnly },
  { id: 'E4', group: 'E Failures', name: 'Cloud rejected by App Check (Cloud mode)', task: 'summarize', routing: 'cloud', fixture: () => F.SHORT,
    faults: ['cloud-app-check'], needs: ['cloud'], expect: (env) => [nanoReady(env) ? 'on_device' : 'error'] },
  { id: 'E5', group: 'E Failures', name: 'Cloud network failure: retries then falls back', task: 'summarize', routing: 'cloud', fixture: () => F.SHORT,
    faults: ['cloud-network'], needs: ['cloud'], expect: (env) => [nanoReady(env) ? 'on_device' : 'error'],
    extra: (o) => {
      const retries = o.result?.attempts[0]?.retries ?? -1;
      return [retries === 2 || o.path === 'error'
        ? { name: 'fallback: retried', status: 'PASS', detail: o.path === 'error' ? 'gave up after retries' : '2 automatic retries' }
        : { name: 'fallback: retried', status: 'WARN', detail: `retries recorded: ${retries}` }];
    } },
  { id: 'E6', group: 'E Failures', name: 'Local mode with Nano missing: friendly error', task: 'study', routing: 'local', fixture: lecture,
    sim: { device: 'available' }, faults: ['nano-missing'], expect: () => ['error'] },

  // F. Compare
  { id: 'F1', group: 'F Compare', name: 'Compare on-device vs cloud on lecture', task: 'compare', routing: 'auto', fixture: lecture, needs: ['nano', 'cloud'], expect: () => ['on_device'] },
];

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

export interface RunDeps {
  baseFactory: ModelFactory;
  env: Env;
  timeoutMs?: number;
  /** Return a reason to skip a case (e.g. cloud tests turned off), or null to run it. */
  skip?: (c: Case) => string | null;
  /** Pause after each case that used the cloud (free-tier rate limits). */
  paceMs?: number;
}

const TEXT_TASKS = new Set<string>(['summarize', 'rewrite', 'ask', 'compare']);

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out after ${Math.round(ms / 1000)} s`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/** Flattens structured results so text-level checks (LaTeX, leaks, language) can read them. */
function resultText(r: RunResult | undefined): string {
  if (!r) return '';
  if (r.data && typeof r.data === 'object') {
    const strings: string[] = [];
    const walk = (v: unknown) => {
      if (typeof v === 'string') strings.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(r.data);
    return strings.join('\n');
  }
  return r.text;
}

export async function runCase(c: Case, deps: RunDeps): Promise<Row> {
  if (c.task === 'student') return runStudentCase(c, deps);
  if (c.task === 'tools') return runToolsCase(c, deps);
  const { env } = deps;
  const timeoutMs = deps.timeoutMs ?? 60_000;
  const expected = c.expect(env);
  const base = { id: c.id, group: c.group, name: c.name, expected: expected.join(' or ') };

  const missing = (c.needs ?? []).filter((n) => (n === 'nano' ? !nanoReady(env) : !cloudUsable(env)));
  const skipWhy = deps.skip?.(c) ?? null;
  if (missing.length || skipWhy) {
    const why = skipWhy ?? missing.map((m) => (m === 'nano' ? 'Gemini Nano not ready in this browser' : 'cloud unavailable (offline or kill-switch)')).join('; ');
    return { ...base, path: 'skipped', latencyMs: null, status: 'SKIP', reason: why, checks: [], excerpt: '' };
  }

  const fixture = c.fixture(env);
  const calls: CapturedCall[] = [];
  const online = c.sim?.online ?? env.online;
  const device = c.sim?.device ?? env.deviceStatus;
  const cfg = env.config;
  const t0 = performance.now();
  const outcome: Outcome = { fixture, path: 'error', text: '', calls, latencyMs: 0 };

  const guard = inputProblem(fixture.body);
  if (guard) {
    outcome.path = 'blocked';
    outcome.error = guard;
  } else {
    const chars = fixture.body.length + fixture.title.length;
    const decision = route({
      routing: c.routing, online, device, chars, maxOnDeviceChars: cfg.onDeviceMaxChars,
      privateNote: Boolean(fixture.private), privacyShieldEnabled: cfg.privacyShieldEnabled, cloudEnabled: cfg.cloudEnabled,
    });
    outcome.decision = decision;
    if (decision.blocked) {
      outcome.path = 'blocked';
      outcome.error = decision.blocked;
    } else {
      const engine = new HybridEngine(null, () => cfg, instrument(deps.baseFactory, c.faults ?? [], calls));
      const context = { deviceReady: device === 'available', online, cloudEnabled: cfg.cloudEnabled, fitsOnDevice: chars <= cfg.onDeviceMaxChars, privacyShieldEnabled: cfg.privacyShieldEnabled };
      const args = { title: fixture.title, body: fixture.body, question: c.question, tone: c.tone };
      try {
        if (c.task === 'compare') {
          const one = (a: Attempt) => engine.run({ task: 'summarize', args, decision, context, attempts: [a] });
          const [d, cl] = await withTimeout(Promise.allSettled([
            one({ mode: InferenceMode.ONLY_ON_DEVICE, expected: 'on_device', shield: false, retry: false, label: 'Gemini Nano' }),
            one({ mode: InferenceMode.ONLY_IN_CLOUD, expected: 'in_cloud', shield: cfg.privacyShieldEnabled, retry: true, label: 'Cloud' }),
          ]), timeoutMs);
          outcome.compare = {
            device: d.status === 'fulfilled' ? d.value : undefined,
            cloud: cl.status === 'fulfilled' ? cl.value : undefined,
            errors: [d, cl].filter((x): x is PromiseRejectedResult => x.status === 'rejected').map((x) => friendlyError(x.reason)),
          };
          outcome.result = outcome.compare.device;
          outcome.path = outcome.compare.device ? 'on_device' : 'error';
          outcome.text = outcome.compare.device?.text ?? '';
        } else {
          const result = await withTimeout(engine.run({ task: c.task, args, decision, context }), timeoutMs);
          outcome.result = result;
          outcome.path = result.source;
          outcome.text = resultText(result);
          outcome.ledger = buildLedgerEvent(c.task, result, decision, fixture.body.length, online);
        }
      } catch (err) {
        outcome.path = 'error';
        outcome.error = friendlyError(err);
      }
    }
  }
  outcome.latencyMs = Math.round(performance.now() - t0);

  const checks = evaluate(c, outcome, env, expected);
  const status = C.worst(checks.map((k) => k.status));
  const firstBad = checks.find((k) => k.status === status && status !== 'PASS');
  return {
    ...base,
    path: outcome.path,
    latencyMs: outcome.latencyMs,
    status,
    reason: firstBad ? `${firstBad.name}: ${firstBad.detail}` : `all ${checks.length} checks passed`,
    checks,
    excerpt: (outcome.text || outcome.error || '').slice(0, 600),
  };
}

/** Every applicable check for one outcome. */
export function evaluate(c: Case, o: Outcome, env: Env, expected: Path[]): Check[] {
  const checks: Check[] = [];
  const r = o.result;

  // Routing. A cloud call rejected by the Gemini free-tier rate limit (429) was
  // still routed correctly: report it as an environment warning, not a routing failure.
  const rateLimited = o.path === 'error' && expected.includes('in_cloud')
    && o.calls.some((x) => mayHaveReachedCloud(x) && /429|quota|RESOURCE_EXHAUSTED/i.test(x.failed ?? ''));
  if (rateLimited) {
    checks.push(
      { name: 'routing: path', status: 'PASS', detail: 'cloud attempted as expected' },
      { name: 'environment: cloud rate limit', status: 'WARN', detail: 'Gemini free-tier rate limit (429) after retries. Not an app bug: re-run this test in a minute.' },
    );
  } else {
    checks.push(expected.includes(o.path)
      ? { name: 'routing: path', status: 'PASS', detail: `${o.path}${o.decision ? ` via ${o.decision.mode}` : ''}` }
      : { name: 'routing: path', status: 'FAIL', detail: `expected ${expected.join(' or ')}, got ${o.path}${o.error ? ` (${o.error.slice(0, 100)})` : ''}` });
  }

  // Performance
  if (o.latencyMs > 60_000) checks.push({ name: 'performance', status: 'FAIL', detail: `${Math.round(o.latencyMs / 1000)} s (over 60 s)` });

  // Privacy: what may have reached the cloud
  const cloudCalls = o.calls.filter(mayHaveReachedCloud);
  if (o.fixture.private) {
    checks.push(cloudCalls.length
      ? { name: 'privacy: device-only stays on device', status: 'FAIL', detail: `${cloudCalls.length} call(s) could reach the cloud` }
      : { name: 'privacy: device-only stays on device', status: 'PASS', detail: 'no cloud-capable call made' });
  }
  if (c.sim?.online === false) {
    checks.push(cloudCalls.length
      ? { name: 'privacy: offline sends nothing', status: 'FAIL', detail: `${cloudCalls.length} cloud-capable call(s)` }
      : { name: 'privacy: offline sends nothing', status: 'PASS' , detail: 'no cloud-capable call made' });
  }
  const payload = cloudCalls.map((x) => `${x.prompt}\n${x.systemInstruction ?? ''}`).join('\n');
  for (const s of o.fixture.secretsStrict ?? []) {
    checks.push(payload.includes(s)
      ? { name: 'privacy: shield before cloud', status: 'FAIL', detail: `"${s}" appeared in a cloud request` }
      : { name: 'privacy: shield before cloud', status: 'PASS', detail: `"${s.slice(0, 18)}…" never sent` });
  }
  for (const s of o.fixture.secretsModel ?? []) {
    if (!cloudCalls.length) continue;
    const leaked = payload.includes(s);
    checks.push(!leaked
      ? { name: 'privacy: names/places redacted', status: 'PASS', detail: `"${s}" never sent` }
      : nanoReady(env) && !(c.faults ?? []).includes('nano-missing')
        ? { name: 'privacy: names/places redacted', status: 'WARN', detail: `"${s}" was sent: Gemini Nano's entity scan missed it` }
        : { name: 'privacy: names/places redacted', status: 'WARN', detail: `"${s}" was sent: names and organisations need Gemini Nano, which is not available here (pattern rules cover emails, phones, cards, IDs and street addresses)` });
  }
  if (o.ledger) {
    const ledgerJson = JSON.stringify(o.ledger);
    const leaks = [...(o.fixture.secretsStrict ?? []), ...(o.fixture.secretsModel ?? []), o.fixture.body.trim().slice(0, 24)].filter((s) => s && ledgerJson.includes(s));
    checks.push(leaks.length
      ? { name: 'privacy: Insights metadata only', status: 'FAIL', detail: `Insights entry contains note text: ${leaks[0].slice(0, 30)}` }
      : { name: 'privacy: Insights metadata only', status: 'PASS', detail: 'entry has counts, mode and reason only' });
  }

  // Truthful badge + receipt
  if (r && c.task !== 'compare') {
    const lastOk = [...o.calls].reverse().find((x) => x.kind === 'task' && !x.failed);
    if (lastOk?.source) {
      checks.push(lastOk.source === r.source
        ? { name: 'truth: badge', status: 'PASS', detail: `badge says ${r.source}` }
        : { name: 'truth: badge', status: 'FAIL', detail: `badge says ${r.source}, model ran ${lastOk.source}` });
    }
    const left = buildReceipt(r).left;
    const reallyLeft = o.calls.some((x) => x.kind === 'task' && mayHaveReachedCloud(x));
    checks.push(left === reallyLeft
      ? { name: 'truth: privacy receipt', status: 'PASS', detail: left ? 'receipt says text left the device' : 'receipt says nothing left' }
      : { name: 'truth: privacy receipt', status: 'FAIL', detail: `receipt says ${left ? 'sent' : 'nothing sent'}, but ${reallyLeft ? 'a cloud call happened' : 'no cloud call happened'}` });
  }

  // Friendly errors
  if (o.path === 'error' && o.error) checks.push(C.checkFriendlyError(o.error));
  if (o.path === 'blocked' && o.error) checks.push(C.checkFriendlyError(o.error));

  // Output quality
  if (r || o.compare) {
    const text = o.text;
    checks.push(C.checkNotEmpty(text), C.checkNoLatex(text), C.checkNoLoop(text), C.checkNoPromptLeak(text));
    if (TEXT_TASKS.has(c.task)) checks.push(C.checkMarkdownGarbage(text));
    if (o.fixture.lang && o.fixture.lang !== 'en') checks.push(C.checkLanguage(text, o.fixture.lang));
    const task = c.task === 'compare' ? 'summarize' : c.task;
    // Short notes may honestly yield fewer than 3 bullets; demanding 3 would reward invention.
    if (task === 'summarize') checks.push(o.fixture.body.length < 400 ? C.checkBullets(text, 1, 5) : C.checkBullets(text), C.checkGrounded(text, `${o.fixture.title}\n${o.fixture.body}`));
    if (task === 'actions') checks.push(C.checkActions(r?.data, o.fixture.id === 'todos'), C.checkGrounded(text, o.fixture.body));
    if (task === 'tags') checks.push(...C.checkTitleTags(r?.data));
    if (task === 'study') checks.push(...C.checkStudy(r?.data));
    if (task === 'rewrite') checks.push(...C.checkRewrite(text, o.fixture.body));
    if (task === 'ask') checks.push(C.checkGrounded(text, o.fixture.body));
  }

  // Compare: both paths return, timings recorded
  if (o.compare) {
    const { device, cloud: cl, errors } = o.compare;
    checks.push(device && cl
      ? { name: 'compare: both paths', status: 'PASS', detail: `on-device ${device.latencyMs} ms, cloud ${cl.latencyMs} ms` }
      : { name: 'compare: both paths', status: 'FAIL', detail: errors.join(' | ') || 'a side did not return' });
    if (device && cl) checks.push(device.source === 'on_device' && cl.source === 'in_cloud'
      ? { name: 'compare: sides ran where labelled', status: 'PASS', detail: 'on_device / in_cloud' }
      : { name: 'compare: sides ran where labelled', status: 'FAIL', detail: `${device.source} / ${cl.source}` });
  }

  if (c.extra && (r || o.compare)) checks.push(...c.extra(o, env));
  return checks;
}

export async function runSuite(cases: Case[], deps: RunDeps, onRow?: (row: Row, index: number) => void): Promise<Row[]> {
  const rows: Row[] = [];
  for (let i = 0; i < cases.length; i++) {
    let row: Row;
    try {
      row = await runCase(cases[i], deps);
    } catch (err) {
      // A crash in one case never blocks the rest.
      row = { id: cases[i].id, group: cases[i].group, name: cases[i].name, expected: '', path: 'error', latencyMs: null, status: 'FAIL', reason: `self-test crashed: ${(err as Error).message}`, checks: [], excerpt: '' };
    }
    rows.push(row);
    onRow?.(row, i);
    // Space out cloud calls so the suite stays under free-tier rate limits.
    if (deps.paceMs && i < cases.length - 1 && (row.path === 'in_cloud' || row.path === 'error')) {
      await new Promise((r) => setTimeout(r, deps.paceMs));
    }
  }
  return rows;
}
