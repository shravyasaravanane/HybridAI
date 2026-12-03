import { describe, expect, it } from 'vitest';
import { pickInitialNote } from '../src/ui/landing';

const raw = import.meta.glob(
  ['../firebase.json', '../index.html', '../app/index.html', '../vite.config.ts', '../public/manifest.webmanifest'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;
const file = (name: string) => raw[`../${name}`];

describe('routing of / and /app/', () => {
  it('hosting serves the website at / and the app at /app/', () => {
    const rewrites = JSON.parse(file('firebase.json')).hosting.rewrites as { source: string; destination: string }[];
    expect(rewrites).toEqual([
      { source: '/app', destination: '/app/index.html' },
      { source: '/app/**', destination: '/app/index.html' },
    ]);
    // No catch-all: unknown paths get the styled 404.html (Hosting serves it automatically).
    expect(rewrites.find((r) => r.source === '**')).toBeUndefined();
    // No rule may send the root to the app.
    expect(rewrites.find((r) => r.source === '/' || r.source === '/index.html')).toBeUndefined();
  });

  it('both pages are build inputs and load the right entry script', () => {
    expect(file('vite.config.ts')).toMatch(/site: fileURLToPath\(new URL\('\.\/index\.html'/);
    expect(file('vite.config.ts')).toMatch(/app: fileURLToPath\(new URL\('\.\/app\/index\.html'/);
    expect(file('index.html')).toContain('src="/src/site/main.ts"');
    expect(file('index.html')).not.toContain('src="/src/main.ts"');
    expect(file('app/index.html')).toContain('src="/src/main.ts"');
  });

  it('every "Try the app" style link on the website goes to /app/', () => {
    const links = [...file('index.html').matchAll(/<a[^>]*data-app-link[^>]*>/g)].map((m) => m[0]);
    expect(links.length).toBeGreaterThanOrEqual(3);
    for (const a of links) expect(a).toContain('href="/app/"');
  });

  it('the installed app opens the app, scoped to the whole site', () => {
    const m = JSON.parse(file('public/manifest.webmanifest'));
    expect(m.start_url).toBe('/app/');
    expect(m.scope).toBe('/');
  });

  it('the website imports no Firebase runtime code (type imports only)', () => {
    const src = import.meta.glob(['../src/site/*.ts', '../src/ai/device.ts', '../src/data/savings.ts', '../src/ui/page-transition.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    for (const [name, code] of Object.entries(src)) {
      expect(code, name).not.toMatch(/^import (?!type\b)[^;]*from ['"]firebase/m);
      expect(code, name).not.toMatch(/from ['"]\.\.\/(firebase|main)['"]/);
    }
  });
});

describe('landing note for /app/', () => {
  const notes = [
    { id: 'welcome', title: 'Welcome to Tandem Notes' },
    { id: 'lecture', title: 'Lecture 7: CPU scheduling (try it offline)' },
    { id: 'mine', title: 'My own note' },
  ];

  it('keeps the last-opened note when it still exists', () => {
    expect(pickInitialNote(notes, 'mine', true)).toEqual({ id: 'mine', final: true });
  });

  it('otherwise lands on the Lecture 7 note (the Summarize demo)', () => {
    expect(pickInitialNote(notes, null, true)).toEqual({ id: 'lecture', final: true });
    expect(pickInitialNote(notes, 'deleted-note', true)).toEqual({ id: 'lecture', final: true });
  });

  it('waits for more notes before settling on a fallback', () => {
    const only = [{ id: 'journal', title: 'Journal' }];
    expect(pickInitialNote(only, null, false)).toEqual({ id: 'journal', final: false });
    expect(pickInitialNote(only, null, true)).toEqual({ id: 'journal', final: true });
    expect(pickInitialNote([], null, true)).toEqual({ id: null, final: false });
  });
});

describe('nav and footer', () => {
  const html = file('index.html');
  const nav = html.slice(html.indexOf('<nav class="nav-menu"'), html.indexOf('</nav>', html.indexOf('<nav class="nav-menu"')));
  const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));

  it('nav has no GitHub link and exactly one primary "Try the app" button', () => {
    expect(nav).not.toMatch(/github/i);
    expect([...nav.matchAll(/class="btn btn-primary[^"]*"/g)]).toHaveLength(1);
    expect(nav).toMatch(/>Try the app</);
  });

  it('footer carries the repo, license, demo video and #BuildHybridAI', () => {
    expect(footer).toContain('https://github.com/shravyasaravanane/HybridAI"');
    expect(footer).toContain('/blob/main/LICENSE');
    expect(footer).toMatch(/Demo video/);
    expect(footer).toContain('#BuildHybridAI');
  });
});

describe('reset demo', () => {
  it('re-creates only the demo notes that are missing, never the user\'s', async () => {
    const { missingSamples, SAMPLE_NOTES } = await import('../src/data/samples');
    expect(missingSamples([])).toHaveLength(SAMPLE_NOTES.length);
    const some = [{ title: SAMPLE_NOTES[0].title! }, { title: 'My own note' }];
    expect(missingSamples(some).map((n) => n.title)).toEqual(SAMPLE_NOTES.slice(1).map((n) => n.title));
    expect(missingSamples(SAMPLE_NOTES.map((n) => ({ title: n.title! })))).toEqual([]);
  });
});
