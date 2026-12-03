/** Minimal Node typing for tests that read binary fixtures (the app itself never uses Node APIs). */
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array;
}
