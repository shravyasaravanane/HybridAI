import { describe, expect, it } from 'vitest';
import { computeSavings, describeSavings, median, readSummary, SUMMARY_KEY, writeSummary, type SavingsInput } from '../src/data/savings';

const ev = (source: 'on_device' | 'in_cloud', chars: number, latencyMs: number, redactions = 0): SavingsInput => ({ source, chars, latencyMs, redactions });

function memoryStorage(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe('computeSavings', () => {
  it('counts cloud calls avoided and characters kept on-device from metadata only', () => {
    const s = computeSavings([ev('on_device', 1200, 900), ev('on_device', 800, 1100), ev('in_cloud', 20000, 2400, 3)], 42);
    expect(s).toMatchObject({
      requests: 3, onDevice: 2, inCloud: 1, cloudCallsAvoided: 2, charsKeptLocal: 2000, redactions: 3,
      medianDeviceMs: 1000, medianCloudMs: 2400, updatedAt: 42,
    });
  });

  it('cloud characters never count as kept on-device', () => {
    expect(computeSavings([ev('in_cloud', 5000, 100)]).charsKeptLocal).toBe(0);
  });

  it('handles an empty ledger and junk numbers', () => {
    expect(computeSavings([])).toMatchObject({ requests: 0, charsKeptLocal: 0, medianDeviceMs: null, medianCloudMs: null });
    const s = computeSavings([ev('on_device', Number.NaN, -5), ev('on_device', 100, Number.POSITIVE_INFINITY)]);
    expect(s.charsKeptLocal).toBe(100);
    expect(s.medianDeviceMs).toBeNull();
  });

  it('median uses the middle value (or the mean of the two middles)', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(3); // (2+3)/2 rounded
    expect(median([])).toBeNull();
  });
});

describe('summary storage', () => {
  it('round-trips through storage', () => {
    const store = memoryStorage();
    const s = computeSavings([ev('on_device', 10, 5)], 1);
    writeSummary(s, store);
    expect(readSummary(store)).toEqual(s);
  });

  it('rejects malformed, wrong-version or negative data', () => {
    expect(readSummary(memoryStorage())).toBeNull();
    expect(readSummary(memoryStorage({ [SUMMARY_KEY]: 'not json' }))).toBeNull();
    expect(readSummary(memoryStorage({ [SUMMARY_KEY]: JSON.stringify({ v: 2 }) }))).toBeNull();
    const bad = { ...computeSavings([]), charsKeptLocal: -1 };
    expect(readSummary(memoryStorage({ [SUMMARY_KEY]: JSON.stringify(bad) }))).toBeNull();
  });

  it('never stores note text (only counts)', () => {
    const store = memoryStorage();
    writeSummary(computeSavings([ev('on_device', 10, 5)]), store);
    expect(Object.keys(JSON.parse(store.m.get(SUMMARY_KEY)!)).sort()).toEqual(
      ['charsKeptLocal', 'cloudCallsAvoided', 'inCloud', 'medianCloudMs', 'medianDeviceMs', 'onDevice', 'redactions', 'requests', 'updatedAt', 'v'],
    );
  });

  it('survives storage that throws', () => {
    const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(() => writeSummary(computeSavings([]), throwing)).not.toThrow();
    expect(readSummary(throwing)).toBeNull();
  });
});

describe('describeSavings', () => {
  it('pluralises and formats', () => {
    expect(describeSavings({ cloudCallsAvoided: 1, charsKeptLocal: 1, requests: 1 })).toEqual({
      calls: '1 cloud call avoided', chars: '1 character kept on-device', empty: false,
    });
    expect(describeSavings({ cloudCallsAvoided: 1234, charsKeptLocal: 56789, requests: 2000 })).toMatchObject({
      calls: '1,234 cloud calls avoided', chars: '56,789 characters kept on-device',
    });
    expect(describeSavings({ cloudCallsAvoided: 0, charsKeptLocal: 0, requests: 0 }).empty).toBe(true);
  });
});
