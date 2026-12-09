// Writes a simple text PDF (Helvetica, WinAnsi). Best effort: characters outside
// WinAnsi are transliterated (accents stripped) so Vietnamese stays readable-ish.
const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 50;
const FONT_SIZE = 10;
const LEADING = 13;
const MAX_LINES = Math.floor((PAGE_HEIGHT - MARGIN * 2) / LEADING);

const WINANSI_EXTRA = {
  '\u20AC': 0x80, '\u201A': 0x82, '\u0192': 0x83, '\u201E': 0x84, '\u2026': 0x85, '\u2020': 0x86,
  '\u2021': 0x87, '\u02C6': 0x88, '\u2030': 0x89, '\u0160': 0x8A, '\u2039': 0x8B, '\u0152': 0x8C,
  '\u017D': 0x8E, '\u2018': 0x91, '\u2019': 0x92, '\u201C': 0x93, '\u201D': 0x94, '\u2022': 0x95,
  '\u2013': 0x96, '\u2014': 0x97, '\u02DC': 0x98, '\u2122': 0x99, '\u0161': 0x9A, '\u203A': 0x9B,
  '\u0153': 0x9C, '\u017E': 0x9E, '\u0178': 0x9F,
};

export function pdfSafeText(text) {
  const folded = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/\u0111/g, 'd').replace(/\u0110/g, 'D');
  let out = '';
  for (const ch of folded) {
    if (WINANSI_EXTRA[ch] !== undefined) out += ch;
    else if (ch.codePointAt(0) <= 0xff) out += ch;
    else out += '?';
  }
  return out;
}

function wrapLines(text, limit = 100) {
  const lines = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw;
    while (line.length > limit) {
      let cut = line.lastIndexOf(' ', limit);
      if (cut <= 0) cut = limit;
      lines.push(line.slice(0, cut));
      line = line.slice(cut).trimStart();
    }
    lines.push(line);
  }
  return lines;
}

const escapePdfText = (line) => line.replace(/[\\()]/g, (c) => `\\${c}`);

export function buildPdf(text, { title = 'Sans AI Unwrap' } = {}) {
  const lines = wrapLines(pdfSafeText(text));
  const pages = [];
  for (let i = 0; i < lines.length; i += MAX_LINES) pages.push(lines.slice(i, i + MAX_LINES));
  if (!pages.length) pages.push(['']);

  const objects = []; // index -> object body string (1-based object numbers)
  const pageObjectNumbers = [];
  // 1 catalog, 2 pages, 3 font, then page/content pairs.
  const pagesKids = [];
  let next = 4;
  for (const pageLines of pages) {
    const pageNum = next++;
    const contentNum = next++;
    pageObjectNumbers.push({ pageNum, contentNum });
    pagesKids.push(`${pageNum} 0 R`);
    const content = [
      'BT',
      `/F1 ${FONT_SIZE} Tf`,
      `${LEADING} TL`,
      `${MARGIN} ${PAGE_HEIGHT - MARGIN} Td`,
      ...pageLines.map((line) => `(${escapePdfText(line)}) Tj T*`),
      'ET',
    ].join('\n');
    objects[pageNum] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNum} 0 R >>`;
    objects[contentNum] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  }
  objects[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  objects[2] = `<< /Type /Pages /Kids [${pagesKids.join(' ')}] /Count ${pages.length} >>`;
  objects[3] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`;

  const infoNum = next++;
  objects[infoNum] = `<< /Title (${escapePdfText(pdfSafeText(title))}) /Producer (Sans AI Unwrap) >>`;

  let pdf = '%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n';
  const offsets = [];
  for (let i = 1; i < next; i++) {
    offsets[i] = pdf.length;
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let i = 1; i < next; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${next} /Root 1 0 R /Info ${infoNum} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}
