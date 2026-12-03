/**
 * PDF reading with pdf.js, bundled locally and loaded only when a PDF is
 * imported (never on the website, never at app start). Parsing runs in
 * pdf.js's own Web Worker; the file never leaves this device.
 */
import { linesFromItems, markHeadings, type Page } from './importdoc';

type PdfJs = typeof import('pdfjs-dist');
let lib: Promise<PdfJs> | null = null;

async function pdfjs(): Promise<PdfJs> {
  lib ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([m, worker]) => {
    m.GlobalWorkerOptions.workerSrc = worker.default;
    return m;
  });
  return lib;
}

export interface PdfDoc {
  pages: Page[];
  numPages: number;
  /** Draws a page thumbnail into a canvas (for the page picker). */
  thumb: (n: number, canvas: HTMLCanvasElement, width: number) => Promise<void>;
  close: () => void;
}

export async function readPdf(data: ArrayBuffer, onProgress: (done: number, total: number) => void): Promise<PdfDoc> {
  const m = await pdfjs();
  const doc = await m.getDocument({ data: new Uint8Array(data) }).promise;
  const raw: { n: number; lines: { text: string; size: number }[] }[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const items = content.items
      .filter((i): i is typeof i & { str: string; transform: number[]; height: number } => 'str' in i)
      .map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], h: Math.abs(i.height || i.transform[3]) }));
    raw.push({ n, lines: linesFromItems(items) });
    page.cleanup();
    onProgress(n, doc.numPages);
  }
  return {
    pages: markHeadings(raw),
    numPages: doc.numPages,
    thumb: async (n, canvas, width) => {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: width / base.width });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport }).promise;
    },
    close: () => void doc.loadingTask.destroy(),
  };
}
