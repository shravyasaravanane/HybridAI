import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

/** Files copied from public/ that the offline app needs. */
const PUBLIC_PRECACHE = [
  '/icon.svg',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
  '/icons/apple-touch-icon.png',
];

/**
 * Generates /sw.js from src/pwa/sw-template.js with the exact list of built
 * files and a content hash as its version. Every build that changes anything
 * produces a different sw.js, which is how browsers detect the update.
 */
function precacheServiceWorker(): Plugin {
  return {
    name: 'tandem-precache-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const hash = createHash('sha256');
      const built: string[] = [];
      for (const [fileName, item] of Object.entries(bundle)) {
        if (fileName.endsWith('.map')) continue;
        built.push(`/${fileName.split('\\').join('/')}`);
        hash.update(fileName);
        hash.update(item.type === 'chunk' ? item.code : typeof item.source === 'string' ? item.source : Buffer.from(item.source));
      }
      // HTML pages are emitted after this hook runs: hash their sources and list them explicitly.
      for (const page of ['./index.html', './app/index.html']) {
        hash.update(readFileSync(fileURLToPath(new URL(page, import.meta.url))));
      }
      const urls = [...new Set(['/', '/index.html', '/app/', '/app/index.html', ...built, ...PUBLIC_PRECACHE])].sort();
      const template = readFileSync(fileURLToPath(new URL('./src/pwa/sw-template.js', import.meta.url)), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__PRECACHE__', JSON.stringify(urls, null, 2)),
      });
    },
  };
}

// Two pages, one deployment:
//   /       -> index.html      the website (no Firebase SDK loaded)
//   /app/   -> app/index.html  the notes app (Firebase AI Logic hybrid inference)
export default defineConfig({
  plugins: [precacheServiceWorker()],
  build: {
    target: 'es2022',
    // The Firebase SDK (App Check, Auth, Firestore, Remote Config, AI Logic) is the bulk of the app bundle.
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      input: {
        site: fileURLToPath(new URL('./index.html', import.meta.url)),
        app: fileURLToPath(new URL('./app/index.html', import.meta.url)),
        notfound: fileURLToPath(new URL('./404.html', import.meta.url)),
      },
    },
  },
});
