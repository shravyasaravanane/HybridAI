import './styles/theme.css';
import './styles/tokens-dark.css';
import './styles/app.css';
import './styles/interactions.css';
import './styles/study.css';
import '@fontsource/opendyslexic';
import type { User } from 'firebase/auth';
import { getGenerativeModel, InferenceMode } from 'firebase/ai';
import { initFirebase, isConfigured, loadAppConfig, RC_DEFAULTS, type AppConfig, type FirebaseServices } from './firebase';
import { route, fmt, type DeviceStatus, type Routing, type RouteDecision } from './ai/router';
import { describeDevice, downloadDeviceModel, probeDevice } from './ai/device';
import { CLOUD_STYLE_RULE, friendlyError, HybridEngine, type RunResult, type Source } from './ai/engine';
import { renderReceipt } from './ui/receipt';
import {
  applyOverrides, BUDGET_MAX, BUDGET_MIN, BUDGET_STEP, hasOverrides, loadOverrides, normalizeAgainst, saveOverrides,
  type Overrides,
} from './ai/playground';
import { attemptChain, type Attempt, type ChainContext } from './ai/fallback';
import { normalizeStudy, TASKS, type ActionItem, type TagsResult, type TaskId, type Tone } from './ai/tasks';
import { NoteStore, type Note } from './data/notes';
import { computeStats, Ledger, type LedgerEvent } from './data/ledger';
import { signInWithGoogle, signOutUser, watchUser } from './data/auth';
import { missingSamples, SAMPLE_NOTES } from './data/samples';
import { saveSettings, watchSettings } from './data/settings';
import { computeSavings, describeSavings, writeSummary } from './data/savings';
import { buildLedgerEvent } from './data/ledger-event';
import { inputProblem } from './ui/guards';
import { LANDING_TITLE_PREFIX, pickInitialNote } from './ui/landing';
import { renderOfflineGuide } from './ui/offline-guide';
import { isPaletteShortcut, type Command } from './ui/commands';
import { openPalette } from './ui/palette';
import { renderRace, type Lane } from './ui/race';
import { badgeViews, loadStreaks, recordRun, saveStreaks } from './data/streaks';
import { speak, speakableText, speechSupported, stopSpeaking } from './ui/speech';
import { setupPageTransitions } from './ui/page-transition';
import { applyA11y } from './study/tier3';
import { loadA11y } from './study/ui/tier3-views';
import { isThemeShortcut, LABEL, NEXT, onThemeChange, readPref as readThemePref, setTheme, themeToggle, watchTheme } from './ui/theme';
import { renderOnboarding } from './ui/onboarding';
import { disableNetwork, enableNetwork } from 'firebase/firestore';
import { h, renderMarkdown, timeAgo } from './ui/dom';
import { StudyAI, type StudyNote } from './study/runner';
import { studyTabs } from './study/ui/tabs';
import { renderStudyPanel, setStudyTab, type StudyCtx, type StudyTab } from './study/ui/shell';
import { moreSections, openMoreSection } from './study/ui/more-view';
import { setSheetStage } from './study/ui/sheet-view';
import { setQuizStage } from './study/ui/quiz-view';
import { setDiagramStage } from './study/ui/diagram-view';
import { setMockStage } from './study/ui/mock-view';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

interface RunView {
  label: string;
  stage: string;
  text: string;
  source?: Source;
  expected: Source;
  result?: RunResult;
  error?: string;
  /** The source badge has already pulsed for this result (pulse exactly once). */
  pulsed?: boolean;
}

interface State {
  user: User | null;
  notes: Note[];
  currentId: string | null;
  search: string;
  routing: Routing;
  online: boolean;
  /** Offline demo: simulated airplane mode (cloud AI + Firestore network paused). */
  simOffline: boolean;
  device: DeviceStatus;
  downloadProgress: number | null;
  config: AppConfig;
  busy: boolean;
  runs: RunView[];
  compare: boolean;
  events: LedgerEvent[];
  insightsOpen: boolean;
  tone: Tone;
  question: string;
  selection: { start: number; end: number } | null;
  pane: 'list' | 'editor' | 'ai';
  /** Routing playground: local-only overrides of two Remote Config values. */
  overrides: Overrides;
  playgroundOpen: boolean;
  /** In-app Offline guide is open. */
  guideOpen: boolean;
  /** One-time "start here" tooltip next to Summarize. */
  welcomeHint: boolean;
  /** AI pane: the classic actions or the Study tab. */
  aiMode: 'actions' | 'study';
}

const ROUTING_KEY = 'tandem.routing';
const AI_MODE_KEY = 'tandem.aiMode';
const state: State = {
  user: null,
  notes: [],
  currentId: null,
  search: '',
  routing: (readPref(ROUTING_KEY) as Routing | null) ?? 'auto',
  online: navigator.onLine,
  simOffline: false,
  device: 'unknown',
  downloadProgress: null,
  config: {
    cloudModel: RC_DEFAULTS.cloud_model,
    onDeviceMaxChars: RC_DEFAULTS.on_device_max_chars,
    privacyShieldEnabled: RC_DEFAULTS.privacy_shield_enabled,
    shieldMaxChunks: RC_DEFAULTS.shield_max_chunks,
    defaultRouting: 'auto',
    announcement: '',
    cloudEnabled: RC_DEFAULTS.cloud_enabled,
    promptTemplates: {},
  },
  busy: false,
  runs: [],
  compare: false,
  events: [],
  insightsOpen: false,
  tone: 'clearer',
  question: '',
  selection: null,
  pane: 'editor',
  overrides: loadOverrides(),
  playgroundOpen: false,
  guideOpen: false,
  welcomeHint: false,
  aiMode: readPref(AI_MODE_KEY) === 'study' ? 'study' : 'actions',
};

/** Effective config = Remote Config + this browser's playground overrides (Remote Config is never written). */
function cfg(): AppConfig {
  return applyOverrides(state.config, state.overrides);
}

const ONBOARDED_KEY = 'tandem.onboarded';
const WELCOME_KEY = 'tandem.welcomeTip.v1';
const lastNoteKey = (uid: string) => `tandem.lastNote.${uid}`;
/** True once the landing note is settled (or the user picked one). */
let landingFinal = false;
let settingsUnsub: (() => void) | undefined;
let fb: FirebaseServices;
let engine: HybridEngine;
let studyAi: StudyAI;
let store: NoteStore | null = null;
let ledger: Ledger | null = null;
let saveTimer: number | undefined;

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

const root = document.getElementById('app')!;

function start(): void {
  if (!isConfigured) return renderSetup();
  boot().catch((err) => {
    console.error(err);
    root.replaceChildren(h('div', { class: 'setup glass' }, h('h1', {}, 'Something went wrong'), h('p', {}, friendlyError(err))));
  });
}

async function boot(): Promise<void> {
  fb = initFirebase();
  engine = new HybridEngine(fb.ai, cfg);
  studyAi = new StudyAI({
    run: (o) => engine.run(o),
    image: (prompt, image, schema) => engine.imageOnDevice(prompt, image, schema),
    decide: (chars, privateNote) => route({
      routing: state.routing, online: state.online, device: state.device, chars,
      maxOnDeviceChars: cfg().onDeviceMaxChars, privateNote,
      privacyShieldEnabled: cfg().privacyShieldEnabled, cloudEnabled: state.config.cloudEnabled,
    }),
    context: chainContext,
    budget: () => cfg().onDeviceMaxChars,
    onResult: (task, result, decision, chars) => {
      // Insights: the same metadata-only entry as every other AI call (counts, never text).
      ledger?.log(buildLedgerEvent(task, result, decision, chars, state.online));
      recordStreak(result);
    },
    onStage: (stage) => {
      const n = current();
      if (n && (setSheetStage(n.id, stage) || setQuizStage(n.id, stage) || setDiagramStage(n.id, stage) || setMockStage(stage))) renderActions();
    },
  });
  buildShell();
  setupPageTransitions();
  // Accessibility pack settings (local) apply to the whole app.
  applyA11y(loadA11y());
  // Peer quiz links carry the quiz in the URL fragment (never sent to a server).
  const openPeer = () => {
    if (!location.hash.startsWith('#peer=')) return;
    const frag = location.hash;
    void import('./study/ui/tier3-views').then((m) => m.openPeerQuiz(frag, toast));
  };
  openPeer();
  window.addEventListener('hashchange', openPeer);
  // Escape closes the Offline guide even if focus left it (e.g. after a live re-render).
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.guideOpen) closeOfflineGuide(); });
  // Theme: Ctrl/Cmd+Shift+L cycles System → Light → Dark; System follows the OS.
  watchTheme();
  onThemeChange(() => { renderHeader(); renderActions(); if (state.insightsOpen) renderInsights(); });
  document.addEventListener('keydown', (e) => {
    if (!isThemeShortcut(e)) return;
    e.preventDefault();
    const next = NEXT[readThemePref()];
    setTheme(next);
    toast(LABEL[next]);
  });
  // Ctrl/Cmd+K: command palette.
  document.addEventListener('keydown', (e) => {
    if (!isPaletteShortcut(e)) return;
    e.preventDefault();
    openPalette(paletteCommands);
  });

  window.addEventListener('online', () => syncOnline());
  window.addEventListener('offline', () => syncOnline());

  // Remote Config (non-blocking: defaults are already in place)
  loadAppConfig(fb.remoteConfig).then((cfg) => {
    state.config = cfg;
    state.overrides = normalizeAgainst(cfg, state.overrides);
    renderPlayground();
    if (!readPref(ROUTING_KEY)) state.routing = cfg.defaultRouting;
    renderHeader();
    renderBanner();
    renderMeta();
    renderRoute();
  });

  refreshDevice();
  setInterval(refreshDevice, 15_000);

  watchUser(fb.auth, onUser);

  // /app/?selftest opens the AI self-test; ?selftest=run starts the core suite, ?selftest=student the student-mode group.
  const selftest = new URLSearchParams(location.search).get('selftest');
  if (selftest !== null) void launchSelfTest(selftest === 'student' ? 'student' : selftest === 'run');

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('[sw] registration failed', err));
  }
}

function onUser(user: User): void {
  const switched = state.user?.uid !== user.uid;
  state.user = user;
  renderHeader();
  if (!switched) return;

  store?.stop();
  ledger?.stop();
  settingsUnsub?.();
  // Routing preference follows the user across devices (Firestore), local value as fallback.
  settingsUnsub = watchSettings(fb.db, user.uid, (s) => {
    if (s.routing && s.routing !== state.routing) {
      state.routing = s.routing;
      writePref(ROUTING_KEY, s.routing);
      renderHeader();
      renderRoute();
    }
  });
  state.notes = [];
  state.currentId = null;
  state.events = [];

  landingFinal = false;
  store = new NoteStore(fb.db, user.uid);
  ledger = new Ledger(fb.db, user.uid);
  let seededCheck = false;
  store.subscribe((notes) => {
    state.notes = notes;
    if (!seededCheck && store!.cloudLoaded) {
      seededCheck = true;
      // Deferred: seeding emits new notes synchronously, which would re-enter this
      // callback while it still holds the old (empty) list.
      queueMicrotask(() => void seedIfEmpty(user.uid));
    }
    if (!landingFinal) {
      // Land on the last-opened note, else the Lecture 7 demo (see ui/landing.ts).
      const pick = pickInitialNote(notes, readPref(lastNoteKey(user.uid)), store!.cloudLoaded);
      if (pick.id !== state.currentId) {
        state.currentId = pick.id;
        renderEditor();
      }
      if (pick.final) {
        landingFinal = true;
        maybeShowWelcome();
      }
    } else if (!state.currentId || !state.notes.some((n) => n.id === state.currentId)) {
      state.currentId = state.notes[0]?.id ?? null;
      renderEditor();
    }
    renderList();
  });
  store.start();
  ledger.start((events) => {
    state.events = events;
    // Counts only (no note text) so the website can show what was kept on-device.
    writeSummary(computeSavings(events));
    renderSavings();
    renderInsights();
  });
}

async function seedIfEmpty(uid: string): Promise<void> {
  const key = `tandem.seeded.${uid}`;
  if (!store || state.notes.length > 0 || readPref(key)) return;
  writePref(key, '1');
  // Created in order, so the last one (the welcome note) is newest and sits at the top.
  for (const n of SAMPLE_NOTES) {
    await store.create(n);
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function refreshDevice(): Promise<void> {
  if (state.downloadProgress !== null) return; // download in progress owns the status
  const s = await probeDevice();
  if (s !== state.device) {
    state.device = s;
    renderHeader();
    renderRoute();
    renderMeta();
    if (el.onboarding && !el.onboarding.hidden) openOnboarding(); // refresh its live status line
    renderGuide();
  }
}

/**
 * Effective connectivity = the browser's real status AND not in the simulated
 * offline demo. The demo also disables Firestore's network, so writes queue
 * exactly as they would in airplane mode.
 */
function syncOnline(announce = true): void {
  const v = navigator.onLine && !state.simOffline;
  if (v === state.online) return renderHeader();
  state.online = v;
  renderHeader();
  renderRoute();
  renderMeta();
  renderGuide();
  if (announce) {
    toast(v ? 'Back online: cloud model and sync available again.'
      : state.device === 'downloadable' || state.device === 'downloading'
        ? 'You are offline and Gemini Nano is not downloaded. Download Gemini Nano first while online; your notes still open and save.'
        : state.device !== 'available'
          ? 'You are offline and this browser has no on-device AI, so AI needs a connection. Your notes still open and save.'
        : state.simOffline ? 'Offline demo (simulated, this tab only): cloud AI and sync paused. Gemini Nano and your notes keep working.'
          : 'Offline: notes and Gemini Nano keep working on this device.');
  }
}

async function setSimulatedOffline(on: boolean): Promise<void> {
  state.simOffline = on;
  try {
    await (on ? disableNetwork(fb.db) : enableNetwork(fb.db));
  } catch (err) {
    console.warn('[offline-demo] could not toggle Firestore network', err);
  }
  syncOnline();
}

function openOnboarding(): void {
  const close = () => {
    writePref(ONBOARDED_KEY, '1');
    el.onboarding.replaceChildren();
    el.onboarding.hidden = true;
  };
  el.onboarding.replaceChildren(renderOnboarding({
    device: state.device,
    cloudModel: state.config.cloudModel,
    maxChars: cfg().onDeviceMaxChars,
    onDownload: () => { close(); void onDownload(); },
    onOfflineGuide: () => { close(); openOfflineGuide(); },
    onClose: close,
  }));
  el.onboarding.hidden = false;
  el.onboarding.querySelector<HTMLButtonElement>('.btn-primary')?.focus();
}

/** Offline guide: opened from the connection pill, the help panel and the command palette. */
function openOfflineGuide(): void {
  state.guideOpen = true;
  renderGuide();
  el.offlineGuide.querySelector<HTMLButtonElement>('.btn-primary, .btn')?.focus();
}

function closeOfflineGuide(): void {
  state.guideOpen = false;
  renderGuide();
}

function renderGuide(): void {
  if (!el.offlineGuide) return;
  el.offlineGuide.hidden = !state.guideOpen;
  if (!state.guideOpen) return el.offlineGuide.replaceChildren();
  // Keep keyboard focus inside the dialog across live re-renders.
  const hadFocus = el.offlineGuide.contains(document.activeElement);
  el.offlineGuide.replaceChildren(renderOfflineGuide({
    connection: state.simOffline ? 'simulated' : navigator.onLine ? 'online' : 'offline',
    device: state.device,
    downloading: state.downloadProgress !== null,
    onToggleDemo: () => void setSimulatedOffline(!state.simOffline),
    onDownload: () => void onDownload(),
    onClose: closeOfflineGuide,
  }));
  if (hadFocus) el.offlineGuide.querySelector<HTMLElement>('.og-status button, .og-head button')?.focus();
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

const el = {} as {
  header: HTMLElement;
  banner: HTMLElement;
  main: HTMLElement;
  list: HTMLElement;
  editor: HTMLElement;
  meta: HTMLElement;
  route: HTMLElement;
  playground: HTMLElement;
  savings: HTMLElement;
  actions: HTMLElement;
  output: HTMLElement;
  insights: HTMLElement;
  toast: HTMLElement;
  onboarding: HTMLElement;
  offlineGuide: HTMLElement;
  tabs: HTMLElement;
  title?: HTMLInputElement;
  body?: HTMLTextAreaElement;
  tagsRow?: HTMLElement;
  privacyBtn?: HTMLButtonElement;
};

function buildShell(): void {
  el.header = h('header', { class: 'topbar' });
  el.banner = h('div', { class: 'banner', hidden: true });
  el.list = h('div', { class: 'note-list', role: 'list' });
  el.editor = h('div', { class: 'editor-inner' });
  el.meta = h('footer', { class: 'editor-meta' });
  el.route = h('div', { class: 'route-card' });
  el.playground = h('div', {});
  el.savings = h('div', { class: 'savings', role: 'status', 'aria-live': 'polite' });
  el.actions = h('div', { class: 'actions' });
  el.output = h('div', { class: 'output' });
  el.insights = h('div', { class: 'drawer-backdrop', hidden: true });
  el.toast = h('div', { class: 'toast', role: 'status', hidden: true });
  el.onboarding = h('div', { hidden: true });
  el.offlineGuide = h('div', { hidden: true });
  el.tabs = h('nav', { class: 'mobile-tabs' });

  const fileInput = h('input', { type: 'file', accept: '.txt,.md,.markdown,.pdf,.pptx,text/plain,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation', hidden: true, onchange: onImport });
  const sidebar = h(
    'aside',
    { class: 'pane pane-list', 'aria-label': 'Notes' },
    h('div', { class: 'sidebar-top' },
      h('input', {
        class: 'search', type: 'search', placeholder: 'Search notes', 'aria-label': 'Search notes',
        oninput: (e: Event) => { state.search = (e.target as HTMLInputElement).value; renderList(); },
      }),
      h('div', { class: 'sidebar-actions' },
        h('button', { class: 'btn btn-primary', onclick: () => void newNote(false) }, '+ New note'),
        h('button', { class: 'btn', title: 'New device-only note', onclick: () => void newNote(true) }, lockIcon(), 'Private'),
        h('button', { class: 'btn', title: 'Import a .txt, .md, .pdf or .pptx file (read on this device)', onclick: () => fileInput.click() }, 'Import'),
        fileInput,
      ),
    ),
    el.list,
  );

  const editor = h('section', { class: 'pane pane-editor', 'aria-label': 'Editor' }, el.editor, el.meta);
  const ai = h(
    'section',
    { class: 'pane pane-ai', 'aria-label': 'AI assistant' },
    el.route,
    el.playground,
    el.actions,
    el.savings,
    el.output,
  );

  el.main = h('main', { class: 'layout', 'data-pane': state.pane }, sidebar, editor, ai);
  root.replaceChildren(el.header, el.banner, el.main, el.tabs, el.insights, el.onboarding, el.offlineGuide, el.toast);

  renderHeader();
  renderBanner();
  renderActions();
  renderPlayground();
  renderSavings();
  renderOutput();
  renderTabs();
  renderEditor();
}

function renderTabs(): void {
  const tab = (id: State['pane'], label: string) =>
    h('button', {
      class: `tab ${state.pane === id ? 'is-active' : ''}`,
      'aria-pressed': String(state.pane === id),
      onclick: () => { state.pane = id; el.main.dataset.pane = id; renderTabs(); },
    }, label);
  el.tabs.replaceChildren(tab('list', 'Notes'), tab('editor', 'Write'), tab('ai', 'AI'));
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function renderHeader(): void {
  if (!el.header) return;
  const d = state.device;
  const deviceClass = d === 'available' ? 'ok' : d === 'unavailable' ? 'off' : 'warn';
  const canDownload = (d === 'downloadable' || d === 'downloading') && state.downloadProgress === null;

  const devicePill = h('div', { class: `pill pill-${deviceClass}`, title: 'On-device model status (Chrome Prompt API)' },
    h('span', { class: 'dot dot-device' }),
    state.downloadProgress !== null
      ? h('span', {}, `Downloading Gemini Nano ${Math.round(state.downloadProgress * 100)}%`,
          h('span', { class: 'mini-progress' }, h('span', { style: { width: `${Math.round(state.downloadProgress * 100)}%` } })))
      : h('span', {}, describeDevice(d)),
    canDownload && h('button', { class: 'pill-btn', onclick: onDownload }, 'Get Gemini Nano'),
  );

  // The connectivity pill doubles as the offline-demo toggle (simulated airplane mode).
  const netPill = h('button', {
    class: `pill pill-toggle ${state.online ? 'pill-ok' : 'pill-off'}`,
    'aria-haspopup': 'dialog', 'data-sim': String(state.simOffline),
    title: 'Connection status. Click for the Offline guide (simulated demo or real airplane mode).',
    onclick: openOfflineGuide,
  },
    h('span', { class: `dot ${state.online ? 'dot-online' : 'dot-offline'}` }),
    state.simOffline ? 'Offline demo' : state.online ? 'Online' : 'Offline');

  const seg = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'AI routing' },
    ...(['auto', 'local', 'cloud'] as Routing[]).map((r) =>
      h('button', {
        role: 'radio', 'aria-checked': String(state.routing === r), class: state.routing === r ? 'is-on' : '',
        title: r === 'auto' ? 'Hybrid: on-device first, cloud for long docs or when no local model'
          : r === 'local' ? 'Never leave the device (Gemini Nano only)' : 'Always use the cloud model (with Privacy Shield)',
        onclick: () => setRouting(r),
      }, r === 'auto' ? 'Auto' : r === 'local' ? 'Local' : 'Cloud')));

  const u = state.user;
  const account = !u
    ? h('span', { class: 'muted small' }, 'Signing in…')
    : u.isAnonymous
      ? h('button', { class: 'btn btn-ghost', onclick: onGoogle, title: 'Keep your notes across devices' }, googleIcon(), 'Sign in')
      : h('button', { class: 'avatar', title: `${u.displayName ?? u.email ?? 'Account'}. Click to sign out`, onclick: onSignOut },
          (u.displayName ?? u.email ?? '?').slice(0, 1).toUpperCase());

  el.header.replaceChildren(
    h('a', { class: 'brand', href: '/', title: 'Tandem Notes home', 'data-transition': '' },
      h('img', { src: '/icon.svg', alt: '', width: 32, height: 32 }),
      h('div', {}, h('div', { class: 'brand-name' }, 'Tandem Notes'), h('div', { class: 'brand-sub' }, 'On-device first · cloud when it counts'))),
    h('div', { class: 'topbar-right' },
      netPill, devicePill, seg,
      h('button', { class: 'btn btn-ghost', onclick: () => { state.insightsOpen = true; renderInsights(); } }, chartIcon(), 'Insights'),
      h('button', { class: 'btn btn-ghost kbd-btn', onclick: () => openPalette(paletteCommands), 'aria-label': 'Open the command palette (Ctrl or Cmd + K)', title: 'Command palette (Ctrl/⌘ K)' }, h('kbd', {}, '⌘K')),
      themeToggle('theme-toggle'),
      h('button', { class: 'btn btn-ghost help-btn', onclick: openOnboarding, 'aria-label': 'How Tandem Notes works', title: 'How it works' }, '?'),
      account),
  );
}

function renderBanner(): void {
  const text = [
    !state.config.cloudEnabled && 'Cloud AI is paused by the admin (Remote Config kill-switch). Everything runs on-device with Gemini Nano.',
    state.config.announcement,
  ].filter(Boolean).join(' · ');
  el.banner.hidden = !text;
  el.banner.textContent = text;
}

async function onDownload(): Promise<void> {
  state.downloadProgress = 0;
  renderHeader();
  try {
    const s = await downloadDeviceModel(engine.deviceBootstrapModel(), (p) => {
      state.downloadProgress = p;
      renderHeader();
      renderGuide();
    });
    state.device = s;
    toast(s === 'available' ? 'Gemini Nano is ready: AI now runs on this device.' : 'Gemini Nano could not be installed on this device.');
  } catch (err) {
    toast(friendlyError(err));
  } finally {
    state.downloadProgress = null;
    await refreshDevice();
    renderHeader();
    renderRoute();
  }
}

async function onGoogle(): Promise<void> {
  try {
    await signInWithGoogle(fb.auth);
    toast('Signed in with Google. Your notes now follow you.');
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') toast(friendlyError(err));
  }
}

async function onSignOut(): Promise<void> {
  if (!confirm('Sign out? Device-only notes stay in this browser for this account.')) return;
  await signOutUser(fb.auth);
}

// ---------------------------------------------------------------------------
// Notes list
// ---------------------------------------------------------------------------

function renderList(): void {
  const q = state.search.trim().toLowerCase();
  const notes = state.notes.filter((n) => !q || `${n.title}\n${n.body}\n${n.tags.join(' ')}`.toLowerCase().includes(q));
  if (!notes.length) {
    el.list.replaceChildren(h('p', { class: 'empty' }, state.notes.length ? 'No notes match your search.' : store?.cloudLoaded ? 'No notes yet.' : 'Loading notes…'));
    return;
  }
  el.list.replaceChildren(
    ...notes.map((n) =>
      h('button', {
        class: `note-item ${n.id === state.currentId ? 'is-active' : ''}`,
        role: 'listitem',
        onclick: () => selectNote(n.id),
      },
        h('div', { class: 'note-item-title' }, n.private && lockIcon(), n.title || 'Untitled'),
        h('div', { class: 'note-item-snippet' }, n.body.slice(0, 90) || 'Empty note'),
        h('div', { class: 'note-item-meta' },
          h('span', {}, timeAgo(n.updatedAt)),
          n.private ? h('span', { class: 'chip chip-private' }, 'device-only') : n.pending ? h('span', { class: 'chip' }, 'syncing') : null,
          ...n.tags.slice(0, 3).map((t) => h('span', { class: 'chip' }, `#${t}`)),
        ),
      )),
  );
}

function selectNote(id: string): void {
  flushSave();
  state.currentId = id;
  landingFinal = true;
  if (state.user) writePref(lastNoteKey(state.user.uid), id);
  state.selection = null;
  state.runs = [];
  state.pane = 'editor';
  el.main.dataset.pane = 'editor';
  renderTabs();
  renderList();
  renderEditor();
  renderOutput();
}

async function newNote(isPrivate: boolean, partial: Partial<Note> = {}): Promise<void> {
  if (!store) return;
  flushSave();
  const n = await store.create({ ...partial, private: isPrivate });
  selectNote(n.id);
  (partial.body ? el.body : el.title)?.focus();
}

async function onImport(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (/.(pdf|pptx)$/i.test(file.name)) {
    // PDF and slides: read on this device by a lazily loaded importer (pdf.js runs in a Web Worker).
    const { openImport } = await import('./study/ui/import-view');
    openImport({
      file,
      toast,
      create: async (notes, deviceOnly) => {
        if (!store) return;
        flushSave();
        let first: string | undefined;
        for (const n of notes) {
          const created = await store.create({ title: n.title, body: n.body, private: deviceOnly });
          first ??= created.id;
        }
        if (first) selectNote(first);
      },
    });
    return;
  }
  if (file.size > 190_000) return toast('That file is too large (max ~190 KB of text).');
  const body = await file.text();
  await newNote(false, { title: file.name.replace(/\.(txt|md|markdown)$/i, ''), body });
  toast(`Imported ${fmt(body.length)} characters.`);
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

function current(): Note | undefined {
  return state.currentId ? store?.get(state.currentId) : undefined;
}

function renderEditor(): void {
  const note = current();
  if (!note) {
    el.editor.replaceChildren(h('div', { class: 'empty-editor' }, h('p', {}, 'Select a note or create a new one.')));
    el.title = undefined;
    el.body = undefined;
    renderMeta();
    renderRoute();
    return;
  }
  el.title = h('input', {
    class: 'title-input', placeholder: 'Untitled', value: note.title, 'aria-label': 'Note title', maxlength: 200,
    oninput: () => { const n = current(); if (n) { n.title = el.title!.value; scheduleSave(n); } },
  });
  el.body = h('textarea', {
    class: 'body-input', placeholder: 'Start writing… (paste meeting notes, a journal entry, a long document)', 'aria-label': 'Note body',
    oninput: () => { const n = current(); if (n) { n.body = el.body!.value; scheduleSave(n); state.selection = null; renderMeta(); renderRoute(); } },
  });
  el.body.value = note.body;
  const trackSel = () => {
    const b = el.body!;
    const sel = b.selectionEnd - b.selectionStart > 20 ? { start: b.selectionStart, end: b.selectionEnd } : null;
    if (JSON.stringify(sel) !== JSON.stringify(state.selection)) {
      state.selection = sel;
      renderMeta();
      renderRoute();
    }
  };
  el.body.addEventListener('select', trackSel);
  el.body.addEventListener('keyup', trackSel);
  el.body.addEventListener('mouseup', trackSel);

  el.privacyBtn = h('button', {
    class: `btn btn-toggle ${note.private ? 'is-on' : ''}`,
    'aria-pressed': String(note.private),
    title: note.private ? 'Device-only: never synced, AI runs only on Gemini Nano' : 'Synced with Firestore. Click to make device-only',
    onclick: togglePrivate,
  }, lockIcon(), note.private ? 'Device-only' : 'Synced');

  el.tagsRow = h('div', { class: 'tags-row' });
  renderTags();

  el.editor.replaceChildren(
    el.title,
    h('div', { class: 'editor-toolbar' },
      el.privacyBtn,
      el.tagsRow,
      h('button', { class: 'btn btn-ghost danger', title: 'Delete note', onclick: onDelete }, 'Delete')),
    el.body,
  );
  renderMeta();
  renderRoute();
}

function renderTags(): void {
  const note = current();
  if (!note || !el.tagsRow) return;
  const add = h('input', {
    class: 'tag-input', placeholder: '+ tag', 'aria-label': 'Add tag', maxlength: 24,
    onkeydown: (e: KeyboardEvent) => {
      const v = (e.target as HTMLInputElement).value.trim().replace(/^#/, '').toLowerCase();
      if (e.key === 'Enter' && v) {
        if (!note.tags.includes(v) && note.tags.length < 10) note.tags.push(v);
        scheduleSave(note, true);
        renderTags();
      }
    },
  });
  el.tagsRow.replaceChildren(
    ...note.tags.map((t) =>
      h('span', { class: 'chip chip-tag' }, `#${t}`,
        h('button', { class: 'chip-x', 'aria-label': `Remove tag ${t}`, onclick: () => { note.tags = note.tags.filter((x) => x !== t); scheduleSave(note, true); renderTags(); } }, '×'))),
    add,
  );
}

function scheduleSave(note: Note, immediate = false): void {
  window.clearTimeout(saveTimer);
  const doSave = () => { saveTimer = undefined; void store?.save(note); };
  if (immediate) doSave();
  else saveTimer = window.setTimeout(doSave, 600);
  renderMeta();
}

function flushSave(): void {
  if (saveTimer === undefined) return;
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  const n = current();
  if (n) void store?.save(n);
}

async function togglePrivate(): Promise<void> {
  const note = current();
  if (!note || !store) return;
  flushSave();
  const toPrivate = !note.private;
  const msg = toPrivate
    ? 'Make this note device-only?\n\nIt will be removed from Firestore sync, kept only in this browser, and AI on it will only ever run on Gemini Nano.'
    : 'Sync this note?\n\nIt will be saved to your Firestore account and AI may use the cloud model (with Privacy Shield).';
  if (!confirm(msg)) return;
  const moved = await store.setPrivate(note, toPrivate);
  state.currentId = moved.id;
  renderEditor();
  toast(toPrivate ? 'Device-only: this note now never leaves this device.' : 'Synced: this note is now saved to Firestore.');
}

async function onDelete(): Promise<void> {
  const note = current();
  if (!note || !store) return;
  if (!confirm(`Delete "${note.title || 'Untitled'}"? This cannot be undone.`)) return;
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  await store.remove(note);
  state.currentId = state.notes[0]?.id ?? null;
  state.runs = [];
  renderEditor();
  renderOutput();
}

/** The text the AI will operate on: the selection if there is one, else the whole note. */
function workingText(): { body: string; scope: 'selection' | 'note' } {
  const note = current();
  if (!note) return { body: '', scope: 'note' };
  if (state.selection) return { body: note.body.slice(state.selection.start, state.selection.end), scope: 'selection' };
  return { body: note.body, scope: 'note' };
}

function renderMeta(): void {
  if (!el.meta) return;
  const note = current();
  if (!note) return el.meta.replaceChildren();
  const { body, scope } = workingText();
  const max = cfg().onDeviceMaxChars;
  const pct = Math.min(100, (body.length / max) * 100);
  const fits = body.length <= max;
  const saveText = saveTimer !== undefined ? 'Saving…' : note.private ? 'Saved on this device only' : !state.online ? 'Saved offline · will sync' : note.pending ? 'Syncing…' : 'Saved · synced';
  el.meta.replaceChildren(
    h('div', { class: 'budget', title: 'Gemini Nano context budget (Remote Config: on_device_max_chars)' },
      h('div', { class: 'budget-bar' }, h('span', { class: fits ? 'fits' : 'over', style: { width: `${pct}%` } })),
      h('span', { class: 'small' },
        `${fmt(body.length)} / ${fmt(max)} chars${scope === 'selection' ? ' (selection)' : ''} · `,
        h('strong', {}, fits ? 'fits Gemini Nano' : 'cloud-sized'))),
    h('span', { class: 'small muted' }, saveText),
  );
}

// ---------------------------------------------------------------------------
// Routing preview + actions
// ---------------------------------------------------------------------------

function decide(chars: number, note: Note | undefined): RouteDecision {
  return route({
    routing: state.routing,
    online: state.online,
    device: state.device,
    chars,
    maxOnDeviceChars: cfg().onDeviceMaxChars,
    privateNote: Boolean(note?.private),
    privacyShieldEnabled: cfg().privacyShieldEnabled,
    cloudEnabled: state.config.cloudEnabled,
  });
}

function chainContext(chars: number): ChainContext {
  return {
    deviceReady: state.device === 'available',
    online: state.online,
    cloudEnabled: state.config.cloudEnabled,
    fitsOnDevice: chars <= cfg().onDeviceMaxChars,
    privacyShieldEnabled: cfg().privacyShieldEnabled,
  };
}

/** e.g. "Gemini Nano → Cloud fallback (shielded)" */
function describePlan(attempts: Attempt[]): string {
  return attempts.map((a) => `${a.label}${a.shield ? ' (shielded)' : ''}`).join(' → ');
}

function renderRoute(): void {
  if (!el.route) return;
  const note = current();
  const { body, scope } = workingText();
  const chars = body.length + (note?.title.length ?? 0);
  const d = decide(chars, note);
  const plan = attemptChain(d, chainContext(chars));
  const mayReachCloud = plan.some((a) => a.mode !== InferenceMode.ONLY_ON_DEVICE);
  el.route.className = `route-card ${d.blocked ? 'is-blocked' : ''}`;
  el.route.replaceChildren(h('div', {},
    h('div', { class: 'route-label' }, 'Next request will run'),
    h('div', { class: 'route-where' },
      d.blocked ? h('span', { class: 'badge badge-blocked' }, 'Blocked') : sourceBadge(d.expected, true),
      h('code', { class: 'mode', title: 'Firebase AI Logic InferenceMode' }, modeName(d.mode))),
    h('p', { class: 'route-reason' }, d.blocked ?? d.reason),
    plan.length > 0 && h('p', { class: 'route-plan small' }, h('strong', {}, 'Plan: '), describePlan(plan)),
    !d.blocked && h('p', { class: 'route-shield' }, shieldIcon(),
      !mayReachCloud
        ? 'Privacy: this request cannot leave the device.'
        : !cfg().privacyShieldEnabled
          ? (state.overrides.privacyShieldEnabled === false ? 'Privacy Shield is off (your local playground override).' : 'Privacy Shield is disabled by Remote Config.')
          : state.device === 'available'
            ? 'Privacy: before any cloud attempt, Gemini Nano and pattern rules redact personal data.'
            : 'Privacy: before any cloud attempt, pattern rules redact emails, phones, cards, IDs & street addresses. Names need Gemini Nano.'),
    scope === 'selection' && h('p', { class: 'small muted' }, 'Using your text selection only.'),
  ));
  renderActions();
}

function aiModeSwitch(): HTMLElement {
  const btn = (m: State['aiMode'], label: string) => h('button', {
    class: state.aiMode === m ? 'is-on' : '', role: 'tab', 'aria-selected': String(state.aiMode === m),
    onclick: () => { state.aiMode = m; writePref(AI_MODE_KEY, m); renderActions(); },
  }, label);
  return h('div', { class: 'segmented ai-mode', role: 'tablist', 'aria-label': 'AI tools' }, btn('actions', 'Summarize & more'), btn('study', 'Study'));
}

function studyNote(n: Note): StudyNote {
  return { id: n.id, title: n.title, body: n.body, private: Boolean(n.private) };
}

/** Selects text from the note in the editor (Verify, diagrams: "show in note"). */
function jumpToText(text: string): void {
  const b = el.body;
  if (!b) return;
  let at = b.value.indexOf(text);
  if (at < 0) at = b.value.indexOf(text.slice(0, 40));
  if (at < 0) return toast('Could not find that exact sentence in the note.');
  state.pane = 'editor';
  el.main.dataset.pane = 'editor';
  renderTabs();
  b.focus();
  b.setSelectionRange(at, at + Math.min(text.length, b.value.length - at));
  // Scroll the textarea so the selection is visible.
  const lines = b.value.slice(0, at).split(/\n/).length;
  b.scrollTop = Math.max(0, (lines - 3) * parseFloat(getComputedStyle(b).lineHeight || '24'));
}

const studyCtx: StudyCtx = {
  note: () => { const n = current(); return n ? studyNote(n) : undefined; },
  get ai() { return studyAi; },
  online: () => state.online,
  cloudOk: () => state.online && state.config.cloudEnabled,
  deviceReady: () => state.device === 'available',
  badge: (s) => sourceBadge(s),
  receipt: (r) => renderReceipt(r, { cloudModel: state.config.cloudModel, styleRule: CLOUD_STYLE_RULE, modeName: modeName(r.mode) }),
  toast: (m) => toast(m),
  jumpTo: jumpToText,
  setNoteBody: (body) => {
    const n = current();
    if (!n) return;
    n.body = body;
    if (el.body) el.body.value = body;
    scheduleSave(n, true);
    renderMeta();
    renderRoute();
  },
  createNote: async (title, body, deviceOnly) => { await newNote(deviceOnly, { title, body }); },
  openNote: (noteId, text) => {
    if (state.notes.some((n) => n.id === noteId) && noteId !== state.currentId) selectNote(noteId);
    requestAnimationFrame(() => jumpToText(text));
  },
  selection: () => (state.selection && current() ? current()!.body.slice(state.selection.start, state.selection.end) : ''),
  notes: () => state.notes.map(studyNote),
  rerender: () => renderActions(),
  setBusy: (b) => { state.busy = b; },
};

function renderActions(): void {
  if (!el.actions) return;
  if (state.aiMode === 'study') {
    el.output.hidden = true;
    el.actions.replaceChildren(aiModeSwitch(), renderStudyPanel(studyCtx, studyTabs));
    return;
  }
  el.output.hidden = false;
  const note = current();
  const blocked = note ? Boolean(decide(workingText().body.length + note.title.length, note).blocked) : true;
  const disabled = state.busy || !note || blocked;
  const btn = (id: TaskId) =>
    h('button', { class: `action${state.welcomeHint && id === 'summarize' ? ' is-recommended' : ''}`, disabled, onclick: () => void runTask(id) },
      h('span', { class: 'action-label' }, TASKS[id].label), h('span', { class: 'action-hint' }, TASKS[id].hint));
  const toneSel = h('select', {
    class: 'select', 'aria-label': 'Rewrite tone', disabled,
    onchange: (e: Event) => { state.tone = (e.target as HTMLSelectElement).value as Tone; },
  }, ...(['clearer', 'concise', 'formal', 'friendly'] as Tone[]).map((t) => h('option', { value: t, selected: state.tone === t }, `Tone: ${t}`)));
  const ask = h('input', {
    class: 'ask-input', placeholder: 'Ask something about this note…', 'aria-label': 'Question', disabled, maxlength: 300,
    value: state.question, oninput: (e: Event) => { state.question = (e.target as HTMLInputElement).value; },
  });
  const askGo = () => { const q = ask.value.trim(); if (q) void runTask('ask', q); };
  ask.addEventListener('keydown', (e) => { if (e.key === 'Enter') askGo(); });

  const welcome = state.welcomeHint && h('div', { class: 'welcome-tip', role: 'note' },
    h('span', { class: 'sticker sticker-lime' }, 'Start here'),
    h('p', {}, h('strong', {}, 'Tap Summarize. '), 'The badge on the answer shows whether Gemini Nano on this device or Gemini in the cloud answered, and the receipt shows what (if anything) left your device.'),
    h('div', { class: 'row gap-s' },
      h('button', { class: 'btn btn-small btn-primary', onclick: dismissWelcome }, 'Got it'),
      h('button', { class: 'btn btn-small btn-ghost', onclick: () => { dismissWelcome(); openOnboarding(); } }, 'How it works')));

  el.actions.replaceChildren(
    aiModeSwitch(),
    h('div', { class: 'action-grid' }, btn('summarize'), btn('actions'), btn('tags'),
      h('div', { class: 'action-combo' }, btn('rewrite'), toneSel),
      h('div', { class: 'action-wide' }, btn('study'))),
    h('div', { class: 'ask-row' }, ask, h('button', { class: 'btn btn-primary', disabled, onclick: askGo }, 'Ask')),
    h('button', {
      class: 'btn compare-btn', disabled,
      title: 'Run the same Summarize prompt with ONLY_ON_DEVICE and ONLY_IN_CLOUD side by side',
      onclick: () => void runCompare(),
    }, compareIcon(), 'Compare on-device vs cloud'),
  );
  if (welcome) el.actions.prepend(welcome);
}

// ---------------------------------------------------------------------------
// Running AI
// ---------------------------------------------------------------------------

/** First visit: highlight Summarize with a one-time tooltip (replaces the auto-opening modal). */
function maybeShowWelcome(): void {
  if (readPref(WELCOME_KEY) || state.welcomeHint) return;
  state.welcomeHint = true;
  // Small screens show one pane at a time: open the AI pane where Summarize lives.
  if (window.matchMedia('(max-width: 860px)').matches) {
    state.pane = 'ai';
    el.main.dataset.pane = 'ai';
    renderTabs();
  }
  renderActions();
}

function dismissWelcome(): void {
  if (!state.welcomeHint) return;
  state.welcomeHint = false;
  writePref(WELCOME_KEY, '1');
  renderActions();
}

async function runTask(task: TaskId, question?: string): Promise<void> {
  dismissWelcome();
  const note = current();
  if (!note || state.busy) return;
  flushSave();
  await refreshDevice();
  const { body } = workingText();
  const problem = inputProblem(body);
  if (problem) return toast(problem);
  const decision = decide(body.length + note.title.length, note);
  if (decision.blocked) return toast(decision.blocked);

  state.compare = false;
  state.runs = [{ label: TASKS[task].label, stage: 'Starting…', text: '', expected: decision.expected }];
  state.busy = true;
  state.pane = 'ai';
  el.main.dataset.pane = 'ai';
  renderTabs();
  renderActions();
  renderOutput();
  await execute(0, task, decision, { title: note.title, body, question, tone: state.tone });
  state.busy = false;
  renderActions();
}

async function runCompare(): Promise<void> {
  const note = current();
  if (!note || state.busy) return;
  flushSave();
  await refreshDevice();
  const { body } = workingText();
  const problem = inputProblem(body);
  if (problem) return toast(problem);
  if (note.private) return toast('Device-only notes never go to the cloud, so there is nothing to compare.');
  if (!state.online) return toast('You are offline: the cloud side of the comparison is unavailable.');
  if (!state.config.cloudEnabled) return toast('Cloud AI is paused by the admin (Remote Config), so there is nothing to compare.');
  if (state.device !== 'available') return toast('Compare needs Gemini Nano on this device. Click "Get Gemini Nano" first.');
  if (body.length > cfg().onDeviceMaxChars) return toast('This text is too long for Gemini Nano. Select a shorter passage to compare.');

  const local: RouteDecision = { mode: InferenceMode.ONLY_ON_DEVICE, expected: 'on_device', reason: 'Compare: forced on-device', shield: false };
  const cloud: RouteDecision = { mode: InferenceMode.ONLY_IN_CLOUD, expected: 'in_cloud', reason: 'Compare: forced cloud', shield: cfg().privacyShieldEnabled };
  state.compare = true;
  state.runs = [
    { label: 'On-device · Gemini Nano', stage: 'Starting…', text: '', expected: 'on_device' },
    { label: `Cloud · ${state.config.cloudModel}`, stage: 'Starting…', text: '', expected: 'in_cloud' },
  ];
  state.busy = true;
  state.pane = 'ai';
  el.main.dataset.pane = 'ai';
  renderTabs();
  renderActions();
  renderOutput();
  const args = { title: note.title, body };
  // Compare runs exactly one attempt per side (no fallback), so each card shows a pure result.
  const localOnly: Attempt[] = [{ mode: InferenceMode.ONLY_ON_DEVICE, expected: 'on_device', shield: false, retry: false, label: 'Gemini Nano' }];
  const cloudOnly: Attempt[] = [{ mode: InferenceMode.ONLY_IN_CLOUD, expected: 'in_cloud', shield: cfg().privacyShieldEnabled, retry: true, label: 'Cloud' }];
  raceStart = performance.now();
  const ticker = setInterval(updateRace, 100); // timers only; the answers stream separately
  try {
    await Promise.all([execute(0, 'summarize', local, args, localOnly), execute(1, 'summarize', cloud, args, cloudOnly)]);
  } finally {
    clearInterval(ticker);
  }
  updateRace();
  state.busy = false;
  renderActions();
}

async function execute(
  i: number,
  task: TaskId,
  decision: RouteDecision,
  args: { title: string; body: string; question?: string; tone?: Tone },
  attempts?: Attempt[],
): Promise<void> {
  const view = state.runs[i];
  let frame = 0;
  try {
    const result = await engine.run({
      task,
      args,
      decision,
      attempts,
      context: chainContext(args.body.length + args.title.length),
      onStage: (s) => { view.stage = s; renderOutput(); },
      onText: (text, source) => {
        view.text = text;
        view.source = source;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(renderOutput);
      },
    });
    view.result = result;
    view.text = result.text;
    view.source = result.source;
    ledger?.log(buildLedgerEvent(task, result, decision, args.body.length, state.online));
    recordStreak(result);
  } catch (err) {
    console.error(err);
    view.error = friendlyError(err);
  }
  cancelAnimationFrame(frame);
  renderOutput();
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

function renderOutput(): void {
  if (!el.output) return;
  if (!state.runs.length) {
    el.output.replaceChildren(
      h('div', { class: 'output-empty' },
        h('p', {}, h('strong', {}, 'Pick an action above.')),
        h('p', { class: 'muted small' }, 'Every answer shows where it ran: on-device or in the cloud, how long it took, and exactly what (if anything) left your device.')),
    );
    return;
  }
  el.output.className = `output ${state.compare ? 'is-compare' : ''}`;
  el.output.replaceChildren(...state.runs.map(renderRun));
  if (state.compare) el.output.prepend(raceView());
}

// ---------------------------------------------------------------------------
// Route Race (Compare): live timers, real numbers, winner sticker
// ---------------------------------------------------------------------------

let raceStart = 0;

function raceLanes(): Lane[] {
  return state.runs.slice(0, 2).map((v, i) => ({
    label: i === 0 ? 'On-device' : 'Cloud',
    kind: i === 0 ? 'on_device' : 'in_cloud',
    latencyMs: v.result?.latencyMs,
    failed: Boolean(v.error),
  }));
}

function raceView(): HTMLElement {
  return renderRace(raceLanes(), raceStart ? performance.now() - raceStart : 0);
}

/** Refresh just the race strip (cheap), leaving the streaming answers alone. */
function updateRace(): void {
  if (!state.compare) return;
  el.output.querySelector('.race')?.replaceWith(raceView());
}

function renderRun(v: RunView): HTMLElement {
  const r = v.result;
  const header = h('div', { class: 'run-head' },
    h('span', { class: 'run-label' }, v.label),
    v.source ? pulseOnce(v, sourceBadge(v.source)) : h('span', { class: 'badge badge-pending' }, v.error ? 'Failed' : 'Working…'),
    r && h('span', { class: 'latency', title: r.shieldMs > 30 ? `Includes ${fmt(r.shieldMs)} ms of on-device Privacy Shield` : '' }, `${fmt(r.latencyMs)} ms`),
  );

  const body = h('div', { class: 'run-body' });
  if (v.error) {
    body.append(h('p', { class: 'error' }, v.error));
  } else if (!r && !v.text) {
    body.append(h('p', { class: 'muted small stage', role: 'status' }, h('span', { class: 'spinner' }), v.stage),
      h('div', { class: 'skeleton', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')));
  } else if (r?.task === 'actions') {
    body.append(renderActionItems(r));
  } else if (r?.task === 'study') {
    body.append(renderStudy(r));
  } else if (r?.task === 'tags') {
    body.append(renderTagSuggestion(r));
  } else {
    const div = h('div', { class: 'md' });
    div.innerHTML = renderMarkdown(v.text);
    body.append(div);
    if (!r) body.append(h('span', { class: 'caret' }));
  }

  const parts: HTMLElement[] = [header];
  if (!r && v.text && v.stage) parts.push(h('div', { class: 'shield-chip' }, v.stage));
  if (r?.fellBack) {
    const failed = r.attempts.filter((a) => !a.ok);
    parts.push(h('div', { class: 'fallback-chip' }, '↪ ',
      `Fell back: ${failed.map((a) => `${a.label} failed (${a.error ?? 'error'})`).join('; ')}. Answered by ${r.attempts[r.attempts.length - 1].label}.`));
  }
  const retries = r?.attempts.reduce((s, a) => s + a.retries, 0) ?? 0;
  if (retries) parts.push(h('div', { class: 'fallback-chip' }, `Recovered after ${retries} automatic retr${retries > 1 ? 'ies' : 'y'}.`));
  if (r?.source === 'on_device' && !r.cloudPrompt) {
    parts.push(h('div', { class: 'shield-chip' }, shieldIcon(), 'Privacy: processed by Gemini Nano on this device. Nothing was uploaded.'));
  } else if (r?.redaction && r.redaction.entities.length) {
    const ents = r.redaction.entities;
    parts.push(h('div', { class: 'shield-chip' }, shieldIcon(),
      `Privacy Shield redacted ${ents.reduce((s, e) => s + e.count, 0)} item(s) before upload: `,
      summarizeTypes(ents.map((e) => e.type))));
  } else if (r?.redaction) {
    parts.push(h('div', { class: 'shield-chip' }, shieldIcon(), 'Privacy Shield found no personal data to redact.'));
  } else if (r?.source === 'in_cloud') {
    parts.push(h('div', { class: 'shield-chip' }, shieldIcon(), `Sent to the cloud without redaction (Privacy Shield off: ${state.overrides.privacyShieldEnabled === false ? 'local playground override' : 'Remote Config'}).`));
  }
  parts.push(body);
  if (r && !v.error) parts.push(renderRunFooter(v, r));
  return h('article', { class: `run run-${v.source ?? v.expected}` }, ...parts);
}

function renderRunFooter(v: RunView, r: RunResult): HTMLElement {
  const note = current();
  const btns: HTMLElement[] = [];
  if (note && r.task === 'summarize' && !state.compare) {
    btns.push(h('button', { class: 'btn btn-small', onclick: () => applyToNote((b) => `Summary:\n${r.text.trim()}\n\n---\n\n${b}`, 'Summary added to the top of the note.') }, 'Insert at top'));
  }
  if (note && r.task === 'rewrite') {
    btns.push(h('button', { class: 'btn btn-small', onclick: () => applyToNote(() => r.text.trim(), 'Note replaced with the rewrite.') }, 'Replace note'));
  }
  btns.push(h('button', { class: 'btn btn-small btn-ghost', onclick: () => { void navigator.clipboard?.writeText(v.text); toast('Copied.'); } }, 'Copy'));
  btns.push(readAloudButton(v, r));

  const receipt = renderReceipt(r, { cloudModel: state.config.cloudModel, styleRule: CLOUD_STYLE_RULE, modeName: modeName(r.mode) });
  return h('div', { class: 'run-foot' }, h('div', { class: 'row gap-s wrap' }, ...btns), receipt);
}

function renderActionItems(r: RunResult): HTMLElement {
  const items = ((r.data as { items?: ActionItem[] })?.items ?? []).filter((x) => x && typeof x.task === 'string' && x.task.trim());
  if (!items.length) return h('p', { class: 'muted' }, 'No action items found in this note.');
  const fmtItem = (x: ActionItem) => [x.task, x.owner && `owner: ${x.owner}`, x.due && `due: ${x.due}`].filter(Boolean).join(' · ');
  return h('div', {},
    h('ul', { class: 'checklist' }, ...items.map((x) =>
      h('li', {}, h('label', {}, h('input', { type: 'checkbox' }), h('span', {}, x.task)),
        (x.owner || x.due) && h('span', { class: 'small muted' }, [x.owner, x.due].filter(Boolean).join(' · '))))),
    h('button', {
      class: 'btn btn-small',
      onclick: () => applyToNote((b) => `${b.trimEnd()}\n\nAction items:\n${items.map((x) => `- [ ] ${fmtItem(x)}`).join('\n')}\n`, 'Action items appended to the note.'),
    }, 'Append to note'),
  );
}

// ---------------------------------------------------------------------------
// Study mode: flip cards + quiz (same routing policy as every other task)
// ---------------------------------------------------------------------------

function renderStudy(r: RunResult): HTMLElement {
  const set = normalizeStudy(r.data);
  if (!set) return h('p', { class: 'muted' }, 'The model did not return usable study material. Try again, or on a longer note.');
  const wrap = h('div', { class: 'study' });

  if (set.flashcards.length) {
    wrap.append(h('h4', { class: 'study-title' }, `Flashcards (${set.flashcards.length})`),
      h('p', { class: 'small muted' }, 'Click a card (or press Enter) to flip it.'),
      h('div', { class: 'cards' }, ...set.flashcards.map((c, i) => {
        const card = h('button', { class: 'flashcard', type: 'button', 'aria-pressed': 'false', 'aria-label': `Flashcard ${i + 1}: ${c.front}. Press to reveal the answer.` },
          h('span', { class: 'flashcard-inner' },
            h('span', { class: 'flashcard-face flashcard-front' }, h('span', { class: 'flashcard-kicker' }, `Q${i + 1}`), c.front),
            h('span', { class: 'flashcard-face flashcard-back', 'aria-hidden': 'true' }, h('span', { class: 'flashcard-kicker' }, 'Answer'), c.back)));
        card.addEventListener('click', () => {
          const flipped = card.classList.toggle('is-flipped');
          card.setAttribute('aria-pressed', String(flipped));
          card.querySelector('.flashcard-back')!.setAttribute('aria-hidden', String(!flipped));
          card.querySelector('.flashcard-front')!.setAttribute('aria-hidden', String(flipped));
        });
        return card;
      })));
  }

  if (set.quiz.length) {
    const result = h('p', { class: 'quiz-score', role: 'status', 'aria-live': 'polite' });
    const form = h('form', { class: 'quiz' }, ...set.quiz.map((q, qi) =>
      h('fieldset', { class: 'quiz-q' },
        h('legend', {}, `${qi + 1}. ${q.question}`),
        ...q.options.map((opt, oi) =>
          h('label', { class: 'quiz-opt', 'data-q': qi, 'data-o': oi },
            h('input', { type: 'radio', name: `q${qi}-${r.latencyMs}`, value: oi }), h('span', {}, opt))),
        h('p', { class: 'quiz-explain small', hidden: true }, q.explain ?? ''))));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      let score = 0;
      set.quiz.forEach((q, qi) => {
        const chosen = form.querySelector<HTMLInputElement>(`input[name="q${qi}-${r.latencyMs}"]:checked`);
        const picked = chosen ? Number(chosen.value) : -1;
        if (picked === q.answer) score++;
        form.querySelectorAll<HTMLElement>(`.quiz-opt[data-q="${qi}"]`).forEach((l) => {
          const oi = Number(l.dataset.o);
          l.classList.toggle('is-correct', oi === q.answer);
          l.classList.toggle('is-wrong', oi === picked && picked !== q.answer);
        });
        const ex = form.querySelectorAll<HTMLElement>('.quiz-explain')[qi];
        if (ex && ex.textContent) ex.hidden = false;
      });
      result.textContent = `You scored ${score} / ${set.quiz.length}.`;
    });
    form.append(h('div', { class: 'row gap-s wrap' }, h('button', { class: 'btn btn-small btn-primary', type: 'submit' }, 'Check answers'), result));
    wrap.append(h('h4', { class: 'study-title' }, 'Quick quiz'), form);
  }

  wrap.append(h('button', {
    class: 'btn btn-small', type: 'button',
    onclick: () => applyToNote(
      (b) => `${b.trimEnd()}\n\nFlashcards:\n${set.flashcards.map((c) => `- ${c.front} :: ${c.back}`).join('\n')}\n`,
      'Flashcards added to the note.',
    ),
  }, 'Add flashcards to note'));
  return wrap;
}

function renderTagSuggestion(r: RunResult): HTMLElement {
  const data = r.data as TagsResult | null;
  if (!data?.title) return h('p', { class: 'muted' }, 'The model did not return a usable title.');
  const tags = (data.tags ?? []).map((t) => String(t).toLowerCase().replace(/^#/, '').trim()).filter(Boolean).slice(0, 5);
  return h('div', {},
    h('p', { class: 'suggest-title' }, data.title),
    h('div', { class: 'row gap-s wrap' }, ...tags.map((t) => h('span', { class: 'chip chip-tag' }, `#${t}`))),
    h('button', {
      class: 'btn btn-small', style: { marginTop: '10px' },
      onclick: () => {
        const note = current();
        if (!note) return;
        note.title = data.title.slice(0, 200);
        note.tags = Array.from(new Set([...note.tags, ...tags])).slice(0, 10);
        scheduleSave(note, true);
        renderEditor();
        toast('Title and tags applied.');
      },
    }, 'Apply title & tags'),
  );
}

function applyToNote(fn: (body: string) => string, msg: string): void {
  const note = current();
  if (!note) return;
  const before = note.body;
  note.body = fn(before);
  scheduleSave(note, true);
  renderEditor();
  toast(msg, 'Undo', () => {
    const n = current();
    if (n && n.id === note.id) {
      n.body = before;
      scheduleSave(n, true);
      renderEditor();
    }
  });
}

// ---------------------------------------------------------------------------
// Insights drawer
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Routing playground
// ---------------------------------------------------------------------------

function setRouting(r: Routing): void {
  state.routing = r;
  writePref(ROUTING_KEY, r);
  if (state.user) saveSettings(fb.db, state.user.uid, { routing: r });
  renderHeader();
  renderRoute();
}

/** Everything the command palette can do; built fresh each time it opens. */
/** Opens the AI pane on the Study tab (palette shortcuts). */
function openStudy(tab: StudyTab): void {
  state.aiMode = 'study';
  writePref(AI_MODE_KEY, 'study');
  setStudyTab(tab);
  state.pane = 'ai';
  el.main.dataset.pane = 'ai';
  renderTabs();
  renderActions();
}

/** Extra search words for Study tools in the command palette. */
const STUDY_KEYWORDS: Record<string, string[]> = {
  home: ['today', 'due', 'continue', 'minutes', 'session'], courses: ['syllabus', 'readiness', 'coverage', 'course', 'dashboard'],
  sheet: ['summary', 'revise', 'verify'], quiz: ['test', 'questions', 'why not'], mock: ['exam', 'timed', 'paper'], chat: ['ask', 'search', 'question'],
  diagram: ['mind map', 'pie', 'timeline', 'flowchart', 'concept map'], cards: ['anki', 'review', 'spaced repetition'], planner: ['calendar', 'ics', 'schedule'],
  night: ['exam tomorrow', 'crash', 'cram'], feynman: ['teach', 'explain back'], explain: ['eli5', 'analogy', 'simple'], cheat: ['pdf', 'print'],
  glossary: ['terms', 'definitions'], problems: ['maths', 'exercise'], solve: ['hints', 'worked solution', 'stuck'], code: ['trace', 'program', 'debug', 'output'],
  viva: ['oral', 'examiner'], recall: ['blurt', 'cloze', 'fill in the blank'], cleanup: ['cornell', 'tidy', 'format'], memory: ['mnemonic', 'acronym', 'remember'],
  image: ['photo', 'whiteboard', 'camera', 'ocr'], voice: ['dictate', 'speech', 'microphone'], essay: ['writing', 'rubric', 'outline', 'reference', 'citation'],
  share: ['study pack', 'peer', 'link', 'backup'], a11y: ['dyslexia', 'contrast', 'text size', 'read aloud'], export: ['markdown', 'quizlet', 'anki', 'pdf'],
  pomodoro: ['focus', 'timer', 'xp', 'goal', 'ambient'], more: ['tools', 'all tools'],
};

function paletteCommands(): Command[] {
  const note = current();
  const blocked = note ? decide(workingText().body.length + note.title.length, note).blocked : undefined;
  const aiReason = !note ? 'open a note first' : state.busy ? 'AI is busy' : blocked ? 'not available right now' : undefined;
  const ai = (id: TaskId, keywords: string[]): Command => ({
    id: `ai-${id}`, label: TASKS[id].label, hint: 'AI', keywords, disabledReason: aiReason, run: () => void runTask(id),
  });
  const mode = (r: Routing, label: string, keywords: string[]): Command => ({
    id: `mode-${r}`, label, hint: state.routing === r ? 'Mode · current' : 'Mode', keywords, run: () => { setRouting(r); toast(`Routing: ${label.replace('Switch to ', '')}`); },
  });
  return [
    ai('summarize', ['tldr', 'bullets', 'summary']),
    ai('actions', ['todo', 'tasks', 'checklist']),
    ai('tags', ['title', 'label']),
    ai('rewrite', ['tone', 'polish']),
    ai('study', ['flashcards', 'quiz', 'exam']),
    // Every Study tab and every More tool, generated from the real lists so none is missed.
    ...studyTabs.map((t): Command => ({
      id: `study-${t.id}`, label: `Study: ${t.label}`, hint: 'Study', keywords: STUDY_KEYWORDS[t.id] ?? [],
      disabledReason: !note ? 'open a note first' : undefined, run: () => openStudy(t.id),
    })),
    ...moreSections.map((m): Command => ({
      id: `study-more-${m.id}`, label: `Study: ${m.label}`, hint: 'Study tool', keywords: STUDY_KEYWORDS[m.id] ?? [],
      disabledReason: !note ? 'open a note first' : undefined, run: () => { openMoreSection(m.id); openStudy('more'); },
    })),
    { id: 'ai-compare', label: 'Compare on-device vs cloud', hint: 'AI', keywords: ['race', 'speed', 'latency'], disabledReason: aiReason, run: () => void runCompare() },
    mode('auto', 'Switch to Auto mode', ['hybrid', 'mode']),
    mode('local', 'Switch to Local mode', ['on-device', 'nano', 'private', 'mode']),
    mode('cloud', 'Switch to Cloud mode', ['gemini', 'online', 'mode']),
    { id: 'note-new', label: 'New note', hint: 'Notes', keywords: ['create', 'add'], run: () => void newNote(false) },
    { id: 'note-private', label: 'New device-only note', hint: 'Notes', keywords: ['private', 'create', 'local'], run: () => void newNote(true) },
    { id: 'view-insights', label: 'Open Insights', hint: 'View', keywords: ['stats', 'log', 'savings'], run: () => { state.insightsOpen = true; renderInsights(); } },
    { id: 'offline-guide', label: 'Open Offline guide', hint: 'Offline', keywords: ['airplane', 'offline', 'network'], run: openOfflineGuide },
    { id: 'offline-demo', label: state.simOffline ? 'End offline demo' : 'Start offline demo (simulated)', hint: 'Offline', keywords: ['airplane', 'simulate'], disabledReason: !navigator.onLine ? 'you are really offline' : undefined, run: () => void setSimulatedOffline(!state.simOffline) },
    { id: 'help', label: 'How it works', hint: 'Help', keywords: ['help', 'onboarding', 'about'], run: openOnboarding },
    { id: 'selftest', label: 'Run AI self-test', hint: 'Help', keywords: ['test', 'check', 'debug'], run: () => void launchSelfTest() },
    { id: 'website', label: 'Go to the website', hint: 'Help', keywords: ['home', 'landing'], run: () => { location.href = '/'; } },
    ...(['system', 'light', 'dark'] as const).map((p): Command => ({
      id: `theme-${p}`, label: `Theme: ${p === 'system' ? 'System (follow my device)' : p === 'light' ? 'Light (Lavender Aurora)' : 'Dark (Midnight Violet)'}`,
      hint: readThemePref() === p ? 'Theme · current' : 'Theme · Ctrl+Shift+L', keywords: ['theme', 'dark', 'light', 'mode', 'night', 'appearance'],
      run: () => setTheme(p),
    })),
    { id: 'reset-demo', label: 'Reset demo (for a clean video take)', hint: 'Demo', keywords: ['reset', 'demo', 'video', 'record'], run: () => void resetDemo() },
  ];
}

/**
 * Reset demo: restore missing demo notes, the welcome tooltip and default settings, then open
 * Lecture 7. Never deletes anything (the user's notes and Insights stay).
 */
async function resetDemo(): Promise<void> {
  if (!store || !state.user) return;
  flushSave();
  const missing = missingSamples(state.notes);
  for (const n of missing) {
    await store.create(n);
    await new Promise((r) => setTimeout(r, 5));
  }
  if (state.simOffline) await setSimulatedOffline(false);
  setOverrides({});
  setRouting('auto');
  try { localStorage.removeItem(WELCOME_KEY); localStorage.removeItem(lastNoteKey(state.user.uid)); } catch { /* ignore */ }
  const lecture = state.notes.find((n) => n.title.startsWith(LANDING_TITLE_PREFIX));
  if (lecture) selectNote(lecture.id);
  state.runs = [];
  renderOutput();
  maybeShowWelcome();
  toast(missing.length ? `Demo reset: restored ${missing.length} demo note${missing.length === 1 ? '' : 's'}.` : 'Demo reset. Your notes were not changed.');
}

/** Loaded on demand so the self-test adds nothing to normal page loads. */
async function launchSelfTest(autoRun: boolean | 'student' = false): Promise<void> {
  const { openSelfTest } = await import('./selftest/panel');
  openSelfTest({
    baseFactory: (params) => getGenerativeModel(fb.ai, params),
    getConfig: cfg,
    online: () => state.online,
    playgroundActive: () => hasOverrides(state.overrides),
    autoRun,
  });
}

function setOverrides(next: Overrides): void {
  state.overrides = normalizeAgainst(state.config, next);
  saveOverrides(state.overrides);
  renderPlayground();
  renderMeta();
  renderRoute();
}

function renderPlayground(): void {
  if (!el.playground) return;
  // Read "open" from the live element: the toggle event fires asynchronously,
  // so a re-render right after a click would otherwise collapse the panel.
  const existing = el.playground.querySelector<HTMLDetailsElement>('details.playground');
  if (existing) state.playgroundOpen = existing.open;
  const rc = state.config;
  const eff = cfg();
  const active = hasOverrides(state.overrides);
  const budgetOut = h('output', { class: 'pg-value', for: 'pg-budget' }, `${fmt(eff.onDeviceMaxChars)} chars`);
  const slider = h('input', {
    id: 'pg-budget', type: 'range', min: BUDGET_MIN, max: BUDGET_MAX, step: BUDGET_STEP, value: eff.onDeviceMaxChars,
    'aria-describedby': 'pg-budget-help',
    oninput: (e: Event) => { budgetOut.textContent = `${fmt(Number((e.target as HTMLInputElement).value))} chars`; },
    onchange: (e: Event) => setOverrides({ ...state.overrides, onDeviceMaxChars: Number((e.target as HTMLInputElement).value) }),
  });
  const shield = h('input', {
    id: 'pg-shield', type: 'checkbox', role: 'switch', checked: eff.privacyShieldEnabled,
    onchange: (e: Event) => setOverrides({ ...state.overrides, privacyShieldEnabled: (e.target as HTMLInputElement).checked }),
  });
  const details = h('details', { class: 'playground', open: state.playgroundOpen },
    h('summary', {}, h('span', {}, 'Routing playground'), active && h('span', { class: 'pg-badge' }, 'Local override')),
    h('div', { class: 'pg-body' },
      h('div', { class: 'pg-field' },
        h('div', { class: 'pg-label' }, h('label', { for: 'pg-budget' }, 'On-device character budget'), budgetOut),
        slider,
        h('p', { id: 'pg-budget-help', class: 'small muted' }, `Notes longer than this go to the cloud in Auto mode. Remote Config: ${fmt(rc.onDeviceMaxChars)}.`)),
      h('div', { class: 'pg-field pg-switch' },
        h('label', { for: 'pg-shield' }, shield, h('span', { class: 'pg-track', 'aria-hidden': 'true' }), 'Privacy Shield before cloud calls'),
        h('p', { class: 'small muted' }, `Remote Config: ${rc.privacyShieldEnabled ? 'on' : 'off'}.`)),
      !eff.privacyShieldEnabled && h('p', { class: 'pg-warn', role: 'alert' }, 'Shield off: cloud requests will include names, emails and numbers unredacted. Device-only notes are unaffected and still never leave this device.'),
      h('div', { class: 'pg-foot' },
        h('span', { class: 'small muted' }, 'Saved in this browser only. Remote Config is never changed.'),
        h('button', { class: 'btn btn-small', disabled: !active, onclick: () => setOverrides({}) }, 'Reset to Remote Config')),
      h('button', { class: 'btn btn-small pg-selftest', onclick: () => void launchSelfTest() }, 'Run AI self-test')),
  );
  details.addEventListener('toggle', () => { if (details.isConnected) state.playgroundOpen = details.open; });
  el.playground.replaceChildren(details);
}

// ---------------------------------------------------------------------------
// Read aloud (on-device voices only; see ui/speech.ts)
// ---------------------------------------------------------------------------

let speaking: RunView | null = null;

function readAloudButton(v: RunView, r: RunResult): HTMLElement {
  if (!speechSupported()) {
    return h('button', { class: 'btn btn-small btn-ghost', disabled: true, title: 'Read aloud is not supported in this browser' }, '🔈 Read aloud');
  }
  const on = speaking === v;
  return h('button', {
    class: `btn btn-small btn-ghost${on ? ' is-speaking' : ''}`,
    'aria-pressed': String(on),
    title: 'Reads the answer with an on-device voice (never an online voice)',
    onclick: async () => {
      if (speaking === v) {
        stopSpeaking();
        speaking = null;
        return renderOutput();
      }
      speaking = v;
      renderOutput();
      const err = await speak(speakableText(r.task, r.text, r.data), () => { if (speaking === v) { speaking = null; renderOutput(); } });
      if (err) {
        speaking = null;
        renderOutput();
        toast(err);
      }
    },
  }, on ? '⏹ Stop reading' : '🔈 Read aloud');
}

// ---------------------------------------------------------------------------
// Privacy streak badges (this browser only)
// ---------------------------------------------------------------------------

function recordStreak(result: RunResult): void {
  const { state: next, earned } = recordRun(loadStreaks(), {
    uploaded: result.cloudPrompt !== undefined, // the receipt's truth, including failed cloud attempts
    onDevice: result.source === 'on_device',
    offline: !state.online,
    at: new Date(),
  });
  saveStreaks(next);
  if (earned.length) {
    const names = badgeViews(next, new Date()).filter((b) => earned.includes(b.id)).map((b) => b.title);
    toast(`Badge earned: ${names.join(' + ')}. See Insights.`);
  }
  if (state.insightsOpen) renderInsights();
}

function badgesView(): HTMLElement {
  const badges = badgeViews(loadStreaks(), new Date());
  return h('section', { class: 'badges', 'aria-label': 'Privacy badges' },
    h('div', { class: 'badges-head' }, h('h3', {}, 'Privacy badges'), h('span', { class: 'small muted' }, 'Stored in this browser only')),
    h('ul', { class: 'badge-list' }, ...badges.map((b, i) =>
      h('li', { class: `badge-card${b.earned ? ' is-earned' : ''}`, title: b.description },
        h('span', { class: `sticker ${b.earned ? ['sticker-lime', 'sticker-mint', ''][i] : 'sticker-locked'}` }, b.earned ? b.title : `🔒 ${b.title}`),
        h('span', { class: 'small' }, b.description),
        h('span', { class: 'small muted' }, b.earned ? 'Earned' : b.progress)))));
}

/** Savings counter: cloud calls avoided + characters kept on-device (Insights metadata only). */
function savingsView(): HTMLElement {
  const d = describeSavings(computeSavings(state.events));
  return h('div', { class: 'savings-inner' },
    h('span', { class: 'savings-icon', 'aria-hidden': 'true' }, shieldIcon()),
    d.empty
      ? h('span', {}, 'Your savings appear here: every on-device answer is a cloud call avoided.')
      : h('span', {}, h('strong', {}, d.calls), ' · ', h('strong', {}, d.chars)));
}

function renderSavings(): void {
  if (el.savings) el.savings.replaceChildren(savingsView());
}

function renderInsights(): void {
  el.insights.hidden = !state.insightsOpen;
  if (!state.insightsOpen) return;
  const s = computeStats(state.events);
  const devPct = s.total ? Math.round((s.onDevice / s.total) * 100) : 0;
  const close = () => { state.insightsOpen = false; renderInsights(); };

  const tile = (label: string, value: string, sub?: string) =>
    h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value), sub && h('div', { class: 'tile-sub' }, sub));

  const split = s.total
    ? h('div', { class: 'split' },
        h('div', { class: 'split-legend' },
          h('span', {}, h('i', { class: 'sw sw-device' }), `On-device ${s.onDevice}`),
          h('span', {}, h('i', { class: 'sw sw-cloud' }), `Cloud ${s.inCloud}`)),
        h('div', { class: 'split-bar', role: 'img', 'aria-label': `${s.onDevice} on-device and ${s.inCloud} cloud requests` },
          s.onDevice > 0 && h('span', { class: 'seg seg-device', style: { flexGrow: String(s.onDevice) }, title: `On-device: ${s.onDevice} requests (${devPct}%)` }),
          s.inCloud > 0 && h('span', { class: 'seg seg-cloud', style: { flexGrow: String(s.inCloud) }, title: `Cloud: ${s.inCloud} requests (${100 - devPct}%)` })))
    : h('p', { class: 'muted small' }, 'Run an AI action to start the ledger.');

  const rows = state.events.slice(0, 40).map((e) =>
    h('tr', { class: `row-${e.source}` },
      h('td', {}, timeAgo(e.at)),
      h('td', {}, TASKS[e.task as TaskId]?.label ?? e.task),
      h('td', {}, sourceBadge(e.source)),
      h('td', { class: 'num' }, `${fmt(e.latencyMs)} ms`),
      h('td', { class: 'num' }, e.redactions ? String(e.redactions) : '–'),
      h('td', { class: 'reason' }, e.offline ? `Offline · ${e.reason}` : e.reason)));

  const drawer = h('aside', { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Insights' },
    h('div', { class: 'drawer-head' },
      h('div', {}, h('h2', {}, 'Insights'), h('p', { class: 'muted small' }, 'Where your AI requests ran, and why. Stored in Firestore as metadata only, never note text.')),
      h('button', { class: 'btn btn-ghost', onclick: close, 'aria-label': 'Close insights' }, '✕')),
    h('div', { class: 'savings savings-lg' }, savingsView()),
    badgesView(),
    h('div', { class: 'tiles' },
      tile('Requests', fmt(s.total)),
      tile('Ran on-device', `${devPct}%`, `${fmt(s.onDevice)} requests · ${fmt(s.charsKeptLocal)} chars never uploaded`),
      tile('Cloud calls', fmt(s.inCloud), `${fmt(s.shieldedCloud)} with redactions`),
      tile('Items redacted', fmt(s.redactions), 'by the on-device Privacy Shield'),
      tile('Avg latency, on-device', s.avgDeviceMs === null ? '–' : `${fmt(s.avgDeviceMs)} ms`),
      tile('Avg latency, cloud', s.avgCloudMs === null ? '–' : `${fmt(s.avgCloudMs)} ms`),
    ),
    split,
    h('h3', {}, 'Routing log'),
    state.events.length
      ? h('div', { class: 'table-wrap' }, h('table', { class: 'log' },
          h('thead', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'Task'), h('th', {}, 'Ran'), h('th', { class: 'num' }, 'Latency'), h('th', { class: 'num' }, 'Redacted'), h('th', {}, 'Why'))),
          h('tbody', {}, ...rows)))
      : h('p', { class: 'muted small' }, 'No requests yet.'),
    h('div', { class: 'drawer-foot' },
      h('p', { class: 'small muted' }, `Cloud model: ${state.config.cloudModel} · On-device budget: ${fmt(cfg().onDeviceMaxChars)} chars · Privacy Shield: ${cfg().privacyShieldEnabled ? 'on' : 'off'} (${hasOverrides(state.overrides) ? 'local playground override' : 'Remote Config'})`),
      state.events.length > 0 && h('button', {
        class: 'btn btn-small btn-ghost danger',
        onclick: async () => { if (confirm('Clear your routing history?')) { await ledger?.clear(); toast('History cleared.'); } },
      }, 'Clear history')),
  );
  el.insights.replaceChildren(drawer);
  el.insights.onclick = (e) => { if (e.target === el.insights) close(); };
  el.insights.onkeydown = (e) => { if (e.key === 'Escape') close(); };
  (drawer.querySelector('button') as HTMLButtonElement | null)?.focus();
}

// ---------------------------------------------------------------------------
// Setup screen (no Firebase config)
// ---------------------------------------------------------------------------

function renderSetup(): void {
  root.replaceChildren(
    h('div', { class: 'setup glass' },
      h('img', { src: '/icon.svg', alt: '', width: 48, height: 48 }),
      h('h1', {}, 'Tandem Notes needs a Firebase project'),
      h('p', {}, 'Copy ', h('code', {}, '.env.example'), ' to ', h('code', {}, '.env.local'), ', fill in your Firebase web app config and App Check settings, then restart ', h('code', {}, 'npm run dev'), '.'),
      h('p', { class: 'muted' }, 'Full step-by-step instructions are in the README.')),
  );
}

// ---------------------------------------------------------------------------
// Small UI pieces
// ---------------------------------------------------------------------------

function sourceBadge(s: Source, expected = false): HTMLElement {
  return h('span', { class: `badge badge-${s}` }, h('span', { class: `dot ${s === 'on_device' ? 'dot-device' : 'dot-cloud'}` }),
    s === 'on_device' ? (expected ? 'On-device · Gemini Nano' : 'On-device') : expected ? `Cloud · ${state.config.cloudModel}` : 'Cloud');
}

function modeName(m: InferenceMode): string {
  return `InferenceMode.${String(m).toUpperCase()}`;
}

function summarizeTypes(types: string[]): string {
  const counts = new Map<string, number>();
  types.forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1));
  return [...counts].map(([t, n]) => `${n} ${t.toLowerCase()}${n > 1 ? 's' : ''}`).join(', ');
}

let toastTimer: number | undefined;
function toast(msg: string, actionLabel?: string, action?: () => void): void {
  window.clearTimeout(toastTimer);
  el.toast.replaceChildren(h('span', {}, msg));
  if (actionLabel && action) {
    el.toast.append(h('button', { class: 'toast-btn', onclick: () => { action(); el.toast.hidden = true; } }, actionLabel));
  }
  el.toast.hidden = false;
  toastTimer = window.setTimeout(() => { el.toast.hidden = true; }, actionLabel ? 7000 : 4000);
}

function readPref(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writePref(key: string, v: string): void {
  try { localStorage.setItem(key, v); } catch { /* storage unavailable */ }
}

function svg(path: string): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', '14');
  s.setAttribute('height', '14');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', 'icon');
  s.innerHTML = path;
  return s;
}
const stroke = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const lockIcon = () => svg(`<rect x="5" y="11" width="14" height="10" rx="2" ${stroke}/><path d="M8 11V7a4 4 0 0 1 8 0v4" ${stroke}/>`);
const shieldIcon = () => svg(`<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" ${stroke}/><path d="M9 12l2 2 4-4" ${stroke}/>`);
const chartIcon = () => svg(`<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" ${stroke}/>`);
const compareIcon = () => svg(`<path d="M8 3v18M16 3v18M3 8h5M16 16h5" ${stroke}/>`);
const googleIcon = () => svg(`<path d="M21 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5.1a4.4 4.4 0 0 1-1.9 2.9v2.4h3.1c1.7-1.6 2.7-4 2.7-7z" fill="#4285F4"/><path d="M12 21.5c2.6 0 4.7-.9 6.3-2.3l-3.1-2.4c-.9.6-2 .9-3.2.9-2.5 0-4.6-1.7-5.3-3.9H3.5v2.5A9.5 9.5 0 0 0 12 21.5z" fill="#34A853"/><path d="M6.7 13.8a5.7 5.7 0 0 1 0-3.6V7.7H3.5a9.5 9.5 0 0 0 0 8.6l3.2-2.5z" fill="#FBBC05"/><path d="M12 6.3c1.4 0 2.7.5 3.7 1.4l2.7-2.7A9.5 9.5 0 0 0 3.5 7.7l3.2 2.5C7.4 8 9.5 6.3 12 6.3z" fill="#EA4335"/>`);

// Start the app once every module-level binding above is initialized.
start();

/** Adds a one-time pulse to the source badge when a result first arrives. */
function pulseOnce(v: RunView, badge: HTMLElement): HTMLElement {
  if (v.result && !v.pulsed) {
    v.pulsed = true;
    badge.classList.add('pulse-once');
  }
  return badge;
}
