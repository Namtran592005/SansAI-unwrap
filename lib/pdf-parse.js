// Minimal PDF reader for text extraction and embedded TrueType font recovery.
// Heuristic by design: scans indirect objects, expands object streams, decodes
// Flate content/ToUnicode/font streams and walks the text operators.

const latin1 = (bytes) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return out;
};

async function inflate(data) {
  if (typeof DecompressionStream === 'function') {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const { inflateSync } = await import('node:zlib');
  return new Uint8Array(inflateSync(data));
}

function filterKind(dict) {
  const match = dict.match(/\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/);
  if (!match) return 'none';
  const value = match[1];
  if (/FlateDecode/.test(value)) return /DecodeParms/.test(dict) ? 'flate-predictor' : 'flate';
  return 'other';
}

export function parsePdfObjects(bytes) {
  const str = latin1(bytes);
  const objects = new Map();
  const pattern = /(\d+)\s+\d+\s+obj\b/g;
  let match;
  while ((match = pattern.exec(str))) {
    const num = Number(match[1]);
    const end = str.indexOf('endobj', pattern.lastIndex);
    if (end < 0) continue;
    const region = str.slice(pattern.lastIndex, end);
    const streamAt = region.search(/\bstream\r?\n|\bstream\n/);
    if (streamAt < 0) {
      objects.set(num, { num, dict: region, stream: null });
      continue;
    }
    const dict = region.slice(0, streamAt);
    const streamStart = pattern.lastIndex + streamAt + region.slice(streamAt).match(/^stream\r?\n|^stream\n/)[0].length;
    const lengthMatch = dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
    let streamEnd = -1;
    if (lengthMatch) {
      const candidate = streamStart + Number(lengthMatch[1]);
      if (str.slice(candidate, candidate + 32).includes('endstream')) streamEnd = candidate;
    }
    if (streamEnd < 0) {
      streamEnd = str.indexOf('endstream', streamStart);
      if (streamEnd < 0) continue;
    }
    objects.set(num, { num, dict, stream: { start: streamStart, end: streamEnd } });
    pattern.lastIndex = end;
  }
  return objects;
}

async function decodeObjectStream(bytes, object) {
  const kind = filterKind(object.dict);
  if (kind !== 'flate' && kind !== 'none') return null;
  const raw = bytes.subarray(object.stream.start, object.stream.end);
  return kind === 'none' ? raw : inflate(raw);
}

export async function extractPdf(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const objects = parsePdfObjects(bytes);

  // Expand compressed object streams (/Type /ObjStm) into plain dicts.
  for (const object of [...objects.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(object.dict) || !object.stream) continue;
    const data = await decodeObjectStream(bytes, object).catch(() => null);
    if (!data) continue;
    const text = latin1(data);
    const count = Number((object.dict.match(/\/N\s+(\d+)/) || [])[1]);
    const first = Number((object.dict.match(/\/First\s+(\d+)/) || [])[1]);
    if (!count || !first) continue;
    const header = text.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < count; i++) {
      const num = header[i * 2];
      const start = first + header[i * 2 + 1];
      const end = i + 1 < count ? first + header[(i + 1) * 2 + 1] : text.length;
      if (!objects.has(num)) objects.set(num, { num, dict: text.slice(start, end), stream: null });
    }
  }

  const decode = async (object) => {
    if (!object?.stream) return null;
    const kind = filterKind(object.dict);
    if (kind === 'other' || kind === 'flate-predictor') return null;
    const raw = bytes.subarray(object.stream.start, object.stream.end);
    try {
      return kind === 'none' ? raw : await inflate(raw);
    } catch {
      return null;
    }
  };

  // Embedded TrueType font programs.
  const fonts = [];
  for (const object of objects.values()) {
    const ref = object.dict.match(/\/FontFile2\s+(\d+)\s+0\s+R/);
    if (!ref) continue;
    const data = await decode(objects.get(Number(ref[1])));
    if (data) fonts.push(data);
  }

  // ToUnicode CMaps, keyed by resource name (/F1 -> map).
  const toUnicode = new Map();
  const fontRefs = new Map();
  for (const object of objects.values()) {
    for (const fontBlock of object.dict.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) {
      for (const pair of fontBlock[1].matchAll(/\/([A-Za-z0-9+.-]+)\s+(\d+)\s+0\s+R/g)) {
        if (!fontRefs.has(pair[1])) fontRefs.set(pair[1], Number(pair[2]));
      }
    }
  }
  for (const [name, num] of fontRefs) {
    const fontObject = objects.get(num);
    const ref = fontObject?.dict.match(/\/ToUnicode\s+(\d+)\s+0\s+R/);
    if (!ref) continue;
    const data = await decode(objects.get(Number(ref[1])));
    if (data) toUnicode.set(name, parseToUnicode(latin1(data)));
  }

  // Content streams.
  const chunks = [];
  for (const object of objects.values()) {
    if (!object.stream || /\/Subtype\s*\/Image/.test(object.dict)) continue;
    const data = await decode(object);
    if (!data) continue;
    const content = latin1(data);
    if (!/\bBT\b/.test(content) || !/\b(Tj|TJ)\b/.test(content)) continue;
    chunks.push(walkContent(content, toUnicode));
  }
  return { text: chunks.join(''), fonts };
}

function parseToUnicode(cmap) {
  const map = new Map();
  let codeBytes = 2;
  const codespace = cmap.match(/begincodespacerange\s*<([0-9A-Fa-f]+)>/);
  if (codespace) codeBytes = Math.max(1, Math.ceil(codespace[1].length / 2));
  const toText = (hex) => {
    let out = '';
    for (let i = 0; i + 4 <= hex.length + 2; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    return out;
  };
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      map.set(parseInt(pair[1], 16), toText(pair[2]));
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const entry of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<([0-9A-Fa-f]+)>|\[([\s\S]*?)\])/g)) {
      const lo = parseInt(entry[1], 16);
      const hi = parseInt(entry[2], 16);
      if (entry[4] !== undefined) {
        const base = parseInt(entry[4], 16);
        for (let code = lo; code <= hi && code - lo < 512; code++) map.set(code, String.fromCharCode(base + code - lo));
      } else {
        const list = [...entry[5].matchAll(/<([0-9A-Fa-f]+)>/g)].map((m) => toText(m[1]));
        list.forEach((value, i) => map.set(lo + i, value));
      }
    }
  }
  return { map, codeBytes };
}

function decodePdfString(raw) {
  const bytes = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      bytes.push(raw.charCodeAt(i) & 0xff);
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (/[0-7]/.test(next)) {
      let oct = next;
      while (oct.length < 3 && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
      bytes.push(parseInt(oct, 8) & 0xff);
    } else if (next === 'n') bytes.push(10);
    else if (next === 'r') bytes.push(13);
    else if (next === 't') bytes.push(9);
    else if (next === 'b') bytes.push(8);
    else if (next === 'f') bytes.push(12);
    else if (next === '\r') { if (raw[i + 1] === '\n') i++; }
    else if (next === '\n') { /* line continuation */ }
    else bytes.push(next.charCodeAt(0) & 0xff);
  }
  return bytes;
}

function showString(bytes, font) {
  if (!font) return String.fromCharCode(...bytes);
  const { map, codeBytes } = font;
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    let code = 0;
    for (let b = 0; b < codeBytes; b++) code = (code << 8) | (bytes[i + b] ?? 0);
    i += codeBytes;
    out += map.get(code) ?? '';
  }
  return out;
}

function walkContent(content, toUnicode) {
  const tokenPattern = /\/([A-Za-z0-9+.-]+)\s+([\d.]+)\s+Tf|\(((?:\\.|[^\\())]|\((?:[^()\\]|\\[\s\S])*\))*)\)\s*(Tj|'|")|<([0-9A-Fa-f\s]+)>\s*(Tj|'|")|\[((?:[^\][\\]|\\.)*)\]\s*TJ|(-?[\d.]+)\s+(-?[\d.]+)\s+(Td|TD)|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|(T\*)|(BT|ET)/g;
  const CJK = /[^\x00-\x7f]/;
  let currentFont = null;
  let out = '';
  let y = null;
  let lastY = null;
  const newline = () => {
    if (out && !out.endsWith('\n')) out += '\n';
  };
  const append = (text) => {
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 3) newline();
    else if (out && !out.endsWith(' ') && !out.endsWith('\n') && text && !text.startsWith(' ')) {
      // keep words glued unless the PDF itself moved the cursor
    }
    out += text;
    lastY = y;
  };
  let match;
  while ((match = tokenPattern.exec(content))) {
    if (match[1] !== undefined) {
      currentFont = toUnicode.get(match[1]) ?? null;
    } else if (match[3] !== undefined || match[5] !== undefined) {
      const bytes = match[3] !== undefined ? decodePdfString(match[3]) : match[5].replace(/\s+/g, '').match(/../g).map((hex) => parseInt(hex, 16));
      append(showString(bytes, currentFont));
    } else if (match[7] !== undefined) {
      let text = '';
      for (const element of match[7].matchAll(/(\((?:\\.|[^\\)])*\))|<([0-9A-Fa-f\s]+)>|(-?[\d.]+)/g)) {
        if (element[1] !== undefined) text += showString(decodePdfString(element[1].slice(1, -1)), currentFont);
        else if (element[2] !== undefined) text += showString(element[2].replace(/\s+/g, '').match(/../g).map((hex) => parseInt(hex, 16)), currentFont);
        else if (Number(element[3]) <= -200) text += ' ';
      }
      append(text);
    } else if (match[10] !== undefined) {
      y = (y ?? 0) + Number(match[9]);
      if (match[10] === 'TD') y -= 1;
    } else if (match[16] !== undefined) {
      y = Number(match[16]);
    } else if (match[17] !== undefined) {
      y = (y ?? 0) - 12;
    } else if (match[18] === 'ET') {
      newline();
    }
  }
  return out;
}
