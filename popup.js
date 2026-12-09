import {
  decodeCipherText,
  foldHomoglyphs,
  remainingPrivateUse,
  stripInvisible,
  undoBidiChunks,
} from './lib/decode.js';

const $ = (id) => document.getElementById(id);
const status = (text) => {
  $('status').textContent = text;
};

let fontBytes = null;

$('fontFile').addEventListener('change', async () => {
  const file = $('fontFile').files?.[0];
  if (!file) return;
  fontBytes = new Uint8Array(await file.arrayBuffer());
  $('fontName').textContent = file.name;
  status(`Đã nạp font: ${file.name}`);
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

async function loadTemplate() {
  const response = await fetch(chrome.runtime.getURL('fonts/cipher-template.ttf'));
  return new Uint8Array(await response.arrayBuffer());
}

$('decode').addEventListener('click', async () => {
  const raw = $('input').value;
  if (!raw.trim()) {
    status('Dán văn bản cần giải mã trước.');
    return;
  }
  let text = raw;
  const embedded = extractEmbeddedFont(raw);
  const font = fontBytes ?? embedded;
  try {
    if ($('undoBidi').checked) text = undoBidiChunks(text);
    if (font) text = decodeCipherText(text, font, await loadTemplate());
    if ($('foldHomoglyphs').checked) text = foldHomoglyphs(text);
    if ($('stripInvisible').checked) text = stripInvisible(text);
    $('output').value = text;
    const leftover = remainingPrivateUse(text);
    if (!font) {
      status('Không có font: chỉ hoàn nguyên được lớp homoglyph/ký tự vô hình. Chọn file .ttf hoặc dán HTML có nhúng font.');
    } else if (leftover) {
      status(`Đã giải mã, nhưng còn ${leftover} ký tự PUA chưa khớp glyph nào.`);
    } else {
      status('Giải mã hoàn tất bằng font nhúng.');
    }
  } catch (error) {
    status(`Lỗi: ${error.message}`);
  }
});

$('copy').addEventListener('click', async () => {
  const output = $('output').value;
  if (!output) return;
  try {
    await navigator.clipboard.writeText(output);
    status('Đã copy kết quả.');
  } catch {
    $('output').select();
    document.execCommand('copy');
    status('Đã copy kết quả.');
  }
});
