/**
 * Website (/) behaviour. Deliberately does NOT import Firebase: the landing
 * page stays light, and the only device check is Chrome's own
 * LanguageModel.availability() via probeDevice().
 */
import '../styles/theme.css';
import '../styles/tokens-dark.css';
import '../styles/interactions.css';
import '../styles/site.css';
import '../styles/energy.css';
import '../styles/site-v3.css';
import { probeDevice } from '../ai/device';
import type { DeviceStatus } from '../ai/router';
import { APP_URL, DEMO_VIDEO_URL } from './config';
import { readSummary } from '../data/savings';
import { setupPageTransitions } from '../ui/page-transition';
import { offlineStatus } from '../ui/offline';
import { initFx, startRace } from './fx';
import { initHeroTilt, initRouterDemo, pauseLoopsOffscreen } from './demo';
import { isThemeShortcut, NEXT, readPref as readThemePref, setTheme, themeToggle, watchTheme } from '../ui/theme';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------------
// Live status chip: real Gemini Nano availability on this device
// ---------------------------------------------------------------------------

export type LiveState = 'ready' | 'cloud' | 'offline' | 'checking';

/** Maps device + connectivity to the hero chip (pure, so it is unit-tested). */
export function liveStatus(device: DeviceStatus, online: boolean): { state: LiveState; label: string; sub: string } {
  if (!online) {
    return device === 'available'
      ? { state: 'offline', label: 'Offline', sub: 'Gemini Nano still works on this device' }
      : { state: 'offline', label: 'Offline', sub: 'reconnect to use the cloud model' };
  }
  switch (device) {
    case 'available':
      return { state: 'ready', label: 'Gemini Nano ready', sub: 'AI runs on this device' };
    case 'downloadable':
    case 'downloading':
      return { state: 'cloud', label: 'Cloud fallback', sub: 'Gemini Nano can be downloaded in the app' };
    case 'unavailable':
      return { state: 'cloud', label: 'Cloud fallback', sub: 'no on-device model in this browser' };
    default:
      return { state: 'checking', label: 'Checking this device…', sub: '' };
  }
}

async function updateLiveChip(): Promise<void> {
  const chip = document.querySelector<HTMLElement>('[data-live-chip]');
  if (!chip) return;
  const device = await probeDevice();
  renderOfflineLive(device, navigator.onLine);
  const s = liveStatus(device, navigator.onLine);
  chip.dataset.state = s.state;
  chip.querySelector('[data-live-label]')!.textContent = s.label;
  chip.querySelector('[data-live-sub]')!.textContent = s.sub ? `· ${s.sub}` : '';
}

/** "Works offline" section: live connection + Gemini Nano readiness (shared logic in ui/offline.ts). */
function renderOfflineLive(device: DeviceStatus, online: boolean): void {
  const box = document.querySelector<HTMLElement>('[data-offline-live]');
  if (!box) return;
  const st = offlineStatus(online ? 'online' : 'offline', device);
  box.dataset.level = st.level;
  box.querySelector('[data-conn-label]')!.textContent = online ? 'Connection: online' : 'Connection: offline';
  box.querySelector('[data-conn] .dot')!.className = `dot ${online ? 'dot-online' : 'dot-offline'}`;
  box.querySelector('[data-nano-label]')!.textContent = `Gemini Nano: ${device === 'available' ? 'ready' : device === 'unavailable' ? 'not available in this browser' : device === 'unknown' ? 'checking…' : 'not downloaded'}`;
  box.querySelector('[data-offline-headline]')!.textContent = st.headline;
  box.querySelector('[data-offline-detail]')!.textContent = st.action === 'download'
    ? `${st.detail} (Open the app to download it.)`
    : st.detail;
}

// ---------------------------------------------------------------------------
// Nav: hamburger, active section highlight
// ---------------------------------------------------------------------------

function setupNav(): void {
  const nav = document.querySelector<HTMLElement>('.nav');
  const toggle = document.querySelector<HTMLButtonElement>('.nav-toggle');
  if (!nav || !toggle) return;
  const setOpen = (open: boolean) => {
    nav.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };
  toggle.addEventListener('click', () => setOpen(!nav.classList.contains('is-open')));
  nav.querySelectorAll('.nav-menu a').forEach((a) => a.addEventListener('click', () => setOpen(false)));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && nav.classList.contains('is-open')) {
      setOpen(false);
      toggle.focus();
    }
  });

  // Highlight the nav link of the section currently in view.
  const links = new Map<string, HTMLAnchorElement>();
  nav.querySelectorAll<HTMLAnchorElement>('.nav-link').forEach((a) => links.set(a.hash.slice(1), a));
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        links.forEach((a, id) => {
          const on = id === e.target.id;
          a.classList.toggle('is-active', on);
          if (on) a.setAttribute('aria-current', 'location');
          else a.removeAttribute('aria-current');
        });
      }
    },
    { rootMargin: '-45% 0px -50% 0px' },
  );
  links.forEach((_, id) => {
    const section = document.getElementById(id);
    if (section) io.observe(section);
  });
}

// ---------------------------------------------------------------------------
// Scroll reveal, feature spotlight
// ---------------------------------------------------------------------------

export function setupReveal(root: ParentNode = document, onVisible?: (el: Element) => void): void {
  const els = [...root.querySelectorAll('.reveal, .reveal-lines')];
  if (reducedMotion || !('IntersectionObserver' in window)) {
    els.forEach((el) => { el.classList.add('is-visible'); onVisible?.(el); });
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('is-visible');
        onVisible?.(e.target);
        io.unobserve(e.target);
      }
    },
    { threshold: 0.15 },
  );
  els.forEach((el, i) => {
    (el as HTMLElement).style.transitionDelay = `${Math.min(i % 3, 2) * 80}ms`;
    io.observe(el);
  });
}

function setupSpotlight(): void {
  document.querySelectorAll<HTMLElement>('[data-spotlight]').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - r.left}px`);
      card.style.setProperty('--my', `${e.clientY - r.top}px`);
    });
  });
}

// ---------------------------------------------------------------------------
// Buttons: demo video, smooth hand-off to the app
// ---------------------------------------------------------------------------

function setupLinks(): void {
  document.querySelectorAll<HTMLAnchorElement>('[data-demo-link]').forEach((a) => {
    if (DEMO_VIDEO_URL) {
      a.href = DEMO_VIDEO_URL;
      a.target = '_blank';
      a.rel = 'noopener';
      if (a.dataset.footerDemo !== undefined) a.textContent = 'Demo video';
      return;
    }
    // No video yet: scroll to "How it works" and say so.
    a.addEventListener('click', () => {
      const note = document.querySelector<HTMLElement>('[data-demo-note]');
      if (note) note.hidden = false;
    });
  });

  // 400 ms wipe to the app: native view transition in Chrome, overlay elsewhere (ui/page-transition.ts).
  document.querySelectorAll<HTMLAnchorElement>('[data-app-link]').forEach((a) => {
    a.href = APP_URL;
    a.dataset.transition = '';
  });
  setupPageTransitions();
}

// ---------------------------------------------------------------------------
// Benchmark + privacy counters
// ---------------------------------------------------------------------------

const nf = new Intl.NumberFormat('en-US');

/** Counts an element's number up from 0 when it scrolls into view. */
function countUp(el: HTMLElement, to: number, decimals = 0): void {
  const format = (n: number) => (decimals ? n.toFixed(decimals) : nf.format(Math.round(n)));
  if (reducedMotion) {
    el.textContent = format(to);
    return;
  }
  const start = performance.now();
  const dur = Number(el.dataset.duration ?? 1100);
  const tick = (t: number) => {
    const p = Math.min(1, (t - start) / dur);
    el.textContent = format(to * (1 - (1 - p) ** 3));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function onReveal(el: Element): void {
  el.querySelectorAll<HTMLElement>('[data-count-to]').forEach((n) =>
    countUp(n, Number(n.dataset.countTo), Number(n.dataset.decimals ?? 0)),
  );
  if (el.matches('[data-bench]')) startRace(el as HTMLElement);
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Fills benchmark "your runs" and the privacy card from this browser's own Insights summary. */
function applySummary(): void {
  const s = readSummary();
  if (!s || s.requests === 0) return; // keep the clearly labelled example

  const chars = document.querySelector<HTMLElement>('[data-privacy-chars]');
  const kicker = document.querySelector<HTMLElement>('[data-privacy-kicker]');
  const source = document.querySelector<HTMLElement>('[data-privacy-source]');
  if (chars) chars.dataset.countTo = String(s.charsKeptLocal);
  document.querySelector<HTMLElement>('[data-privacy-avoided]')!.dataset.countTo = String(s.cloudCallsAvoided);
  document.querySelector<HTMLElement>('[data-privacy-redacted]')!.dataset.countTo = String(s.redactions);
  if (kicker) {
    kicker.textContent = 'Your data · this browser';
    kicker.classList.add('is-yours');
  }
  if (source) {
    source.textContent = `From your own Insights: ${nf.format(s.requests)} AI request${s.requests === 1 ? '' : 's'}, metadata only. Updated ${new Date(s.updatedAt).toLocaleDateString()}.`;
  }

  const yours = document.querySelector<HTMLElement>('[data-bench-yours]');
  const text = document.querySelector<HTMLElement>('[data-bench-yours-text]');
  if (yours && text && (s.medianDeviceMs !== null || s.medianCloudMs !== null)) {
    const parts = [
      s.medianDeviceMs !== null && `on-device median ${secs(s.medianDeviceMs)} (${s.onDevice} run${s.onDevice === 1 ? '' : 's'})`,
      s.medianCloudMs !== null && `cloud median ${secs(s.medianCloudMs)} (${s.inCloud} run${s.inCloud === 1 ? '' : 's'})`,
    ].filter(Boolean);
    text.textContent = parts.join(' · ');
    yours.hidden = false;
  }
}

function pauseSvgAnimations(): void {
  if (!reducedMotion) return;
  document.querySelectorAll<SVGSVGElement>('svg.step-art').forEach((svg) => svg.pauseAnimations?.());
}

// ---------------------------------------------------------------------------

function init(): void {
  // Theme toggle in the nav (before "Try the app"), shared with /app/ through localStorage.
  document.querySelector('.nav-cta')?.before(themeToggle('theme-toggle nav-theme'));
  watchTheme();
  document.addEventListener('keydown', (e) => { if (isThemeShortcut(e)) { e.preventDefault(); setTheme(NEXT[readThemePref()]); } });
  setupNav();
  initRouterDemo();
  applySummary();
  setupReveal(document, onReveal);
  setupSpotlight();
  setupLinks();
  pauseSvgAnimations();
  void updateLiveChip();
  // Motion effects start once the page is idle, so they never delay first paint.
  const idle = (window as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 1));
  idle(() => { initFx(); initHeroTilt(); pauseLoopsOffscreen(); });
  // Installable PWA: one service worker (scope /) precaches the website and the app.
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('[sw] registration failed', err));
  }
  window.addEventListener('online', () => void updateLiveChip());
  window.addEventListener('offline', () => void updateLiveChip());
}

if (typeof document !== 'undefined' && document.querySelector('.site')) init();
