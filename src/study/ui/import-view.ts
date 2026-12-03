/**
 * PDF and slide import dialog: reads the file on this device (pdf.js in a Web
 * Worker, loaded only now; .pptx with a built-in ZIP reader), shows progress,
 * page previews and checkboxes, and turns the chosen pages into notes: one
 * note, one per page, or one per heading.
 */
import { h } from '../../ui/dom';
import { toNotes, type ImportedNote, type Page, type SplitMode } from '../importdoc';
import { segmented } from './shell';

/** Notes are stored as single documents, so very long imports are split into parts. */
export const MAX_NOTE_CHARS = 180_000;

export function capNotes(notes: ImportedNote[]): ImportedNote[] {
  return notes.flatMap((n) => {
    if (n.body.length <= MAX_NOTE_CHARS) return [n];
    const parts: ImportedNote[] = [];
    let rest = n.body;
    while (rest.length) {
      let cut = rest.length <= MAX_NOTE_CHARS ? rest.length : rest.lastIndexOf('\n\n', MAX_NOTE_CHARS);
      if (cut <= 0) cut = MAX_NOTE_CHARS;
      parts.push({ title: '', body: rest.slice(0, cut) });
      rest = rest.slice(cut).replace(/^\n+/, '');
    }
    return parts.map((p, i) => ({ title: `${n.title} (part ${i + 1} of ${parts.length})`, body: p.body }));
  });
}

export interface ImportProps {
  file: File;
  create: (notes: ImportedNote[], deviceOnly: boolean) => Promise<void>;
  toast: (msg: string) => void;
}

export function openImport(props: ImportProps): void {
  const { file } = props;
  const isPptx = /\.pptx$/i.test(file.name);
  const docTitle = file.name.replace(/\.(pdf|pptx)$/i, '');
  let pages: Page[] = [];
  let selected = new Set<number>();
  let mode: SplitMode = isPptx ? 'one' : 'page';
  let deviceOnly = false;
  let thumb: ((n: number, c: HTMLCanvasElement, w: number) => Promise<void>) | null = null;
  let close: (() => void) | null = null;

  const bar = h('div', { class: 'st-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'aria-label': 'Reading the file' }, h('span'));
  const status = h('p', { class: 'small muted', role: 'status', 'aria-live': 'polite' }, `Reading ${file.name} on this device…`);
  const body = h('div', { class: 'imp-body' }, bar, status);
  const dialog = h('div', { class: 'st imp', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'imp-title' },
    h('div', { class: 'st-head' },
      h('div', {}, h('h2', { id: 'imp-title' }, `Import ${isPptx ? 'slides' : 'PDF'}`),
        h('p', { class: 'muted small' }, 'Read on this device: the file is never uploaded. Pick pages, choose how to split, and create notes.')),
      h('button', { class: 'btn btn-ghost', 'aria-label': 'Close import', onclick: () => done() }, '✕')),
    body);
  const backdrop = h('div', { class: 'st-backdrop' }, dialog);
  backdrop.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(); });
  document.body.append(backdrop);

  function done(): void {
    close?.();
    backdrop.remove();
  }

  const setProgress = (d: number, t: number) => {
    const pct = Math.round((d / Math.max(1, t)) * 100);
    (bar.firstChild as HTMLElement).style.width = `${pct}%`;
    bar.setAttribute('aria-valuenow', String(pct));
    status.textContent = `Reading page ${d} of ${t}…`;
  };

  void (async () => {
    try {
      const buf = await file.arrayBuffer();
      if (isPptx) {
        const { pptxPages } = await import('../importdoc');
        pages = await pptxPages(buf);
        setProgress(pages.length, pages.length);
      } else {
        const { readPdf } = await import('../pdf');
        const doc = await readPdf(buf, setProgress);
        pages = doc.pages;
        thumb = doc.thumb;
        close = doc.close;
      }
      selected = new Set(pages.filter((p) => p.lines.length).map((p) => p.n));
      if (!selected.size) throw new Error('No text found. Scanned PDFs (images of pages) have no text layer to read.');
      render();
    } catch (err) {
      status.textContent = '';
      body.replaceChildren(h('p', { class: 'error' }, `Could not read this file: ${(err as Error).message}`));
    }
  })();

  function render(): void {
    const notes = capNotes(toNotes(pages, [...selected], mode, docTitle));
    const grid = h('div', { class: 'imp-grid' }, ...pages.map((p) => {
      const on = selected.has(p.n);
      const canvas = thumb ? h('canvas', { class: 'imp-thumb', 'aria-hidden': 'true' }) : null;
      if (canvas && thumb) void thumb(p.n, canvas, 140).catch(() => {});
      return h('label', { class: `imp-page ${on ? 'is-on' : ''} ${p.lines.length ? '' : 'is-empty'}` },
        h('input', { type: 'checkbox', checked: on, disabled: !p.lines.length, onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) selected.add(p.n); else selected.delete(p.n); render(); } }),
        canvas ?? h('span', { class: 'imp-text' }, p.lines.slice(0, 5).map((l) => l.text).join(' · ').slice(0, 160)),
        h('span', { class: 'imp-n' }, `${isPptx ? 'Slide' : 'Page'} ${p.n}${p.lines.length ? '' : ' · no text'}`));
    }));
    body.replaceChildren(
      h('div', { class: 'study-controls' },
        h('button', { class: 'btn btn-small', onclick: () => { selected = new Set(pages.filter((p) => p.lines.length).map((p) => p.n)); render(); } }, 'Select all'),
        h('button', { class: 'btn btn-small btn-ghost', onclick: () => { selected.clear(); render(); } }, 'Select none'),
        h('span', { class: 'small muted' }, `${selected.size} of ${pages.length} selected`)),
      grid,
      h('div', { class: 'study-controls' }, h('span', { class: 'field-label' }, 'Split into'),
        segmented<SplitMode>('Split into', [['one', 'One note'], ['page', `One per ${isPptx ? 'slide' : 'page'}`], ['heading', 'One per heading']], mode, (m) => { mode = m; render(); })),
      h('label', { class: 'verify-toggle' }, h('input', { type: 'checkbox', checked: deviceOnly, onchange: (e: Event) => { deviceOnly = (e.target as HTMLInputElement).checked; } }), h('span', {}, 'Create as device-only notes (never synced; AI only on this device)')),
      h('p', { class: 'small muted' }, notes.length ? `Will create ${notes.length} note${notes.length === 1 ? '' : 's'}: ${notes.slice(0, 3).map((n) => `"${n.title}"`).join(', ')}${notes.length > 3 ? '…' : ''}` : 'Select at least one page with text.'),
      h('div', { class: 'row gap-s' },
        h('button', { class: 'btn btn-primary', disabled: !notes.length, onclick: async () => { await props.create(notes, deviceOnly); props.toast(`Imported ${notes.length} note${notes.length === 1 ? '' : 's'} from ${file.name}.`); done(); } }, `Create ${notes.length} note${notes.length === 1 ? '' : 's'}`),
        h('button', { class: 'btn btn-ghost', onclick: () => done() }, 'Cancel')));
  }
}
