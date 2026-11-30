/**
 * Savings summary: what hybrid routing saved, computed from Insights ledger
 * METADATA only (source, character count, redaction count, latency). Never
 * note text.
 *
 * The app writes this summary to localStorage after each ledger update, so
 * the website (/) can show "characters kept on-device" without loading
 * Firebase. Pure functions + an injectable Storage, unit-tested.
 */
import type { LedgerEvent } from './ledger';

export const SUMMARY_KEY = 'tandem.savings.v1';

export type SavingsInput = Pick<LedgerEvent, 'source' | 'chars' | 'redactions' | 'latencyMs'>;

export interface SavingsSummary {
  v: 1;
  requests: number;
  onDevice: number;
  inCloud: number;
  /** Every request answered on-device is one cloud call that did not happen. */
  cloudCallsAvoided: number;
  /** Characters of note text processed on-device instead of being uploaded. */
  charsKeptLocal: number;
  /** Personal-data items replaced by placeholders before cloud calls. */
  redactions: number;
  medianDeviceMs: number | null;
  medianCloudMs: number | null;
  updatedAt: number;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

export function median(xs: number[]): number | null {
  const v = xs.filter(finite).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
}

export function computeSavings(events: SavingsInput[], now = Date.now()): SavingsSummary {
  const dev = events.filter((e) => e.source === 'on_device');
  const cloud = events.filter((e) => e.source === 'in_cloud');
  const sum = (xs: SavingsInput[], k: 'chars' | 'redactions') => xs.reduce((s, e) => s + (finite(e[k]) ? e[k] : 0), 0);
  return {
    v: 1,
    requests: dev.length + cloud.length,
    onDevice: dev.length,
    inCloud: cloud.length,
    cloudCallsAvoided: dev.length,
    charsKeptLocal: sum(dev, 'chars'),
    redactions: sum(events, 'redactions'),
    medianDeviceMs: median(dev.map((e) => e.latencyMs)),
    medianCloudMs: median(cloud.map((e) => e.latencyMs)),
    updatedAt: now,
  };
}

type KV = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStorage = (): KV | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export function writeSummary(s: SavingsSummary, storage: KV | null = defaultStorage()): void {
  try {
    storage?.setItem(SUMMARY_KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked: the website falls back to the example */
  }
}

/** Reads and validates the summary; anything malformed returns null. */
export function readSummary(storage: KV | null = defaultStorage()): SavingsSummary | null {
  try {
    const raw = storage?.getItem(SUMMARY_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<SavingsSummary>;
    const counts = ['requests', 'onDevice', 'inCloud', 'cloudCallsAvoided', 'charsKeptLocal', 'redactions'] as const;
    if (o?.v !== 1 || !counts.every((k) => finite(o[k]))) return null;
    const ms = (x: unknown) => (finite(x) ? x : null);
    return {
      v: 1,
      requests: o.requests!, onDevice: o.onDevice!, inCloud: o.inCloud!,
      cloudCallsAvoided: o.cloudCallsAvoided!, charsKeptLocal: o.charsKeptLocal!, redactions: o.redactions!,
      medianDeviceMs: ms(o.medianDeviceMs), medianCloudMs: ms(o.medianCloudMs),
      updatedAt: finite(o.updatedAt) ? o.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

/** Short, correctly pluralised savings text for the app's counter. */
export function describeSavings(s: Pick<SavingsSummary, 'cloudCallsAvoided' | 'charsKeptLocal' | 'requests'>): {
  calls: string;
  chars: string;
  empty: boolean;
} {
  const nf = new Intl.NumberFormat('en-US');
  return {
    calls: `${nf.format(s.cloudCallsAvoided)} cloud call${s.cloudCallsAvoided === 1 ? '' : 's'} avoided`,
    chars: `${nf.format(s.charsKeptLocal)} character${s.charsKeptLocal === 1 ? '' : 's'} kept on-device`,
    empty: s.requests === 0,
  };
}
