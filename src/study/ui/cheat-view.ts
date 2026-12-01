/**
 * Cheat sheet: a one-page, print-friendly summary built from the note's
 * fact-checked study sheet (key terms, formulas, processes, exam points) plus
 * its saved diagram. "Print / Save as PDF" uses the browser's own print
 * dialog, so it works offline and needs no PDF library.
 */
import { h } from '../../ui/dom';
import { DIAGRAM_LABELS, layoutDiagram, type DiagramKind } from '../diagram';
import type { StudyNote } from '../runner';
import type { Sheet } from '../sheet';
import { cachedDiagram } from './diagram-view';
import { renderDiagramSvg } from './diagram-svg';
import { currentSheet, generateSheet } from './sheet-view';
import type { StudyCtx } from './shell';

const KINDS: DiagramKind[] = ['mindmap', 'flow', 'timeline', 'table', 'concept', 'pie'];

function firstDiagram(note: StudyNote) {
  for (const k of KINDS) {
    const c = cachedDiagram(note, k);
    if (c) return c.diagram;
  }
  return null;
}

export function buildCheatSheet(note: StudyNote, sheet: Sheet): HTMLElement {
  const diagram = firstDiagram(note);
  const sec = (title: string, ...kids: (HTMLElement | false | null)[]) => h('section', { class: 'cs-sec' }, h('h3', {}, title), ...kids);
  const terms = [...sheet.concepts.map((c) => [c.term, c.explain]), ...sheet.definitions.map((d) => [d.term, d.meaning])];
  return h('article', { class: 'cheat-sheet', 'aria-label': 'Cheat sheet' },
    h('header', { class: 'cs-head' }, h('h2', {}, sheet.title || note.title), sheet.tldr && h('p', {}, sheet.tldr)),
    h('div', { class: 'cs-grid' },
      terms.length > 0 && sec('Key terms', h('dl', {}, ...terms.flatMap(([t, d]) => [h('dt', {}, t), h('dd', {}, d)]))),
      sheet.formulas.length > 0 && sec('Formulas & rules', h('ul', {}, ...sheet.formulas.map((f) => h('li', {}, h('code', {}, f.formula), f.meaning ? ` ${f.meaning}` : '')))),
      sheet.processes.length > 0 && sec('Processes', ...sheet.processes.map((p) => h('div', {}, h('strong', {}, p.name), h('ol', {}, ...p.steps.map((s) => h('li', {}, s)))))),
      sheet.comparisons.length > 0 && sec('Comparisons', h('ul', {}, ...sheet.comparisons.map((c) => h('li', {}, h('strong', {}, c.items), `: ${c.difference}`)))),
      (sheet.exam.length > 0 || sheet.points.length > 0) && sec('Remember for the exam', h('ul', {}, ...[...sheet.exam, ...sheet.points].slice(0, 8).map((x) => h('li', {}, x)))),
      sheet.examples.length > 0 && sec('Worked examples', h('ul', {}, ...sheet.examples.slice(0, 3).map((x) => h('li', {}, x))))),
    diagram && h('figure', { class: 'cs-diagram' }, renderDiagramSvg(diagram, layoutDiagram(diagram)), h('figcaption', {}, `${DIAGRAM_LABELS[diagram.kind]}: ${diagram.title}`)),
    h('footer', { class: 'cs-foot' }, 'Made with Tandem Notes from your own notes. Every fact was checked against the note.'));
}

/** Prints only the cheat sheet (the rest of the app is hidden by print CSS). */
export function printCheatSheet(node: HTMLElement): void {
  const root = h('div', { class: 'print-root' }, node.cloneNode(true) as HTMLElement);
  document.body.append(root);
  document.body.classList.add('is-printing');
  const done = () => { root.remove(); document.body.classList.remove('is-printing'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  // Some browsers do not fire afterprint; clean up after the dialog returns.
  setTimeout(() => { if (document.body.contains(root)) done(); }, 1000);
}

export function renderCheatSection(ctx: StudyCtx): HTMLElement {
  const note = ctx.note()!;
  const sheet = currentSheet(note);
  if (!sheet) {
    return h('div', { class: 'output-empty' },
      h('p', {}, h('strong', {}, 'A one-page cheat sheet for this note.')),
      h('p', { class: 'muted small' }, 'Built from the checked study sheet (and a diagram, if you drew one).'),
      h('button', { class: 'btn btn-primary btn-small', onclick: () => void generateSheet(ctx, note, 'sheet') }, 'Make the study sheet first'));
  }
  const page = buildCheatSheet(note, sheet);
  return h('div', { class: 'cheat-section' },
    h('div', { class: 'row gap-s wrap' },
      h('button', { class: 'btn btn-primary btn-small', onclick: () => printCheatSheet(page) }, 'Print / Save as PDF'),
      h('span', { class: 'small muted' }, 'Choose "Save as PDF" in the print dialog.')),
    h('div', { class: 'cs-preview' }, page));
}
