import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { linesFromItems, markHeadings, pptxPages, readZip, toNotes } from '../src/study/importdoc';
import { capNotes, MAX_NOTE_CHARS } from '../src/study/ui/import-view';

/** Extracts a real PDF exactly the way src/study/pdf.ts does (pdf.js legacy build runs in Node). */
async function pdfPages(path: string) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(path)) }).promise;
  const raw = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    const items = content.items
      .filter((i): i is typeof i & { str: string; transform: number[]; height: number } => 'str' in i)
      .map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], h: Math.abs(i.height || i.transform[3]) }));
    raw.push({ n, lines: linesFromItems(items) });
  }
  return markHeadings(raw);
}

/** Builds a .zip in memory (deflate entries), like a minimal .pptx. */
async function zip(files: Record<string, string>): Promise<ArrayBuffer> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = enc.encode(text);
    const data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const n = enc.encode(name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(8, 8, true); local.setUint32(18, data.length, true); local.setUint32(22, raw.length, true); local.setUint16(26, n.length, true);
    parts.push(new Uint8Array(local.buffer), n, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(10, 8, true); c.setUint32(20, data.length, true); c.setUint32(24, raw.length, true); c.setUint16(28, n.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), n);
    offset += 30 + n.length + data.length;
  }
  const cdSize = central.reduce((s, x) => s + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, Object.keys(files).length, true); end.setUint16(10, Object.keys(files).length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[]).arrayBuffer();
}

const slide = (title: string, ...bullets: string[]) =>
  `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody>${bullets.map((b) => `<a:p><a:r><a:t>${b}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;

describe('PDF import (real 3-page PDF fixture)', () => {
  it('reads every page, finds the headings and keeps reading order', async () => {
    const pages = await pdfPages('tests/fixtures/lecture-3-pages.pdf');
    expect(pages.map((p) => p.n)).toEqual([1, 2, 3]);
    expect(pages.map((p) => p.lines.filter((l) => l.heading).map((l) => l.text))).toEqual([['Lecture 9: Memory management'], ['Page replacement'], ['Thrashing']]);
    expect(pages[1].lines.map((l) => l.text)).toEqual(['Page replacement', 'FIFO evicts the oldest page.', 'LRU evicts the least recently used page.', 'Belady’s anomaly can happen with FIFO.']);
  });

  it('splits by page, by heading, or into one note, for the selected pages only', async () => {
    const pages = await pdfPages('tests/fixtures/lecture-3-pages.pdf');
    const byPage = toNotes(pages, [1, 3], 'page', 'OS');
    expect(byPage.map((n) => n.title)).toEqual(['OS · p. 1: Lecture 9: Memory management', 'OS · p. 3: Thrashing']);
    expect(byPage[1].body).toBe('## Thrashing\n\nThrashing happens when processes spend more time paging than running.\n\nThe working-set model reduces thrashing.');
    const byHeading = toNotes(pages, [1, 2, 3], 'heading', 'OS');
    expect(byHeading.map((n) => n.title)).toEqual(['Lecture 9: Memory management (OS, p. 1)', 'Page replacement (OS, p. 2)', 'Thrashing (OS, p. 3)']);
    const one = toNotes(pages, [2], 'one', 'OS');
    expect(one).toHaveLength(1);
    expect(one[0].body.startsWith('--- Page 2 ---\n\n## Page replacement\n\nFIFO evicts')).toBe(true);
    expect(toNotes(pages, [], 'one', 'OS')).toEqual([]);
  });

  it('joins wrapped lines into paragraphs and keeps bullets', () => {
    const lines = linesFromItems([
      { str: 'A long sentence that wraps', x: 72, y: 700, h: 11 }, { str: 'onto the next line.', x: 72, y: 686, h: 11 },
      { str: '• first point', x: 72, y: 660, h: 11 }, { str: 'second', x: 72, y: 646, h: 11 }, { str: 'half', x: 140, y: 646, h: 11 },
    ]);
    expect(lines.map((l) => l.text)).toEqual(['A long sentence that wraps', 'onto the next line.', '• first point', 'second half']);
    const notes = toNotes(markHeadings([{ n: 1, lines }]), [1], 'page', 'D');
    expect(notes[0].body).toBe('A long sentence that wraps onto the next line.\n\n- first point\n\nsecond half');
  });

  it('splits very long imports into parts that fit one note', () => {
    const big = { title: 'Book', body: Array.from({ length: 4000 }, (_, i) => `Paragraph ${i} ${'x'.repeat(80)}`).join('\n\n') };
    const parts = capNotes([big]);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.body.length <= MAX_NOTE_CHARS)).toBe(true);
    expect(parts[0].title).toMatch(/\(part 1 of \d\)/);
    expect(parts.map((p) => p.body).join('\n\n').replace(/\s+/g, '')).toBe(big.body.replace(/\s+/g, ''));
  });
});

describe('slide import (.pptx)', () => {
  it('reads slides in order with their titles as headings', async () => {
    const buf = await zip({
      'ppt/slides/slide10.xml': slide('Summary', 'Review all three'),
      'ppt/slides/slide2.xml': slide('LRU &amp; FIFO', 'LRU evicts the least recently used page'),
      'ppt/slides/slide1.xml': slide('Paging', 'Frames are fixed size', 'Page tables map pages'),
      'docProps/app.xml': '<x/>',
    });
    const files = await readZip(buf);
    expect([...files.keys()].sort()).toEqual(['docProps/app.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide10.xml', 'ppt/slides/slide2.xml']);
    const pages = await pptxPages(buf);
    expect(pages.map((p) => p.lines[0].text)).toEqual(['Paging', 'LRU & FIFO', 'Summary']);
    expect(pages[0].lines.map((l) => l.heading)).toEqual([true, false, false]);
    expect(toNotes(pages, [1, 2, 3], 'heading', 'Deck').map((n) => n.title)).toEqual(['Paging (Deck, p. 1)', 'LRU & FIFO (Deck, p. 2)', 'Summary (Deck, p. 3)']);
  });

  it('rejects files that are not ZIPs', async () => {
    await expect(pptxPages(new TextEncoder().encode('hello').buffer as ArrayBuffer)).rejects.toThrow(/Not a ZIP/);
  });
});
