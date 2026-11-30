/**
 * Website (/) behaviour. Deliberately does NOT import Firebase: the landing
 * page stays light, and the only device check is Chrome's own
 * LanguageModel.availability() via probeDevice().
 */
import '../styles/theme.css';
import '../styles/interactions.css';
import '../styles/site.css';
import { probeDevice } from '../ai/device';
import type { DeviceStatus } from '../ai/router';
import { APP_URL, DEMO_VIDEO_URL } from './config';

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
  const s = liveStatus(await probeDevice(), navigator.onLine);
  chip.dataset.state = s.state;
  chip.querySelector('[data-live-label]')!.textContent = s.label;
  chip.querySelector('[data-live-sub]')!.textContent = s.sub ? `· ${s.sub}` : '';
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
  const els = [...root.querySelectorAll('.reveal')];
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
      return;
    }
    // No video yet: scroll to "How it works" and say so.
    a.addEventListener('click', () => {
      const note = document.querySelector<HTMLElement>('[data-demo-note]');
      if (note) note.hidden = false;
    });
  });

  // Chrome animates the page change with a cross-document view transition
  // (theme.css). Other browsers get a short fade-out before navigating.
  const hasViewTransitions = 'onpagereveal' in window;
  document.querySelectorAll<HTMLAnchorElement>('[data-app-link]').forEach((a) => {
    a.href = APP_URL;
    if (hasViewTransitions || reducedMotion) return;
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      document.body.classList.add('is-leaving');
      setTimeout(() => { location.href = APP_URL; }, 180);
    });
  });
  // Coming back with the back button: undo the fade.
  window.addEventListener('pageshow', () => document.body.classList.remove('is-leaving'));
}

function pauseSvgAnimations(): void {
  if (!reducedMotion) return;
  document.querySelectorAll<SVGSVGElement>('svg.step-art').forEach((svg) => svg.pauseAnimations?.());
}

// ---------------------------------------------------------------------------

function init(): void {
  setupNav();
  setupReveal();
  setupSpotlight();
  setupLinks();
  pauseSvgAnimations();
  void updateLiveChip();
  window.addEventListener('online', () => void updateLiveChip());
  window.addEventListener('offline', () => void updateLiveChip());
}

if (typeof document !== 'undefined' && document.querySelector('.site')) init();
