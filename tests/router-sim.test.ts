import { describe, expect, it } from 'vitest';
import { route } from '../src/ai/router';
import { simulateRoute, whatLeaves, type SimDevice, type SimRouting } from '../src/site/router-sim';

const site = import.meta.glob('../src/site/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('website router demo mirrors the real routing rules', () => {
  it('gives the same decision as route() for every combination of inputs', () => {
    let n = 0;
    for (const routing of ['auto', 'local', 'cloud'] as SimRouting[])
      for (const online of [true, false])
        for (const device of ['available', 'downloadable', 'unavailable'] as SimDevice[])
          for (const chars of [10, 12_000, 12_001, 40_000])
            for (const privateNote of [false, true])
              for (const privacyShieldEnabled of [true, false]) {
                const input = { routing, online, device, chars, maxOnDeviceChars: 12_000, privateNote, privacyShieldEnabled };
                const real = route({ ...input, cloudEnabled: true });
                const sim = simulateRoute(input);
                expect({ ...sim, mode: sim.mode }, JSON.stringify(input)).toEqual({ ...real, mode: String(real.mode) });
                n++;
              }
    expect(n).toBe(3 * 2 * 3 * 4 * 2 * 2);
  });

  it('explains what would leave the device', () => {
    const cloud = simulateRoute({ routing: 'auto', online: true, device: 'unavailable', chars: 900, maxOnDeviceChars: 12_000, privateNote: false, privacyShieldEnabled: true });
    expect(whatLeaves(cloud, 900)).toMatch(/900 characters go to Gemini in the cloud, after the on-device Privacy Shield/);
    const local = simulateRoute({ routing: 'cloud', online: true, device: 'available', chars: 900, maxOnDeviceChars: 12_000, privateNote: true, privacyShieldEnabled: true });
    expect(whatLeaves(local, 900)).toMatch(/^Nothing\. Gemini Nano/);
  });

  it('the website code never imports Firebase', () => {
    // Type-only imports are erased at build time, so they cannot load anything.
    for (const [path, src] of Object.entries(site)) expect(src.replace(/^import type .*$/gm, ''), path).not.toMatch(/^import [^\n]*from ['"](?:firebase[^'"]*|[^'"]*ai\/router|[^'"]*ai\/engine)['"]|import\(['"]firebase/m);
  });
});
