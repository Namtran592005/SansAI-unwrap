// Minimal PDF reader for text extraction and embedded TrueType font recovery.
// Heuristic by design: scans indirect objects, expands object streams, decodes
// Flate content/ToUnicode/font streams and reconstructs text by glyph position
// (Sans AI scrambles the drawing order on purpose).
import { parseTrueType } from './ttf.js';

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
  if (/FlateDecode/.test(match[1])) return /DecodeParms/.test(dict) ? 'flate-predictor' : 'flate';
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

export async function extractPdf(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const objects = parsePdfObjects(bytes);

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

  // Expand compressed object streams (/Type /ObjStm).
  for (const object of [...objects.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(object.dict) || !object.stream) continue;
    const data = await decode(object);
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

  // Fonts keyed by resource name: ToUnicode CMap, embedded program, metrics.
  const fontInfo = new Map();
  const fonts = [];
  const seenFontFiles = new Set();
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
    if (!fontObject) continue;
    const dict = fontObject.dict;
    const info = { toUnicode: null, puaToGid: new Map(), metrics: null };
    const toUnicodeRef = dict.match(/\/ToUnicode\s+(\d+)\s+0\s+R/);
    if (toUnicodeRef) {
      const data = await decode(objects.get(Number(toUnicodeRef[1])));
      if (data) {
        info.toUnicode = parseToUnicode(latin1(data));
        info.puaToGid = buildPuaToGid(info.toUnicode);
      }
    }
    const descriptorRefs = [...dict.matchAll(/\/FontDescriptor\s+(\d+)\s+0\s+R/g)].map((m) => Number(m[1]));
    for (const block of dict.matchAll(/\/DescendantFonts\s*\[([^\]]*)\]/g)) {
      for (const ref of block[1].matchAll(/(\d+)\s+0\s+R/g)) {
        const descendant = objects.get(Number(ref[1]));
        if (!descendant) continue;
        for (const m of descendant.dict.matchAll(/\/FontDescriptor\s+(\d+)\s+0\s+R/g)) descriptorRefs.push(Number(m[1]));
      }
    }
    for (const descriptorNum of descriptorRefs) {
      const fontFile = objects.get(descriptorNum)?.dict.match(/\/FontFile2\s+(\d+)\s+0\s+R/);
      if (!fontFile) continue;
      const fileNum = Number(fontFile[1]);
      if (!seenFontFiles.has(fileNum)) {
        seenFontFiles.add(fileNum);
        const data = await decode(objects.get(fileNum));
        if (data) {
          fonts.push({ data, puaToGid: info.puaToGid });
          try {
            const parsed = parseTrueType(data);
            info.metrics = { glyphs: parsed.glyphs, unitsPerEm: parsed.unitsPerEm };
          } catch {
            info.metrics = null;
          }
        }
      }
      break;
    }
    fontInfo.set(name, info);
  }

  // Content streams: one text per page, reconstructed by glyph position.
  const pages = [];
  for (const object of objects.values()) {
    if (!object.stream || /\/Subtype\s*\/Image/.test(object.dict)) continue;
    const data = await decode(object);
    if (!data) continue;
    const content = latin1(data);
    if (!/\bBT\b/.test(content) || !/\b(Tj|TJ)\b/.test(content)) continue;
    const page = walkContent(content, fontInfo);
    if (page.trim()) pages.push(page);
  }
  return { text: pages.join('\n'), fonts };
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

function buildPuaToGid(cmap) {
  const map = new Map();
  if (!cmap) return map;
  for (const [code, value] of cmap.map) {
    if ([...value].length !== 1) continue;
    const cp = value.codePointAt(0);
    if (cp >= 0xe000 && cp <= 0xf8ff) map.set(cp, code);
  }
  return map;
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

// Splits a shown byte string into codes and returns per-code characters + widths.
function showCodes(bytes, info, fontSize, hScale, out) {
  const { toUnicode, puaToGid, metrics } = info;
  const codeBytes = toUnicode?.codeBytes ?? 1;
  for (let i = 0; i < bytes.length; ) {
    let code = 0;
    for (let b = 0; b < codeBytes; b++) code = (code << 8) | (bytes[i + b] ?? 0);
    i += codeBytes;
    const text = toUnicode?.map.get(code) ?? (toUnicode ? '' : String.fromCharCode(code));
    let width = 600;
    if (metrics) {
      const glyph = metrics.glyphs[code];
      if (glyph) width = glyph.advance;
    }
    const em = metrics?.unitsPerEm ?? 1000;
    out.push({ text, width: (width / em) * fontSize * hScale });
  }
}

function walkContent(content, fontInfo) {
  const tokenPattern = /\/([A-Za-z0-9+.-]+)\s+([\d.]+)\s+Tf|\(((?:\\.|[^\\())]|\((?:[^()\\]|\\[\s\S])*\))*)\)\s*(Tj|'|")|<([0-9A-Fa-f\s]+)>\s*(Tj|'|")|\[((?:[^\][\\]|\\.)*)\]\s*TJ|(-?[\d.]+)\s+(-?[\d.]+)\s+(Td|TD)|(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm|(T\*)|(BT|ET)|(\d)\s+Tr/g;
  const events = [];
  let info = fontInfo.values().next().value ?? { toUnicode: null, puaToGid: new Map(), metrics: null };
  let fontSize = 12;
  let leading = 12;
  let tm = [1, 0, 0, 1, 0, 0];
  let lineMatrix = [1, 0, 0, 1, 0, 0];
  let renderMode = 0;
  const emit = (shown) => {
    for (const { text, width } of shown) {
      if (text) events.push({ x: tm[4], y: tm[5], text, mode: renderMode, size: fontSize, width });
      tm[4] += width;
    }
  };
  const translate = (tx, ty) => {
    const [a, b, c, d, e, f] = lineMatrix;
    lineMatrix = [a, b, c, d, e + tx * a + ty * c, f + tx * b + ty * d];
    tm = [...lineMatrix];
  };
  let match;
  while ((match = tokenPattern.exec(content))) {
    if (match[1] !== undefined) {
      info = fontInfo.get(match[1]) ?? info;
      fontSize = Number(match[2]) || fontSize;
    } else if (match[3] !== undefined || match[5] !== undefined) {
      const bytes = match[3] !== undefined
        ? decodePdfString(match[3])
        : (match[5].replace(/\s+/g, '').match(/../g) ?? []).map((hex) => parseInt(hex, 16));
      const shown = [];
      showCodes(bytes, info, fontSize, tm[0], shown);
      emit(shown);
    } else if (match[7] !== undefined) {
      for (const element of match[7].matchAll(/(\((?:\\.|[^\\)])*\))|<([0-9A-Fa-f\s]+)>|(-?[\d.]+)/g)) {
        if (element[1] !== undefined) {
          const shown = [];
          showCodes(decodePdfString(element[1].slice(1, -1)), info, fontSize, tm[0], shown);
          emit(shown);
        } else if (element[2] !== undefined) {
          const shown = [];
          showCodes((element[2].replace(/\s+/g, '').match(/../g) ?? []).map((hex) => parseInt(hex, 16)), info, fontSize, tm[0], shown);
          emit(shown);
        } else if (Number(element[3]) <= -200) {
          tm[4] += -Number(element[3]) / 1000 * fontSize;
        }
      }
    } else if (match[10] !== undefined) {
      translate(Number(match[8]), Number(match[9]));
      if (match[10] === 'TD') leading = -Number(match[9]);
    } else if (match[16] !== undefined) {
      tm = [Number(match[11]), Number(match[12]), Number(match[13]), Number(match[14]), Number(match[15]), Number(match[16])];
      lineMatrix = [...tm];
    } else if (match[17] !== undefined) {
      translate(0, -leading);
    } else if (match[18] === 'BT') {
      tm = [1, 0, 0, 1, 0, 0];
      lineMatrix = [...tm];
    } else if (match[19] !== undefined) {
      renderMode = Number(match[19]);
    }
  }

  // Rebuild reading order from positions. Sans AI draws a scrambled visible
  // copy plus an invisible text layer; identical positions are de-duplicated,
  // invisible-only ones are kept (Vietnamese glyphs missing from the cipher
  // font exist only in the text layer).
  const byPosition = new Map();
  for (const event of events) {
    const key = `${Math.round(event.x * 2)}:${Math.round(event.y * 2)}`;
    const existing = byPosition.get(key);
    if (!existing || (existing.mode !== 0 && event.mode === 0)) byPosition.set(key, event);
  }
  const kept = [...byPosition.values()];
  const lines = [];
  for (const event of kept.sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.at(-1);
    if (line && Math.abs(line.y - event.y) <= 3) line.events.push(event);
    else lines.push({ y: event.y, events: [event] });
  }
  return lines
    .map((line) => {
      let out = '';
      let lastEnd = null;
      for (const event of line.events.sort((a, b) => a.x - b.x)) {
        if (lastEnd !== null && event.x - lastEnd > Math.max(2, event.size * 0.22)) out += ' ';
        out += event.text;
        lastEnd = event.x + event.width;
      }
      return out;
    })
    .join('\n');
}
