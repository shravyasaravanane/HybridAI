/**
 * Route Race for Compare: on-device vs cloud as two lanes with live timers.
 * Pure model (tested) + a small renderer. Positions are proportional to time,
 * so when both finish the bars show the real latency ratio.
 */
import { h } from './dom';

export interface Lane {
  label: string;
  kind: 'on_device' | 'in_cloud';
  /** Real latency once finished (RunResult.latencyMs). */
  latencyMs?: number;
  failed?: boolean;
}

/** Index of the winning lane: the fastest lane that finished successfully (null until one has). */
export function raceWinner(lanes: Lane[]): number | null {
  let best: number | null = null;
  lanes.forEach((l, i) => {
    if (l.failed || l.latencyMs === undefined) return;
    if (best === null || l.latencyMs < (lanes[best].latencyMs as number)) best = i;
  });
  return best;
}

/** Each lane's time (finished latency, else time elapsed so far) and its position 0..1 on a shared scale. */
export function racePositions(lanes: Lane[], elapsedMs: number): { timeMs: number; pos: number }[] {
  const times = lanes.map((l) => (l.latencyMs !== undefined ? l.latencyMs : l.failed ? 0 : elapsedMs));
  const scale = Math.max(1, ...times);
  return times.map((t) => ({ timeMs: t, pos: t / scale }));
}

/** One-line result once both lanes are done, e.g. "On-device won by 7.7 s (1.5x faster)". */
export function raceSummary(lanes: Lane[]): string | null {
  if (lanes.some((l) => l.latencyMs === undefined && !l.failed)) return null;
  const w = raceWinner(lanes);
  if (w === null) return 'Both lanes failed.';
  const other = lanes.find((_, i) => i !== w);
  if (!other || other.failed || other.latencyMs === undefined) return `${lanes[w].label} finished; the other lane failed.`;
  const win = lanes[w].latencyMs as number;
  const diff = other.latencyMs - win;
  const ratio = win > 0 ? other.latencyMs / win : Infinity;
  return `${lanes[w].label} won by ${(diff / 1000).toFixed(1)} s (${ratio.toFixed(1)}x faster)`;
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function renderRace(lanes: Lane[], elapsedMs: number): HTMLElement {
  const pos = racePositions(lanes, elapsedMs);
  const winner = raceWinner(lanes);
  const summary = raceSummary(lanes);
  return h('section', { class: 'race', 'aria-label': 'Route race: on-device vs cloud' },
    h('div', { class: 'race-head' }, h('span', { class: 'sticker sticker-lime' }, 'Route race'), h('span', { class: 'small muted' }, 'Same prompt, same start. Real timings.')),
    ...lanes.map((l, i) => {
      const finished = l.latencyMs !== undefined;
      return h('div', { class: `race-lane race-${l.kind}${winner === i ? ' is-winner' : ''}${l.failed ? ' is-failed' : ''}` },
        h('span', { class: 'race-name' }, l.label),
        h('div', { class: 'race-track' },
          h('span', { class: 'race-fill', style: { transform: `scaleX(${pos[i].pos.toFixed(4)})` } }),
          h('span', { class: 'race-runner', style: { left: `calc(${(pos[i].pos * 100).toFixed(2)}% - 9px)` } })),
        h('span', { class: 'race-time', 'aria-live': finished ? 'polite' : 'off' }, l.failed ? 'failed' : secs(pos[i].timeMs)),
        winner === i && h('span', { class: 'sticker sticker-lime race-winner' }, 'Winner'));
    }),
    summary && h('p', { class: 'race-summary', role: 'status' }, summary));
}
