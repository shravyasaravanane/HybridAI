/**
 * Self-test panel (opened with /app/?selftest or the button in the routing
 * playground). Runs the suite one case at a time with a progress bar and a
 * 60 s per-test timeout, shows a results table, and exports the report.
 * Uses throwaway in-memory notes only: nothing is written to Firestore,
 * localStorage notes or Insights.
 */
import type { AppConfig } from '../firebase';
import type { ModelFactory } from '../ai/engine';
import { describeDevice, probeDevice } from '../ai/device';
import { h } from '../ui/dom';
import { CASES, runSuite, type Case, type Env, type Row } from './suite';
import { STUDENT_CASES } from './student';
import { TOOL_CASES } from './tools-cases';

/** Student-mode button: the study sheet/quiz/diagram group (G) plus the Tier 1 tools group (H). */
const STUDY_CASES = [...STUDENT_CASES, ...TOOL_CASES];
import { summarize, toJson, toText, type ReportMeta } from './report';

export interface SelfTestDeps {
  baseFactory: ModelFactory;
  getConfig: () => AppConfig;
  online: () => boolean;
  playgroundActive: () => boolean;
  /** true runs the core suite; 'student' runs the student-mode group (/app/?selftest=student). */
  autoRun?: boolean | 'student';
}

declare global {
  interface Window {
    /** Last self-test report, exposed for automation and debugging. */
    __tandemSelfTest?: { done: boolean; rows: Row[]; meta: ReportMeta };
  }
}

const PATH_LABEL: Record<Row['path'], string> = { on_device: 'On-device', in_cloud: 'Cloud', blocked: 'Blocked', error: 'Error', skipped: '–' };

export function openSelfTest(deps: SelfTestDeps): void {
  document.querySelector('.st-backdrop')?.remove();
  let rows: Row[] = [];
  let meta: ReportMeta | null = null;
  let running = false;
  let includeCloud = true;

  const status = h('p', { class: 'st-status', role: 'status', 'aria-live': 'polite' }, 'Ready. Each test has a 60 s limit; cloud tests are spaced 4 s apart to stay under free-tier rate limits.');
  const bar = h('div', { class: 'st-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(CASES.length), 'aria-valuenow': '0', 'aria-label': 'Self-test progress' }, h('span'));
  const summaryEl = h('div', { class: 'st-summary' });
  const tbody = h('tbody');
  const envEl = h('p', { class: 'st-env small' }, 'Checking this device…');
  const runBtn = h('button', { class: 'btn btn-primary', onclick: () => void run(CASES) }, `Run all ${CASES.length} core tests`);
  const studentBtn = h('button', { class: 'btn', onclick: () => void run(STUDY_CASES) }, `Run ${STUDY_CASES.length} student-mode tests`);
  const copyBtn = h('button', { class: 'btn', disabled: true, onclick: () => void copy() }, 'Copy report');
  const dlBtn = h('button', { class: 'btn', disabled: true, onclick: download }, 'Download report (JSON)');
  const cloudToggle = h('label', { class: 'st-toggle' },
    h('input', { type: 'checkbox', checked: true, onchange: (e: Event) => { includeCloud = (e.target as HTMLInputElement).checked; } }),
    'Include tests that call the cloud model (uses your Gemini quota)');

  const close = () => { if (!running || confirm('Stop watching the self-test? Tests already started will finish in the background.')) backdrop.remove(); };
  const dialog = h('div', { class: 'st', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'st-title' },
    h('div', { class: 'st-head' },
      h('div', {},
        h('h2', { id: 'st-title' }, 'AI self-test'),
        h('p', { class: 'muted small' }, 'Runs every AI task on throwaway notes across on-device, cloud, offline and failure paths. Nothing is saved to Firestore or Insights.')),
      h('button', { class: 'btn btn-ghost', 'aria-label': 'Close self-test', onclick: close }, '✕')),
    envEl,
    h('div', { class: 'st-controls' }, runBtn, studentBtn, cloudToggle),
    bar, status, summaryEl,
    h('div', { class: 'table-wrap st-table-wrap' },
      h('table', { class: 'log st-table' },
        h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Test'), h('th', {}, 'Path used'), h('th', { class: 'num' }, 'Latency'), h('th', {}, 'Result'), h('th', {}, 'Reason'))),
        tbody)),
    h('div', { class: 'st-foot' }, copyBtn, dlBtn, h('span', { class: 'small muted' }, 'Click a row for its checks and output.')),
  );
  const backdrop = h('div', { class: 'st-backdrop' }, dialog);
  backdrop.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.body.append(backdrop);
  runBtn.focus();

  const envNow = async (): Promise<Env> => ({ deviceStatus: await probeDevice(), online: deps.online(), config: deps.getConfig() });

  void envNow().then((env) => {
    envEl.textContent = `Gemini Nano: ${describeDevice(env.deviceStatus)} · ${env.online ? 'Online' : 'Offline'} · cloud model ${env.config.cloudModel} · on-device budget ${env.config.onDeviceMaxChars.toLocaleString('en-US')} chars · Privacy Shield ${env.config.privacyShieldEnabled ? 'on' : 'off'}${deps.playgroundActive() ? ' · playground override active' : ''}`;
    if (deps.autoRun) void run(deps.autoRun === 'student' ? STUDY_CASES : CASES);
  });

  let total = CASES.length;
  function renderRow(r: Row, i: number): void {
    const details = h('tr', { class: 'st-details', hidden: true },
      h('td', { colspan: '6' },
        h('ul', { class: 'st-checks' }, ...r.checks.map((c) => h('li', { class: `st-check st-${c.status.toLowerCase()}` }, h('strong', {}, c.status), ` ${c.name}`, c.detail ? `: ${c.detail}` : ''))),
        r.excerpt && h('pre', { class: 'prompt' }, r.excerpt)));
    const tr = h('tr', { class: `st-row row-${r.path} st-${r.status.toLowerCase()}`, tabindex: '0', 'aria-expanded': 'false' },
      h('td', {}, r.id),
      h('td', {}, r.name),
      h('td', {}, r.path === 'on_device' || r.path === 'in_cloud'
        ? h('span', { class: `badge badge-${r.path}` }, h('span', { class: `dot ${r.path === 'on_device' ? 'dot-device' : 'dot-cloud'}` }), PATH_LABEL[r.path])
        : PATH_LABEL[r.path]),
      h('td', { class: 'num' }, r.latencyMs === null ? '–' : `${(r.latencyMs / 1000).toFixed(1)} s`),
      h('td', {}, h('span', { class: `st-pill st-pill-${r.status.toLowerCase()}` }, r.status)),
      h('td', { class: 'reason' }, r.reason));
    const toggle = () => { details.hidden = !details.hidden; tr.setAttribute('aria-expanded', String(!details.hidden)); };
    tr.addEventListener('click', toggle);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    tbody.append(tr, details);
    (bar.firstChild as HTMLElement).style.width = `${((i + 1) / total) * 100}%`;
    bar.setAttribute('aria-valuenow', String(i + 1));
    renderSummary();
  }

  function renderSummary(): void {
    const s = summarize(rows);
    summaryEl.replaceChildren(
      ...(['PASS', 'WARN', 'FAIL', 'SKIP'] as const).map((k) => h('span', { class: `st-pill st-pill-${k.toLowerCase()}` }, `${s[k]} ${k.toLowerCase()}`)));
  }

  async function run(list: Case[]): Promise<void> {
    if (running) return;
    running = true;
    rows = [];
    total = list.length;
    bar.setAttribute('aria-valuemax', String(total));
    tbody.replaceChildren();
    runBtn.disabled = studentBtn.disabled = copyBtn.disabled = dlBtn.disabled = true;
    const env = await envNow();
    meta = {
      startedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      geminiNano: env.deviceStatus,
      online: env.online,
      cloudModel: env.config.cloudModel,
      onDeviceBudget: env.config.onDeviceMaxChars,
      privacyShield: env.config.privacyShieldEnabled,
      cloudEnabled: env.config.cloudEnabled,
      playgroundOverride: deps.playgroundActive(),
    };
    window.__tandemSelfTest = { done: false, rows, meta };
    const cases: Case[] = list;
    // "Include cloud" off: skip cases that would call the cloud model in this environment.
    const skip = (c: Case) =>
      !includeCloud && (c.needs?.includes('cloud') || c.expect(env).includes('in_cloud') || c.task === 'compare')
        ? 'cloud tests turned off'
        : null;
    // Student cases make several model calls each (sheet, quiz, explanation, diagram).
    await runSuite(cases, { baseFactory: deps.baseFactory, env, timeoutMs: list === STUDY_CASES ? 90_000 : 60_000, skip, paceMs: 4000 }, (row, i) => {
      rows.push(row);
      status.textContent = i + 1 < cases.length ? `Ran ${i + 1} of ${cases.length}: ${row.id} ${row.name} → ${row.status}. Next: ${cases[i + 1].name}…` : `Done: ${cases.length} tests.`;
      renderRow(row, i);
    }).catch((err) => { status.textContent = `Self-test stopped: ${(err as Error).message}`; });
    meta.finishedAt = new Date().toISOString();
    window.__tandemSelfTest = { done: true, rows, meta };
    running = false;
    runBtn.disabled = studentBtn.disabled = copyBtn.disabled = dlBtn.disabled = false;
  }

  async function copy(): Promise<void> {
    if (!meta) return;
    try {
      await navigator.clipboard.writeText(toText(rows, meta));
      status.textContent = 'Report copied to the clipboard.';
    } catch {
      status.textContent = 'Could not copy automatically. Use Download instead.';
    }
  }

  function download(): void {
    if (!meta) return;
    const url = URL.createObjectURL(new Blob([toJson(rows, meta)], { type: 'application/json' }));
    const a = h('a', { href: url, download: `tandem-selftest-${meta.startedAt.slice(0, 19).replace(/[:T]/g, '-')}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
