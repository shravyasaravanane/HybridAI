/**
 * Offline facts and readiness logic, shared by the website's "Works offline"
 * section and the app's Offline guide. Pure (no Firebase), unit-tested.
 *
 * Every claim here was checked against the code:
 *  - Offline (real or simulated), the router allows only ONLY_ON_DEVICE, and
 *    blocks notes over the on-device budget (src/ai/router.ts).
 *  - The demo toggle sets a flag in this tab and disables Firestore's network;
 *    it does not touch the device's real connection and ends on reload (src/main.ts).
 *  - Synced notes use Firestore's persistent offline cache: notes already
 *    loaded in this browser can be read and edited; writes are queued and sync
 *    when back online (src/data/notes.ts). Device-only notes live in this
 *    browser's storage. Insights entries are queued the same way (src/data/ledger.ts).
 *  - The service worker precaches the website and the app after one online
 *    visit (src/pwa/sw-template.js).
 * Hardware/disk figures are from developer.chrome.com/docs/ai/get-started.
 */
import type { DeviceStatus } from '../ai/router';

export type Connection = 'online' | 'offline' | 'simulated';

export const WORKS_OFFLINE: string[] = [
  'On-device AI (Summarize, Action items, Title & tags, Rewrite, Ask, Study mode) on notes within the on-device budget',
  'Device-only notes (they are stored in this browser)',
  'Reading and editing notes already loaded in this browser: edits are saved locally and sync when you are back online',
  'Insights from this browser: new on-device runs are added and sync later',
  'Privacy receipt and savings counter',
  'Opening the website and the app, after one visit while online',
];

export const NOT_OFFLINE: string[] = [
  'Cloud AI (Gemini in the cloud), Compare, and notes longer than the on-device budget',
  'Google sign-in or switching accounts',
  'Syncing notes to your other devices (queued until you reconnect)',
  'Downloading Gemini Nano',
  'Your very first visit: the app needs a connection once to sign you in and cache itself',
];

export const REQUIREMENTS: string[] = [
  'Chrome on a desktop or laptop: Windows 10/11, macOS 13+, Linux or a Chromebook Plus. Mobile Chrome has no Gemini Nano.',
  'Gemini Nano downloaded once while online, on an unmetered connection. The download size varies (see chrome://on-device-internals).',
  'At least 22 GB free on the drive with your Chrome profile (Chrome removes the model if free space drops below 10 GB).',
  'A GPU with more than 4 GB of video memory, or 16 GB of RAM and 4 CPU cores.',
  'The header pill must say "Gemini Nano ready" BEFORE you go offline.',
];

export interface OfflineStatus {
  level: 'ready' | 'warn' | 'blocked' | 'checking';
  headline: string;
  detail: string;
  /** Suggested next step for the UI. */
  action: 'download' | 'none';
}

/** What the user can do offline right now, in plain words. */
export function offlineStatus(connection: Connection, device: DeviceStatus): OfflineStatus {
  const offline = connection !== 'online';
  const sim = connection === 'simulated';
  if (device === 'unknown') {
    return { level: 'checking', headline: 'Checking Gemini Nano…', detail: 'Looking for the on-device model in this browser.', action: 'none' };
  }
  if (device === 'available') {
    return offline
      ? { level: 'ready', headline: sim ? 'Offline demo: on-device AI still works' : 'You are offline: on-device AI still works', detail: 'Summarize and the other actions run on Gemini Nano. Cloud AI and sync resume when you reconnect.', action: 'none' }
      : { level: 'ready', headline: 'Ready for offline', detail: 'Gemini Nano is downloaded. You can go offline and keep using AI on your notes.', action: 'none' };
  }
  if (device === 'downloadable' || device === 'downloading') {
    return offline
      ? { level: 'blocked', headline: 'Download Gemini Nano first while online', detail: 'You are offline and the on-device model is not downloaded, so AI cannot run. Your notes still open and save. Reconnect, click "Get Gemini Nano", then try again.', action: 'none' }
      : { level: 'warn', headline: 'Download Gemini Nano first while online', detail: device === 'downloading' ? 'The download is in progress. Stay online until the pill says "Gemini Nano ready".' : 'Click "Get Gemini Nano" and wait until the pill says "Gemini Nano ready" before going offline.', action: device === 'downloading' ? 'none' : 'download' };
  }
  return offline
    ? { level: 'blocked', headline: 'No on-device AI in this browser', detail: 'This browser cannot run Gemini Nano, so AI needs a connection. Your notes still open and save, and sync when you reconnect.', action: 'none' }
    : { level: 'warn', headline: 'Offline AI is not available in this browser', detail: 'Gemini Nano needs Chrome on a desktop or laptop with enough disk space and memory. Online, the app uses the cloud model instead.', action: 'none' };
}

export interface GuideStep {
  title: string;
  body: string;
}

export const DEMO_STEPS: GuideStep[] = [
  { title: 'Check the model', body: 'While online, open the app and make sure the header pill says "Gemini Nano ready".' },
  { title: 'Start the offline demo', body: 'Click the Online pill to open the Offline guide, then "Start offline demo". This is a simulation: it only affects this app tab, your real connection is untouched, and reloading ends it.' },
  { title: 'Summarize', body: 'Open "Lecture 7" and click Summarize. The answer carries the mint On-device badge and the receipt says nothing left your device.' },
  { title: 'Go back online', body: 'Open the guide from the pill again and click "End offline demo". Edits you made sync automatically.' },
];

export const AIRPLANE_STEPS: GuideStep[] = [
  { title: 'Prepare while online', body: 'Open the app once (or install it) and wait for "Gemini Nano ready". This caches the app and signs you in.' },
  { title: 'Cut the network', body: 'Windows: press Win+A and turn on Airplane mode, or switch Wi-Fi off. Mac: click the Wi-Fi icon in the menu bar and turn Wi-Fi off. Phone or tablet: swipe down and tap the airplane icon (the page still opens, but mobile Chrome has no on-device AI).' },
  { title: 'Reopen the app', body: 'Reload the tab or open the installed app. It loads from this browser\'s cache and the pill says Offline.' },
  { title: 'Summarize', body: 'Open a note and click Summarize: it runs on Gemini Nano. Reconnect afterwards and your edits sync.' },
];
