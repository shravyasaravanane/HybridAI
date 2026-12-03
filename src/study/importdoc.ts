/**
 * PDF and slide import, the pure parts: lines from positioned text, heading
 * detection, splitting a document into notes (one note / one per page / one
 * per heading), and reading .pptx slides with a tiny ZIP reader built on the
 * browser's DecompressionStream (no library). Unit-tested.
 * Everything runs on this device; the file never leaves it.
 */

export interface TextItem {
  str: string;
  x: number;
  y: number;
  /** Font height in PDF units. */
  h: number;
}

export interface Line {
  text: string;
  size: number;
  heading: boolean;
}

export interface Page {
  n: number;
  lines: Line[];
}

/** Groups positioned text items into lines (top to bottom, left to right). */
export function linesFromItems(items: TextItem[]): { text: string; size: number }[] {
  const rows: { y: number; items: TextItem[] }[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const tol = Math.max(2, it.h * 0.4);
    const row = rows.find((r) => Math.abs(r.y - it.y) <= tol);
    if (row) row.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => {
      const sorted = r.items.sort((a, b) => a.x - b.x);
      const text = sorted.map((i) => i.str).join(' ').replace(/\s+/g, ' ').replace(/\s+([.,;:!?)])/g, '$1').trim();
      return { text, size: Math.max(...sorted.map((i) => i.h)) };
    })
    .filter((l) => l.text);
}

/** Marks headings: clearly bigger than the document's usual text, short, and not a sentence. */
export function markHeadings(pages: { n: number; lines: { text: string; size: number }[] }[]): Page[] {
  const sizes = pages.flatMap((p) => p.lines.map((l) => l.size)).sort((a, b) => a - b);
  const median = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0;
  return pages.map((p) => ({
    n: p.n,
    lines: p.lines.map((l) => ({
      ...l,
      heading: median > 0 && l.size >= median * 1.25 && l.text.length <= 90 && !/[.,;]$/.test(l.text) && /\p{L}/u.test(l.text),
    })),
  }));
}

export type SplitMode = 'one' | 'page' | 'heading';

export interface ImportedNote {
  title: string;
  body: string;
}

/** Joins lines back into paragraphs (a line ending without punctuation continues). */
function paragraphs(lines: Line[]): string {
  const out: string[] = [];
  let cur = '';
  for (const l of lines) {
    if (l.heading) {
      if (cur) out.push(cur);
      cur = '';
      out.push(`## ${l.text}`);
      continue;
    }
    if (/^([-•▪◦*]|\d+[.)])\s/.test(l.text)) {
      if (cur) out.push(cur);
      cur = '';
      out.push(l.text.replace(/^[•▪◦*]\s*/, '- '));
      continue;
    }
    cur = cur ? (/-$/.test(cur) ? `${cur.slice(0, -1)}${l.text}` : `${cur} ${l.text}`) : l.text;
    if (/[.!?:]["')]?$/.test(l.text)) {
      out.push(cur);
      cur = '';
    }
  }
  if (cur) out.push(cur);
  return out.join('\n\n');
}

/** Splits the selected pages into notes. Page numbers are kept so you can find the source. */
export function toNotes(pages: Page[], selected: number[], mode: SplitMode, docTitle: string): ImportedNote[] {
  const chosen = pages.filter((p) => selected.includes(p.n) && p.lines.length);
  if (!chosen.length) return [];
  if (mode === 'one') {
    const body = chosen.map((p) => `--- Page ${p.n} ---\n\n${paragraphs(p.lines)}`).join('\n\n');
    return [{ title: docTitle, body }];
  }
  if (mode === 'page') {
    return chosen.map((p) => {
      const first = p.lines.find((l) => l.heading)?.text ?? p.lines[0].text.slice(0, 60);
      return { title: `${docTitle} · p. ${p.n}: ${first}`.slice(0, 120), body: paragraphs(p.lines) };
    });
  }
  // By heading: a new note starts at each heading (across pages).
  const notes: { title: string; lines: Line[]; from: number }[] = [];
  for (const p of chosen) {
    for (const l of p.lines) {
      if (l.heading || !notes.length) notes.push({ title: l.heading ? l.text : `${docTitle} (p. ${p.n})`, lines: [], from: p.n });
      if (!l.heading) notes[notes.length - 1].lines.push(l);
    }
  }
  return notes.filter((n) => n.lines.length).map((n) => ({ title: `${n.title} (${docTitle}, p. ${n.from})`.slice(0, 120), body: paragraphs(n.lines) }));
}

// ---------------------------------------------------------------------------
// .pptx: a ZIP of XML files. Tiny ZIP reader (stored and deflate entries).
// ---------------------------------------------------------------------------

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads every file of a ZIP archive (central directory). Throws on anything it cannot read. */
export async function readZip(buf: ArrayBuffer, wanted: (name: string) => boolean = () => true): Promise<Map<string, Uint8Array>> {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66_000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a ZIP file (is this really a .pptx?)');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const files = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('Damaged ZIP directory');
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!wanted(name)) continue;
    const lNameLen = v.getUint16(local + 26, true);
    const lExtraLen = v.getUint16(local + 28, true);
    const start = local + 30 + lNameLen + lExtraLen;
    const raw = new Uint8Array(buf, start, size);
    if (method === 0) files.set(name, raw.slice());
    else if (method === 8) files.set(name, await inflateRaw(raw));
  }
  return files;
}

const decodeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');

/** Slide text from a .pptx: one page per slide; the first paragraph is the slide title (a heading). */
export async function pptxPages(buf: ArrayBuffer): Promise<Page[]> {
  const files = await readZip(buf, (n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  const dec = new TextDecoder();
  const slides = [...files.keys()].sort((a, b) => Number(a.match(/(\d+)\.xml$/)![1]) - Number(b.match(/(\d+)\.xml$/)![1]));
  if (!slides.length) throw new Error('No slides found in this file.');
  return slides.map((name, i) => {
    const xml = dec.decode(files.get(name));
    const paras = [...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)]
      .map((m) => [...m[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => decodeXml(t[1])).join(''))
      .map((t) => t.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return { n: i + 1, lines: paras.map((text, j) => ({ text, size: j === 0 ? 2 : 1, heading: j === 0 && text.length <= 90 })) };
  });
}
