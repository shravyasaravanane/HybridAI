/**
 * Study tab: sub-tabs for Study sheet, Quiz, Diagrams, Flashcards, Planner
 * and More. The app passes a small context (current note, the StudyAI
 * runner, badge/receipt renderers), so this UI never touches Firebase.
 */
import type { RunResult, Source } from '../../ai/engine';
import { h } from '../../ui/dom';
import type { StudyAI, StudyNote } from '../runner';
import type { Provenance } from '../store';

export interface StudyCtx {
  note: () => StudyNote | undefined;
  ai: StudyAI;
  online: () => boolean;
  /** Cloud usable right now (online and not paused by Remote Config). */
  cloudOk: () => boolean;
  deviceReady: () => boolean;
  badge: (s: Source) => HTMLElement;
  receipt: (r: RunResult) => HTMLElement;
  toast: (msg: string) => void;
  /** Selects the matching text in the note editor. */
  jumpTo: (text: string) => void;
  /** Opens another note and selects a sentence in it (chat citations). */
  openNote: (noteId: string, text: string) => void;
  /** Replaces the open note's text (cleanup; the view keeps an Undo copy). */
  setNoteBody: (body: string) => void;
  /** Creates a new note and opens it (image to notes, voice notes). */
  createNote: (title: string, body: string, deviceOnly: boolean) => Promise<void>;
  /** The selected text in the editor, if any. */
  selection: () => string;
  /** All notes (glossary, planner). */
  notes: () => StudyNote[];
  rerender: () => void;
  /** Lets the app disable other AI buttons while a study call runs. */
  setBusy: (busy: boolean) => void;
}

export type StudyTab = 'home' | 'courses' | 'sheet' | 'quiz' | 'mock' | 'chat' | 'diagram' | 'cards' | 'planner' | 'more';

export interface TabView {
  id: StudyTab;
  label: string;
  render: (ctx: StudyCtx) => HTMLElement;
}

let active: StudyTab = 'home';

export function setStudyTab(t: StudyTab): void {
  active = t;
}

export function renderStudyPanel(ctx: StudyCtx, tabs: TabView[]): HTMLElement {
  const note = ctx.note();
  const tablist = h('div', { class: 'study-tabs', role: 'tablist', 'aria-label': 'Study tools' },
    ...tabs.map((t) => h('button', {
      class: `study-tab ${t.id === active ? 'is-active' : ''}`, role: 'tab', id: `study-tab-${t.id}`,
      'aria-selected': String(t.id === active), 'aria-controls': 'study-tabpanel', tabindex: t.id === active ? 0 : -1,
      onclick: () => { active = t.id; ctx.rerender(); },
      onkeydown: (e: KeyboardEvent) => {
        const i = tabs.findIndex((x) => x.id === active);
        const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : -1;
        if (next < 0) return;
        e.preventDefault();
        active = tabs[next].id;
        ctx.rerender();
        requestAnimationFrame(() => document.getElementById(`study-tab-${active}`)?.focus());
      },
    }, t.label)));
  const view = tabs.find((t) => t.id === active) ?? tabs[0];
  const offline = !ctx.online()
    ? h('p', { class: 'study-offline', role: 'status' }, 'Offline: study tools work on-device with Gemini Nano; cloud features are paused.')
    : !ctx.cloudOk()
      ? h('p', { class: 'study-offline', role: 'status' }, 'Cloud AI is paused: study tools run on-device only.')
      : null;
  return h('div', { class: 'study' },
    tablist,
    offline,
    h('div', { class: 'study-panel', role: 'tabpanel', id: 'study-tabpanel', 'aria-labelledby': `study-tab-${view.id}` },
      note ? view.render(ctx) : h('p', { class: 'muted' }, 'Open a note to study it.')));
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

export function provenanceOf(results: RunResult[]): Provenance {
  return {
    sources: [...new Set(results.map((r) => r.source))],
    charsSent: results.reduce((n, r) => n + (r.cloudPrompt?.length ?? 0), 0),
    redactions: results.reduce((n, r) => n + (r.redaction?.entities.reduce((s, e) => s + e.count, 0) ?? 0), 0),
    at: Date.now(),
  };
}

/** Badges for a multi-call result: On-device, Cloud, or both. */
export function sourceBadges(ctx: StudyCtx, sources: Source[]): HTMLElement {
  return h('span', { class: 'row gap-s' }, ...[...new Set(sources)].map((s) => ctx.badge(s)));
}

/** Privacy receipts for every call behind a result (or a compact one for a cached result). */
export function receipts(ctx: StudyCtx, results: RunResult[], cached?: Provenance): HTMLElement {
  if (!results.length && cached) {
    return h('p', { class: 'receipt-mini small' },
      cached.charsSent ? `Generated earlier: ${cached.charsSent.toLocaleString('en-US')} characters went to the cloud (${cached.redactions} redacted).` : 'Generated earlier on this device: nothing left this device.');
  }
  if (results.length === 1) return ctx.receipt(results[0]);
  const left = results.filter((r) => r.cloudPrompt !== undefined).length;
  return h('details', { class: 'receipts' },
    h('summary', {}, `Privacy receipts (${results.length} calls · ${left ? `${left} sent to the cloud` : 'nothing left this device'})`),
    ...results.map((r) => ctx.receipt(r)));
}

export function skeleton(stage: string): HTMLElement {
  return h('div', { class: 'study-loading' },
    h('p', { class: 'muted small stage', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'spinner' }), stage),
    h('div', { class: 'skeleton', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')));
}

export function segmented<T extends string>(label: string, options: [T, string][], value: T, onChange: (v: T) => void, disabled = false): HTMLElement {
  return h('div', { class: 'segmented seg-small', role: 'radiogroup', 'aria-label': label },
    ...options.map(([v, text]) => h('button', {
      class: v === value ? 'is-on' : '', role: 'radio', 'aria-checked': String(v === value), disabled,
      onclick: () => onChange(v),
    }, text)));
}

export function latency(results: RunResult[]): string {
  const ms = results.reduce((n, r) => n + r.latencyMs, 0);
  return ms >= 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${ms.toLocaleString('en-US')} ms`;
}
