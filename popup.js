import {
  decodeCipherText,
  foldHomoglyphs,
  remainingPrivateUse,
  stripInvisible,
  undoBidiChunks,
} from './lib/decode.js';

const $ = (id) => document.getElementById(id);
const setStatus = (text) => {
  $('status').textContent = text;
};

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
  return text;
}

/* ---------- Tabs ---------- */
const tabs = [$('tab-text'), $('tab-file')];
for (const tab of tabs) {
  tab.addEventListener('click', () => {
    for (const other of tabs) other.setAttribute('aria-selected', String(other === tab));
    $('panel-text').hidden = tab !== $('tab-text');
    $('panel-file').hidden = tab !== $('tab-file');
  });
}

/* ---------- Text mode ---------- */
$('font-file').addEventListener('change', async () => {
  const file = $('font-file').files?.[0];
  if (!file) return;
  selectedFont = new Uint8Array(await file.arrayBuffer());
  $('font-name').textContent = file.name;
  setStatus(`Đã nạp font: ${file.name}`);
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
    setStatus('Dán văn bản cần giải mã trước.');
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
    if (!font) {
      setStatus('Không có font: chỉ hoàn nguyên được lớp homoglyph/ký tự vô hình. Chọn .ttf hoặc dán HTML có nhúng font.');
    } else if (leftover) {
      setStatus(`Đã giải mã, còn ${leftover} ký tự PUA chưa khớp glyph nào.`);
    } else {
      setStatus('Giải mã hoàn tất bằng font nhúng.');
    }
  } catch (error) {
    setStatus(`Lỗi: ${error.message}`);
  }
});

$('copy').addEventListener('click', async () => {
  if (!lastDecoded) return;
  try {
    await navigator.clipboard.writeText(lastDecoded);
    setStatus('Đã copy kết quả.');
  } catch {
    setStatus('Không copy được vào clipboard.');
  }
});

/* ---------- File mode ---------- */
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
    setStatus('Chỉ hỗ trợ PDF và Word (.docx).');
    return;
  }
  $('drop').classList.add('busy');
  setStatus(`Đang xử lý ${file.name}…`);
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
      setStatus('Không trích được văn bản từ file. PDF dạng scan ảnh cần OCR – chưa hỗ trợ.');
      return;
    }
    const template = await loadTemplate();
    let decoded = text;
    for (const font of embeddedFonts) decoded = decodeCipherText(decoded, font, template);
    decoded = await decodeText(decoded);
    lastDecoded = decoded;
    $('file-output').textContent = decoded;
    $('file-summary').textContent =
      `${file.name} · ${embeddedFonts.length} font nhúng · ${decoded.length.toLocaleString('vi')} ký tự`;
    $('file-result').hidden = false;
    const leftover = remainingPrivateUse(decoded);
    setStatus(leftover ? `Đã giải mã, còn ${leftover} ký tự PUA chưa khớp.` : 'Giải mã file hoàn tất.');
  } catch (error) {
    setStatus(`Lỗi: ${error.message}`);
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
