/**
 * Builds the Insights ledger entry for one AI request. Pure, so the app and
 * the self-test use exactly the same code, and tests can prove the entry holds
 * metadata only: never note text, prompts, answers or redacted values.
 */
import type { RunResult } from '../ai/engine';
import type { RouteDecision } from '../ai/router';
import type { LedgerEvent } from './ledger';

export type LedgerEntry = Omit<LedgerEvent, 'id' | 'at'>;

export function buildLedgerEvent(
  task: string,
  result: Pick<RunResult, 'source' | 'mode' | 'fellBack' | 'attempts' | 'latencyMs' | 'redaction'>,
  decision: Pick<RouteDecision, 'reason'>,
  bodyChars: number,
  online: boolean,
): LedgerEntry {
  return {
    task,
    source: result.source,
    mode: result.mode,
    reason: result.fellBack
      ? `${decision.reason}; fell back after ${result.attempts.filter((a) => !a.ok).map((a) => a.label).join(', ')} failed`
      : decision.reason,
    latencyMs: result.latencyMs,
    chars: bodyChars,
    redactions: result.redaction?.entities.reduce((s, e) => s + e.count, 0) ?? 0,
    offline: !online,
  };
}
