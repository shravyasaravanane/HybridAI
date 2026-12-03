/**
 * Theme: System (default) / Light / Dark, shared by "/" and "/app/" (same
 * origin, one localStorage key). The inline script in each page's <head>
 * (THEME_BOOT, kept in sync by a test) applies the theme before first paint,
 * so there is no flash. This module handles changes afterwards: the toggle,
 * the command palette, the keyboard shortcut and system changes.
 * No Firebase, tiny: safe for the marketing bundle.
 */
export type ThemePref = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

export const THEME_KEY = 'tandem.theme';
export const THEME_COLOR: Record<Theme, string> = { light: '#f6f2ff', dark: '#120c26' };

/** The exact inline script both HTML pages carry (tests check they match). */
export const THEME_BOOT =
  "(function(){var p;try{p=localStorage.getItem('tandem.theme')}catch(e){}" +
  "var t=p==='light'||p==='dark'?p:(window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');" +
  "var d=document.documentElement;d.setAttribute('data-theme',t);d.setAttribute('data-theme-pref',p==='light'||p==='dark'?p:'system');d.style.colorScheme=t;" +
  "var m=document.querySelector('meta[name=\"theme-color\"]');if(m)m.setAttribute('content',t==='dark'?'#120c26':'#f6f2ff')})()";

export function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function systemTheme(): Theme {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolve(pref: ThemePref, system: Theme = systemTheme()): Theme {
  return pref === 'system' ? system : pref;
}

export function currentTheme(): Theme {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

const listeners = new Set<(t: Theme) => void>();
/** Re-render charts and SVG when the theme changes. Returns an unsubscribe function. */
export function onThemeChange(fn: (t: Theme) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function paint(pref: ThemePref): void {
  const t = resolve(pref);
  const d = document.documentElement;
  d.setAttribute('data-theme', t);
  d.setAttribute('data-theme-pref', pref);
  d.style.colorScheme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[t]);
  listeners.forEach((fn) => fn(t));
}

/** Applies and stores a preference, with a short cross-fade (none for reduced motion). */
export function setTheme(pref: ThemePref): void {
  try {
    if (pref === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
  } catch {
    // private mode: the choice lasts for this page only
  }
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!reduced && typeof doc.startViewTransition === 'function') {
    document.documentElement.classList.add('theme-switching');
    const vt = doc.startViewTransition(() => paint(pref)) as { finished?: Promise<void> };
    void vt.finished?.finally(() => document.documentElement.classList.remove('theme-switching')).catch(() => {});
  } else paint(pref);
}

export const NEXT: Record<ThemePref, ThemePref> = { system: 'light', light: 'dark', dark: 'system' };
export const LABEL: Record<ThemePref, string> = { system: 'System theme', light: 'Light theme', dark: 'Dark theme' };

/** Keeps "System" in sync with the OS, and other tabs in sync with this one. */
export function watchTheme(): void {
  if (typeof matchMedia === 'function') {
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (readPref() === 'system') paint('system'); });
  }
  window.addEventListener('storage', (e) => { if (e.key === THEME_KEY) paint(readPref()); });
}

/** Ctrl/Cmd + Shift + L cycles System → Light → Dark. */
export function isThemeShortcut(e: KeyboardEvent): boolean {
  return (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l';
}

const ICON: Record<ThemePref, string> = {
  light: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2 12h2.5M19.5 12H22M4.2 19.8 6 18M18 6l1.8-1.8"/>',
  dark: '<path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/>',
  system: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="M12 6.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" stroke="none"/>',
};

/** The sun/moon toggle button (works on both pages; no framework). */
export function themeToggle(className = 'theme-toggle'): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  const draw = () => {
    const p = readPref();
    b.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[p]}</svg><span class="theme-toggle-label">${p === 'system' ? 'System' : p === 'light' ? 'Light' : 'Dark'}</span>`;
    b.setAttribute('aria-label', `${LABEL[p]}. Switch to ${LABEL[NEXT[p]].toLowerCase()} (Ctrl+Shift+L)`);
    b.title = `${LABEL[p]} · click for ${LABEL[NEXT[p]].toLowerCase()} · Ctrl/Cmd+Shift+L`;
    b.dataset.pref = p;
  };
  b.addEventListener('click', () => { setTheme(NEXT[readPref()]); draw(); });
  onThemeChange(draw);
  draw();
  return b;
}
