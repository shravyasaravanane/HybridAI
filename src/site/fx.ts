/**
 * Website motion effects (no libraries). Each initialiser is idempotent and
 * cheap: transform/opacity only, rAF-batched, paused offscreen.
 *  - Custom cursor + magnetic buttons: desktop fine pointer only, never with reduced motion.
 *  - Tilt cards: pointer tilt on desktop; tap toggles the "active" state on touch.
 *  - Drag-scroll strip with prev/next buttons (keyboard: the strip is focusable).
 *  - Marquees: speed up / reverse with scroll direction, pause offscreen, pause button.
 *  - Hero parallax, and a confetti easter egg (Konami code or 5 logo clicks).
 */
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// ---------------------------------------------------------------------------
// Custom cursor
// ---------------------------------------------------------------------------

/** Label shown in the cursor ring over interactive elements. */
export function cursorLabel(el: Element | null): string | null {
  const t = el?.closest('[data-cursor], a, button, [data-tilt], .strip');
  if (!t) return null;
  const explicit = t.getAttribute('data-cursor');
  if (explicit) return explicit;
  if (t.classList.contains('strip')) return 'Drag';
  return 'Open';
}

export function initCursor(): void {
  if (!finePointer() || reduced() || document.querySelector('.cursor-dot')) return;
  const dot = document.createElement('div');
  const ring = document.createElement('div');
  const label = document.createElement('span');
  dot.className = 'cursor-dot';
  ring.className = 'cursor-ring';
  dot.setAttribute('aria-hidden', 'true');
  ring.setAttribute('aria-hidden', 'true');
  ring.append(label);
  // Hidden until the mouse first moves, so it never sits in the corner.
  document.documentElement.classList.add('cursor-hidden');
  document.body.append(dot, ring);
  document.body.classList.add('has-cursor');

  let x = -100, y = -100, rx = -100, ry = -100, raf = 0;
  const tick = () => {
    rx += (x - rx) * 0.2;
    ry += (y - ry) * 0.2;
    dot.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    ring.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
    raf = Math.abs(x - rx) + Math.abs(y - ry) > 0.3 ? requestAnimationFrame(tick) : 0; // idle when still
  };
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    x = e.clientX;
    y = e.clientY;
    document.documentElement.classList.remove('cursor-hidden');
    if (!raf) raf = requestAnimationFrame(tick);
  }, { passive: true });
  document.addEventListener('pointerover', (e) => {
    const l = cursorLabel(e.target as Element);
    ring.classList.toggle('is-hover', Boolean(l));
    label.textContent = l ?? '';
  });
  document.addEventListener('mouseleave', () => document.documentElement.classList.add('cursor-hidden'));
}

// ---------------------------------------------------------------------------
// Magnetic buttons
// ---------------------------------------------------------------------------

export function initMagnetic(): void {
  if (!finePointer() || reduced()) return;
  document.querySelectorAll<HTMLElement>('.magnetic').forEach((el) => {
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--tx', `${clamp((e.clientX - r.left - r.width / 2) * 0.3, -12, 12)}px`);
      el.style.setProperty('--ty', `${clamp((e.clientY - r.top - r.height / 2) * 0.4, -10, 10)}px`);
    });
    el.addEventListener('pointerleave', () => { el.style.setProperty('--tx', '0px'); el.style.setProperty('--ty', '0px'); });
  });
}

// ---------------------------------------------------------------------------
// Tilt cards (+ tap equivalent)
// ---------------------------------------------------------------------------

export function initTilt(): void {
  document.querySelectorAll<HTMLElement>('[data-tilt]').forEach((card) => {
    if (finePointer() && !reduced()) {
      card.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        const r = card.getBoundingClientRect();
        card.style.setProperty('--ry', `${((e.clientX - r.left) / r.width - 0.5) * 12}deg`);
        card.style.setProperty('--rx', `${-((e.clientY - r.top) / r.height - 0.5) * 10}deg`);
      });
      card.addEventListener('pointerleave', () => { card.style.setProperty('--rx', '0deg'); card.style.setProperty('--ry', '0deg'); });
    }
    // Touch/keyboard equivalent of hover: tap or Enter toggles the active look.
    const toggle = () => {
      const on = !card.classList.contains('is-active');
      document.querySelectorAll('[data-tilt].is-active').forEach((c) => c.classList.remove('is-active'));
      card.classList.toggle('is-active', on);
    };
    card.addEventListener('click', (e) => { if ((e as PointerEvent).pointerType !== 'mouse') toggle(); });
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
  });
}

// ---------------------------------------------------------------------------
// Drag-scroll strip
// ---------------------------------------------------------------------------

export function initStrip(): void {
  const strip = document.querySelector<HTMLElement>('[data-strip]');
  if (!strip) return;
  const step = () => (strip.querySelector<HTMLElement>('.feature')?.offsetWidth ?? 320) + 20;
  const behavior: ScrollBehavior = reduced() ? 'auto' : 'smooth';
  document.querySelector('[data-strip-prev]')?.addEventListener('click', () => strip.scrollBy({ left: -step(), behavior }));
  document.querySelector('[data-strip-next]')?.addEventListener('click', () => strip.scrollBy({ left: step(), behavior }));

  let down = false, startX = 0, startLeft = 0, moved = 0;
  strip.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return; // touch already scrolls natively
    down = true; moved = 0; startX = e.clientX; startLeft = strip.scrollLeft;
  });
  window.addEventListener('pointermove', (e) => {
    if (!down) return;
    const dx = e.clientX - startX;
    moved = Math.max(moved, Math.abs(dx));
    if (moved > 5) strip.classList.add('is-dragging');
    strip.scrollLeft = startLeft - dx;
  });
  window.addEventListener('pointerup', () => {
    if (!down) return;
    down = false;
    if (strip.classList.contains('is-dragging')) {
      // Swallow the click that ends a drag, then let snapping settle.
      strip.addEventListener('click', (e) => e.stopPropagation(), { capture: true, once: true });
      requestAnimationFrame(() => strip.classList.remove('is-dragging'));
    }
  });
}

// ---------------------------------------------------------------------------
// Marquees: scroll-direction speed, offscreen pause, pause button
// ---------------------------------------------------------------------------

export function initMarquees(): void {
  const marquees = [...document.querySelectorAll<HTMLElement>('[data-marquee]')];
  if (!marquees.length) return;
  marquees.forEach((m) => {
    const btn = m.querySelector<HTMLButtonElement>('.marquee-pause');
    btn?.addEventListener('click', () => {
      const paused = m.classList.toggle('is-paused');
      btn.setAttribute('aria-pressed', String(paused));
      btn.textContent = paused ? 'Play' : 'Pause';
      btn.setAttribute('aria-label', paused ? 'Play the scrolling text' : 'Pause the scrolling text');
    });
  });
  if (reduced()) return;
  const io = new IntersectionObserver((entries) => entries.forEach((e) => e.target.classList.toggle('is-offscreen', !e.isIntersecting)));
  marquees.forEach((m) => io.observe(m));

  // Scrolling speeds the ticker up; scrolling up reverses it. Eases back to normal.
  let lastY = scrollY, boost = 0, dir = 1, raf = 0;
  const anims = () => marquees.flatMap((m) => m.querySelector('.marquee-track')?.getAnimations() ?? []);
  const tick = () => {
    boost *= 0.92;
    const rate = dir * (1 + boost);
    anims().forEach((a) => { a.playbackRate = rate; });
    raf = boost > 0.02 ? requestAnimationFrame(tick) : 0;
    if (!raf) anims().forEach((a) => { a.playbackRate = dir; });
  };
  window.addEventListener('scroll', () => {
    const dy = scrollY - lastY;
    lastY = scrollY;
    if (Math.abs(dy) < 1) return;
    dir = dy > 0 ? 1 : -1;
    boost = clamp(boost + Math.abs(dy) / 60, 0, 4);
    if (!raf) raf = requestAnimationFrame(tick);
  }, { passive: true });
}

// ---------------------------------------------------------------------------
// Hero parallax
// ---------------------------------------------------------------------------

export function initParallax(): void {
  if (reduced()) return;
  const els = [...document.querySelectorAll<HTMLElement>('[data-parallax]')];
  const hero = document.querySelector('.hero');
  if (!els.length || !hero) return;
  // Recompute from the current scroll position on every frame that scrolled (never from a stale
  // visibility flag), clamped to the hero's height so a jump to the top always resets the cards.
  let raf = 0;
  const apply = () => {
    raf = 0;
    const y = Math.min(scrollY, (hero as HTMLElement).offsetHeight * 1.5);
    els.forEach((el) => { el.style.translate = `0 ${(-y * Number(el.dataset.parallax)).toFixed(1)}px`; });
  };
  window.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(apply); }, { passive: true });
  apply();
}

// ---------------------------------------------------------------------------
// Easter egg: Konami code or 5 logo clicks -> confetti in theme colours
// ---------------------------------------------------------------------------

export const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];

/** Feeds one key into the Konami matcher; returns the new progress and whether it completed. */
export function konamiStep(progress: number, key: string): { progress: number; done: boolean } {
  const k = key.length === 1 ? key.toLowerCase() : key;
  if (k === KONAMI[progress]) {
    const next = progress + 1;
    return next === KONAMI.length ? { progress: 0, done: true } : { progress: next, done: false };
  }
  return { progress: k === KONAMI[0] ? 1 : 0, done: false };
}

export function confetti(): void {
  if (reduced()) {
    const n = document.createElement('div');
    n.className = 'sticker sticker-lime confetti-note';
    n.setAttribute('role', 'status');
    n.textContent = 'You found the easter egg!';
    Object.assign(n.style, { position: 'fixed', left: '50%', top: '20px', translate: '-50% 0', zIndex: '10002' });
    document.body.append(n);
    setTimeout(() => n.remove(), 2500);
    return;
  }
  const c = document.createElement('canvas');
  c.className = 'confetti';
  c.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(2, devicePixelRatio || 1);
  c.width = innerWidth * dpr;
  c.height = innerHeight * dpr;
  document.body.append(c);
  const ctx = c.getContext('2d');
  if (!ctx) return c.remove();
  ctx.scale(dpr, dpr);
  const colors = ['#7c3aed', '#c026d3', '#14b8a6', '#f59e0b', '#c6f432'];
  const parts = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 120, y: innerHeight * 0.35,
    vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 13 - 4, r: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3, w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, color: colors[(Math.random() * colors.length) | 0],
  }));
  const t0 = performance.now();
  const frame = (t: number) => {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.32; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
    }
    if (t - t0 < 2600) requestAnimationFrame(frame);
    else c.remove();
  };
  requestAnimationFrame(frame);
}

export function initEasterEgg(): void {
  let progress = 0;
  window.addEventListener('keydown', (e) => {
    const r = konamiStep(progress, e.key);
    progress = r.progress;
    if (r.done) confetti();
  });
  const logo = document.querySelector('[data-easter-logo]');
  let clicks: number[] = [];
  logo?.addEventListener('click', () => {
    const now = Date.now();
    clicks = [...clicks.filter((t) => now - t < 2500), now];
    if (clicks.length >= 5) { clicks = []; confetti(); }
  });
}

/** Benchmark race: both bars move at the same speed; the shorter time wins. */
export function startRace(bench: HTMLElement): void {
  const durations = [...bench.querySelectorAll<HTMLElement>('[data-duration]')].map((n) => Number(n.dataset.duration));
  const winnerAt = Math.min(...durations);
  setTimeout(() => bench.classList.add('is-won'), reduced() ? 0 : winnerAt);
}

export function initFx(): void {
  initCursor();
  initMagnetic();
  initTilt();
  initStrip();
  initMarquees();
  initParallax();
  initEasterEgg();
}
