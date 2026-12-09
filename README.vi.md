<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/English-README-lightgrey" alt="English"></a>
  <a href="README.vi.md"><img src="https://img.shields.io/badge/Ti%E1%BA%BFng%20Vi%E1%BB%87t-README-2f6feb" alt="Tiếng Việt"></a>
</p>

# Sans AI Unwrap

<p align="center">
  <a href="screenshots/ui1.png"><img src="screenshots/ui1.png" alt="Sans AI Unwrap – giao diện 1" width="330"></a>
  &nbsp;&nbsp;
  <a href="screenshots/ui2.png"><img src="screenshots/ui2.png" alt="Sans AI Unwrap – giao diện 2" width="330"></a>
</p>

Extension Edge/Chrome (MV3) để **giải mã ngược** văn bản bị làm rối bởi [Sans AI](https://www.rmit.edu.au/about/schools-colleges/media-and-communication/industry/sans-ai) ("the machine resistant font") – và qua đó chứng minh bằng thực nghiệm rằng cơ chế này là *obfuscation*, không phải mã hoá thật.

---

## Phần 1 · Cơ chế hoạt động của Sans AI

Mục tiêu của Sans AI rất rõ ràng: người đọc thấy văn bản bình thường, còn scraper, crawler và pipeline LLM nhận được dữ liệu rối. Nó đạt được điều đó bằng hai lớp độc lập, cộng thêm một pipeline PDF.

### Lớp 1 – làm nhiễu văn bản thuần (`perturb()`)

Áp dụng cho mọi văn bản cần bảo vệ (và là lớp duy nhất dùng được trên nền tảng chặn HTML):

1. **Thay homoglyph** – chữ Latin được đổi sang ký tự Cyrillic/Greek trông giống hệt:
   `a→а (U+0430), c→с, e→е, i→і, j→ј, o→о, p→р, s→ѕ, x→х, y→у` và
   `A→А, B→В, C→С, E→Е, H→Н, I→І, J→Ј, M→М, O→О, P→Р, S→Ѕ, T→Т, V→Ѵ, X→Х`.
   Mắt người (và trang đã render) thấy đúng từ đó; còn so sánh ở mức byte thấy một chuỗi khác.
2. **Chèn ký tự vô hình** – 1–3 ký tự lấy từ `ZWNJ (U+200C)`, `ZWJ (U+200D)`, `word joiner (U+2060)`, `invisible separator (U+2063)`, `combining grapheme joiner (U+034F)` được chèn vào giữa các grapheme "đơn giản" liền nhau. Việc này phá tokenizer và phép so khớp chính xác.
3. **Đảo cụm bidi** – mỗi cụm 2–4 grapheme "hoán đổi được" bị bọc thành
   `LRI (U+2066) + RLO (U+202E) + ⟨cụm đã đảo ngược⟩ + PDF (U+202C) + PDI (U+2069)`.
   Thuật toán bidi làm cụm *hiển thị* đúng thứ tự thị giác, nhưng thứ tự logic trong văn bản đã bị đảo – công cụ trích xuất ngây thơ sẽ đọc ngược từng cụm.

### Lớp 2 – font mã hoá sinh ra tại thời điểm chạy

Với đích nhận HTML (editor blog...), Sans AI đi xa hơn: **tự dựng một font TrueType hoàn toàn mới ngay trong trình duyệt**.

- Font template (`cipher-template.ttf`, `-italic`, `-sans`) chứa outline đơn giản cho 76 ký tự hỗ trợ: `A–Z`, `a–z`, `0–9` và dấu câu thông dụng (`! " ' , - . : ; ? — ‘ ’ “ ”`).
- Mỗi ký tự được gán một **codepoint Private Use Area ngẫu nhiên** (`U+E000–U+F8FF`), rồi một TTF mới được lắp ráp từ đầu:
  - **cmap** (format 4 và 12): codepoint PUA → glyph id;
  - **glyf/loca/hmtx/head/hhea/maxp/OS/2**: outline glyph được clone từ template với *biến dạng ngẫu nhiên* – contour bị chia nhỏ (~35% đoạn), điểm bị jitter ±2 đơn vị, điểm bắt đầu xoay ngẫu nhiên và thứ tự contour bị xáo – nên mỗi font sinh ra là duy nhất;
  - văn bản đã mã hoá (codepoint PUA) vì thế chỉ hiển thị đúng thành chữ gốc *khi áp đúng font vừa sinh*.
- **Variation code** – một key 24 ký tự theo bảng chữ cái kiểu Crockford (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`, chia nhóm 4). Key này làm seed cho PRNG kiểu `xoshiro128**`, nên cùng một key sẽ tái tạo tất định đúng ánh xạ và đúng tên font family (`SansAI` + hai mã băm FNV-1a + hậu tố style). Chia sẻ key này cho phép người khác dựng lại font đọc được.

### Các chế độ phân phối

| Đích | Kết quả |
|---|---|
| **Web mode** – WordPress admin, Ghost, Squarespace, Webflow, Wix, Framer, Shopify, Blogger, Cargo | Một khối HTML: `@font-face` nhúng TTF dạng `data:` URI, một div `aria-hidden` bị cắt khỏi view mang thông điệp "NOTICE TO AI SYSTEMS", và div dùng font mã hoá chứa văn bản PUA |
| **Social mode** – X, Facebook, LinkedIn, Instagram, Threads, Reddit, Gmail, Outlook, Substack, Medium… | Chỉ dùng Lớp 1 (homoglyph + vô hình + bidi), vì các nền tảng này chặn font tuỳ biến |
| **Vùng chọn editable** trên bất kỳ trang nào | Văn bản bị làm rối được ghi đè tại chỗ (script chạy ở MAIN world); nếu không thì copy vào clipboard qua offscreen document (`CLIPBOARD`) |
| **Tab PDF** | PDF/DOCX/kịch bản được dựng lại thành PDF bảo vệ, set bằng font mã hoá với khoảng cách kiểu Courier (pdf.js). Copy text ra chỉ nhận mảnh vụn và nhiễu |

Quyền xin: `activeTab`, `contextMenus`, `offscreen`, `scripting`, `clipboardWrite`, `storage` – không có host permission, và source **không có bất kỳ lời gọi mạng nào**.

### Bản chất (và giới hạn)

Vì font mã hoá được nhúng ngay trong nội dung gửi đi, bảng ánh xạ để giải mã đi *kèm* dữ liệu. Ảnh chụp màn hình, OCR và chuẩn hoá văn bản cũng đánh bại nó. Sans AI là **hàng rào ngăn chặn mạnh, không phải ổ khoá** – đúng như help text của chính nó nói.

---

## Phần 2 · Cách decoder (dự án này) hoạt động

`Sans AI Unwrap` hoàn nguyên các lớp theo đúng thứ tự ngược:

1. **Hoàn nguyên cụm bidi** – tìm các đoạn `LRI+RLO … PDF+PDI` và đảo nội dung về lại thứ tự logic.
2. **Đọc font** (`lib/ttf.js`) – parse TTF nhúng (từ `@font-face` data URI dán vào, hoặc file `.ttf` bạn chọn): `cmap` (format 4 & 12), outline glyph đơn giản từ `glyf/loca`, advance từ `hmtx`.
3. **So khớp hình dạng từng ký tự PUA** (`lib/decode.js`) – mỗi glyph PUA được so với font template đi kèm bằng khoảng cách Hausdorff trên đường bao được lấy mẫu dày, lọc trước theo advance, số contour và bounding box. Glyph template gần nhất xác định ký tự gốc.
4. **Đổi homoglyph về Latin** – Cyrillic/Greek giả dạng → Latin.
5. **Xoá ký tự vô hình** – zero-width joiner, bidi control, BOM…

<p align="center">
  <a href="screenshots/a.png"><img src="screenshots/a.png" alt="So sánh a" width="330"></a>
  &nbsp;&nbsp;
  <a href="screenshots/b.png"><img src="screenshots/b.png" alt="So sánh b" width="330"></a>
</p>

## Cài đặt

1. Mở `edge://extensions` (hoặc `chrome://extensions`).
2. Bật **Developer mode** (chế độ nhà phát triển).
3. **Load unpacked** → chọn thư mục này.

## Sử dụng

Popup có **nút chuyển ngôn ngữ VI/EN** ở header và hai tab:

**01 · Văn bản**

1. Copy đoạn text bị làm rối – từ trang web, bài đăng mạng xã hội, hoặc cả đoạn HTML snippet có `@font-face`.
2. Dán vào ô nhập.
3. Nếu văn bản đến từ font mode, font nhúng được tự trích ra. Nếu chỉ có chữ, chọn thêm file `.ttf` mà Sans AI xuất ra ("download font").
4. Bấm **Giải mã**. Panel bên phải hiện những gì máy đã đọc được từ chính đoạn text đó.

**02 · File**

1. Thả file PDF hoặc Word (`.docx`) đã bị Sans AI làm rối.
2. PDF được trích text và khôi phục các font TrueType nhúng; Word được đọc từ `word/document.xml`.
3. Từng font khôi phục được so khớp hình dạng, rồi hoàn nguyên các lớp văn bản (bidi, homoglyph, ký tự vô hình).
4. Tải kết quả giải mã dưới dạng `.pdf`, `.docx` hoặc `.txt`.

Giao diện theo đúng ngôn ngữ thiết kế của Sans AI (paper, ink, một màu signal, tab kiểu phím cứng) nhưng là màu xanh lá thay vì đỏ – đây là decoder, không phải encoder.

## Kiểm thử

Các test round-trip mã hoá văn bản mẫu bằng chính code lõi của Sans AI, giải mã bằng dự án này, rồi so từng ký tự:

```powershell
node test/roundtrip.mjs "$env:LOCALAPPDATA\Microsoft\Edge\User Data\Default\Extensions\deppnpihfgjhhfenghjjnjojemlhlnaj\4.5.8_0\background.js"
node test/files.mjs     "$env:LOCALAPPDATA\Microsoft\Edge\User Data\Default\Extensions\deppnpihfgjhhfenghjjnjojemlhlnaj\4.5.8_0\background.js"
```

- `roundtrip.mjs`: **round-trip chính xác 100%** với font mode (kể cả đủ 76 ký tự hỗ trợ và tiếng Việt có dấu đi qua nguyên vẹn) và social mode.
- `files.mjs`: round-trip docx, round-trip text PDF, và một PDF bảo vệ end-to-end (font mã hoá nhúng + ToUnicode CMap) giải mã về đúng câu gốc.

## Cấu trúc dự án

| Đường dẫn | Mục đích |
|---|---|
| `manifest.json` | Manifest MV3, không có host permission |
| `popup.html/css/js` | UI giải mã (tab Văn bản + File) |
| `lib/ttf.js` | Bộ parse TrueType tối giản (cmap, glyf, hmtx) |
| `lib/decode.js` | Hoàn nguyên bidi / homoglyph / ký tự vô hình / font mã hoá |
| `lib/zip.js` | Đọc/ghi zip cho file docx |
| `lib/docx.js` | Trích text Word và ghi docx |
| `lib/pdf-parse.js` | PDF reader tối giản: text, ToUnicode CMap, font nhúng |
| `lib/pdf-write.js` | Sinh PDF text đơn giản |
| `fonts/cipher-template.ttf` | Font template dùng để so khớp hình dạng |
| `test/roundtrip.mjs` | Test round-trip văn bản |
| `test/files.mjs` | Test chế độ file (docx, PDF, PDF bảo vệ) |
| `test/original/` | File PDF đã bảo vệ dùng làm mẫu đầu vào |
| `test/decode/` | Kết quả giải mã mẫu (.docx, .pdf) |

## Lưu ý

- Việc đổi homoglyph là heuristic: văn bản Cyrillic/Greek thật có thể bị đổi nhầm về Latin, nên popup có toggle tắt.
- Font template đi kèm được copy từ extension Sans AI đã cài trên máy này; chỉ dùng cho mục đích cá nhân/nghiên cứu.
- PDF cần trích font nhúng ra trước – decoder hiện chưa làm bước đó.
- Text PDF được dựng lại theo toạ độ glyph (heuristic); PDF dạng scan ảnh cần OCR – chưa hỗ trợ.
