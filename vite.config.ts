import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Two pages, one deployment:
//   /       -> index.html      the website (no Firebase SDK loaded)
//   /app/   -> app/index.html  the notes app (Firebase AI Logic hybrid inference)
export default defineConfig({
  build: {
    target: 'es2022',
    // The Firebase SDK (App Check, Auth, Firestore, Remote Config, AI Logic) is the bulk of the app bundle.
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      input: {
        site: fileURLToPath(new URL('./index.html', import.meta.url)),
        app: fileURLToPath(new URL('./app/index.html', import.meta.url)),
      },
    },
  },
});
