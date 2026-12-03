/**
 * The website's interactive router demo: a SIMULATION of the app's real
 * routing rules (src/ai/router.ts), with no Firebase and no network. The real
 * router imports Firebase AI Logic, which the marketing site must never load,
 * so this mirror is kept identical by a test that compares both on every
 * combination of inputs (tests/router-sim.test.ts).
 */
export type SimRouting = 'auto' | 'local' | 'cloud';
export type SimDevice = 'available' | 'downloadable' | 'unavailable';
export type SimMode = 'prefer_on_device' | 'only_on_device' | 'only_in_cloud';

export interface SimInput {
  routing: SimRouting;
  online: boolean;
  device: SimDevice;
  chars: number;
  maxOnDeviceChars: number;
  privateNote: boolean;
  privacyShieldEnabled: boolean;
}

export interface SimDecision {
  mode: SimMode;
  expected: 'on_device' | 'in_cloud';
  reason: string;
  shield: boolean;
  blocked?: string;
}

const fmt = (n: number) => n.toLocaleString('en-US');

/** Same rules, same order and same wording as route() in src/ai/router.ts. */
export function simulateRoute(input: SimInput): SimDecision {
  const { routing, online, device, chars, maxOnDeviceChars, privateNote, privacyShieldEnabled } = input;
  const fits = chars <= maxOnDeviceChars;
  const ready = device === 'available';
  const onlyDevice = (reason: string): SimDecision => {
    if (!ready) {
      return {
        mode: 'only_on_device', expected: 'on_device', reason, shield: false,
        blocked: device === 'downloadable'
          ? `${reason}. Gemini Nano is not downloaded yet, so tap "Get Gemini Nano" first.`
          : `${reason}. This browser has no on-device model (needs Chrome 139+ with the Prompt API enabled).`,
      };
    }
    if (!fits) {
      return { mode: 'only_on_device', expected: 'on_device', reason, shield: false,
        blocked: `${reason}, but this text (${fmt(chars)} chars) exceeds Gemini Nano's ${fmt(maxOnDeviceChars)}-char budget. Shorten it or select a passage.` };
    }
    return { mode: 'only_on_device', expected: 'on_device', reason, shield: false };
  };
  if (privateNote) return onlyDevice('Device-only note: stays on this device');
  if (routing === 'local') return onlyDevice('Local-only mode');
  if (!online) return onlyDevice('Offline: using on-device Gemini Nano');
  if (routing === 'cloud') return { mode: 'only_in_cloud', expected: 'in_cloud', reason: 'Cloud-only mode', shield: privacyShieldEnabled };
  if (!fits) {
    return { mode: 'only_in_cloud', expected: 'in_cloud', reason: `Long text (${fmt(chars)} > ${fmt(maxOnDeviceChars)} chars) goes to the cloud model`, shield: privacyShieldEnabled };
  }
  if (ready) return { mode: 'prefer_on_device', expected: 'on_device', reason: 'Fits on-device and Gemini Nano is ready', shield: false };
  return {
    mode: 'prefer_on_device', expected: 'in_cloud',
    reason: device === 'downloadable' ? 'Gemini Nano not downloaded yet, so the SDK falls back to the cloud' : 'No on-device model in this browser, so the SDK falls back to the cloud',
    shield: privacyShieldEnabled,
  };
}

/** What would leave the device, in plain words. */
export function whatLeaves(d: SimDecision, chars: number): string {
  if (d.blocked) return 'Nothing: the request is not sent at all, and the app tells you why.';
  if (d.expected === 'on_device') return 'Nothing. Gemini Nano answers inside Chrome on this device.';
  return d.shield
    ? `About ${fmt(chars)} characters go to Gemini in the cloud, after the on-device Privacy Shield swaps names, emails, phone numbers and addresses for placeholders like [PERSON_1].`
    : `About ${fmt(chars)} characters go to Gemini in the cloud as written (Privacy Shield switched off).`;
}
