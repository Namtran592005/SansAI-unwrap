// Round-trip test: encode with Sans AI's own core code, decode with this extension's lib.
// Usage: node test/roundtrip.mjs "<path to Sans AI background.js>"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decodeCipherText,
  foldHomoglyphs,
  stripInvisible,
  undoBidiChunks,
} from '../lib/decode.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const backgroundPath = process.argv[2];
if (!backgroundPath) {
  console.error('Usage: node roundtrip.mjs "<path to Sans AI background.js>"');
  process.exit(1);
}

const source = fs.readFileSync(backgroundPath, 'utf8');
const core = source.split('// chrome-extension/destinations.ts')[0];
const { combineWithTemplate, perturb, randomBelow } = new Function(
  `${core}\n; return { combineWithTemplate, perturb, randomBelow };`
)();

const templateBytes = new Uint8Array(fs.readFileSync(path.join(root, 'fonts', 'cipher-template.ttf')));
const templateBuffer = templateBytes.buffer.slice(
  templateBytes.byteOffset,
  templateBytes.byteOffset + templateBytes.byteLength
);

const samples = [
  'Xin chao! Day la ban thu nghiem giai ma cua Sans AI - hello WORLD 123.',
  'The quick brown fox jumps over the lazy dog: 0123456789 (test) [brackets]',
  'Toi viet tieng Viet co dau: \u1EA3 \u0103 \u0111 \u01B0 \u01A1 \u2013 va ASCII: Hello, World! 42',
  'Mix: "quotes", apostrophe\'s, dash-dash, semi; colon: question?',
  'All chars: !"\' ,-./0123456789:;? ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz \u2014 \u2018\u2019 \u201C\u201D',
];

let failures = 0;
const started = performance.now();

for (const original of samples) {
  const result = combineWithTemplate(original, templateBuffer, { family: 'SansAITEST', random: randomBelow });
  let decoded = undoBidiChunks(result.encoded);
  decoded = decodeCipherText(decoded, new Uint8Array(result.font), templateBytes);
  decoded = stripInvisible(decoded);
  if (decoded === original) {
    console.log(`OK   font mode: ${JSON.stringify(original.slice(0, 48))}`);
  } else {
    failures++;
    console.log('FAIL font mode');
    console.log('  original:', JSON.stringify(original));
    console.log('  decoded :', JSON.stringify(decoded));
    const a = Array.from(original);
    const b = Array.from(decoded);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] !== b[i]) {
        console.log(`  first diff at ${i}: expected ${JSON.stringify(a[i])} got ${JSON.stringify(b[i])}`);
        break;
      }
    }
  }
}

const socialOriginal = 'Hello world! This is a social post 123.';
const socialEncoded = perturb(socialOriginal, { homoglyphs: true });
let socialDecoded = undoBidiChunks(socialEncoded);
socialDecoded = foldHomoglyphs(socialDecoded);
socialDecoded = stripInvisible(socialDecoded);
if (socialDecoded === socialOriginal) {
  console.log('OK   social mode');
} else {
  failures++;
  console.log('FAIL social mode');
  console.log('  original:', JSON.stringify(socialOriginal));
  console.log('  decoded :', JSON.stringify(socialDecoded));
}

console.log(`\n${failures === 0 ? 'ALL PASSED' : `${failures} FAILURE(S)`} in ${(performance.now() - started).toFixed(0)} ms`);
process.exit(failures ? 1 : 0);
