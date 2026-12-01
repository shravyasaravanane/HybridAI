/**
 * Self-test group G (student mode): for every university fixture and path,
 * runs the real StudyAI on the real HybridEngine, router, fallback chain and
 * Privacy Shield (instrumented model factory), and checks:
 *  - study sheet: schema pass and faithfulness pass (no unsupported numbers or names)
 *  - quiz: every question valid (4 distinct options with one correct for MCQ) and its
 *    source quote really in the note
 *  - "Why not?": an explanation for a deliberately wrong answer is returned
 *  - diagram: JSON valid (≤ 25 nodes, links to real nodes) for the best diagram type
 *  - routing path, and that device-only notes never reach the cloud
 * Nothing is saved: in-memory notes, no Firestore, no Insights, no local study data.
 */
import { HybridEngine } from '../ai/engine';
import { route } from '../ai/router';
import { MAX_NODES, suggestDiagram, type DiagramKind } from '../study/diagram';
import { checkFacts, indexSource, quoteInSource } from '../study/faithful';
import { BIO_CELL_CYCLE, longFixture, STUDY_FIXTURES, type StudyFixture } from '../study/fixtures';
import { StudyAI, type StudyNote } from '../study/runner';
import { itemText, LIST_KEYS, normalizeSheet, type Sheet } from '../study/sheet';
import type { Check } from './checks';
import * as C from './checks';
import { instrument, mayHaveReachedCloud, type CapturedCall } from './faults';
import { cloudUsable, nanoReady, type Case, type Env, type Path, type Row, type RunDeps } from './suite';

const auto = (env: Env): Path[] => [nanoReady(env) ? 'on_device' : 'in_cloud'];
const localOnly = (env: Env): Path[] => [nanoReady(env) ? 'on_device' : 'blocked'];

function studentCase(id: string, name: string, fixture: (env: Env) => StudyFixture, routing: Case['routing'], expect: Case['expect'], needs?: Case['needs']): Case {
  return { id, group: 'G Student', name, task: 'student', routing, study: fixture, fixture: () => ({ id: 'student', title: '', body: '' }), expect, needs };
}

export const STUDENT_CASES: Case[] = [
  ...STUDY_FIXTURES.map((f, i) => studentCase(`G${i + 1}`, `${f.title} (Auto)`, () => f, 'auto', auto)),
  studentCase(`G${STUDY_FIXTURES.length + 1}`, 'Very long note, 3x budget, map-reduce (Auto)', (env) => longFixture(env.config.onDeviceMaxChars), 'auto', auto),
  ...STUDY_FIXTURES.slice(0, 6).map((f, i) => studentCase(`G${STUDY_FIXTURES.length + 2 + i}`, `${f.title} (Cloud)`, () => f, 'cloud', () => ['in_cloud'], ['cloud'])),
  studentCase(`G${STUDY_FIXTURES.length + 8}`, 'Device-only note, Cloud mode: everything stays on-device', () => ({ ...BIO_CELL_CYCLE, id: 'device-only', private: true }), 'cloud', localOnly, ['nano']),
];

const ok = (name: string, detail = ''): Check => ({ name, status: 'PASS', detail });
const warn = (name: string, detail: string): Check => ({ name, status: 'WARN', detail });
const fail = (name: string, detail: string): Check => ({ name, status: 'FAIL', detail });

function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out after ${Math.round(ms / 1000)} s`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

function sheetFacts(sheet: Sheet, idx: ReturnType<typeof indexSource>): string[] {
  const bad: string[] = [];
  const f = checkFacts(sheet.tldr, idx);
  bad.push(...f.unsupported);
  for (const k of LIST_KEYS) {
    if (k === 'questions') continue;
    for (const item of sheet[k] as unknown[]) bad.push(...checkFacts(itemText(k, item), idx).unsupported);
  }
  return [...new Set(bad)];
}

export async function runStudentCase(c: Case, deps: RunDeps): Promise<Row> {
  const { env } = deps;
  const expected = c.expect(env);
  const base = { id: c.id, group: c.group, name: c.name, expected: expected.join(' or ') };
  const missing = (c.needs ?? []).filter((n) => (n === 'nano' ? !nanoReady(env) : !cloudUsable(env)));
  const skipWhy = deps.skip?.(c) ?? null;
  if (missing.length || skipWhy) {
    return { ...base, path: 'skipped', latencyMs: null, status: 'SKIP', checks: [], excerpt: '',
      reason: skipWhy ?? missing.map((m) => (m === 'nano' ? 'Gemini Nano not ready in this browser' : 'cloud unavailable (offline or kill-switch)')).join('; ') };
  }

  const f = c.study!(env);
  const note: StudyNote = { id: f.id, title: f.title, body: f.body, private: Boolean(f.private) };
  const calls: CapturedCall[] = [];
  const cfg = env.config;
  const engine = new HybridEngine(null, () => cfg, instrument(deps.baseFactory, [], calls));
  const ai = new StudyAI({
    run: (o) => engine.run(o),
    decide: (chars, privateNote) => route({ routing: c.routing, online: env.online, device: env.deviceStatus, chars, maxOnDeviceChars: cfg.onDeviceMaxChars, privateNote, privacyShieldEnabled: cfg.privacyShieldEnabled, cloudEnabled: cfg.cloudEnabled }),
    context: (chars) => ({ deviceReady: nanoReady(env), online: env.online, cloudEnabled: cfg.cloudEnabled, fitsOnDevice: chars <= cfg.onDeviceMaxChars, privacyShieldEnabled: cfg.privacyShieldEnabled }),
    budget: () => cfg.onDeviceMaxChars,
  });
  const idx = indexSource(`${note.title}\n${note.body}`);
  const stageMs = Math.max(60_000, deps.timeoutMs ?? 60_000);
  const checks: Check[] = [];
  const sources = new Set<'on_device' | 'in_cloud'>();
  let excerpt = '';
  let blocked = '';
  const t0 = performance.now();

  // 1. Study sheet: schema + faithfulness (+ map-reduce for the long note)
  try {
    const run = await within(ai.sheet(note, 'sheet'), stageMs * 2);
    run.results.forEach((r) => sources.add(r.source));
    const schemaOk = normalizeSheet(run.data) !== null;
    checks.push(schemaOk ? ok('sheet: schema', `${run.results.length} call(s)`) : fail('sheet: schema', 'no usable study sheet'));
    const bad = sheetFacts(run.data, idx);
    checks.push(bad.length ? fail('sheet: faithful', `unsupported: ${bad.join(', ')}`) : ok('sheet: faithful', `no unsupported numbers or names${run.flagged.length ? `; guard removed ${run.flagged.length} invented item(s)${run.strictRetries ? ' after a stricter retry' : ''}` : ''}`));
    if (f.id === 'long-3x') checks.push(run.sections > 1 ? ok('sheet: map-reduce', `summarized ${run.sections} sections`) : fail('sheet: map-reduce', 'long note was not split'));
    if (f.mustKeep?.length) {
      const text = JSON.stringify(run.data).toLowerCase();
      const kept = f.mustKeep.filter((k) => text.includes(k.toLowerCase()));
      checks.push(kept.length >= Math.ceil(f.mustKeep.length / 2) ? ok('sheet: key facts', `${kept.length}/${f.mustKeep.length} kept`) : warn('sheet: key facts', `only ${kept.length}/${f.mustKeep.length} of ${f.mustKeep.join(', ')}`));
    }
    const all = JSON.stringify(run.data);
    checks.push(C.checkNoLatex(all));
    if (f.lang && f.lang !== 'en') checks.push(C.checkLanguage(`${run.data.tldr}\n${run.data.points.join('\n')}\n${run.data.concepts.map((x) => x.explain).join('\n')}`, f.lang));
    excerpt = `TL;DR: ${run.data.tldr}`;
  } catch (err) {
    const msg = (err as Error).message;
    if ((err as Error).name === 'Blocked') blocked = msg;
    checks.push(fail('sheet', msg.slice(0, 200)));
  }

  // 2. Quiz validity + 3. "Why not?" explanation
  if (!blocked) {
    try {
      const run = await within(ai.quiz(note, { count: 3, difficulty: 'medium' }), stageMs * 2);
      run.results.forEach((r) => sources.add(r.source));
      const problems: string[] = [];
      for (const q of run.data) {
        if (q.type === 'mcq' && (q.options.length !== 4 || new Set(q.options).size !== 4 || q.answer < 0 || q.answer > 3)) problems.push(`"${q.question.slice(0, 40)}" malformed`);
        if (!quoteInSource(q.source, idx)) problems.push(`"${q.question.slice(0, 40)}" source not in note`);
      }
      checks.push(problems.length ? fail('quiz: valid', problems.join('; ')) : ok('quiz: valid', `${run.data.length} question(s), types ${[...new Set(run.data.map((q) => q.type))].join('/')}, every source quote found in the note${run.rejected.length ? `; ${run.rejected.length} unsupported question(s) rejected` : ''}`));
      const q = run.data.find((x) => x.type !== 'short') ?? run.data[0];
      const wrong = q.type === 'short' ? 'I am not sure' : q.options[(q.answer + 1) % q.options.length];
      const ex = await within(ai.explain(note, q, wrong, 'why'), stageMs);
      sources.add(ex.result.source);
      checks.push(ex.data.correct || ex.data.wrong ? ok('why-not: explanation', `${(ex.data.correct || ex.data.wrong).slice(0, 80)}…`) : fail('why-not: explanation', 'empty'));
      if (ex.data.unsupported.length) checks.push(warn('why-not: faithful', `mentions ${ex.data.unsupported.join(', ')}`));
      excerpt += `\nQ: ${q.question}\nWhy: ${ex.data.correct}`;
    } catch (err) {
      checks.push(fail('quiz / why-not', (err as Error).message.slice(0, 200)));
    }
  }

  // 4. Diagram JSON valid
  if (!blocked) {
    const kind: DiagramKind = f.diagram ?? suggestDiagram(note.body);
    try {
      const run = await within(ai.diagram(note, kind), stageMs * 2);
      run.results.forEach((r) => sources.add(r.source));
      const d = run.data;
      const ids = new Set(d.nodes.map((n) => n.id));
      const linksOk = d.links.every((l) => ids.has(l.from) && ids.has(l.to));
      checks.push(d.nodes.length <= MAX_NODES && linksOk && (d.kind === 'table' ? d.rows.length > 0 : d.nodes.length >= 2)
        ? ok('diagram: valid JSON', `${kind}: ${d.kind === 'table' ? `${d.columns.length} columns × ${d.rows.length} rows` : `${d.nodes.length} nodes`}${run.strictRetries ? ' (after a stricter retry)' : ''}`)
        : fail('diagram: valid JSON', `${kind}: ${d.nodes.length} nodes, links ok: ${linksOk}`));
    } catch (err) {
      checks.push(fail('diagram: valid JSON', `${kind}: ${(err as Error).message.slice(0, 200)}`));
    }
  }

  // Routing and privacy
  const path: Path = blocked ? 'blocked' : sources.has('in_cloud') ? 'in_cloud' : sources.has('on_device') ? 'on_device' : 'error';
  checks.unshift(expected.includes(path) ? ok('routing: path', path) : fail('routing: path', `expected ${expected.join(' or ')}, got ${path}${blocked ? ` (${blocked.slice(0, 80)})` : ''}`));
  if (note.private) {
    const cloud = calls.filter(mayHaveReachedCloud);
    checks.push(cloud.length ? fail('privacy: device-only stays on device', `${cloud.length} call(s) could reach the cloud`) : ok('privacy: device-only stays on device', `${calls.length} call(s), all on-device`));
  }

  const latencyMs = Math.round(performance.now() - t0);
  const status = C.worst(checks.map((k) => k.status));
  const firstBad = checks.find((k) => k.status === status && status !== 'PASS');
  return { ...base, path, latencyMs, status, checks, excerpt: excerpt.slice(0, 600),
    reason: firstBad ? `${firstBad.name}: ${firstBad.detail}` : `all ${checks.length} checks passed (${calls.length} model calls)` };
}
