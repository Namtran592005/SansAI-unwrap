import {
  decodeCipherText,
  foldHomoglyphs,
  remainingPrivateUse,
  stripAiNotice,
  stripInvisible,
  undoBidiChunks,
} from './lib/decode.js';

const $ = (id) => document.getElementById(id);

/* ---------- i18n ---------- */
const STRINGS = {
  vi: {
    'tab.text': 'Văn bản',
    'tab.file': 'File',
    howto: 'Cách dùng',
    'text.howto.1': 'Copy văn bản đã bị Sans AI làm rối, hoặc cả đoạn HTML có nhúng <code>@font-face</code>.',
    'text.howto.2': 'Dán vào ô bên dưới. Font nhúng trong HTML được tự trích ra; nếu không có, chọn thêm file <strong>.ttf</strong>.',
    'text.howto.3': 'Bấm <strong>Giải mã</strong>. Người đọc lại đọc được bình thường.',
    'text.caption': 'Văn bản bị làm rối',
    clear: 'Xoá',
    'text.placeholder': 'Dán text bị Sans AI làm rối, hoặc cả đoạn HTML có @font-face...',
    'font.caption': 'Font .ttf (tuỳ chọn)',
    'font.none': 'tự trích từ HTML nếu có',
    options: 'Tuỳ chọn',
    'opt.bidi': 'Hoàn nguyên cụm bidi',
    'opt.homoglyph': 'Đổi homoglyph về Latin',
    'opt.invisible': 'Xoá ký tự vô hình',
    decode: 'Giải mã',
    'out.caption': 'Bản giải mã',
    'scraped.caption': 'Máy đã đọc',
    copy: 'Copy kết quả',
    'text.hint': 'Giải mã 3 lớp của Sans AI: cụm bidi, font mã hoá (PUA), homoglyph + ký tự vô hình. Hoàn toàn cục bộ.',
    'file.howto.1': 'Chuẩn bị file PDF hoặc Word (.docx) đã bị Sans AI làm rối.',
    'file.howto.2': 'Thả vào ô bên dưới hoặc bấm để chọn file.',
    'file.howto.3': 'Xem bản giải mã và tải lại dưới dạng <strong>.pdf</strong>, <strong>.docx</strong> hoặc <strong>.txt</strong>.',
    'file.lede': 'Dành cho PDF và Word. PDF được trích text + font nhúng; Word được đọc trực tiếp từ <code>word/document.xml</code>.',
    'drop.title': 'Thả PDF hoặc Word',
    'drop.sub': 'hoặc <span class="drop-choose">chọn file</span>',
    'save.txt': 'Tải .txt',
    'save.docx': 'Tải .docx',
    'save.pdf': 'Tải .pdf',
    'file.hint': 'Xử lý cục bộ trên máy này, không upload. PDF cần font nhúng hoặc file .ttf để giải lớp font; file .docx đi qua lớp văn bản (bidi/homoglyph/vô hình).',
    'file.summary': '{name} · {fonts} font nhúng · {chars} ký tự',
    'status.pasteFirst': 'Dán văn bản cần giải mã trước.',
    'status.noFont': 'Không có font: chỉ hoàn nguyên được lớp homoglyph/ký tự vô hình. Chọn .ttf hoặc dán HTML có nhúng font.',
    'status.leftover': 'Đã giải mã, còn {n} ký tự PUA chưa khớp glyph nào.',
    'status.doneFont': 'Giải mã hoàn tất bằng font nhúng.',
    'status.fontLoaded': 'Đã nạp font: {name}',
    'status.copied': 'Đã copy kết quả.',
    'status.copyFail': 'Không copy được vào clipboard.',
    'status.processing': 'Đang xử lý {name}…',
    'status.unsupported': 'Chỉ hỗ trợ PDF và Word (.docx).',
    'status.noText': 'Không trích được văn bản từ file. PDF dạng scan ảnh cần OCR – chưa hỗ trợ.',
    'status.fileDone': 'Giải mã file hoàn tất.',
    'status.error': 'Lỗi: {message}',
  },
  en: {
    'tab.text': 'Text',
    'tab.file': 'File',
    howto: 'How to use',
    'text.howto.1': 'Copy text obscured by Sans AI, or the whole HTML snippet with the embedded <code>@font-face</code>.',
    'text.howto.2': 'Paste it below. The font embedded in HTML is extracted automatically; if there is none, also pick the <strong>.ttf</strong> file.',
    'text.howto.3': 'Press <strong>Decode</strong>. Readers read it normally again.',
    'text.caption': 'Obscured text',
    clear: 'Clear',
    'text.placeholder': 'Paste Sans AI obscured text, or the whole HTML snippet with @font-face...',
    'font.caption': 'Font .ttf (optional)',
    'font.none': 'auto-extracted from HTML',
    options: 'Options',
    'opt.bidi': 'Undo bidi chunks',
    'opt.homoglyph': 'Fold homoglyphs to Latin',
    'opt.invisible': 'Strip invisible characters',
    decode: 'Decode',
    'out.caption': 'Decoded',
    'scraped.caption': 'Machine read',
    copy: 'Copy result',
    'text.hint': 'Reverses Sans AI’s three layers: bidi chunks, cipher font (PUA), homoglyphs + invisible characters. Fully local.',
    'file.howto.1': 'Have a PDF or Word (.docx) file obscured by Sans AI.',
    'file.howto.2': 'Drop it below or click to choose it.',
    'file.howto.3': 'Read the decoded text and download it as <strong>.pdf</strong>, <strong>.docx</strong> or <strong>.txt</strong>.',
    'file.lede': 'For PDF and Word. PDFs are text-extracted with their embedded fonts; Word files are read from <code>word/document.xml</code>.',
    'drop.title': 'Drop PDF or Word',
    'drop.sub': 'or <span class="drop-choose">choose a file</span>',
    'save.txt': 'Save .txt',
    'save.docx': 'Save .docx',
    'save.pdf': 'Save .pdf',
    'file.hint': 'Processed on this computer, nothing is uploaded. PDFs need the embedded font (or a .ttf) for the font layer; .docx goes through the text layers (bidi/homoglyph/invisible).',
    'file.summary': '{name} · {fonts} embedded fonts · {chars} characters',
    'status.pasteFirst': 'Paste the text to decode first.',
    'status.noFont': 'No font: only the homoglyph/invisible layers can be undone. Pick a .ttf or paste HTML with the embedded font.',
    'status.leftover': 'Decoded, but {n} PUA characters did not match any glyph.',
    'status.doneFont': 'Decoded with the embedded font.',
    'status.fontLoaded': 'Font loaded: {name}',
    'status.copied': 'Result copied.',
    'status.copyFail': 'Could not write to the clipboard.',
    'status.processing': 'Processing {name}…',
    'status.unsupported': 'Only PDF and Word (.docx) are supported.',
    'status.noText': 'No text could be extracted from the file. Scanned PDFs need OCR – not supported.',
    'status.fileDone': 'File decoded.',
    'status.error': 'Error: {message}',
  },
};

let lang = localStorage.getItem('lang') === 'en' ? 'en' : 'vi';
const t = (key) => STRINGS[lang][key] ?? STRINGS.vi[key] ?? key;
const tf = (key, vars) => t(key).replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');

function applyLanguage() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  for (const el of document.querySelectorAll('.lang-opt')) el.classList.toggle('on', el.dataset.lang === lang);
}

$('lang').addEventListener('click', () => {
  lang = lang === 'vi' ? 'en' : 'vi';
  localStorage.setItem('lang', lang);
  applyLanguage();
});
applyLanguage();

const setStatus = (text) => {
  $('status').textContent = text;
};

/* ---------- shared decoding ---------- */
let selectedFont = null;
let templatePromise = null;
let lastDecoded = '';

const loadTemplate = () => {
  templatePromise ??= fetch(chrome.runtime.getURL('fonts/cipher-template.ttf'))
    .then((response) => response.arrayBuffer())
    .then((buffer) => new Uint8Array(buffer));
  return templatePromise;
};

const options = () => ({
  undoBidi: $('undo-bidi').checked,
  foldHomoglyphs: $('fold-homoglyphs').checked,
  stripInvisible: $('strip-invisible').checked,
});

async function decodeText(raw, { font } = {}) {
  const opts = options();
  let text = raw;
  if (opts.undoBidi) text = undoBidiChunks(text);
  if (font) text = decodeCipherText(text, font, await loadTemplate());
  if (opts.foldHomoglyphs) text = foldHomoglyphs(text);
  if (opts.stripInvisible) text = stripInvisible(text);
  return stripAiNotice(text);
}

/* ---------- tabs ---------- */
const tabs = [$('tab-text'), $('tab-file')];
for (const tab of tabs) {
  tab.addEventListener('click', () => {
    for (const other of tabs) other.setAttribute('aria-selected', String(other === tab));
    $('panel-text').hidden = tab !== $('tab-text');
    $('panel-file').hidden = tab !== $('tab-file');
  });
}

/* ---------- text mode ---------- */
$('font-file').addEventListener('change', async () => {
  const file = $('font-file').files?.[0];
  if (!file) return;
  selectedFont = new Uint8Array(await file.arrayBuffer());
  $('font-name').textContent = file.name;
  setStatus(tf('status.fontLoaded', { name: file.name }));
});

function extractEmbeddedFont(text) {
  const match =
    text.match(/data:font\/(?:ttf|opentype|sfnt);base64,([A-Za-z0-9+/=]+)/) ||
    text.match(/@font-face[\s\S]*?base64,([A-Za-z0-9+/=]+)/);
  if (!match) return null;
  const binary = atob(match[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

$('clear').addEventListener('click', () => {
  $('input').value = '';
  $('output').textContent = '';
  $('scraped').textContent = '';
  $('copy').disabled = true;
  lastDecoded = '';
  setStatus('');
});

$('decode').addEventListener('click', async () => {
  const raw = $('input').value;
  if (!raw.trim()) {
    setStatus(t('status.pasteFirst'));
    return;
  }
  const font = selectedFont ?? extractEmbeddedFont(raw);
  try {
    const decoded = await decodeText(raw, { font });
    lastDecoded = decoded;
    $('output').textContent = decoded;
    $('scraped').textContent = raw.slice(0, 600);
    $('copy').disabled = !decoded;
    const leftover = remainingPrivateUse(decoded);
    if (!font) setStatus(t('status.noFont'));
    else if (leftover) setStatus(tf('status.leftover', { n: leftover }));
    else setStatus(t('status.doneFont'));
  } catch (error) {
    setStatus(tf('status.error', { message: error.message }));
  }
});

$('copy').addEventListener('click', async () => {
  if (!lastDecoded) return;
  try {
    await navigator.clipboard.writeText(lastDecoded);
    setStatus(t('status.copied'));
  } catch {
    setStatus(t('status.copyFail'));
  }
});

/* ---------- file mode ---------- */
function download(data, filename, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function processFile(file) {
  const name = file.name.toLowerCase();
  if (!name.endsWith('.pdf') && !name.endsWith('.docx')) {
    setStatus(t('status.unsupported'));
    return;
  }
  $('drop').classList.add('busy');
  setStatus(tf('status.processing', { name: file.name }));
  try {
    const buffer = new Uint8Array(await file.arrayBuffer());
    let text = '';
    let embeddedFonts = [];
    if (name.endsWith('.docx')) {
      const { extractDocxText } = await import('./lib/docx.js');
      text = await extractDocxText(buffer);
    } else {
      const { extractPdf } = await import('./lib/pdf-parse.js');
      const result = await extractPdf(buffer);
      text = result.text;
      embeddedFonts = result.fonts;
    }
    if (!text.trim()) {
      setStatus(t('status.noText'));
      return;
    }
    const template = await loadTemplate();
    let decoded = text;
    for (const font of embeddedFonts) {
      try {
        decoded = decodeCipherText(decoded, font.data, template, { glyphMap: font.puaToGid });
      } catch {
        // Skip fonts that fail to parse; the text layers still run below.
      }
    }
    decoded = await decodeText(decoded);
    lastDecoded = decoded;
    $('file-output').textContent = decoded;
    $('file-summary').textContent = tf('file.summary', {
      name: file.name,
      fonts: embeddedFonts.length,
      chars: decoded.length.toLocaleString(lang === 'vi' ? 'vi' : 'en'),
    });
    $('file-result').hidden = false;
    const leftover = remainingPrivateUse(decoded);
    if (leftover) setStatus(tf('status.leftover', { n: leftover }));
    else setStatus(t('status.fileDone'));
  } catch (error) {
    setStatus(tf('status.error', { message: error.message }));
  } finally {
    $('drop').classList.remove('busy');
  }
}

$('file-input').addEventListener('change', () => {
  const file = $('file-input').files?.[0];
  if (file) processFile(file);
});

for (const type of ['dragenter', 'dragover']) {
  $('drop').addEventListener(type, (event) => {
    event.preventDefault();
    $('drop').classList.add('over');
  });
}
for (const type of ['dragleave', 'drop']) {
  $('drop').addEventListener(type, (event) => {
    event.preventDefault();
    $('drop').classList.remove('over');
  });
}
$('drop').addEventListener('drop', (event) => {
  const file = event.dataTransfer?.files?.[0];
  if (file) processFile(file);
});

$('save-txt').addEventListener('click', () => {
  if (lastDecoded) download(lastDecoded, 'sans-ai-unwrapped.txt', 'text/plain;charset=utf-8');
});
$('save-docx').addEventListener('click', async () => {
  if (!lastDecoded) return;
  const { buildDocx } = await import('./lib/docx.js');
  download(buildDocx(lastDecoded), 'sans-ai-unwrapped.docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
});
$('save-pdf').addEventListener('click', async () => {
  if (!lastDecoded) return;
  const { buildPdf } = await import('./lib/pdf-write.js');
  download(buildPdf(lastDecoded, { title: 'Sans AI Unwrap' }), 'sans-ai-unwrapped.pdf', 'application/pdf');
});
