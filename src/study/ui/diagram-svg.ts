/**
 * Draws a laid-out diagram as standalone SVG (concrete colours, no CSS
 * variables), so the same element can be shown, exported as .svg, or
 * rasterised to .png without any library.
 */
import { PALETTE, type Diagram, type Layout } from '../diagram';

export type DiagramTheme = 'light' | 'dark';

/** Diagram colours per theme (concrete values, so exports stand alone). */
export const DIAGRAM_THEME = {
  light: { bg: '#ffffff', ink: '#241b3d', muted: '#5b4f7a', branch: '#9f8fc7', note: '#fffbe6', noteBorder: '#d9c98a', root: '#241b3d', rootInk: '#ffffff', headBg: '#241b3d', headInk: '#ffffff', rowHead: '#ede9fe', grid: '#c4b5fd', fills: PALETTE },
  dark: { bg: '#1c1338', ink: '#ece6ff', muted: '#cbc0ee', branch: '#8b7bc4', note: '#3a2f12', noteBorder: '#8a7432', root: '#ece6ff', rootInk: '#1a1033', headBg: '#ece6ff', headInk: '#1a1033', rowHead: '#2a1d52', grid: '#5b4a99',
    fills: ['#3b2a6b', '#134e4a', '#5c4a12', '#6b2150', '#123d5c', '#3d4a14', '#5c3311', '#4a2470'] },
} as const;

const NS = 'http://www.w3.org/2000/svg';
const INK = DIAGRAM_THEME.light.ink;
const FONT = "Manrope, 'Segoe UI', system-ui, sans-serif";

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number | undefined> = {}, ...kids: (Node | string)[]): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined) e.setAttribute(k, String(v));
  for (const k of kids) e.append(k);
  return e;
}

function multiline(lines: string[], x: number, y: number, attrs: Record<string, string | number> = {}): SVGTextElement {
  const t = el('text', { x, y: y - ((lines.length - 1) * 17) / 2, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-family': FONT, 'font-size': 13, fill: INK, ...attrs });
  lines.forEach((l, i) => t.append(el('tspan', { x, dy: i === 0 ? 0 : 17 }, l)));
  return t;
}

export function renderDiagramSvg(d: Diagram, lay: Layout, theme: DiagramTheme = 'light'): SVGSVGElement {
  const P = DIAGRAM_THEME[theme];
  const fill = (c: string) => P.fills[Math.max(0, PALETTE.indexOf(c as (typeof PALETTE)[number]))] ?? c;
  const svg = el('svg', { xmlns: NS, viewBox: `0 0 ${lay.width} ${lay.height}`, width: lay.width, height: lay.height, role: 'img', 'aria-labelledby': 'dg-title', class: 'diagram-svg' });
  svg.append(el('title', { id: 'dg-title' }, d.title));
  svg.append(el('rect', { x: 0, y: 0, width: lay.width, height: lay.height, fill: P.bg }));
  const defs = el('defs');
  defs.append(el('marker', { id: 'dg-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, el('path', { d: 'M0,0 L10,5 L0,10 z', fill: P.ink })));
  svg.append(defs);
  const world = el('g', { class: 'dg-world' });
  svg.append(world);

  if (lay.axis) world.append(el('line', { x1: lay.axis.x1, x2: lay.axis.x2, y1: lay.axis.y, y2: lay.axis.y, stroke: P.ink, 'stroke-width': 3, 'stroke-linecap': 'round' }));

  const arrows = d.kind === 'flow' || d.kind === 'concept';
  for (const e of lay.edges) {
    world.append(el('path', { d: e.d, fill: 'none', stroke: d.kind === 'mindmap' ? P.branch : P.ink, 'stroke-width': d.kind === 'mindmap' ? 2.5 : 1.8, 'marker-end': arrows ? 'url(#dg-arrow)' : undefined }));
  }
  for (const e of lay.edges) {
    if (!e.label || e.lx === undefined || e.ly === undefined) continue;
    const w = e.label.length * 6.6 + 12;
    world.append(el('g', {}, el('rect', { x: e.lx - w / 2, y: e.ly - 10, width: w, height: 20, rx: 6, fill: P.note, stroke: P.noteBorder }),
      el('text', { x: e.lx, y: e.ly + 1, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-family': FONT, 'font-size': 11.5, fill: P.muted, 'font-style': 'italic' }, e.label)));
  }

  for (const b of lay.boxes) {
    const node = d.nodes.find((n) => n.id === b.id);
    const root = d.kind === 'mindmap' && b.depth === 0;
    const g = el('g', { class: 'dnode', 'data-id': b.id, tabindex: 0, role: 'button', 'aria-label': `${node?.label ?? ''}${node?.source ? `. From your note: ${node.source}` : ''}` });
    g.append(el('title', {}, node?.source ? `From your note: "${node.source}"` : node?.label ?? ''));
    g.append(el('rect', {
      x: b.x - b.w / 2, y: b.y - b.h / 2, width: b.w, height: b.h, rx: root ? 16 : 10,
      fill: root ? P.root : fill(b.color), stroke: P.ink, 'stroke-width': root ? 0 : 1.5, class: 'dnode-box',
    }));
    g.append(multiline(b.lines, b.x, b.y, { fill: root ? P.rootInk : P.ink, 'font-weight': root ? 800 : 650 }));
    if (d.kind === 'timeline' && lay.axis) world.append(el('circle', { cx: b.x, cy: lay.axis.y, r: 6, fill: fill(b.color), stroke: P.ink, 'stroke-width': 2 }));
    world.append(g);
  }

  if (lay.slices) {
    const cx = lay.width / 2;
    const cy = 150;
    const R = 120;
    const r0 = 62;
    const pt = (a: number, r: number) => `${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`;
    for (const sl of lay.slices) {
      const large = sl.end - sl.start > Math.PI ? 1 : 0;
      const full = sl.end - sl.start >= Math.PI * 2 - 1e-6;
      const dPath = full
        ? `M${pt(0, R)} A${R},${R} 0 1 1 ${pt(Math.PI, R)} A${R},${R} 0 1 1 ${pt(0, R)} M${pt(0, r0)} A${r0},${r0} 0 1 0 ${pt(Math.PI, r0)} A${r0},${r0} 0 1 0 ${pt(0, r0)}`
        : `M${pt(sl.start, R)} A${R},${R} 0 ${large} 1 ${pt(sl.end, R)} L${pt(sl.end, r0)} A${r0},${r0} 0 ${large} 0 ${pt(sl.start, r0)} Z`;
      const node = d.nodes.find((n) => n.id === sl.id);
      const g = el('g', { class: 'dnode', 'data-id': sl.id, tabindex: 0, role: 'button', 'aria-label': `${sl.label}: ${sl.value} (${sl.percent}%). From your note: ${node?.source ?? ''}` });
      g.append(el('title', {}, `${sl.label}: ${sl.value} · from your note: "${node?.source ?? ''}"`));
      g.append(el('path', { d: dPath, fill: sl.color, stroke: P.bg, 'stroke-width': 2, 'fill-rule': 'evenodd', class: 'dnode-box' }));
      world.append(g);
    }
    world.append(el('text', { x: cx, y: cy, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-family': FONT, 'font-weight': 800, 'font-size': 14, fill: P.ink }, 'From your note'));
    lay.slices.forEach((sl, i) => {
      const y = 300 + i * 26;
      world.append(el('rect', { x: 40, y: y - 8, width: 16, height: 16, rx: 4, fill: sl.color }));
      world.append(el('text', { x: 64, y, 'dominant-baseline': 'middle', 'font-family': FONT, 'font-size': 13, fill: P.ink }, `${sl.label}: ${sl.value} (${sl.percent}%)`));
    });
  }

  if (lay.table) {
    const { colW, rowH, x0, y0 } = lay.table;
    const headers = ['', ...d.columns];
    let y = y0;
    const rows = [headers, ...d.rows.map((r) => [r.label, ...r.cells])];
    rows.forEach((cells, ri) => {
      let x = x0;
      cells.forEach((c, ci) => {
        const head = ri === 0 || ci === 0;
        world.append(el('rect', { x, y, width: colW[ci], height: rowH[ri], fill: ri === 0 ? P.headBg : ci === 0 ? P.rowHead : P.bg, stroke: P.grid }));
        const lines = c ? c.match(/.{1,22}(\s|$)/g)?.map((l) => l.trim()).slice(0, 4) ?? [c] : [];
        world.append(multiline(lines, x + colW[ci] / 2, y + rowH[ri] / 2, { fill: ri === 0 ? P.headInk : P.ink, 'font-weight': head ? 750 : 500, 'font-size': 12.5 }));
        x += colW[ci];
      });
      y += rowH[ri];
    });
  }
  return svg;
}

/** Standalone SVG text for download. */
export function svgText(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelector('.dg-world')?.removeAttribute('transform');
  clone.querySelectorAll('[tabindex]').forEach((n) => n.removeAttribute('tabindex'));
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`;
}

/** Rasterises the SVG at 2x and resolves with a PNG blob (no library, works offline). */
export function svgToPng(svg: SVGSVGElement, w: number, h: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svgText(svg)], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = w * 2;
      c.height = h * 2;
      const g = c.getContext('2d')!;
      g.scale(2, 2);
      g.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('PNG export failed')); };
    img.src = url;
  });
}

export function download(name: string, data: Blob | string, type: string): void {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
