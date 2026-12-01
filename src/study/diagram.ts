/**
 * Diagrams from notes, without any image-generation API: the model returns
 * small validated JSON and the app lays it out and draws SVG itself (works
 * offline). Pure: validation, type suggestion and layout are unit-tested,
 * including "no overlapping nodes".
 */
import { checkFacts, findSource, quoteInSource, type SourceIndex } from './faithful';
import { norm, plain } from './text';

export type DiagramKind = 'mindmap' | 'pie' | 'flow' | 'timeline' | 'table' | 'concept';

export const DIAGRAM_LABELS: Record<DiagramKind, string> = {
  mindmap: 'Mind map',
  pie: 'Pie chart',
  flow: 'Flowchart',
  timeline: 'Timeline',
  table: 'Compare table',
  concept: 'Concept map',
};

export const MAX_NODES = 25;
export const MAX_DEPTH = 4;

export interface DNode {
  id: string;
  label: string;
  parent?: string;
  /** Pie slices: the number exactly as in the note. */
  value?: number;
  /** Timeline: date or position, as in the note. */
  when?: string;
  /** Sentence from the note this node came from. */
  source?: string;
}

export interface DLink {
  from: string;
  to: string;
  label?: string;
}

export interface Diagram {
  kind: DiagramKind;
  title: string;
  nodes: DNode[];
  links: DLink[];
  columns: string[];
  rows: { label: string; cells: string[] }[];
}

const s = (v: unknown, max = 80) => (typeof v === 'string' ? plain(v).slice(0, max) : typeof v === 'number' ? String(v) : '');
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Picks the most useful diagram for a note from simple signals in its text. */
export function suggestDiagram(text: string): DiagramKind {
  const percents = (text.match(/\d+(?:\.\d+)?\s?%/g) ?? []).length;
  const years = (text.match(/^\s*(?:[-*•]\s*)?(?:1[5-9]\d\d|20\d\d)\b/gm) ?? []).length;
  const steps = (text.match(/^\s*(?:\d+[.)]|step \d+)/gim) ?? []).length;
  const compares = (text.match(/\bvs\.?\b|\bversus\b|\bcompared (?:to|with)\b|\bwhereas\b/gi) ?? []).length;
  const links = (text.match(/\b(?:causes?|leads? to|results? in|depends on|requires?|produces?)\b/gi) ?? []).length;
  if (percents >= 3) return 'pie';
  if (years >= 3) return 'timeline';
  if (steps >= 3) return 'flow';
  if (compares >= 1) return 'table';
  if (links >= 3) return 'concept';
  return 'mindmap';
}

export interface DiagramCheck {
  diagram: Diagram | null;
  /** Reasons the JSON was rejected or trimmed (a retry is worth it when diagram is null). */
  problems: string[];
  /** Labels with facts that are not in the note (shown as flagged, never silently kept). */
  flagged: string[];
}

function depthOf(id: string, parents: Map<string, string | undefined>): number {
  let d = 0;
  let cur: string | undefined = id;
  const seen = new Set<string>();
  while (cur && parents.get(cur)) {
    if (seen.has(cur)) return Infinity; // cycle
    seen.add(cur);
    cur = parents.get(cur);
    d++;
  }
  return d;
}

/**
 * Validates the model's JSON for one diagram type: unique ids, at most 25
 * nodes, depth at most 4, links between existing nodes, pie values that are
 * numbers from the note (each with a quote), and every label fact-checked.
 */
export function normalizeDiagram(kind: DiagramKind, raw: unknown, idx: SourceIndex): DiagramCheck {
  const o = rec(raw);
  const problems: string[] = [];
  const flagged: string[] = [];
  const ids = new Set<string>();
  let nodes: DNode[] = [];
  for (const [i, x] of arr(o.nodes).entries()) {
    const n = rec(x);
    const label = s(n.label, 70);
    if (!label) continue;
    let id = s(n.id, 40) || `n${i}`;
    if (ids.has(id)) id = `${id}_${i}`;
    ids.add(id);
    const value = typeof n.value === 'number' ? n.value : typeof n.value === 'string' && n.value.trim() ? Number(n.value.replace(/[,%$\s]/g, '')) : undefined;
    nodes.push({ id, label, parent: s(n.parent, 40) || undefined, value: Number.isFinite(value) ? value : undefined, when: s(n.when, 40) || undefined, source: s(n.source, 400) || undefined });
  }
  if (nodes.length > MAX_NODES) {
    problems.push(`too many nodes (${nodes.length} > ${MAX_NODES}), trimmed`);
    nodes = nodes.slice(0, MAX_NODES);
  }
  const byLabel = new Map(nodes.map((n) => [norm(n.label), n.id]));
  const resolve = (ref: string | undefined) => (ref && nodes.some((n) => n.id === ref) ? ref : ref ? byLabel.get(norm(ref)) : undefined);

  // Facts: every label (and timeline date) must be in the note.
  nodes = nodes.filter((n) => {
    const facts = checkFacts(`${n.label} ${n.when ?? ''}`, idx);
    if (facts.ok) return true;
    flagged.push(`${n.label} (${facts.unsupported.join(', ')})`);
    return kind === 'mindmap' && nodes.some((c) => c.parent === n.id); // keep inner mind-map nodes, drop leaves
  });
  // Sources: keep a quote only if it really is in the note; otherwise find the best sentence.
  for (const n of nodes) n.source = (n.source && quoteInSource(n.source, idx)) || findSource(`${n.label} ${n.when ?? ''}`, idx)?.sentence;

  let links: DLink[] = arr(o.links).map(rec).map((l) => ({ from: resolve(s(l.from, 70)) ?? '', to: resolve(s(l.to, 70)) ?? '', label: s(l.label, 40) || undefined }))
    .filter((l) => l.from && l.to && l.from !== l.to);
  links = links.filter((l, i) => links.findIndex((m) => m.from === l.from && m.to === l.to) === i);

  const diagram: Diagram = { kind, title: s(o.title, 80) || DIAGRAM_LABELS[kind], nodes, links, columns: [], rows: [] };
  const fail = (why: string): DiagramCheck => ({ diagram: null, problems: [...problems, why], flagged });

  switch (kind) {
    case 'mindmap': {
      for (const n of nodes) n.parent = resolve(n.parent);
      const roots = nodes.filter((n) => !n.parent);
      if (!roots.length) return fail('no central topic');
      // Extra roots hang off the first one.
      for (const r of roots.slice(1)) r.parent = roots[0].id;
      const parents = new Map(nodes.map((n) => [n.id, n.parent]));
      for (const n of nodes) {
        const d = depthOf(n.id, parents);
        if (d === Infinity) return fail('the branches loop back on themselves');
        if (d > MAX_DEPTH) problems.push(`"${n.label}" is deeper than ${MAX_DEPTH} levels`);
      }
      diagram.nodes = nodes.filter((n) => depthOf(n.id, parents) <= MAX_DEPTH);
      if (diagram.nodes.length < 3) return fail('fewer than 3 topics');
      diagram.links = [];
      return { diagram, problems, flagged };
    }
    case 'pie': {
      const slices = nodes.filter((n) => {
        if (n.value === undefined || n.value <= 0) { problems.push(`slice "${n.label}" has no positive number`); return false; }
        const v = String(n.value).replace(/\.0+$/, '');
        if (!idx.numbers.has(v)) { flagged.push(`${n.label} (number ${v} is not in the note)`); return false; }
        if (!n.source) { problems.push(`slice "${n.label}" has no source sentence`); return false; }
        return true;
      });
      if (slices.length < 2) return fail('a pie chart needs at least 2 numbers from the note');
      diagram.nodes = slices.map((n) => ({ ...n, parent: undefined }));
      diagram.links = [];
      return { diagram, problems, flagged };
    }
    case 'flow':
    case 'timeline': {
      if (nodes.length < 2) return fail(`a ${kind === 'flow' ? 'flowchart' : 'timeline'} needs at least 2 steps`);
      if (kind === 'timeline' && nodes.filter((n) => n.when).length < Math.ceil(nodes.length / 2)) problems.push('some events have no date; shown in note order');
      diagram.nodes = nodes.map((n) => ({ ...n, parent: undefined }));
      // Steps follow each other; extra links (branches) are kept only for flowcharts.
      diagram.links = kind === 'flow' && links.length ? links : nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id }));
      return { diagram, problems, flagged };
    }
    case 'table': {
      const columns = arr(o.columns).map((c) => s(c, 40)).filter(Boolean).slice(0, 5);
      const rows = arr(o.rows).map(rec).map((r) => ({ label: s(r.label, 50), cells: arr(r.cells).map((c) => s(c, 90)) }))
        .filter((r) => r.label && r.cells.some(Boolean)).slice(0, 10);
      if (columns.length < 2) return fail('a compare table needs at least 2 things to compare');
      if (!rows.length) return fail('a compare table needs at least 1 row');
      for (const r of rows) {
        r.cells = columns.map((_, i) => r.cells[i] ?? '');
        for (const c of r.cells) {
          const f = checkFacts(c, idx);
          if (!f.ok) flagged.push(`${c} (${f.unsupported.join(', ')})`);
        }
        r.cells = r.cells.map((c) => (checkFacts(c, idx).ok ? c : '—'));
      }
      return { diagram: { ...diagram, nodes: [], links: [], columns, rows }, problems, flagged };
    }
    case 'concept': {
      if (nodes.length < 3) return fail('a concept map needs at least 3 concepts');
      if (!links.length) return fail('a concept map needs labelled links');
      const used = new Set(links.flatMap((l) => [l.from, l.to]));
      diagram.nodes = nodes.filter((n) => used.has(n.id)).map((n) => ({ ...n, parent: undefined }));
      diagram.links = links;
      return { diagram, problems, flagged };
    }
  }
}

// ---------------------------------------------------------------------------
// Layout (pure geometry; the renderer only draws what this returns)
// ---------------------------------------------------------------------------

export interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  color: string;
  depth: number;
}

export interface Edge {
  from: string;
  to: string;
  label?: string;
  /** SVG path data. */
  d: string;
  lx?: number;
  ly?: number;
}

export interface Slice {
  id: string;
  label: string;
  value: number;
  start: number;
  end: number;
  color: string;
  percent: number;
}

export interface Layout {
  width: number;
  height: number;
  boxes: Box[];
  edges: Edge[];
  slices?: Slice[];
  table?: { colW: number[]; rowH: number[]; x0: number; y0: number };
  axis?: { x1: number; x2: number; y: number };
}

/** Branch colours: light fills that keep dark ink text above 4.5:1. */
export const PALETTE = ['#ddd6fe', '#ccfbf1', '#fde68a', '#fbcfe8', '#bae6fd', '#d9f99d', '#fed7aa', '#e9d5ff'];
/** Stronger slice colours for the pie (labels sit in the legend, not on the slices). */
export const SLICE_COLORS = ['#7c3aed', '#14b8a6', '#f59e0b', '#db2777', '#0284c7', '#65a30d', '#ea580c', '#9333ea'];

const CHAR_W = 7.2;
const LINE_H = 17;

/** Greedy word wrap by an approximate character width (good enough for layout and tests). */
export function wrap(label: string, maxChars: number): string[] {
  const words = label.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const piece = w.length > maxChars ? `${w.slice(0, maxChars - 1)}…` : w;
    if (cur && cur.length + 1 + piece.length > maxChars) {
      lines.push(cur);
      cur = piece;
    } else cur = cur ? `${cur} ${piece}` : piece;
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

function box(id: string, label: string, maxChars: number, color: string, depth: number): Box {
  const lines = wrap(label, maxChars);
  const w = Math.max(64, Math.min(maxChars, Math.max(...lines.map((l) => l.length))) * CHAR_W + 24);
  return { id, x: 0, y: 0, w, h: lines.length * LINE_H + 16, lines, color, depth };
}

export function overlaps(a: Box, b: Box, pad = 4): boolean {
  return Math.abs(a.x - b.x) * 2 < a.w + b.w + pad * 2 && Math.abs(a.y - b.y) * 2 < a.h + b.h + pad * 2;
}

export function anyOverlap(boxes: Box[]): boolean {
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (overlaps(boxes[i], boxes[j])) return true;
  return false;
}

/** Shifts everything so the drawing starts at (pad, pad) and returns its size. */
function fit(boxes: Box[], pad = 24): { width: number; height: number; dx: number; dy: number } {
  const minX = Math.min(...boxes.map((b) => b.x - b.w / 2));
  const minY = Math.min(...boxes.map((b) => b.y - b.h / 2));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w / 2));
  const maxY = Math.max(...boxes.map((b) => b.y + b.h / 2));
  const dx = pad - minX;
  const dy = pad - minY;
  for (const b of boxes) {
    b.x += dx;
    b.y += dy;
  }
  return { width: Math.ceil(maxX - minX + pad * 2), height: Math.ceil(maxY - minY + pad * 2), dx, dy };
}

const line = (a: Box, b: Box) => `M${a.x.toFixed(1)},${a.y.toFixed(1)} L${b.x.toFixed(1)},${b.y.toFixed(1)}`;

function layoutMindmap(d: Diagram): Layout {
  const root = d.nodes.find((n) => !n.parent)!;
  const kids = (id: string) => d.nodes.filter((n) => n.parent === id);
  const leaves = (id: string): number => {
    const k = kids(id);
    return k.length ? k.reduce((s2, c) => s2 + leaves(c.id), 0) : 1;
  };
  const boxes = new Map<string, Box>();
  const branchColor = new Map<string, string>();
  kids(root.id).forEach((k, i) => branchColor.set(k.id, PALETTE[i % PALETTE.length]));
  const colorOf = (n: DNode): string => {
    let cur: DNode | undefined = n;
    while (cur?.parent && cur.parent !== root.id) cur = d.nodes.find((x) => x.id === cur!.parent);
    return cur && cur.id !== root.id ? branchColor.get(cur.id) ?? PALETTE[0] : '#241b3d';
  };
  const depth = (n: DNode) => { let k = 0; let c: DNode | undefined = n; while (c?.parent) { k++; c = d.nodes.find((x) => x.id === c!.parent); } return k; };
  for (const n of d.nodes) boxes.set(n.id, box(n.id, n.label, n.id === root.id ? 18 : 16, colorOf(n), depth(n)));

  // Radial layout: each subtree gets an angular sector proportional to its leaves.
  let scale = 1;
  for (let attempt = 0; attempt < 14; attempt++) {
    const ring = 150 * scale;
    const place = (id: string, a0: number, a1: number, lvl: number) => {
      const k = kids(id);
      const total = k.reduce((s2, c) => s2 + leaves(c.id), 0);
      let a = a0;
      for (const c of k) {
        const span = ((a1 - a0) * leaves(c.id)) / total;
        const mid = a + span / 2;
        const b = boxes.get(c.id)!;
        const r = ring * lvl + (lvl > 1 ? 30 * (lvl - 1) * scale : 0);
        b.x = Math.cos(mid) * r * 1.35;
        b.y = Math.sin(mid) * r;
        place(c.id, a, a + span, lvl + 1);
        a += span;
      }
    };
    const rb = boxes.get(root.id)!;
    rb.x = 0;
    rb.y = 0;
    place(root.id, -Math.PI / 2, Math.PI * 1.5, 1);
    if (!anyOverlap([...boxes.values()])) break;
    scale *= 1.18;
  }
  const all = [...boxes.values()];
  const size = fit(all);
  const edges = d.nodes.filter((n) => n.parent).map((n) => {
    const a = boxes.get(n.parent!)!;
    const b = boxes.get(n.id)!;
    const mx = (a.x + b.x) / 2;
    return { from: n.parent!, to: n.id, d: `M${a.x.toFixed(1)},${a.y.toFixed(1)} Q${mx.toFixed(1)},${a.y.toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}` };
  });
  return { ...size, boxes: all, edges };
}

function layoutFlow(d: Diagram): Layout {
  const gap = 44;
  let y = 0;
  const boxes = d.nodes.map((n, i) => {
    const b = box(n.id, `${i + 1}. ${n.label}`, 34, PALETTE[i % PALETTE.length], 0);
    b.x = 0;
    b.y = y + b.h / 2;
    y += b.h + gap;
    return b;
  });
  const size = fit(boxes);
  const at = new Map(boxes.map((b) => [b.id, b]));
  const edges = d.links.map((l) => {
    const a = at.get(l.from)!;
    const b = at.get(l.to)!;
    const down = b.y > a.y;
    const d2 = down
      ? `M${a.x},${a.y + a.h / 2} L${b.x},${b.y - b.h / 2}`
      : `M${a.x + a.w / 2},${a.y} C${a.x + a.w / 2 + 60},${a.y} ${b.x + b.w / 2 + 60},${b.y} ${b.x + b.w / 2},${b.y}`;
    return { from: l.from, to: l.to, label: l.label, d: d2, lx: (a.x + b.x) / 2 + (down ? 10 : a.w / 2 + 40), ly: (a.y + b.y) / 2 };
  });
  return { ...size, width: Math.max(size.width, 320), boxes, edges };
}

function layoutTimeline(d: Diagram): Layout {
  const gapX = 150;
  const boxes = d.nodes.map((n, i) => {
    const b = box(n.id, n.when ? `${n.when}: ${n.label}` : n.label, 20, PALETTE[i % PALETTE.length], 0);
    b.x = i * gapX;
    // Alternate above and below the axis; push further out when neighbours on the same side would touch.
    const side = i % 2 === 0 ? -1 : 1;
    b.y = side * (40 + b.h / 2);
    return b;
  });
  for (let i = 2; i < boxes.length; i++) {
    const prev = boxes[i - 2];
    const b = boxes[i];
    if (overlaps(prev, b)) b.y += Math.sign(b.y) * (prev.h + 12);
  }
  const size = fit(boxes);
  const axisY = size.dy;
  const edges = boxes.map((b) => ({ from: b.id, to: b.id, d: `M${b.x},${axisY} L${b.x},${b.y + (b.y < axisY ? b.h / 2 : -b.h / 2)}` }));
  return { ...size, boxes, edges, axis: { x1: 12, x2: size.width - 12, y: axisY } };
}

function layoutConcept(d: Diagram): Layout {
  const boxes = d.nodes.map((n, i) => box(n.id, n.label, 16, PALETTE[i % PALETTE.length], 0));
  let r = Math.max(140, boxes.length * 34);
  for (let attempt = 0; attempt < 12; attempt++) {
    boxes.forEach((b, i) => {
      const a = (i / boxes.length) * Math.PI * 2 - Math.PI / 2;
      b.x = Math.cos(a) * r * 1.4;
      b.y = Math.sin(a) * r;
    });
    if (!anyOverlap(boxes)) break;
    r *= 1.2;
  }
  const size = fit(boxes);
  const at = new Map(boxes.map((b) => [b.id, b]));
  const edges = d.links.map((l) => {
    const a = at.get(l.from)!;
    const b = at.get(l.to)!;
    return { from: l.from, to: l.to, label: l.label, d: line(a, b), lx: (a.x + b.x) / 2, ly: (a.y + b.y) / 2 };
  });
  return { ...size, boxes, edges };
}

function layoutPie(d: Diagram): Layout {
  const total = d.nodes.reduce((t, n) => t + (n.value ?? 0), 0);
  let a = -Math.PI / 2;
  const slices = d.nodes.map((n, i) => {
    const span = ((n.value ?? 0) / total) * Math.PI * 2;
    const sl = { id: n.id, label: n.label, value: n.value ?? 0, start: a, end: a + span, color: SLICE_COLORS[i % SLICE_COLORS.length], percent: Math.round(((n.value ?? 0) / total) * 1000) / 10 };
    a += span;
    return sl;
  });
  // Donut on top, legend underneath: stays readable in a narrow panel and on phones.
  return { width: 340, height: 300 + slices.length * 26 + 16, boxes: [], edges: [], slices };
}

function layoutTable(d: Diagram): Layout {
  const colW = [Math.max(110, ...d.rows.map((r) => Math.min(22, r.label.length) * CHAR_W + 24)), ...d.columns.map(() => 170)];
  const rowH = [40, ...d.rows.map((r) => Math.max(40, ...r.cells.map((c) => wrap(c, 22).length * LINE_H + 16)))];
  return {
    width: colW.reduce((x, y) => x + y, 0) + 48,
    height: rowH.reduce((x, y) => x + y, 0) + 48,
    boxes: [],
    edges: [],
    table: { colW, rowH, x0: 24, y0: 24 },
  };
}

export function layoutDiagram(d: Diagram): Layout {
  switch (d.kind) {
    case 'mindmap': return layoutMindmap(d);
    case 'flow': return layoutFlow(d);
    case 'timeline': return layoutTimeline(d);
    case 'concept': return layoutConcept(d);
    case 'pie': return layoutPie(d);
    case 'table': return layoutTable(d);
  }
}

/** Text alternative: an indented outline of the diagram. */
export function outline(d: Diagram): string[] {
  if (d.kind === 'table') return [d.title, `Compares: ${d.columns.join(', ')}`, ...d.rows.map((r) => `${r.label}: ${r.cells.map((c, i) => `${d.columns[i]} = ${c}`).join('; ')}`)];
  if (d.kind === 'pie') {
    const total = d.nodes.reduce((t, n) => t + (n.value ?? 0), 0);
    return [d.title, ...d.nodes.map((n) => `${n.label}: ${n.value} (${Math.round(((n.value ?? 0) / total) * 100)}%)`)];
  }
  if (d.kind === 'mindmap') {
    const out: string[] = [];
    const walk = (id: string | undefined, lvl: number) => d.nodes.filter((n) => n.parent === id).forEach((n) => { out.push(`${'  '.repeat(lvl)}${n.label}`); walk(n.id, lvl + 1); });
    walk(undefined, 0);
    return out;
  }
  if (d.kind === 'concept') return [d.title, ...d.links.map((l) => `${d.nodes.find((n) => n.id === l.from)?.label} → ${l.label ?? 'relates to'} → ${d.nodes.find((n) => n.id === l.to)?.label}`)];
  return [d.title, ...d.nodes.map((n, i) => `${i + 1}. ${n.when ? `${n.when}: ` : ''}${n.label}`)];
}
