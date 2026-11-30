import { describe, expect, it } from 'vitest';
import { InferenceMode } from 'firebase/ai';
import { AIRPLANE_STEPS, DEMO_STEPS, NOT_OFFLINE, offlineStatus, REQUIREMENTS, WORKS_OFFLINE } from '../src/ui/offline';
import { route } from '../src/ai/router';

const html = (import.meta.glob('../index.html', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)['../index.html'];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

describe('offline readiness messages', () => {
  it('Nano ready: ready online and offline', () => {
    expect(offlineStatus('online', 'available')).toMatchObject({ level: 'ready', headline: 'Ready for offline' });
    expect(offlineStatus('offline', 'available').level).toBe('ready');
    expect(offlineStatus('simulated', 'available').headline).toMatch(/Offline demo/);
  });

  it('Nano not downloaded: "Download Gemini Nano first while online"', () => {
    expect(offlineStatus('online', 'downloadable')).toMatchObject({ level: 'warn', headline: 'Download Gemini Nano first while online', action: 'download' });
    expect(offlineStatus('offline', 'downloadable')).toMatchObject({ level: 'blocked', headline: 'Download Gemini Nano first while online', action: 'none' });
    expect(offlineStatus('online', 'downloading').action).toBe('none'); // already downloading
  });

  it('no on-device model at all: honest, never promises offline AI', () => {
    expect(offlineStatus('offline', 'unavailable')).toMatchObject({ level: 'blocked' });
    expect(offlineStatus('online', 'unavailable').detail).toMatch(/cloud model instead/);
  });
});

describe('offline claims match the code', () => {
  const base = { routing: 'auto' as const, device: 'available' as const, maxOnDeviceChars: 12000, privacyShieldEnabled: true };

  it('offline (real or simulated) runs on-device only, for notes within the budget', () => {
    expect(route({ ...base, online: false, chars: 1000, privateNote: false }).mode).toBe(InferenceMode.ONLY_ON_DEVICE);
    expect(route({ ...base, online: false, chars: 50000, privateNote: false }).blocked).toMatch(/budget/);
    expect(WORKS_OFFLINE[0]).toMatch(/within the on-device budget/);
    expect(NOT_OFFLINE[0]).toMatch(/longer than the on-device budget/);
  });

  it('the demo toggle is described as a simulation of this tab only', () => {
    expect(DEMO_STEPS[1].body).toMatch(/simulation/);
    expect(DEMO_STEPS[1].body).toMatch(/only affects this app tab/);
    expect(DEMO_STEPS[1].body).toMatch(/reloading ends it/);
  });

  it('requirements use the documented figures and are honest about phones', () => {
    expect(REQUIREMENTS.join(' ')).toMatch(/At least 22 GB free/);
    expect(REQUIREMENTS.join(' ')).toMatch(/below 10 GB/);
    expect(REQUIREMENTS.join(' ')).toMatch(/Gemini Nano ready" BEFORE you go offline/);
    expect(REQUIREMENTS[0]).toMatch(/Mobile Chrome has no Gemini Nano/);
    expect(AIRPLANE_STEPS[1].body).toMatch(/Windows.*Mac.*Phone/s);
    expect(AIRPLANE_STEPS[1].body).toMatch(/mobile Chrome has no on-device AI/);
  });

  it('sync is described as queued, not lost or instant', () => {
    expect(WORKS_OFFLINE.join(' ')).toMatch(/saved locally and sync when you are back online/);
    expect(NOT_OFFLINE.join(' ')).toMatch(/queued until you reconnect/);
  });
});

describe('website "Works offline" section', () => {
  it('exists, is in the nav, and shows exactly the shared text', () => {
    expect(html).toContain('id="offline"');
    expect(html).toMatch(/<a class="nav-link" href="#offline">Offline<\/a>/);
    for (const t of [...WORKS_OFFLINE, ...NOT_OFFLINE, ...REQUIREMENTS]) expect(html, t).toContain(esc(t));
    for (const s of [...DEMO_STEPS, ...AIRPLANE_STEPS]) expect(html, s.title).toContain(esc(s.body));
  });
});
