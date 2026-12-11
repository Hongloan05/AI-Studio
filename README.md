# Kanji AI Studio

[![Tải cho Windows (.exe)](https://img.shields.io/badge/%E2%AC%87%20T%E1%BA%A3i%20cho%20Windows-EXE-7048C6?style=for-the-badge)](https://github.com/Hongloan05/AI-Studio/raw/refs/heads/main/downloads/KanjiAIStudio.exe)

**Mở lần đầu trên Windows** — Cài Node.js 22.18 trở lên kèm npm, sau đó chạy `KanjiAIStudio.exe`. Ứng dụng tự giải nén vào `%LOCALAPPDATA%\KanjiAIStudio\windows-app` và cần Internet để cài các thư viện lần đầu. Những lần sau, chỉ cần mở lại `KanjiAIStudio.exe`: launcher sẽ tự kiểm tra bản cập nhật mới nhất từ GitHub (`main`), cập nhật mã nguồn (giữ nguyên API key, cài đặt, dữ liệu và video đã xuất) và tự cập nhật tệp `.exe` khi có thay đổi.

Ứng dụng local trên Windows chuyển prompt tiếng Việt hoặc tiếng Anh thành video trắc nghiệm cách đọc Kanji. Một prompt tạo một video theo mặc định. Ứng dụng giữ thứ tự và từ trùng lặp trong danh sách.

## Cài đặt

1. Cài Node.js 22.18 trở lên và npm. Môi trường phát triển đã dùng Node.js 24.
2. Chạy `setup.bat`, sau đó chạy `start.bat` và mở `http://127.0.0.1:3001`. Từ terminal, dùng `npm ci`, `npm run build` và `npm run start`.
3. Khi phát triển trong IntelliJ, dùng `npm run dev` và mở `http://localhost:5173`. Express dùng cổng 3001, Vite dùng cổng 5173.

Remotion cài kèm các thành phần mã hóa dùng trên Windows. Chrome hoặc Edge đã cài có thể dùng ngay, nếu thiếu thì lần render đầu có thể cần Internet để Remotion tải trình duyệt. FFmpeg/FFprobe độc lập là tùy chọn để kiểm tra MP4 hoặc phân tích media bằng terminal. Noto Sans JP được đóng gói để dùng offline, kèm giấy phép trong `public/fonts/`.

## Tạo video

1. Trong **Settings**, mở Google AI Studio, chọn **Create API key** và chọn dự án Google của bạn. Sao chép key, dán vào ứng dụng rồi bấm **Lưu key**. Bấm **Kiểm tra key** để xác nhận Google cho phép đọc danh mục model. **Test Connection** gửi thêm một yêu cầu Text và một yêu cầu TTS để kiểm tra quyền sử dụng thực tế. Bạn có thể giữ chế độ tự chọn model. [Google AI Studio – API Keys](https://aistudio.google.com/apikey)
2. Trong **AI Studio**, nhập `Tạo video mỗi câu 10s từ 森, 島, 自然, ,暑い, 暑い`. Prompt này tạo một video 50 giây, gồm năm câu.
3. Chọn **Generate Video** để phân tích và đưa vào hàng đợi. Nếu cần xác nhận cách đọc, sửa đáp án và xác nhận trước khi gửi render. Dùng **Analyze Prompt** để chỉnh cấu hình hoặc xem trước bằng Player.
4. Mở **Render Queue** để theo dõi tiến trình, xem và tải MP4, hoặc mở thư mục chứa video. Tệp video nằm trong `output/` hoặc thư mục con đã chọn trong Settings.

Ví dụ chia batch có chủ đích `Tạo 2 video từ 森, 島, 自然, 暑い, mỗi video 2 câu, mỗi câu 10s`.

Khi xuất MP4, ứng dụng tự nhận diện đoạn giữ đáp án và tái sử dụng khung hình trong đoạn đó. Countdown và nét viết vẫn chuyển động ở FPS đã chọn. Nhạc, hiệu ứng và giọng đọc dùng mốc thời gian riêng, kể cả khi hình đang đứng yên. Với nền có thể chuyển động, timeline quá dài hoặc ổ tạm thiếu chỗ cho chuỗi ảnh, ứng dụng dùng trình xuất toàn bộ khung hình của Remotion. Bản chạy bằng `start.bat` dùng composition đã chuẩn bị sẵn khi chạy `npm run build`.

Trong **Kanji Library**, có thể thêm và chỉnh cách đọc đã xác minh. Nhập JSON dạng mảng đối tượng có `kanji`, `reading`, `meaning` và `lesson` tùy chọn. CSV dùng các cột tương ứng. TXT hỗ trợ từ phân tách bằng dấu phẩy hoặc xuống dòng và mục có cách đọc theo dạng TSV. Danh sách từ trần được đối chiếu thư viện local, từ chưa có cần bổ sung cách đọc.

## Lưu trữ và xử lý lỗi

- Gemini API Key được mã hóa bằng Windows DPAPI theo tài khoản Windows đang chạy backend. File khóa là `data/gemini.dpapi`. Đổi tài khoản Windows hoặc chuyển máy thì nhập lại khóa trong Settings.
- Voice WAV nằm trong `data/audio/common` và `data/audio/answers`. **Audio Library** hỗ trợ nghe, tạo lại, tạo theo lô và xóa. Tài nguyên tùy chỉnh được lưu tại `data/assets`.
- Có thể render offline khi prompt được parser local hỗ trợ, từ vựng và nét viết đã có, và WAV phù hợp vẫn còn trong cache. Tắt giọng đọc trong Settings hoặc ghi `tắt giọng đọc` trong prompt để xuất video khi chưa cấu hình TTS. Có thể tải KanjiVG cho ký tự còn thiếu khi có Internet.
- Nếu gặp **Invalid API Key**, tạo hoặc cập nhật khóa. Với **Quota exceeded**, kiểm tra hạn mức dự án Gemini. Với **Model unavailable**, tải lại model khả dụng. Nếu giọng đọc vượt thời lượng, tăng số giây mỗi câu, giảm countdown hoặc giảm số lần đọc đáp án.
- Nếu cổng 3001 hoặc 5173 đang được dùng, dừng tiến trình chạy project cũ rồi khởi động lại. Nếu MP4 gặp lỗi trình duyệt, cập nhật Chrome hoặc Edge rồi thử lại trong Render Queue.

## Kiểm tra

Chạy `npm run typecheck`, `npm run lint`, `npm run test` và `npm run build`. Renderer xác minh video stream, kích thước, FPS, thời lượng và audio stream khi cần bằng công cụ media cục bộ.

Nét viết lấy từ [KanjiVG của Ulrich Apel và cộng tác viên](https://kanjivg.tagaini.net/), phát hành theo giấy phép CC BY-SA 3.0. Giữ thông tin nguồn và điều khoản giấy phép khi phân phối dữ liệu KanjiVG. Tệp giấy phép đi kèm dưới `public/kanjivg/`. Video tham khảo cung cấp bố cục và thứ tự reveal. Composition sử dụng thiết kế, dữ liệu nét và nguồn âm thanh của ứng dụng.
