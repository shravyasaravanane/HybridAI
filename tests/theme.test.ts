import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { isThemeShortcut, NEXT, resolve, THEME_BOOT } from '../src/ui/theme';

const pages = import.meta.glob(['../index.html', '../app/index.html', '../404.html'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
// Vitest strips CSS imports, so stylesheets are read from disk.
const CSS_FILES = ['theme.css', 'tokens-dark.css', 'app.css', 'site.css', 'energy.css', 'interactions.css', 'study.css'];
const css: Record<string, string> = Object.fromEntries(CSS_FILES.map((f) => [`src/styles/${f}`, new TextDecoder().decode(readFileSync(`src/styles/${f}`))]));

/** Runs the inline boot script against a tiny fake browser. */
function boot(opts: { stored?: string | null; systemDark?: boolean; storageThrows?: boolean }) {
  const attrs: Record<string, string> = {};
  const style: Record<string, string> = {};
  const meta = { content: '#f6f2ff', setAttribute(_: string, v: string) { this.content = v; } };
  const g = globalThis as Record<string, unknown>;
  const saved = { localStorage: g.localStorage, matchMedia: g.matchMedia, window: g.window, document: g.document };
  g.localStorage = { getItem: () => { if (opts.storageThrows) throw new Error('blocked'); return opts.stored ?? null; } };
  g.matchMedia = (q: string) => ({ matches: q.includes('dark') ? Boolean(opts.systemDark) : false });
  g.window = g;
  g.document = { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; }, style }, querySelector: () => meta };
  try {
    new Function(THEME_BOOT)();
  } finally {
    Object.assign(g, saved);
  }
  return { theme: attrs['data-theme'], pref: attrs['data-theme-pref'], scheme: style.colorScheme, meta: meta.content };
}

describe('theme: no-flash boot script', () => {
  it('is inlined, identical, in the <head> of both pages, before any stylesheet or module', () => {
    for (const [path, html] of Object.entries(pages)) {
      const head = html.slice(0, html.indexOf('</head>'));
      expect(head, path).toContain(`<script>${THEME_BOOT}</script>`);
      const at = head.indexOf(THEME_BOOT);
      const firstModule = head.search(/<script type="module"|<link rel="stylesheet"/);
      expect(firstModule === -1 || at < firstModule, path).toBe(true);
      expect(head.indexOf('name="theme-color"'), path).toBeLessThan(at);
    }
  });

  it('applies the stored choice, falls back to the system theme, and survives blocked storage', () => {
    expect(boot({ stored: 'dark' })).toEqual({ theme: 'dark', pref: 'dark', scheme: 'dark', meta: '#120c26' });
    expect(boot({ stored: 'light', systemDark: true })).toMatchObject({ theme: 'light', pref: 'light', meta: '#f6f2ff' });
    expect(boot({ stored: null, systemDark: true })).toMatchObject({ theme: 'dark', pref: 'system' });
    expect(boot({ stored: 'nonsense' })).toMatchObject({ theme: 'light', pref: 'system' });
    expect(boot({ storageThrows: true, systemDark: true })).toMatchObject({ theme: 'dark', pref: 'system' });
  });

  it('cycles System → Light → Dark and resolves System from the OS', () => {
    expect([NEXT.system, NEXT.light, NEXT.dark]).toEqual(['light', 'dark', 'system']);
    expect(resolve('system', 'dark')).toBe('dark');
    expect(resolve('light', 'dark')).toBe('light');
    expect(isThemeShortcut({ ctrlKey: true, metaKey: false, shiftKey: true, altKey: false, key: 'L' } as KeyboardEvent)).toBe(true);
    expect(isThemeShortcut({ ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, key: 'l' } as KeyboardEvent)).toBe(false);
  });
});

describe('theme: every component is styled for both themes (CSS smoke test)', () => {
  const all = Object.entries(css);
  const tokens = all.find(([p]) => p.endsWith('tokens-dark.css'))![1];
  const theme = all.find(([p]) => p.endsWith('/theme.css'))![1];
  const darkBlock = tokens.slice(tokens.indexOf(":root[data-theme='dark'] {"), tokens.indexOf('}', tokens.indexOf(":root[data-theme='dark'] {")));
  const defined = new Set([...`${theme}\n${tokens}`.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1]));

  it('defines every token the components use', () => {
    expect(all.every(([, s]) => s.length > 500)).toBe(true);
    const used = new Set(all.flatMap(([, s]) => [...s.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1])));
    const local = new Set(all.flatMap(([, s]) => [...s.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1])));
    // Custom properties set from JavaScript at runtime (pointer position, motion, progress).
    const runtime = new Set(['--mx', '--my', '--w', '--tx', '--ty', '--rx', '--ry', '--race', '--p', '--i', '--d', '--base']);
    const missing = [...used].filter((t) => !defined.has(t) && !local.has(t) && !runtime.has(t));
    expect(missing).toEqual([]);
  });

  it('re-tunes every colour token for dark (no light value leaks into dark)', () => {
    const colourTokens = ['--bg', '--surface', '--surface-strong', '--surface-solid', '--surface-2', '--surface-3', '--border', '--border-strong', '--ink', '--ink-2', '--ink-3',
      '--device', '--device-ink', '--device-soft', '--cloud', '--cloud-ink', '--cloud-soft', '--bad', '--bad-soft', '--focus', '--paper', '--accent-text', '--edge', '--invert-bg', '--invert-ink',
      '--note-bg', '--note-border', '--scrim', '--diagram-bg', '--code-bg', '--shadow', '--grad'];
    for (const t of colourTokens) expect(darkBlock, t).toMatch(new RegExp(`${t}:`));
    // Designed, not pure: no pure black backgrounds or pure white text in dark.
    expect(darkBlock).not.toMatch(/--bg:\s*#000|--ink:\s*#fff\b|--ink:\s*#ffffff/);
  });

  it('components use tokens, not light-only raw colours, for surfaces and text', () => {
    const offenders: string[] = [];
    for (const [path, s] of all) {
      if (/tokens-dark|theme\.css/.test(path)) continue;
      // Remove the always-light print preview and the cheat sheet (print is always light by design).
      const body = s.replace(/\.cs-[a-z-]+[^{]*\{[^}]*\}|\.cheat-sheet[^{]*\{[^}]*\}/g, '');
      for (const m of body.matchAll(/background(?:-color)?:\s*(#fff\b|#ffffff\b|white\b|rgb\((?:2[4-5]\d) (?:2[4-5]\d) (?:2[4-5]\d)(?: \/ 0\.[5-9]\d*)?\))/g)) offenders.push(`${path}: ${m[0]}`);
      for (const m of body.matchAll(/(?:^|[;{\s])color:\s*(#241b3d|#463a66|#6b5f8a)\b/g)) offenders.push(`${path}: ${m[0].trim()}`);
    }
    expect(offenders).toEqual([]);
  });

  it('print and the cheat-sheet preview are always light', () => {
    expect(tokens).toMatch(/@media print \{[\s\S]*--bg: #ffffff;[\s\S]*--ink: #111111;/);
    expect(css[Object.keys(css).find((p) => p.endsWith('study.css'))!]).toMatch(/\.cs-preview \{ color-scheme: light;[^}]*background: #fff;/);
  });
});
