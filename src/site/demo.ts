/**
 * Website interactions for the v3 sections: the router demo (a simulation of
 * the app's real rules, see router-sim.ts), the tilting product mockup, and
 * pausing looping animations while they are off-screen. Small, no libraries,
 * no Firebase; transform/opacity only; reduced motion respected.
 */
import { simulateRoute, whatLeaves, type SimDevice, type SimRouting } from './router-sim';

const BUDGET = 12_000;
const fmt = (n: number) => n.toLocaleString('en-US');

export function initRouterDemo(root: ParentNode = document): void {
  const demo = root.querySelector<HTMLElement>('[data-router-demo]');
  if (!demo) return;
  const $ = <T extends Element>(sel: string) => demo.querySelector<T>(sel)!;
  const chars = $<HTMLInputElement>('[data-demo-chars]');
  const stage = $<HTMLElement>('[data-demo-stage]');
  const update = () => {
    const routing = (demo.querySelector<HTMLInputElement>('input[name="demo-routing"]:checked')?.value ?? 'auto') as SimRouting;
    const device = (demo.querySelector<HTMLInputElement>('input[name="demo-device"]:checked')?.value ?? 'available') as SimDevice;
    const n = Number(chars.value);
    const d = simulateRoute({
      routing, device, chars: n, maxOnDeviceChars: BUDGET,
      online: !$<HTMLInputElement>('[data-demo-offline]').checked,
      privateNote: $<HTMLInputElement>('[data-demo-private]').checked,
      privacyShieldEnabled: $<HTMLInputElement>('[data-demo-shield]').checked,
    });
    const path = d.blocked ? 'blocked' : d.expected;
    $<HTMLOutputElement>('[data-demo-len]').textContent = fmt(n);
    $<HTMLElement>('[data-demo-meter]').style.transform = `scaleX(${Math.min(1, n / 40_000)})`;
    demo.style.setProperty('--budget', `${(BUDGET / 40_000) * 100}%`);
    // Restart the particle animation on every change, so the path is visibly re-decided.
    stage.dataset.path = path;
    stage.dataset.shield = String(path === 'in_cloud' && d.shield);
    stage.classList.remove('is-flowing');
    void stage.offsetWidth;
    stage.classList.add('is-flowing');
    const badge = $<HTMLElement>('[data-demo-badge]');
    badge.className = `badge ${path === 'blocked' ? 'badge-blocked' : `badge-${path}`}`;
    badge.innerHTML = path === 'blocked' ? 'Blocked' : path === 'on_device' ? '<span class="dot dot-device"></span>On-device' : '<span class="dot dot-cloud"></span>Cloud';
    $<HTMLElement>('[data-demo-mode]').textContent = `InferenceMode.${d.mode.toUpperCase()}`;
    $<HTMLElement>('[data-demo-reason]').textContent = d.blocked ?? d.reason;
    $<HTMLElement>('[data-demo-leaves]').textContent = whatLeaves(d, n);
  };
  demo.addEventListener('input', update);
  demo.addEventListener('change', update);
  update();
}

/** The hero product mockup tilts gently toward the pointer (desktop pointers only). */
export function initHeroTilt(): void {
  const el = document.querySelector<HTMLElement>('[data-tilt-hero]');
  if (!el || !matchMedia('(pointer: fine)').matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const hero = el.closest('section') ?? document.body;
  let frame = 0;
  hero.addEventListener('pointermove', (e) => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const r = hero.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      el.style.transform = `perspective(1100px) rotateY(${(-12 + x * 10).toFixed(2)}deg) rotateX(${(6 - y * 8).toFixed(2)}deg)`;
    });
  });
  hero.addEventListener('pointerleave', () => { el.style.transform = ''; });
}

/** Looping micro-animations run only while visible. */
export function pauseLoopsOffscreen(): void {
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) e.target.classList.toggle('is-offscreen', !e.isIntersecting);
  }, { rootMargin: '80px' });
  document.querySelectorAll('.loop, .story-art, [data-demo-stage], .product').forEach((n) => io.observe(n));
}
