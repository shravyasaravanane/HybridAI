/**
 * Study sheet view: Quick / Study sheet / Explain simply, collapsible
 * sections, a Verify toggle that shows the source sentence for every point,
 * and a clear list of anything removed because it was not in the note.
 */
import { friendlyError } from '../../ai/engine';
import { h } from '../../ui/dom';
import { recordActivity } from '../activity';
import { findSource, indexSource } from '../faithful';
import type { DetailLevel } from '../prompts';
import type { StudyNote, StudyRun } from '../runner';
import { itemText, LIST_KEYS, SECTION_LABELS, sheetSize, sheetToText, type Flagged, type Process, type Sheet, type SheetListKey } from '../sheet';
import { loadLocal, saveLocal, type Provenance } from '../store';
import { hashText } from '../text';
import { latency, provenanceOf, receipts, segmented, skeleton, sourceBadges, type StudyCtx } from './shell';

export interface CachedSheet {
  hash: string;
  level: DetailLevel;
  sheet: Sheet;
  flagged: Flagged[];
  sections: number;
  prov: Provenance;
}

interface ViewState {
  level: DetailLevel;
  loading?: string;
  run?: StudyRun<Sheet>;
  error?: string;
}

const views = new Map<string, ViewState>();
let verify = false;

export const noteHash = (n: StudyNote) => hashText(`${n.title}\n${n.body}`);
const isSheet = (v: unknown) => Boolean(v && typeof v === 'object' && (v as CachedSheet).sheet && Array.isArray((v as CachedSheet).flagged));

export function cachedSheet(noteId: string): CachedSheet | null {
  return loadLocal<CachedSheet | null>(`sheet.${noteId}`, null, isSheet);
}

/** The current sheet for a note: this session's result, else the cached one if the note is unchanged. */
export function currentSheet(note: StudyNote): Sheet | null {
  const run = views.get(note.id)?.run;
  if (run) return run.data;
  const c = cachedSheet(note.id);
  return c && c.hash === noteHash(note) ? c.sheet : null;
}

export async function generateSheet(ctx: StudyCtx, note: StudyNote, level: DetailLevel): Promise<void> {
  const v = views.get(note.id) ?? { level };
  views.set(note.id, v);
  v.level = level;
  v.loading = 'Generating…';
  v.error = undefined;
  ctx.setBusy(true);
  ctx.rerender();
  try {
    const run = await ctx.ai.sheet(note, level);
    v.loading = 'Validating against your note…';
    v.run = run;
    recordActivity('sheet', note.id);
    saveLocal(`sheet.${note.id}`, { hash: noteHash(note), level, sheet: run.data, flagged: run.flagged, sections: run.sections, prov: provenanceOf(run.results) } satisfies CachedSheet);
  } catch (err) {
    v.error = friendlyError(err);
  } finally {
    v.loading = undefined;
    ctx.setBusy(false);
    ctx.rerender();
  }
}

/** Live stage text from the runner ("retrying with stricter rules…"). */
export function setSheetStage(noteId: string, stage: string): boolean {
  const v = views.get(noteId);
  if (!v?.loading) return false;
  v.loading = stage;
  return true;
}

export function renderSheetTab(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const v = views.get(note.id) ?? { level: 'sheet' as DetailLevel };
  views.set(note.id, v);
  const cached = !v.run ? cachedSheet(note.id) : null;
  const fresh = cached && cached.hash === noteHash(note);

  const controls = h('div', { class: 'study-controls' },
    segmented<DetailLevel>('Detail level', [['quick', 'Quick'], ['sheet', 'Study sheet'], ['simple', 'Explain simply']], v.level, (l) => { v.level = l; ctx.rerender(); }, Boolean(v.loading)),
    h('button', { class: 'btn btn-primary btn-small', disabled: Boolean(v.loading), onclick: () => void generateSheet(ctx, note, v.level) },
      v.run || cached ? 'Regenerate' : 'Generate'),
    h('label', { class: 'verify-toggle' },
      h('input', { type: 'checkbox', checked: verify, onchange: (e: Event) => { verify = (e.target as HTMLInputElement).checked; ctx.rerender(); } }),
      h('span', {}, 'Verify: show the source of every point')));

  const out: (HTMLElement | null)[] = [controls];
  if (v.loading) out.push(skeleton(v.loading));
  else if (v.error) out.push(h('p', { class: 'error' }, v.error));
  if (!v.loading) {
    const run = v.run;
    const sheet = run?.data ?? (fresh ? cached!.sheet : null);
    if (sheet) {
      out.push(renderSheet(ctx, note, sheet, {
        flagged: run?.flagged ?? cached!.flagged,
        sections: run?.sections ?? cached!.sections,
        head: run
          ? h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, levelLabel(v.level)), sourceBadges(ctx, run.results.map((r) => r.source)), h('span', { class: 'latency' }, latency(run.results)))
          : h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, `${levelLabel(cached!.level)} · saved`), sourceBadges(ctx, cached!.prov.sources)),
        strictRetries: run?.strictRetries ?? 0,
      }));
      out.push(receipts(ctx, run?.results ?? [], cached?.prov));
    } else if (cached && !fresh && !v.error) {
      out.push(h('p', { class: 'muted small' }, 'This note changed since its last study sheet. Click Regenerate.'));
    } else if (!v.error) {
      out.push(h('div', { class: 'output-empty' },
        h('p', {}, h('strong', {}, 'Turn this note into a study sheet.')),
        h('p', { class: 'muted small' }, 'Key concepts, definitions, formulas, worked examples, processes, comparisons and likely exam points. Every number, name and formula is checked against your note.')));
    }
  }
  return h('div', { class: 'sheet-tab' }, ...out);
}

function levelLabel(l: DetailLevel): string {
  return l === 'quick' ? 'Quick summary' : l === 'simple' ? 'Explained simply' : 'Study sheet';
}

function renderSheet(ctx: StudyCtx, note: StudyNote, sheet: Sheet, meta: { flagged: Flagged[]; sections: number; head: HTMLElement; strictRetries: number }): HTMLElement {
  const idx = verify ? indexSource(`${note.title}\n${note.body}`) : null;
  const source = (text: string) => {
    if (!idx) return null;
    const m = findSource(text, idx);
    return m
      ? h('div', { class: 'verify-src' }, h('span', { class: 'verify-label' }, 'From your note'),
        h('button', { class: 'verify-quote', title: 'Show this sentence in the note', onclick: () => ctx.jumpTo(m.sentence) }, `"${m.sentence}"`))
      : h('div', { class: 'verify-src is-missing' }, h('span', { class: 'verify-label' }, 'No single matching sentence'), 'This point combines several parts of the note. Check it yourself.');
  };

  const sections: HTMLElement[] = [];
  for (const key of LIST_KEYS) {
    const items = sheet[key] as unknown[];
    if (!items.length) continue;
    sections.push(h('details', { class: `sheet-sec sheet-${key}`, open: true },
      h('summary', {}, SECTION_LABELS[key], h('span', { class: 'count' }, String(items.length))),
      h(key === 'processes' ? 'div' : 'ul', { class: 'sheet-list' }, ...items.map((item) => renderItem(key, item, source)))));
  }

  const notices: HTMLElement[] = [];
  if (meta.sections > 1) notices.push(h('p', { class: 'sheet-note' }, `Long note: summarized ${meta.sections} sections, then merged and de-duplicated. Nothing was cut.`));
  if (meta.strictRetries) notices.push(h('p', { class: 'sheet-note' }, `Retried ${meta.strictRetries === 1 ? 'once' : `${meta.strictRetries} times`} with stricter "only your notes" rules.`));
  if (meta.flagged.length) {
    notices.push(h('details', { class: 'sheet-flagged' },
      h('summary', {}, `Removed ${meta.flagged.length} point${meta.flagged.length === 1 ? '' : 's'} not in your notes`),
      h('ul', {}, ...meta.flagged.map((f) => h('li', {}, h('span', { class: 'flag-chip' }, 'not in your notes'), ` ${f.text} `, h('span', { class: 'small muted' }, `(${f.reasons.join(', ')})`))))));
  }

  return h('article', { class: 'run study-sheet' },
    meta.head,
    ...notices,
    h('h3', { class: 'sheet-title' }, sheet.title),
    sheet.tldr && h('p', { class: 'sheet-tldr' }, h('span', { class: 'sticker sticker-lime' }, 'TL;DR'), ' ', sheet.tldr),
    sheet.tldr && source(sheet.tldr),
    ...sections,
    sheetSize(sheet) === 0 && h('p', { class: 'muted' }, 'Nothing could be verified against your note. Try Regenerate or the Study sheet level.'),
    h('div', { class: 'row gap-s wrap' },
      h('button', { class: 'btn btn-small btn-ghost', onclick: () => { void navigator.clipboard?.writeText(sheetToText(sheet)); ctx.toast('Study sheet copied.'); } }, 'Copy')),
  );
}

function renderItem(key: SheetListKey, item: unknown, source: (t: string) => HTMLElement | null): HTMLElement {
  if (key === 'processes') {
    const p = item as Process;
    return h('div', { class: 'sheet-process' }, h('strong', {}, p.name), h('ol', {}, ...p.steps.map((st) => h('li', {}, st, source(st)))));
  }
  const r = item as Record<string, string>;
  const body = typeof item === 'string'
    ? item
    : key === 'formulas'
      ? [h('code', { class: 'formula' }, r.formula), r.meaning ? ` ${r.meaning}` : '']
      : key === 'comparisons'
        ? [h('strong', {}, r.items), `: ${r.difference}`]
        : [h('strong', {}, r.term), `: ${r.explain ?? r.meaning}`];
  return h('li', {}, ...(Array.isArray(body) ? body : [body]), source(itemText(key, item)));
}
