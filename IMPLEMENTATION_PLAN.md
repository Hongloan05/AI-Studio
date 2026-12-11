# Kanji AI Studio

Nền hiện tại là Vite + React + TypeScript trên Windows, Node.js 24.22.1 và npm 11.19.1. Giữ nguyên cấu hình IntelliJ. Thư mục reference có HTML từ vựng và video mẫu.

| Phase | Deliverable | Trạng thái |
| --- | --- | --- |
| 1 | Dependencies, dashboard sáu trang, Vite proxy, Express loopback, health | Health đạt qua cổng 3001 và 5173. |
| 2 | Settings, model discovery, Test Connection, lưu khóa mã hóa | DPAPI đã kiểm tra lưu, đọc và xóa trong tài khoản Windows. Chờ xác minh kết nối Gemini với khóa thật. |
| 3 | Trích xuất HTML, CRUD/import, phân tích prompt, quiz, Zod | 315 mục từ. Parser, thứ tự, từ trùng, import và tính duy nhất của đáp án đã kiểm thử. |
| 4 | KanjiVG, Gemini TTS, WAV, cache | 237 SVG gốc kèm giấy phép. Kiểm thử tạo WAV và dùng lại cache offline với phản hồi Gemini giả lập. |
| 5 | Composition, Player, countdown, reveal và timeline theo frame | Đã đo đồng bộ bằng khung hình và WAV thử. Bản 50 giây có timeline 1.500 frame. |
| 6 | Hàng đợi, xuất MP4, batch, hủy/thử lại, kiểm tra output | FFprobe xác nhận video 50 giây và hai video batch 20 giây. Đã kiểm tra hủy/thử lại và phục hồi queue. |
| 7 | Kiểm thử, README, setup và start trên Windows | TypeScript, lint, build và 14/14 test đạt. Production phục vụ dashboard, tài nguyên, template, API và mở lại hàng đợi trên loopback. |

Nguồn triển khai gồm `reference/Kanji_Master_5-18_Net_Viet.html`, bố cục của `reference/tesst.mp4`, thư viện KanjiVG và tài liệu chính thức của Google Gemini. Các package Remotion dùng chung phiên bản 4.0.549.

## Đầu ra kiểm thử

| File | Kết quả FFprobe |
| --- | --- |
| `output/Acceptance_50s_001.mp4` | H.264, 1080 × 1920, 30 FPS, 1.500 frame, 50,000 giây |
| `output/Acceptance_Batch_001.mp4` | H.264, 1080 × 1920, 30 FPS, 600 frame, 20,000 giây |
| `output/Acceptance_Batch_002.mp4` | H.264, 1080 × 1920, 30 FPS, 600 frame, 20,000 giây |
| `output/Acceptance_AudioTiming_Synthetic.mp4` | H.264 và AAC, 1080 × 1920, 30 FPS, 90 video frame |

Ba video acceptance tắt giọng đọc. Một video thử riêng với WAV tổng hợp có H.264 và AAC. Frame reveal và audio đáp án cùng bắt đầu tại 1,40 giây. Nghe thử giọng Nhật và xác minh quota/model trên tài khoản thực cần Gemini API Key.
