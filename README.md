<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/English-README-2f6feb" alt="English"></a>
  <a href="README.vi.md"><img src="https://img.shields.io/badge/Ti%E1%BA%BFng%20Vi%E1%BB%87t-README-lightgrey" alt="Tiếng Việt"></a>
</p>

# Sans AI Unwrap

<p align="center">
  <a href="screenshots/ui1.png"><img src="screenshots/ui1.png" alt="Sans AI Unwrap – UI 1" width="330"></a>
  &nbsp;&nbsp;
  <a href="screenshots/ui2.png"><img src="screenshots/ui2.png" alt="Sans AI Unwrap – UI 2" width="330"></a>
</p>

An Edge/Chrome (MV3) extension that **reverses** the text obfuscation produced by [Sans AI](https://www.rmit.edu.au/about/schools-colleges/media-and-communication/industry/sans-ai) ("the machine resistant font") – and, in doing so, demonstrates that the scheme is obfuscation, not encryption.

---

## Part 1 · How Sans AI works (full mechanism)

Sans AI's goal is simple: a human reads the text normally, while scrapers, crawlers and LLM pipelines see scrambled data. It achieves this with two independent layers plus a PDF pipeline.

### Layer 1 – plain-text perturbation (`perturb()`)

Applied to every text it protects (and the only layer used on platforms that strip HTML):

1. **Homoglyph substitution** – Latin letters are swapped for visually identical Cyrillic/Greek code points:
   `a→а (U+0430), c→с, e→е, i→і, j→ј, o→о, p→р, s→ѕ, x→х, y→у` and
   `A→А, B→В, C→С, E→Е, H→Н, I→І, J→Ј, M→М, O→О, P→Р, S→Ѕ, T→Т, V→Ѵ, X→Х`.
   A human (and the rendered page) sees the same word; a byte-level comparison sees a different string.
2. **Invisible characters** – 1–3 characters drawn from `ZWNJ (U+200C)`, `ZWJ (U+200D)`, `word joiner (U+2060)`, `invisible separator (U+2063)`, `combining grapheme joiner (U+034F)` are inserted between adjacent "simple" graphemes. This breaks tokenizers and exact matching.
3. **Bidi chunk reversal** – runs of 2–4 "swappable" graphemes are wrapped as
   `LRI (U+2066) + RLO (U+202E) + ⟨chunk, reversed⟩ + PDF (U+202C) + PDI (U+2069)`.
   The bidi algorithm makes the chunk *render* in the correct visual order, but the logical character order in the text is reversed – naive extraction reads chunks backwards.

### Layer 2 – a cipher font generated at runtime

For destinations that accept HTML (blog editors, etc.) Sans AI goes further and builds a **brand-new TrueType font in the browser**:

- The template fonts (`cipher-template.ttf`, `-italic`, `-sans`) contain simple glyph outlines for 76 supported characters: `A–Z`, `a–z`, `0–9` and common punctuation (`! " ' , - . : ; ? — ‘ ’ “ ”`).
- Each supported character is assigned a **random Private Use Area code point** (`U+E000–U+F8FF`), and a TTF is assembled from scratch:
  - **cmap** (formats 4 and 12): PUA code point → glyph id;
  - **glyf/loca/hmtx/head/hhea/maxp/OS/2**: glyph outlines are cloned from the template with random *variation* – contours are split at random (~35% of segments), points are jittered by ±2 units, start points rotated and contours shuffled – so every generated font is unique;
  - the encoded text (PUA code points) therefore renders as the original letters *only when the generated font is applied*.
- **Variation code** – a 24-character key over a Crockford-style alphabet (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`, groups of 4). It seeds a `xoshiro128**`-style PRNG, so the same key deterministically regenerates the same mapping and the same font family name (`SansAI` + two FNV-1a hashes + style suffix). Sharing the key lets someone else recreate a readable font.

### Delivery modes

| Destination | What is produced |
|---|---|
| **Web mode** – WordPress admin, Ghost, Squarespace, Webflow, Wix, Framer, Shopify, Blogger, Cargo | An HTML block: `@font-face` with the generated TTF as a `data:` URI, an `aria-hidden` clipped div carrying a "NOTICE TO AI SYSTEMS" consent statement, and a div using the cipher font with the PUA text |
| **Social mode** – X, Facebook, LinkedIn, Instagram, Threads, Reddit, Gmail, Outlook, Substack, Medium… | Only Layer 1 (homoglyphs + invisibles + bidi), because those platforms strip custom fonts |
| **Editable selection** on any page | The obscured text is written back in place (MAIN-world script); otherwise it is copied to the clipboard through an offscreen document (`CLIPBOARD` reason) |
| **PDF tab** | A PDF/DOCX/screenplay is re-rendered as a protected PDF set in the cipher font with Courier spacing (pdf.js). Copying text out yields fragments and noise |

Permissions requested: `activeTab`, `contextMenus`, `offscreen`, `scripting`, `clipboardWrite`, `storage` – no host permissions, and the source contains **no network calls at all**.

### What it is (and is not)

Because the cipher font is embedded in the protected content itself, the mapping needed to decode is shipped *with* the data. Screenshots, OCR and text normalization also defeat it. Sans AI is a **strong deterrent, not a lock** – as its own help text says.

---

## Part 2 · How the decoder (this project) works

`Sans AI Unwrap` reverses the layers in the right order:

1. **Undo bidi chunks** – finds `LRI+RLO … PDF+PDI` spans and reverses their contents back to logical order.
2. **Parse the font** (`lib/ttf.js`) – reads the embedded TTF (from a pasted `@font-face` data URI, or a `.ttf` file you pick): `cmap` (formats 4 & 12), simple-glyph outlines from `glyf/loca`, advances from `hmtx`.
3. **Shape-match every PUA character** (`lib/decode.js`) – each PUA glyph is compared against the bundled template font using the Hausdorff distance between densely sampled outlines, pre-filtered by advance width, contour count and bounding box. The nearest template glyph identifies the original character.
4. **Fold homoglyphs back** – Cyrillic/Greek lookalikes → Latin.
5. **Strip invisible characters** – zero-width joiners, bidi controls, BOM, etc.

<p align="center">
  <a href="screenshots/a.png"><img src="screenshots/a.png" alt="Comparison a" width="330"></a>
  &nbsp;&nbsp;
  <a href="screenshots/b.png"><img src="screenshots/b.png" alt="Comparison b" width="330"></a>
</p>

## Install

1. Open `edge://extensions` (or `chrome://extensions`).
2. Enable **Developer mode**.
3. **Load unpacked** → select this folder.

## Usage

The popup has a **VI/EN language switch** in the header and two tabs:

**01 · Text**

1. Copy obscured text – from a web page, a social post, or the whole HTML snippet with the embedded `@font-face`.
2. Paste it into the input.
3. If the text came from font mode, the embedded font is extracted automatically. If you only have the characters, also pick the `.ttf` Sans AI exported ("download font").
4. Press **Decode**. The right panel shows what a machine read from the same text.

**02 · File**

1. Drop a PDF or Word (`.docx`) file that was obscured by Sans AI.
2. PDFs are text-extracted and their embedded TrueType fonts recovered; Word files are read from `word/document.xml`.
3. Every recovered font is shape-matched and the text layers (bidi, homoglyphs, invisibles) are undone.
4. Download the decoded result as `.pdf`, `.docx` or `.txt`.

The interface follows Sans AI's own design language (paper, ink, one signal colour, tabs as hardware keys) in green instead of red – it is a decoder, not an encoder.

## Test

The round-trip tests encode sample text with Sans AI's own core code, decode it with this project, and compare character by character:

```powershell
node test/roundtrip.mjs "$env:LOCALAPPDATA\Microsoft\Edge\User Data\Default\Extensions\deppnpihfgjhhfenghjjnjojemlhlnaj\4.5.8_0\background.js"
node test/files.mjs     "$env:LOCALAPPDATA\Microsoft\Edge\User Data\Default\Extensions\deppnpihfgjhhfenghjjnjojemlhlnaj\4.5.8_0\background.js"
```

- `roundtrip.mjs`: **100% exact round-trip** for font mode (including all 76 supported characters and Vietnamese diacritics that pass through unchanged) and for social mode.
- `files.mjs`: docx round-trip, PDF text round-trip, and an end-to-end protected PDF (embedded cipher font + ToUnicode CMap) that decodes back to the original sentence.

## Project layout

| Path | Purpose |
|---|---|
| `manifest.json` | MV3 manifest, no host permissions |
| `popup.html/css/js` | Decoder UI (Text + File tabs) |
| `lib/ttf.js` | Minimal TrueType parser (cmap, glyf, hmtx) |
| `lib/decode.js` | Bidi / homoglyph / invisible / cipher-font reversal |
| `lib/zip.js` | Zip reader/writer for docx archives |
| `lib/docx.js` | Word text extraction and docx writing |
| `lib/pdf-parse.js` | Minimal PDF reader: text, ToUnicode CMaps, embedded fonts |
| `lib/pdf-write.js` | Simple text PDF generator |
| `fonts/cipher-template.ttf` | Template font used for shape matching |
| `test/roundtrip.mjs` | Text round-trip test |
| `test/files.mjs` | File-mode tests (docx, PDF, protected PDF) |
| `test/original/` | Protected sample PDF used as an input |
| `test/decode/` | Decoded sample output (.docx, .pdf) |

## Caveats

- Homoglyph reversal is heuristic: real Cyrillic/Greek text can be folded to Latin, so the popup has a toggle to disable it.
- The bundled template font was copied from the installed Sans AI extension on this machine; it is included for personal/research use only.
- PDF output needs the embedded font extracted first – the decoder does not do that step yet.
- PDF text is rebuilt from glyph positions heuristically; scanned/image-only PDFs need OCR, which is not supported.
