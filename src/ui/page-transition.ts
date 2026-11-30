/**
 * Smooth hand-off between the website (/) and the app (/app/).
 *  - Chrome: cross-document View Transitions (CSS in theme.css) wipe the new
 *    page in over 400 ms; the browser handles Back/Forward natively.
 *  - Other browsers: a violet overlay wipes across (400 ms), then we navigate.
 *  - prefers-reduced-motion: instant switch, no animation.
 * No dependencies; safe to import from both pages.
 */
const WIPE_MS = 400;

type VTEvent = Event & { viewTransition?: { ready?: Promise<unknown>; finished?: Promise<unknown> } | null };

export function setupPageTransitions(selector = 'a[data-transition]'): void {
  // A skipped or aborted view transition rejects these promises; it is harmless, so don't
  // let it surface as an uncaught error.
  for (const type of ['pageswap', 'pagereveal']) {
    window.addEventListener(type, (e) => {
      const vt = (e as VTEvent).viewTransition;
      vt?.ready?.catch(() => {});
      vt?.finished?.catch(() => {});
    });
  }
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const native = 'onpagereveal' in window; // cross-document view transitions supported
  if (reduced || native) return;
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest<HTMLAnchorElement>(selector);
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target && a.target !== '_self') return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    e.preventDefault();
    const wipe = document.createElement('div');
    wipe.className = 'page-wipe';
    wipe.setAttribute('aria-hidden', 'true');
    document.body.append(wipe);
    setTimeout(() => { location.href = url.href; }, WIPE_MS);
  });
  // Coming back with Back/Forward from the bfcache: remove a leftover overlay.
  window.addEventListener('pageshow', () => document.querySelectorAll('.page-wipe').forEach((n) => n.remove()));
}
