/**
 * Routing playground: per-browser overrides for two Remote Config values,
 * so you can watch the router change its decision live.
 *
 *  - on-device character budget (on_device_max_chars)
 *  - Privacy Shield on/off (privacy_shield_enabled)
 *
 * Overrides live in localStorage only. They never write to Remote Config and
 * never touch the routing policy itself: applyOverrides() just produces the
 * AppConfig that is passed to the unchanged router. The cloud kill-switch,
 * cloud model and prompt templates are intentionally NOT overridable.
 * Device-only notes stay on-device regardless (enforced by router.ts).
 *
 * Pure functions + injectable storage, unit-tested in tests/playground.test.ts.
 */
import type { AppConfig } from '../firebase';

export const PLAYGROUND_KEY = 'tandem.playground.v1';
export const BUDGET_MIN = 500;
export const BUDGET_MAX = 20000;
export const BUDGET_STEP = 500;

export interface Overrides {
  onDeviceMaxChars?: number;
  privacyShieldEnabled?: boolean;
}

/** Keeps only valid fields; the budget is clamped to [MIN, MAX] and snapped to STEP. */
export function sanitizeOverrides(raw: unknown): Overrides {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Overrides = {};
  const b = o.onDeviceMaxChars;
  if (typeof b === 'number' && Number.isFinite(b)) {
    const snapped = Math.round(b / BUDGET_STEP) * BUDGET_STEP;
    out.onDeviceMaxChars = Math.min(BUDGET_MAX, Math.max(BUDGET_MIN, snapped));
  }
  if (typeof o.privacyShieldEnabled === 'boolean') out.privacyShieldEnabled = o.privacyShieldEnabled;
  return out;
}

export function hasOverrides(o: Overrides): boolean {
  return o.onDeviceMaxChars !== undefined || o.privacyShieldEnabled !== undefined;
}

/** Returns a NEW config; the Remote Config object is never mutated. */
export function applyOverrides(cfg: AppConfig, o: Overrides): AppConfig {
  return {
    ...cfg,
    onDeviceMaxChars: o.onDeviceMaxChars ?? cfg.onDeviceMaxChars,
    privacyShieldEnabled: o.privacyShieldEnabled ?? cfg.privacyShieldEnabled,
  };
}

/** Drops fields that equal the Remote Config value, so "override" only shows when it differs. */
export function normalizeAgainst(cfg: AppConfig, o: Overrides): Overrides {
  const out: Overrides = {};
  if (o.onDeviceMaxChars !== undefined && o.onDeviceMaxChars !== cfg.onDeviceMaxChars) out.onDeviceMaxChars = o.onDeviceMaxChars;
  if (o.privacyShieldEnabled !== undefined && o.privacyShieldEnabled !== cfg.privacyShieldEnabled) out.privacyShieldEnabled = o.privacyShieldEnabled;
  return out;
}

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const defaultStorage = (): KV | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export function loadOverrides(storage: KV | null = defaultStorage()): Overrides {
  try {
    const raw = storage?.getItem(PLAYGROUND_KEY);
    return raw ? sanitizeOverrides(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

export function saveOverrides(o: Overrides, storage: KV | null = defaultStorage()): void {
  try {
    if (hasOverrides(o)) storage?.setItem(PLAYGROUND_KEY, JSON.stringify(sanitizeOverrides(o)));
    else storage?.removeItem(PLAYGROUND_KEY);
  } catch {
    /* storage blocked: overrides just won't persist */
  }
}
