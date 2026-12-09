// Minimal TrueType reader used by the Sans AI Unwrap decoder.
// Parses sfnt tables, the cmap (formats 4 & 12), simple glyph outlines and horizontal metrics.

function dataView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function decodeGlyph(data) {
  if (!data.length) return [];
  const view = dataView(data);
  const contourCount = view.getInt16(0);
  if (contourCount <= 0) return []; // empty or composite glyph
  const ends = Array.from({ length: contourCount }, (_, i) => view.getUint16(10 + i * 2));
  const pointCount = ends[contourCount - 1] + 1;
  let pos = 10 + contourCount * 2;
  pos += 2 + view.getUint16(pos);
  const flags = [];
  while (flags.length < pointCount) {
    const flag = data[pos++];
    flags.push(flag);
    if (flag & 8) for (let n = data[pos++]; n > 0; n--) flags.push(flag);
  }
  const coords = (shortMask, sameMask) => {
    let value = 0;
    return flags.map((flag) => {
      if (flag & shortMask) {
        value += flag & sameMask ? data[pos] : -data[pos];
        pos += 1;
      } else if (!(flag & sameMask)) {
        value += view.getInt16(pos);
        pos += 2;
      }
      return value;
    });
  };
  const xs = coords(2, 16);
  const ys = coords(4, 32);
  const contours = [];
  let start = 0;
  for (const end of ends) {
    contours.push(
      flags.slice(start, end + 1).map((flag, i) => ({ x: xs[start + i], y: ys[start + i], on: Boolean(flag & 1) }))
    );
    start = end + 1;
  }
  return contours;
}

function parseCmap(bytes) {
  const view = dataView(bytes);
  const map = new Map();
  const count = view.getUint16(2);
  for (let i = 0; i < count; i++) {
    const entry = 4 + i * 8;
    const platform = view.getUint16(entry);
    const encoding = view.getUint16(entry + 2);
    const offset = view.getUint32(entry + 4);
    const format = view.getUint16(offset);
    if (platform === 3 && encoding === 1 && format === 4) {
      const segCount = view.getUint16(offset + 6) / 2;
      const endBase = offset + 14;
      const startBase = endBase + segCount * 2 + 2;
      const deltaBase = startBase + segCount * 2;
      const rangeBase = deltaBase + segCount * 2;
      for (let s = 0; s < segCount; s++) {
        const start = view.getUint16(startBase + s * 2);
        const end = view.getUint16(endBase + s * 2);
        const delta = view.getUint16(deltaBase + s * 2);
        const rangeOffset = view.getUint16(rangeBase + s * 2);
        if (start === 0xffff) continue;
        for (let cp = start; cp <= end && cp !== 0x10000; cp++) {
          let glyph;
          if (rangeOffset === 0) glyph = (cp + delta) & 0xffff;
          else {
            const at = rangeBase + s * 2 + rangeOffset + (cp - start) * 2;
            glyph = view.getUint16(at);
            if (glyph !== 0) glyph = (glyph + delta) & 0xffff;
          }
          if (glyph !== 0) map.set(cp, glyph);
        }
      }
    } else if (platform === 3 && encoding === 10 && format === 12) {
      const groups = view.getUint32(offset + 12);
      for (let g = 0; g < groups; g++) {
        const at = offset + 16 + g * 12;
        const start = view.getUint32(at);
        const end = view.getUint32(at + 4);
        const glyph = view.getUint32(at + 8);
        for (let cp = start; cp <= end; cp++) map.set(cp, glyph + (cp - start));
      }
    }
  }
  return map;
}

export function parseTrueType(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = dataView(bytes);
  const sfntVersion = bytes.length >= 4 ? view.getUint32(0) : 0;
  const isTrueType = sfntVersion === 0x00010000 || sfntVersion === 0x74727565; // 1.0 or 'true' (Apple)
  if (!isTrueType) {
    if (sfntVersion === 0x4f54544f) throw new Error('OpenType CFF font (chưa hỗ trợ)');
    throw new Error('Not a TrueType font');
  }
  if (bytes.length < 12) throw new Error('Not a TrueType font');
  const tables = new Map();
  const numTables = view.getUint16(4);
  for (let i = 0; i < numTables; i++) {
    const entry = 12 + i * 16;
    const tag = String.fromCharCode(bytes[entry], bytes[entry + 1], bytes[entry + 2], bytes[entry + 3]);
    const offset = view.getUint32(entry + 8);
    const length = view.getUint32(entry + 12);
    if (offset + length > bytes.length) throw new Error(`Table ${tag} is truncated`);
    tables.set(tag, bytes.subarray(offset, offset + length));
  }
  for (const tag of ['head', 'maxp', 'hhea', 'hmtx', 'loca', 'glyf']) {
    if (!tables.has(tag)) throw new Error(`Missing ${tag} table`);
  }
  const head = dataView(tables.get('head'));
  const maxp = dataView(tables.get('maxp'));
  const hhea = dataView(tables.get('hhea'));
  const hmtx = dataView(tables.get('hmtx'));
  const loca = dataView(tables.get('loca'));
  const glyf = tables.get('glyf');
  const longLoca = head.getInt16(50) === 1;
  const numGlyphs = maxp.getUint16(4);
  const numHMetrics = hhea.getUint16(34);
  const offset = (i) => (longLoca ? loca.getUint32(i * 4) : loca.getUint16(i * 2) * 2);
  const glyphs = [];
  for (let gid = 0; gid < numGlyphs; gid++) {
    const advance = hmtx.getUint16(Math.min(gid, numHMetrics - 1) * 4);
    glyphs.push({ advance, contours: decodeGlyph(glyf.subarray(offset(gid), offset(gid + 1))) });
  }
  const cmap = tables.has('cmap') ? parseCmap(tables.get('cmap')) : new Map();
  return { glyphs, cmap, unitsPerEm: head.getUint16(18) || 1000 };
}
