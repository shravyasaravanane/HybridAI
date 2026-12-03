import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { THEME_BOOT } from '../src/ui/theme';

const read = (p: string) => new TextDecoder().decode(readFileSync(p));
const index = read('index.html');
const notFound = read('404.html');

describe('website: SEO and honesty', () => {
  it('has a title, description, canonical, Open Graph and Twitter cards, and valid JSON-LD', () => {
    expect(index).toMatch(/<title>[^<]{10,70}<\/title>/);
    expect(index).toMatch(/<meta name="description" content="[^"]{80,300}" \/>/);
    expect(index).toContain('<link rel="canonical" href="https://hybridai-bfc6d.web.app/" />');
    for (const p of ['og:title', 'og:description', 'og:image', 'og:url', 'og:type']) expect(index).toContain(`property="${p}"`);
    expect(index).toContain('name="twitter:card" content="summary_large_image"');
    const ld = JSON.parse(index.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
    expect(ld).toMatchObject({ '@type': 'SoftwareApplication', name: 'Tandem Notes', offers: { price: '0' } });
    expect(read('public/robots.txt')).toMatch(/Sitemap: https:\/\/hybridai-bfc6d\.web\.app\/sitemap\.xml/);
    expect(read('public/sitemap.xml')).toContain('<loc>https://hybridai-bfc6d.web.app/app/</loc>');
    expect(readFileSync('public/og.png').length).toBeGreaterThan(10_000);
  });

  it('has exactly four nav links plus the theme toggle and "Try the app"; GitHub lives in the footer', () => {
    const nav = index.slice(index.indexOf('<nav class="nav-menu"'), index.indexOf('</nav>', index.indexOf('<nav class="nav-menu"')));
    expect((nav.match(/class="nav-link"/g) ?? []).length).toBe(4);
    expect(nav).toContain('Try the app');
    expect(nav).not.toMatch(/github/i);
    expect(index.slice(index.indexOf('<footer'))).toMatch(/github\.com/i);
  });

  it('makes no fake claims: no testimonials, user counts or awards; the benchmark carries its method', () => {
    expect(index).not.toMatch(/testimonial|trusted by|\d[\d,]*\+? (?:users|students|downloads)|award|as seen in|★★★/i);
    expect(index).toMatch(/14\.1/);
    expect(index).toMatch(/21\.8/);
    expect(index).toMatch(/n=7/);
    expect(index).toContain('Simulation');
  });

  it('the 404 page is styled, themed before paint, not indexed, and one click from the app', () => {
    expect(notFound).toContain(`<script>${THEME_BOOT}</script>`);
    expect(notFound).toContain('<meta name="robots" content="noindex" />');
    expect(notFound).toContain('href="/app/"');
    expect(notFound).toContain('src="/src/site/notfound.ts"');
  });
});

describe('website: bundle budget', () => {
  it('ships under 150 KB of JavaScript and no Firebase code', async () => {
    const { build } = await import('vite');
    const out = (await build({
      configFile: false, logLevel: 'silent', root: '.',
      build: { write: false, rolldownOptions: { input: { site: 'index.html' } } },
    })) as { output: { type: string; fileName: string; code?: string }[] } | { output: { type: string; fileName: string; code?: string }[] }[];
    const chunks = (Array.isArray(out) ? out.flatMap((o) => o.output) : out.output).filter((c) => c.type === 'chunk');
    const bytes = chunks.reduce((s, c) => s + new TextEncoder().encode(c.code ?? '').length, 0);
    expect(bytes).toBeLessThan(150_000);
    for (const c of chunks) expect(c.code ?? '', c.fileName).not.toMatch(/firebase|initializeApp|getGenerativeModel/i);
  }, 60_000);
});
