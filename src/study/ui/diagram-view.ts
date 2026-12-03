/**
 * Diagrams tab: pick a type (the best one is suggested), generate validated
 * JSON through the router, draw it as SVG in the browser. Zoom and pan,
 * tooltips with the source sentence, click a node to jump to it in the note,
 * edit labels, Regenerate, download PNG or SVG. Keyboard: Tab / arrow keys
 * move between nodes, Enter jumps to the source. The outline below is the
 * text alternative.
 */
import { friendlyError, type RunResult } from '../../ai/engine';
import { h } from '../../ui/dom';
import { currentTheme } from '../../ui/theme';
import { DIAGRAM_LABELS, layoutDiagram, outline, suggestDiagram, type Diagram, type DiagramKind } from '../diagram';
import type { StudyNote } from '../runner';
import { loadLocal, saveLocal, type Provenance } from '../store';
import { download, renderDiagramSvg, svgText, svgToPng } from './diagram-svg';
import { noteHash } from './sheet-view';
import { latency, provenanceOf, receipts, skeleton, sourceBadges, type StudyCtx } from './shell';

interface Cached {
  hash: string;
  diagram: Diagram;
  prov: Provenance;
  problems: string[];
  flagged: string[];
  partial: boolean;
}

interface View {
  kind: DiagramKind;
  loading?: string;
  error?: string;
  results: RunResult[];
  editing?: boolean;
  zoom: { k: number; x: number; y: number };
}

const views = new Map<string, View>();
let exportLight = false;
const KINDS: DiagramKind[] = ['mindmap', 'pie', 'flow', 'timeline', 'table', 'concept'];
const isCached = (v: unknown) => Boolean(v && typeof v === 'object' && (v as Cached).diagram && Array.isArray((v as Cached).diagram.nodes));

const cacheKey = (noteId: string, kind: DiagramKind) => `diagram.${noteId}.${kind}`;

function view(note: StudyNote): View {
  let v = views.get(note.id);
  if (!v) {
    v = { kind: suggestDiagram(note.body), results: [], zoom: { k: 1, x: 0, y: 0 } };
    views.set(note.id, v);
  }
  return v;
}

export function cachedDiagram(note: StudyNote, kind: DiagramKind): Cached | null {
  const c = loadLocal<Cached | null>(cacheKey(note.id, kind), null, isCached);
  return c && c.hash === noteHash(note) ? c : null;
}

export function setDiagramStage(noteId: string, stage: string): boolean {
  const v = views.get(noteId);
  if (!v?.loading) return false;
  v.loading = stage;
  return true;
}

async function generate(ctx: StudyCtx, note: StudyNote, v: View): Promise<void> {
  v.loading = `Drawing a ${DIAGRAM_LABELS[v.kind].toLowerCase()}…`;
  v.error = undefined;
  v.results = [];
  v.zoom = { k: 1, x: 0, y: 0 };
  ctx.setBusy(true);
  ctx.rerender();
  try {
    const run = await ctx.ai.diagram(note, v.kind, ctx.selection());
    v.results = run.results;
    saveLocal(cacheKey(note.id, v.kind), {
      hash: noteHash(note), diagram: run.data, prov: provenanceOf(run.results), problems: run.problems, flagged: run.flagged.map((f) => f.text), partial: run.partial,
    } satisfies Cached);
  } catch (err) {
    v.error = friendlyError(err);
  } finally {
    v.loading = undefined;
    ctx.setBusy(false);
    ctx.rerender();
  }
}

export function renderDiagramTab(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const v = view(note);
  const suggested = suggestDiagram(note.body);
  const cached = cachedDiagram(note, v.kind);

  const chips = h('div', { class: 'dg-kinds', role: 'radiogroup', 'aria-label': 'Diagram type' }, ...KINDS.map((k) => h('button', {
    class: `dg-kind ${k === v.kind ? 'is-on' : ''}`, role: 'radio', 'aria-checked': String(k === v.kind), disabled: Boolean(v.loading),
    onclick: () => { v.kind = k; v.error = undefined; v.results = []; v.zoom = { k: 1, x: 0, y: 0 }; ctx.rerender(); },
  }, DIAGRAM_LABELS[k], k === suggested && h('span', { class: 'dg-suggested' }, 'suggested'))));

  const controls = h('div', { class: 'study-controls' },
    h('button', { class: 'btn btn-primary btn-small', disabled: Boolean(v.loading), onclick: () => void generate(ctx, note, v) }, cached ? 'Regenerate' : 'Draw diagram'),
    ctx.selection() && h('span', { class: 'small muted' }, 'Uses your text selection.'));

  const parts: (HTMLElement | null | false)[] = [chips, controls];
  if (v.loading) parts.push(skeleton(v.loading));
  else if (v.error) parts.push(h('p', { class: 'error' }, v.error));
  if (!v.loading && cached) parts.push(renderDiagram(ctx, note, v, cached));
  else if (!v.loading && !v.error) {
    parts.push(h('div', { class: 'output-empty' },
      h('p', {}, h('strong', {}, `${DIAGRAM_LABELS[v.kind]} from this note.`)),
      h('p', { class: 'muted small' }, 'Drawn in your browser from checked data (no image AI). Works offline with Gemini Nano. Pie charts only use numbers that are really in your note.')));
  }
  return h('div', { class: 'diagram-tab' }, ...parts);
}

function renderDiagram(ctx: StudyCtx, note: StudyNote, v: View, c: Cached): HTMLElement {
  const d = c.diagram;
  const lay = layoutDiagram(d);
  // On screen the diagram follows the app theme; downloads use it too unless "Export as light" is ticked.
  const svg = renderDiagramSvg(d, lay, currentTheme());
  const exportSvg = () => (exportLight || currentTheme() === 'light' ? renderDiagramSvg(d, lay, 'light') : renderDiagramSvg(d, lay, 'dark'));
  const world = svg.querySelector<SVGGElement>('.dg-world')!;
  const apply = () => world.setAttribute('transform', `translate(${v.zoom.x} ${v.zoom.y}) scale(${v.zoom.k})`);
  apply();

  const tip = h('div', { class: 'dg-tip', role: 'tooltip', hidden: true });
  const canvas = h('div', { class: 'dg-canvas', tabindex: -1 }, svg, tip);
  const nodeOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<SVGGElement>('.dnode') : null);
  const sourceOf = (g: SVGGElement) => d.nodes.find((n) => n.id === g.dataset.id)?.source;
  const show = (g: SVGGElement) => {
    const src = sourceOf(g);
    tip.textContent = src ? `From your note: "${src}"` : 'No single source sentence.';
    const r = g.getBoundingClientRect();
    const cr = canvas.getBoundingClientRect();
    tip.style.left = `${Math.min(cr.width - 240, Math.max(4, r.left - cr.left))}px`;
    tip.style.top = `${r.bottom - cr.top + 6}px`;
    tip.hidden = false;
  };
  svg.addEventListener('pointerover', (e) => { const g = nodeOf(e.target); if (g) show(g); });
  svg.addEventListener('pointerout', (e) => { if (nodeOf(e.target)) tip.hidden = true; });
  svg.addEventListener('focusin', (e) => { const g = nodeOf(e.target); if (g) show(g); });
  svg.addEventListener('focusout', () => { tip.hidden = true; });
  svg.addEventListener('click', (e) => { const g = nodeOf(e.target); const src = g && sourceOf(g); if (src && !dragged) ctx.jumpTo(src); });
  svg.addEventListener('keydown', (e) => {
    const g = nodeOf(e.target);
    if (!g) return;
    const all = [...svg.querySelectorAll<SVGGElement>('.dnode')];
    const i = all.indexOf(g);
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const src = sourceOf(g); if (src) ctx.jumpTo(src); }
    if (['ArrowRight', 'ArrowDown'].includes(e.key)) { e.preventDefault(); all[(i + 1) % all.length].focus(); }
    if (['ArrowLeft', 'ArrowUp'].includes(e.key)) { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
  });

  // Pan (drag) and zoom (buttons, Ctrl+wheel, pinch via Ctrl+wheel on trackpads).
  let dragged = false;
  let start: { x: number; y: number; zx: number; zy: number } | null = null;
  svg.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY, zx: v.zoom.x, zy: v.zoom.y }; dragged = false; });
  svg.addEventListener('pointermove', (e) => {
    if (!start) return;
    const scale = lay.width / svg.getBoundingClientRect().width;
    const dx = (e.clientX - start.x) * scale;
    const dy = (e.clientY - start.y) * scale;
    if (Math.abs(dx) + Math.abs(dy) > 4) { dragged = true; svg.setPointerCapture?.(e.pointerId); }
    if (dragged) { v.zoom.x = start.zx + dx; v.zoom.y = start.zy + dy; apply(); }
  });
  const end = () => { start = null; setTimeout(() => { dragged = false; }, 0); };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  const zoomBy = (f: number) => {
    const k = Math.min(3, Math.max(0.5, v.zoom.k * f));
    // Zoom around the centre of the drawing.
    v.zoom.x = lay.width / 2 - ((lay.width / 2 - v.zoom.x) * k) / v.zoom.k;
    v.zoom.y = lay.height / 2 - ((lay.height / 2 - v.zoom.y) * k) / v.zoom.k;
    v.zoom.k = k;
    apply();
  };
  svg.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1); }, { passive: false });

  const tools = h('div', { class: 'dg-tools' },
    h('button', { class: 'btn btn-small', 'aria-label': 'Zoom in', onclick: () => zoomBy(1.25) }, '+'),
    h('button', { class: 'btn btn-small', 'aria-label': 'Zoom out', onclick: () => zoomBy(0.8) }, '−'),
    h('button', { class: 'btn btn-small', onclick: () => { v.zoom = { k: 1, x: 0, y: 0 }; apply(); } }, 'Reset view'),
    h('button', { class: 'btn btn-small', onclick: () => { v.editing = !v.editing; ctx.rerender(); } }, v.editing ? 'Done editing' : 'Edit text'),
    h('label', { class: 'verify-toggle' }, h('input', { type: 'checkbox', checked: exportLight, onchange: (e: Event) => { exportLight = (e.target as HTMLInputElement).checked; } }), h('span', {}, 'Export as light')),
    h('button', { class: 'btn btn-small', onclick: () => download(`${fileName(d.title)}.svg`, svgText(exportSvg()), 'image/svg+xml') }, 'Download SVG'),
    h('button', { class: 'btn btn-small', onclick: () => void svgToPng(exportSvg(), lay.width, lay.height).then((b) => download(`${fileName(d.title)}.png`, b, 'image/png')).catch((e) => ctx.toast((e as Error).message)) }, 'Download PNG'));

  const save = () => saveLocal(cacheKey(note.id, d.kind), c);
  const editor = v.editing && h('div', { class: 'dg-edit' }, ...editableItems(d).map((it) => h('label', { class: 'dg-edit-row' },
    h('span', { class: 'small muted' }, it.hint),
    h('input', { class: 'tag-input', value: it.get(), maxlength: 70, onchange: (e: Event) => { it.set((e.target as HTMLInputElement).value.trim() || it.get()); save(); ctx.rerender(); } }))));

  const pieSources = d.kind === 'pie' && h('ul', { class: 'pie-sources' }, ...d.nodes.map((n) => h('li', {},
    h('strong', {}, `${n.label}: ${n.value}`), ' ', h('span', { class: 'verify-label' }, 'from your note'), ' ',
    h('button', { class: 'verify-quote', onclick: () => n.source && ctx.jumpTo(n.source) }, `"${n.source}"`))));

  const head = v.results.length
    ? h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, d.title), sourceBadges(ctx, v.results.map((r) => r.source)), h('span', { class: 'latency' }, latency(v.results)))
    : h('div', { class: 'run-head' }, h('span', { class: 'run-label' }, `${d.title} · saved`), sourceBadges(ctx, c.prov.sources));

  return h('article', { class: 'run diagram-run' },
    head,
    c.partial && h('p', { class: 'sheet-note' }, 'Long note: this diagram covers its first part. Select a passage in the note to diagram another part.'),
    c.flagged.length > 0 && h('details', { class: 'sheet-flagged' }, h('summary', {}, `Left out ${c.flagged.length} item${c.flagged.length === 1 ? '' : 's'} not in your notes`),
      h('ul', {}, ...c.flagged.map((f) => h('li', {}, h('span', { class: 'flag-chip' }, 'not in your notes'), ` ${f}`)))),
    tools,
    canvas,
    h('p', { class: 'small muted dg-help' }, 'Drag to pan, Ctrl + scroll or the buttons to zoom. Hover or Tab to a node to see its source; click or press Enter to find it in your note.'),
    editor,
    pieSources,
    h('details', { class: 'dg-outline', open: d.kind === 'table' ? undefined : true },
      h('summary', {}, 'Text outline'),
      h('pre', { class: 'dg-outline-text' }, outline(d).join('\n'))),
    receipts(ctx, v.results, v.results.length ? undefined : c.prov),
  );
}

function editableItems(d: Diagram): { hint: string; get: () => string; set: (s: string) => void }[] {
  if (d.kind === 'table') {
    return [
      ...d.columns.map((_, i) => ({ hint: `Column ${i + 1}`, get: () => d.columns[i], set: (s: string) => { d.columns[i] = s; } })),
      ...d.rows.map((r) => ({ hint: 'Row', get: () => r.label, set: (s: string) => { r.label = s; } })),
    ];
  }
  return [
    { hint: 'Title', get: () => d.title, set: (s: string) => { d.title = s; } },
    ...d.nodes.map((n, i) => ({ hint: `Node ${i + 1}`, get: () => n.label, set: (s: string) => { n.label = s; } })),
  ];
}

const fileName = (t: string) => t.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 50) || 'diagram';
