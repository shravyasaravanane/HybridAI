import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import {
  applyOverrides, BUDGET_MAX, BUDGET_MIN, hasOverrides, loadOverrides, normalizeAgainst,
  PLAYGROUND_KEY, sanitizeOverrides, saveOverrides,
} from '../src/ai/playground';
import { route } from '../src/ai/router';
import { RC_DEFAULTS, type AppConfig } from '../src/firebase';

const remote: AppConfig = {
  cloudModel: 'gemini-3.5-flash-lite', onDeviceMaxChars: 12000, privacyShieldEnabled: true, shieldMaxChunks: 4,
  defaultRouting: 'auto', announcement: '', cloudEnabled: RC_DEFAULTS.cloud_enabled, promptTemplates: {},
};

function memoryStorage(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

describe('playground overrides', () => {
  it('defaults to the Remote Config values when nothing is overridden', () => {
    expect(applyOverrides(remote, {})).toEqual(remote);
    expect(hasOverrides({})).toBe(false);
  });

  it('applies overrides without mutating the Remote Config object', () => {
    const frozen = Object.freeze({ ...remote });
    const eff = applyOverrides(frozen, { onDeviceMaxChars: 3000, privacyShieldEnabled: false });
    expect(eff).toMatchObject({ onDeviceMaxChars: 3000, privacyShieldEnabled: false });
    expect(frozen.onDeviceMaxChars).toBe(12000);
    expect(frozen.privacyShieldEnabled).toBe(true);
  });

  it('only overrides the budget and the shield (kill-switch, model, templates untouched)', () => {
    const eff = applyOverrides({ ...remote, cloudEnabled: false }, sanitizeOverrides({ cloudEnabled: true, cloudModel: 'x', onDeviceMaxChars: 2000 }));
    expect(eff.cloudEnabled).toBe(false);
    expect(eff.cloudModel).toBe('gemini-3.5-flash-lite');
  });

  it('clamps and snaps the budget, ignores invalid values', () => {
    expect(sanitizeOverrides({ onDeviceMaxChars: 10 })).toEqual({ onDeviceMaxChars: BUDGET_MIN });
    expect(sanitizeOverrides({ onDeviceMaxChars: 1e9 })).toEqual({ onDeviceMaxChars: BUDGET_MAX });
    expect(sanitizeOverrides({ onDeviceMaxChars: 2740 })).toEqual({ onDeviceMaxChars: 2500 });
    expect(sanitizeOverrides({ onDeviceMaxChars: 'big', privacyShieldEnabled: 'no' })).toEqual({});
    expect(sanitizeOverrides(null)).toEqual({});
  });

  it('normalizes away values equal to Remote Config', () => {
    expect(normalizeAgainst(remote, { onDeviceMaxChars: 12000, privacyShieldEnabled: true })).toEqual({});
    expect(normalizeAgainst(remote, { onDeviceMaxChars: 4000 })).toEqual({ onDeviceMaxChars: 4000 });
  });

  it('round-trips through storage; clearing removes the key; junk is ignored', () => {
    const store = memoryStorage();
    saveOverrides({ onDeviceMaxChars: 4000 }, store);
    expect(loadOverrides(store)).toEqual({ onDeviceMaxChars: 4000 });
    saveOverrides({}, store);
    expect(store.m.has(PLAYGROUND_KEY)).toBe(false);
    expect(loadOverrides(memoryStorage({ [PLAYGROUND_KEY]: '{oops' }))).toEqual({});
  });
});

describe('overrides change the decision, not the policy', () => {
  const input = (cfg: AppConfig, chars: number, privateNote = false) => route({
    routing: 'auto', online: true, device: 'available', chars, maxOnDeviceChars: cfg.onDeviceMaxChars,
    privateNote, privacyShieldEnabled: cfg.privacyShieldEnabled, cloudEnabled: cfg.cloudEnabled,
  });

  it('a lower budget sends the same note to the cloud', () => {
    expect(input(remote, 5000).mode).toBe(InferenceMode.PREFER_ON_DEVICE);
    expect(input(applyOverrides(remote, { onDeviceMaxChars: 3000 }), 5000).mode).toBe(InferenceMode.ONLY_IN_CLOUD);
  });

  it('turning the shield off affects cloud requests only', () => {
    expect(input(applyOverrides(remote, { onDeviceMaxChars: 3000, privacyShieldEnabled: false }), 5000).shield).toBe(false);
  });

  it('device-only notes stay on-device whatever the overrides', () => {
    const eff = applyOverrides(remote, { onDeviceMaxChars: BUDGET_MAX, privacyShieldEnabled: false });
    const d = input(eff, 500, true);
    expect(d.mode).toBe(InferenceMode.ONLY_ON_DEVICE);
    expect(d.expected).toBe('on_device');
  });
});
