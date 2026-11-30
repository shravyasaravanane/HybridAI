/** Self-test reports (pure): plain text for "Copy report", JSON for "Download report". */
import type { Row } from './suite';
import type { Status } from './checks';

export interface ReportMeta {
  startedAt: string;
  finishedAt?: string;
  userAgent: string;
  geminiNano: string;
  online: boolean;
  cloudModel: string;
  onDeviceBudget: number;
  privacyShield: boolean;
  cloudEnabled: boolean;
  playgroundOverride: boolean;
}

export function summarize(rows: Row[]): Record<Status, number> & { total: number } {
  const out = { PASS: 0, WARN: 0, FAIL: 0, SKIP: 0, total: rows.length };
  for (const r of rows) out[r.status]++;
  return out;
}

const pad = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
const pathLabel = (p: Row['path']) => ({ on_device: 'On-device', in_cloud: 'Cloud', blocked: 'Blocked', error: 'Error', skipped: '-' })[p];

export function toText(rows: Row[], meta: ReportMeta): string {
  const s = summarize(rows);
  const lines = [
    'Tandem Notes AI self-test',
    `Started ${meta.startedAt}${meta.finishedAt ? `, finished ${meta.finishedAt}` : ''}`,
    `Gemini Nano: ${meta.geminiNano} | online: ${meta.online} | cloud model: ${meta.cloudModel} | on-device budget: ${meta.onDeviceBudget} chars | Privacy Shield: ${meta.privacyShield ? 'on' : 'off'} | cloud enabled: ${meta.cloudEnabled}${meta.playgroundOverride ? ' | PLAYGROUND OVERRIDE ACTIVE' : ''}`,
    `Browser: ${meta.userAgent}`,
    `Result: ${s.PASS} pass, ${s.WARN} warn, ${s.FAIL} fail, ${s.SKIP} skipped (of ${s.total})`,
    '',
    `${pad('ID', 5)}${pad('Test', 52)}${pad('Path', 11)}${pad('Latency', 10)}${pad('Result', 7)}Reason`,
    '-'.repeat(120),
    ...rows.map((r) => `${pad(r.id, 5)}${pad(r.name, 52)}${pad(pathLabel(r.path), 11)}${pad(r.latencyMs === null ? '-' : `${(r.latencyMs / 1000).toFixed(1)} s`, 10)}${pad(r.status, 7)}${r.reason}`),
  ];
  const problems = rows.filter((r) => r.status === 'FAIL' || r.status === 'WARN');
  if (problems.length) {
    lines.push('', 'Details for FAIL / WARN:');
    for (const r of problems) {
      lines.push(`\n[${r.status}] ${r.id} ${r.name}`);
      for (const c of r.checks.filter((k) => k.status === 'FAIL' || k.status === 'WARN')) lines.push(`  - ${c.status} ${c.name}: ${c.detail}`);
      if (r.excerpt) lines.push(`  output: ${r.excerpt.replace(/\s+/g, ' ').slice(0, 300)}`);
    }
  }
  return lines.join('\n');
}

export function toJson(rows: Row[], meta: ReportMeta): string {
  return JSON.stringify({ tool: 'tandem-notes-selftest', version: 1, meta, summary: summarize(rows), rows }, null, 2);
}
