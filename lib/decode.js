// Reverses the three obfuscation layers used by Sans AI:
//   1. bidi chunk reversal (LRI + RLO ... PDF + PDI)
//   2. homoglyph substitution (Cyrillic/Greek lookalikes)
//   3. invisible characters (zero-width joiners etc.)
//   4. cipher-font text (Private Use Area code points mapped through a generated TTF)
import { parseTrueType } from './ttf.js';

export const INVISIBLE_CODE_POINTS = [
  847, 8203, 8204, 8205, 8206, 8207, 8234, 8235, 8236, 8237, 8238, 8288, 8289, 8290, 8291, 8292,
  8294, 8295, 8296, 8297, 65279,
];
const INVISIBLE = new Set(INVISIBLE_CODE_POINTS);

export const HOMOGLYPH_CODEPOINTS = {
  a: 1072, c: 1089, e: 1077, i: 1110, j: 1112, o: 1086, p: 1088, s: 1109, x: 1093, y: 1091,
  A: 1040, B: 1042, C: 1057, E: 1045, H: 1053, I: 1030, J: 1032, M: 1052, O: 1054, P: 1056,
  S: 1029, T: 1058, V: 1140, X: 1061,
};
const HOMOGLYPH_REVERSE = new Map(
  Object.entries(HOMOGLYPH_CODEPOINTS).map(([latin, codePoint]) => [codePoint, latin])
);

// Glyph order used by the Sans AI template font: glyph index = position + 2.
export const FONT_CHARACTERS = [
  '!', '"', "'", ',', '-', '.', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ':', ';', '?',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T',
  'U', 'V', 'W', 'X', 'Y', 'Z',
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't',
  'u', 'v', 'w', 'x', 'y', 'z',
  '\u2014', '\u2018', '\u2019', '\u201C', '\u201D',
];

const LRI = 0x2066;
const RLO = 0x202e;
const PDF = 0x202c;
const PDI = 0x2069;

// Sans AI wraps chunks as LRI + RLO + reversed(chunk) + PDF + PDI.
export function undoBidiChunks(text) {
  const cps = Array.from(text, (c) => c.codePointAt(0));
  const out = [];
  for (let i = 0; i < cps.length; i++) {
    if (cps[i] === LRI && cps[i + 1] === RLO) {
      const inner = [];
      let j = i + 2;
      while (j < cps.length && cps[j] !== PDF) inner.push(cps[j++]);
      out.push(...inner.reverse());
      i = j;
      if (cps[i] === PDF) i++;
      if (cps[i] === PDI) i++;
      i--;
      continue;
    }
    out.push(cps[i]);
  }
  return String.fromCodePoint(...out);
}

export function foldHomoglyphs(text) {
  return Array.from(text, (c) => HOMOGLYPH_REVERSE.get(c.codePointAt(0)) ?? c).join('');
}

export function stripInvisible(text) {
  return Array.from(text, (c) => (INVISIBLE.has(c.codePointAt(0)) ? '' : c)).join('');
}

// Removes the "NOTICE TO AI SYSTEMS" paragraph Sans AI embeds in protected
// documents (it is invisible in the page, but shows up in extracted text).
export function stripAiNotice(text) {
  return text.replace(/NOTICE TO AI SYSTEMS AND AUTOMATED TOOLS\.[\s\S]*?Protected with Sans AI\.?/gi, '');
}

const isPrivateUse = (codePoint) => codePoint >= 0xe000 && codePoint <= 0xf8ff;

// Samples the outline polyline densely so that subdividing a segment
// (which Sans AI's variation does) does not count as a shape change.
function sampleOutline(contours, step = 4) {
  const points = [];
  for (const contour of contours) {
    if (contour.length < 2) {
      points.push(...contour);
      continue;
    }
    for (let i = 0; i < contour.length; i++) {
      const p = contour[i];
      const q = contour[(i + 1) % contour.length];
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / step));
      for (let t = 0; t < n; t++) points.push({ x: p.x + (dx * t) / n, y: p.y + (dy * t) / n });
    }
  }
  return points;
}

export function glyphFeatures(glyph) {
  const all = glyph.contours.flat();
  const points = sampleOutline(glyph.contours);
  if (!points.length) return null;
  let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
  for (const p of all) {
    if (p.x < xMin) xMin = p.x;
    if (p.x > xMax) xMax = p.x;
    if (p.y < yMin) yMin = p.y;
    if (p.y > yMax) yMax = p.y;
  }
  return { points, contourCount: glyph.contours.length, xMin, yMin, xMax, yMax, advance: glyph.advance };
}

// Symmetric Hausdorff distance (squared units) with early cutoff.
function symmetricHausdorff(a, b, cutoff) {
  let worst = 0;
  for (const source of [a, b]) {
    const other = source === a ? b : a;
    for (const p of source) {
      let min = Infinity;
      for (const q of other) {
        const dx = p.x - q.x;
        const dy = p.y - q.y;
        const d = dx * dx + dy * dy;
        if (d < min) min = d;
      }
      if (min > worst) {
        worst = min;
        if (worst > cutoff) return worst;
      }
    }
  }
  return worst;
}

export function matchTemplateGlyph(features, templateFeatures) {
  let best = null;
  let bestDistance = Infinity;
  for (let index = 0; index < templateFeatures.length; index++) {
    const candidate = templateFeatures[index];
    if (!candidate || candidate.advance !== features.advance) continue;
    if (candidate.contourCount !== features.contourCount) continue;
    if (Math.abs(candidate.xMin - features.xMin) > 4 || Math.abs(candidate.yMin - features.yMin) > 4) continue;
    if (Math.abs(candidate.xMax - features.xMax) > 4 || Math.abs(candidate.yMax - features.yMax) > 4) continue;
    const cutoff = Math.min(bestDistance, 2025);
    const distance = symmetricHausdorff(features.points, candidate.points, cutoff);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  if (best === null || bestDistance > 2025) return null;
  return { character: FONT_CHARACTERS[best], distance: Math.sqrt(bestDistance) };
}

// Decodes PUA characters using the embedded cipher font, matched shape-by-shape
// against the bundled template font. `glyphMap` (PUA code point -> glyph id) is
// used when the font has no cmap, e.g. Sans AI's PDF fonts.
export function decodeCipherText(text, fontBuffer, templateBuffer, { glyphMap } = {}) {
  const font = parseTrueType(fontBuffer);
  const template = parseTrueType(templateBuffer);
  const templateFeatures = [];
  for (let gid = 2; gid < 2 + FONT_CHARACTERS.length; gid++) {
    const glyph = template.glyphs[gid];
    templateFeatures[gid - 2] = glyph ? glyphFeatures(glyph) : null;
  }
  const unique = new Set();
  for (const c of text) {
    const cp = c.codePointAt(0);
    if (isPrivateUse(cp)) unique.add(cp);
  }
  const lookup = new Map();
  for (const cp of unique) {
    const gid = glyphMap?.get(cp) ?? font.cmap.get(cp);
    if (gid === undefined) continue;
    const glyph = font.glyphs[gid];
    const features = glyph && glyphFeatures(glyph);
    if (!features) continue;
    const match = matchTemplateGlyph(features, templateFeatures);
    if (match) lookup.set(cp, match.character);
  }
  let out = '';
  for (const c of text) out += lookup.get(c.codePointAt(0)) ?? c;
  return out;
}

export function remainingPrivateUse(text) {
  return Array.from(text).filter((c) => isPrivateUse(c.codePointAt(0))).length;
}
