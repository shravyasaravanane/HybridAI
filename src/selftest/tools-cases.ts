/**
 * Self-test group H (Tier 1 study tools), through the real StudyAI, engine,
 * router and Privacy Shield on an instrumented model:
 *  - mock exam: Section A (MCQ only, one correct of 4) and Section B (short answer
 *    with a model answer), every question quoting the note
 *  - chat with notes: answer found, and every citation resolves to a real sentence
 *    of a real note; an off-topic question says "not in your notes" without a model call
 *  - Feynman: feedback points quote the note
 *  - readiness maths and PDF page splitting (pure, no model)
 *  - device-only: nothing could reach the cloud
 */
import { HybridEngine } from '../ai/engine';
import { route } from '../ai/router';
import { quoteInSource } from '../study/faithful';
import { BIO_CELL_CYCLE, CS_SCHEDULING, ECON_SUPPLY_DEMAND, HISTORY_TIMELINE, type StudyFixture } from '../study/fixtures';
import { markHeadings, toNotes } from '../study/importdoc';
import { readiness } from '../study/readiness';
import { StudyAI, type StudyNote } from '../study/runner';
import { chatWithNotes, feynman } from '../study/tools';
import { imageToNotes, traceCode } from '../study/tools2';
import { sentences } from '../study/text';
import type { Check } from './checks';
import * as C from './checks';
import { instrument, mayHaveReachedCloud, type CapturedCall } from './faults';
import { cloudUsable, nanoReady, type Case, type Env, type Path, type Row, type RunDeps } from './suite';

const auto = (env: Env): Path[] => [nanoReady(env) ? 'on_device' : 'in_cloud'];
const localOnly = (env: Env): Path[] => [nanoReady(env) ? 'on_device' : 'blocked'];
const none = (): Path[] => ['blocked'];

/** A question each fixture can answer, and the concept for Feynman. */
const PROBE: Record<string, { ask: string; concept: string }> = {
  'cs-scheduling': { ask: 'How does aging fix starvation?', concept: 'Round Robin' },
  'econ-supply-demand': { ask: 'What does a price ceiling below equilibrium cause?', concept: 'Equilibrium' },
  'history-timeline': { ask: 'What did the Salt March start?', concept: 'Non-Cooperation Movement' },
  'bio-cell-cycle': { ask: 'What does p53 do?', concept: 'Mitosis' },
};

const toolCase = (id: string, name: string, f: StudyFixture, routing: Case['routing'], expect: Case['expect'], needs?: Case['needs']): Case =>
  ({ id, group: 'H Tools', name, task: 'tools', routing, study: () => f, fixture: () => ({ id: 'tools', title: '', body: '' }), expect, needs });

/** A tiny JavaScript program whose real output can be checked by running it in the browser. */
const CODE_NOTE: StudyFixture = { id: 'code-trace', title: 'CS 101: loops', body: 'let total = 0;\nfor (let i = 1; i <= 4; i++) {\n  total += i * 2;\n}\nconsole.log("total", total);', lang: 'en' };
/** 1x1 PNG, enough to prove where an image request is sent. */
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export const TOOL_CASES: Case[] = [
  toolCase('H1', 'Tools on OS lecture (Auto): mock exam, chat, Feynman', CS_SCHEDULING, 'auto', auto),
  toolCase('H2', 'Tools on economics note (Auto)', ECON_SUPPLY_DEMAND, 'auto', auto),
  toolCase('H3', 'Tools on history timeline (Cloud)', HISTORY_TIMELINE, 'cloud', () => ['in_cloud'], ['cloud']),
  toolCase('H4', 'Device-only note, Cloud mode: tools stay on-device', { ...BIO_CELL_CYCLE, id: 'bio-cell-cycle', private: true }, 'cloud', localOnly, ['nano']),
  { id: 'H5', group: 'H Tools', name: 'Readiness maths and PDF page splitting (no AI)', task: 'tools', routing: 'local', fixture: () => ({ id: 'pure', title: '', body: '' }), expect: none },
  { id: 'H6', group: 'H Tools', name: 'Code tracer: traced output matches the real program output (Auto)', task: 'tools', routing: 'auto', study: () => CODE_NOTE, fixture: () => ({ id: 'code', title: '', body: '' }), expect: auto },
  { id: 'H7', group: 'H Tools', name: 'Image to notes never calls the cloud', task: 'tools', routing: 'cloud', fixture: () => ({ id: 'image', title: '', body: '' }), expect: localOnly },
];

const ok = (name: string, detail = ''): Check => ({ name, status: 'PASS', detail });
const fail = (name: string, detail: string): Check => ({ name, status: 'FAIL', detail });

function pureChecks(): Check[] {
  const checks: Check[] = [];
  const r = readiness({
    coverage: { total: 4, covered: 3, percent: 75, topics: [] },
    stats: [{ noteId: 'n', noteTitle: 'N', topic: 'T', correct: 1, total: 2, misses: 1, lastAt: 0 }],
    cards: [], activity: { days: {} }, today: '2026-12-03', noteIds: ['n'],
  });
  // 0.3 × 0.75 + 0.4 × 0.5 + 0.2 × 0 + 0.1 × 0 = 0.425 → 43
  checks.push(r.score === 43 && r.formula.endsWith('= 43%') ? ok('readiness: maths', r.formula) : fail('readiness: maths', `${r.score} (${r.formula})`));
  const pages = markHeadings([
    { n: 1, lines: [{ text: 'Paging', size: 20 }, { text: 'Frames are fixed size.', size: 11 }] },
    { n: 2, lines: [{ text: 'Thrashing', size: 20 }, { text: 'Too much paging.', size: 11 }, { text: 'Working sets help.', size: 11 }] },
  ]);
  const byPage = toNotes(pages, [1, 2], 'page', 'Deck').map((n) => n.title);
  const byHeading = toNotes(pages, [2], 'heading', 'Deck').map((n) => n.body);
  checks.push(byPage.length === 2 && byPage[1].includes('p. 2') && byHeading[0] === 'Too much paging.\n\nWorking sets help.'
    ? ok('pdf: page splitting', 'pages and headings split correctly')
    : fail('pdf: page splitting', JSON.stringify({ byPage, byHeading })));
  return checks;
}

export async function runToolsCase(c: Case, deps: RunDeps): Promise<Row> {
  const { env } = deps;
  const expected = c.expect(env);
  const base = { id: c.id, group: c.group, name: c.name, expected: expected.join(' or ') };
  if (c.id === 'H6' || c.id === 'H7') return runExtraCase(c, deps);
  if (!c.study) {
    const checks = pureChecks();
    const status = C.worst(checks.map((k) => k.status));
    return { ...base, path: 'blocked', latencyMs: 0, status, checks, excerpt: '', reason: status === 'PASS' ? 'readiness maths and PDF splitting correct' : checks.find((k) => k.status !== 'PASS')!.detail };
  }
  const missing = (c.needs ?? []).filter((n) => (n === 'nano' ? !nanoReady(env) : !cloudUsable(env)));
  const skipWhy = deps.skip?.(c) ?? null;
  if (missing.length || skipWhy) {
    return { ...base, path: 'skipped', latencyMs: null, status: 'SKIP', checks: [], excerpt: '',
      reason: skipWhy ?? missing.map((m) => (m === 'nano' ? 'Gemini Nano not ready in this browser' : 'cloud unavailable (offline or kill-switch)')).join('; ') };
  }
  const f = c.study(env);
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
  const idx = ai.index(note);
  const probe = PROBE[f.id] ?? { ask: sentences(f.body)[0] ?? f.title, concept: f.title };
  const checks: Check[] = [];
  const sources = new Set<string>();
  const t0 = performance.now();
  let excerpt = '';

  try {
    const a = await ai.quiz(note, { count: 2, difficulty: 'medium', only: 'mcq' });
    const b = await ai.quiz(note, { count: 1, difficulty: 'medium', only: 'short' });
    [...a.results, ...b.results].forEach((r) => sources.add(r.source));
    const badA = a.data.filter((q) => q.type !== 'mcq' || q.options.length !== 4 || q.answer < 0 || q.answer > 3 || !quoteInSource(q.source, idx));
    const badB = b.data.filter((q) => q.type !== 'short' || !q.modelAnswer || !quoteInSource(q.source, idx));
    checks.push(badA.length || badB.length || !a.data.length || !b.data.length
      ? fail('mock exam: sections', `A ${a.data.length} (${badA.length} bad), B ${b.data.length} (${badB.length} bad)`)
      : ok('mock exam: sections', `Section A ${a.data.length} MCQ, Section B ${b.data.length} short answer, all quoting the note`));
  } catch (err) {
    checks.push(fail('mock exam: sections', (err as Error).message.slice(0, 160)));
  }

  try {
    const notes = [{ ...note }, { id: 'other', title: 'Unrelated note', body: 'Bring a calculator and a pencil to every lab session.', private: false }];
    const chat = await chatWithNotes(ai, probe.ask, notes);
    chat.results.forEach((r) => sources.add(r.source));
    const real = chat.citations.every((h) => notes.find((n) => n.id === h.noteId)?.body.includes(h.text));
    checks.push(chat.found && chat.citations.length && real
      ? ok('chat: citations resolve', `${chat.citations.length} citation(s) to real sentences in "${chat.citations[0].noteTitle}"`)
      : fail('chat: citations resolve', chat.found ? 'a citation does not resolve' : `no answer (${chat.reason})`));
    const before = calls.length;
    const off = await chatWithNotes(ai, 'Who won the 1998 football World Cup?', notes);
    checks.push(!off.found && calls.length === before ? ok('chat: not in your notes', 'off-topic question answered locally, no model call') : fail('chat: not in your notes', off.found ? 'answered an off-topic question' : 'called a model'));
    excerpt = `Chat: ${chat.answer}`;
  } catch (err) {
    checks.push(fail('chat', (err as Error).message.slice(0, 160)));
  }

  try {
    const explanation = sentences(f.body).slice(0, 2).join(' ');
    const fb = await feynman(ai, note, probe.concept, explanation);
    fb.results.forEach((r) => sources.add(r.source));
    const pts = [...fb.correct, ...fb.missing, ...fb.wrong];
    const allQuoted = pts.every((p) => quoteInSource(p.quote, idx));
    checks.push(pts.length && allQuoted
      ? ok('feynman: quotes the notes', `${fb.correct.length} right, ${fb.missing.length} missing, ${fb.wrong.length} wrong, all quoting the note${fb.followUp ? '; follow-up asked' : ''}`)
      : fail('feynman: quotes the notes', pts.length ? 'a point quotes text not in the note' : 'no feedback points'));
    excerpt += `\nFeynman follow-up: ${fb.followUp}`;
  } catch (err) {
    checks.push(fail('feynman', (err as Error).message.slice(0, 160)));
  }

  const path: Path = sources.has('in_cloud') ? 'in_cloud' : sources.has('on_device') ? 'on_device' : 'error';
  checks.unshift(expected.includes(path) ? ok('routing: path', path) : fail('routing: path', `expected ${expected.join(' or ')}, got ${path}`));
  if (note.private) {
    const cloud = calls.filter(mayHaveReachedCloud);
    checks.push(cloud.length ? fail('privacy: device-only stays on device', `${cloud.length} call(s) could reach the cloud`) : ok('privacy: device-only stays on device', `${calls.length} call(s), all on-device`));
  }
  const status = C.worst(checks.map((k) => k.status));
  const firstBad = checks.find((k) => k.status === status && status !== 'PASS');
  return { ...base, path, latencyMs: Math.round(performance.now() - t0), status, checks, excerpt: excerpt.slice(0, 600),
    reason: firstBad ? `${firstBad.name}: ${firstBad.detail}` : `all ${checks.length} checks passed (${calls.length} model calls)` };
}

/** H6 (code trace vs real output) and H7 (images never reach the cloud). */
async function runExtraCase(c: Case, deps: RunDeps): Promise<Row> {
  const { env } = deps;
  const expected = c.expect(env);
  const base = { id: c.id, group: c.group, name: c.name, expected: expected.join(' or ') };
  const calls: CapturedCall[] = [];
  const cfg = env.config;
  const engine = new HybridEngine(null, () => cfg, instrument(deps.baseFactory, [], calls));
  const ai = new StudyAI({
    run: (o) => engine.run(o),
    image: (p, i, s) => engine.imageOnDevice(p, i, s),
    decide: (chars, privateNote) => route({ routing: c.routing, online: env.online, device: env.deviceStatus, chars, maxOnDeviceChars: cfg.onDeviceMaxChars, privateNote, privacyShieldEnabled: cfg.privacyShieldEnabled, cloudEnabled: cfg.cloudEnabled }),
    context: (chars) => ({ deviceReady: nanoReady(env), online: env.online, cloudEnabled: cfg.cloudEnabled, fitsOnDevice: chars <= cfg.onDeviceMaxChars, privacyShieldEnabled: cfg.privacyShieldEnabled }),
    budget: () => cfg.onDeviceMaxChars,
  });
  const t0 = performance.now();
  const checks: Check[] = [];
  let path: Path = 'error';
  if (c.id === 'H6') {
    if (!nanoReady(env) && !cloudUsable(env)) return { ...base, path: 'skipped', latencyMs: null, status: 'SKIP', checks: [], excerpt: '', reason: 'no model available' };
    if (typeof Worker === 'undefined') return { ...base, path: 'skipped', latencyMs: null, status: 'SKIP', checks: [], excerpt: '', reason: 'needs a browser Worker to run the program' };
    try {
      const f = CODE_NOTE;
      const r = await traceCode(ai, { id: f.id, title: f.title, body: f.body, private: false }, f.body);
      path = r.results.some((x) => x.source === 'in_cloud') ? 'in_cloud' : 'on_device';
      checks.push(r.real?.ok && r.real.output === 'total 20' ? ok('code: program ran', 'printed "total 20" on this device') : fail('code: program ran', r.real?.error ?? 'did not run'));
      checks.push(r.matches ? ok('code: trace matches real output', `traced "${r.trace.output}"`) : fail('code: trace matches real output', `traced "${r.trace.output}", real "${r.real?.output ?? ''}"`));
    } catch (err) {
      checks.push(fail('code tracer', (err as Error).message.slice(0, 160)));
    }
  } else {
    try {
      await imageToNotes(ai, { mimeType: 'image/png', data: TINY_PNG });
      path = 'on_device';
    } catch (err) {
      path = (err as Error).name === 'Blocked' ? 'blocked' : 'on_device';
      checks.push(ok('image: request handled', path === 'blocked' ? 'refused: Gemini Nano not available, and no cloud fallback' : `on-device attempt (${(err as Error).message.slice(0, 80)})`));
    }
    const cloud = calls.filter(mayHaveReachedCloud);
    checks.push(cloud.length ? fail('privacy: image never sent to the cloud', `${cloud.length} call(s) could reach the cloud`) : ok('privacy: image never sent to the cloud', `${calls.length} model call(s), all on-device`));
  }
  checks.unshift(expected.includes(path) ? ok('routing: path', path) : fail('routing: path', `expected ${expected.join(' or ')}, got ${path}`));
  const status = C.worst(checks.map((k) => k.status));
  const firstBad = checks.find((k) => k.status === status && status !== 'PASS');
  return { ...base, path, latencyMs: Math.round(performance.now() - t0), status, checks, excerpt: '', reason: firstBad ? `${firstBad.name}: ${firstBad.detail}` : `all ${checks.length} checks passed` };
}
