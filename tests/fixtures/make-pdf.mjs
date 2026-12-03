// Writes tests/fixtures/lecture-3-pages.pdf: a real, minimal 3-page text PDF with
// headings in a larger font, used by the import tests and the browser check.
// Run: node tests/fixtures/make-pdf.mjs
import { writeFileSync } from 'node:fs';

const pages = [
  [['Lecture 9: Memory management', 20], ['Paging splits memory into fixed-size frames.', 11], ['A page table maps pages to frames.', 11], ['Exam tip: know how address translation works.', 11]],
  [['Page replacement', 20], ['FIFO evicts the oldest page.', 11], ['LRU evicts the least recently used page.', 11], ['Belady\'s anomaly can happen with FIFO.', 11]],
  [['Thrashing', 20], ['Thrashing happens when processes spend more time paging than running.', 11], ['The working-set model reduces thrashing.', 11]],
];

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const objs = [];
const add = (s) => { objs.push(s); return objs.length; };
const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
const kids = [];
const pagesId = objs.length + 1 + pages.length * 2; // placeholder, fixed below
const pageIds = [];
for (const lines of pages) {
  let y = 760;
  const ops = lines.map(([t, size]) => { const op = `BT /F1 ${size} Tf 72 ${y} Td (${esc(t)}) Tj ET`; y -= size + 14; return op; }).join('\n');
  const content = add(`<< /Length ${Buffer.byteLength(ops)} >>\nstream\n${ops}\nendstream`);
  pageIds.push(add(`<< /Type /Page /Parent PARENT 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
}
const parent = add(`<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
const catalog = add(`<< /Type /Catalog /Pages ${parent} 0 R >>`);
for (const i of pageIds) objs[i - 1] = objs[i - 1].replace('PARENT', String(parent));
void kids; void pagesId;

let out = '%PDF-1.4\n';
const offsets = [];
objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
const xref = Buffer.byteLength(out);
out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
writeFileSync(new URL('./lecture-3-pages.pdf', import.meta.url), out, 'latin1');
console.log('wrote lecture-3-pages.pdf', Buffer.byteLength(out), 'bytes');
