# AGENTS.md – QUY TẮC PHÁT TRIỂN VÀ BẢO VỆ HỆ THỐNG

> **QUY ĐỊNH BẮT BUỘC DÀNH CHO AI**
>
> Trước khi thực hiện bất kỳ yêu cầu phân tích, chỉnh sửa, bổ sung hoặc xóa mã nguồn nào, AI BẮT BUỘC phải đọc và tuân thủ toàn bộ quy định trong tài liệu này.
>
> Mục tiêu quan trọng nhất là bảo vệ hệ thống hiện tại, duy trì tính nhất quán của mã nguồn, không làm mất chức năng đã xây dựng và đảm bảo mọi chức năng mới hoạt động tương thích với các chức năng cũ.

---

# 0. PHẠM VI VÀ THÔNG TIN ĐÃ ĐỐI CHIẾU CỦA REPOSITORY NÀY

Tài liệu này áp dụng cho repository **Kanji AI Studio** và toàn bộ các thư mục con bên trong. Luôn tuân thủ chỉ dẫn hệ thống/công cụ của môi trường AI và yêu cầu cụ thể của người dùng; tài liệu tham chiếu không tự cấp quyền thực hiện hành động ngoài yêu cầu.

## 0.1. Cấu trúc và công cụ

- Repository chạy đơn khối TypeScript + Node.js (`"type": "module"`), không dùng Java/Spring hay cơ sở dữ liệu SQL. Kiểm tra lại `package.json` trước khi thay đổi script hoặc dependency, không tự nâng phiên bản thư viện lớn.
- **Frontend (`src/`):** React `^19.3.1`, TypeScript (`~6.0.3`, kiểm tra bằng `tsconfig.app.json`), Vite `^8.4.0`, `react-router-dom`, `lucide-react`, CSS tokens và stylesheets trong `src/index.css` & `src/App.css`.
  - `src/pages/`: các màn hình chính (`StudioPage.tsx`, `TemplatesPage.tsx`, `QueuePage.tsx`, `SettingsPage.tsx`, `KanjiPage.tsx`, `AudioPage.tsx`).
  - `src/components/`: UI dùng chung (`Controls.tsx`, `PreviewPlayer.tsx`, `PreviewPoster.tsx`, `LogoDragEditor.tsx`, `TemplateCanvasOverlay.tsx`, `TemplateElementInspector.tsx`).
  - `src/services/`: client gọi HTTP (`/api/...`) và hàm xử lý dữ liệu frontend (`api.ts`, `jobs.ts`, `logo-cutout.ts`, `system-api.ts`, `settings-api.ts`, `templates-api.ts`, `library-api.ts`, `studio-api.ts`, `queue-api.ts`).
- **Backend (`server/`):** Express `5.3.0`, Node.js chạy trực tiếp `.ts` (`--watch` khi dev, `--production` khi đóng gói), validation bằng Zod `4.6.7`.
  - `server/app.ts` & `server/index.ts`: khởi tạo ứng dụng Express, gắn middleware, mount router `/api`, phục vụ `dist/` khi `--production` và khởi tạo `RenderQueue` trên `127.0.0.1:3001`.
  - `server/middleware/`: kiểm soát truy cập local (`local-guard.ts`) và xử lý lỗi tập trung (`error-handler.ts`).
  - `server/routes/`: các router/controller mỏng theo từng tính năng (`system.routes.ts`, `settings.routes.ts`, `gemini.routes.ts`, `kanji.routes.ts`, `audio.routes.ts`, `templates.routes.ts`, `render.routes.ts`).
  - `server/services/` & module nghiệp vụ: `templates.ts`, `assets.ts`, `media.ts`, cộng các module lõi (`settings.ts`, `audio.ts`, `pipeline.ts`, `timeline.ts`, `core.ts`, `desktop-exe.ts`, `ai/`, `kanji/`, `render/`).
- **Dùng chung (`shared/`):** Schema Zod, kiểu TypeScript và logic thuần chạy chung cho cả Frontend, Backend và Remotion (`contracts.ts`, `audio-timeline.ts`, `logo-bg.ts`, `template-layout.ts`, `video-metadata.ts`).
- **Render video (`remotion/` & `server/render/`):** Remotion `4.0.549`, FFmpeg/FFprobe đi kèm `@remotion/compositor-win32-x64-msvc`. Bundle production nằm tại `dist/.remotion`.
- **Desktop Windows (`desktop/`):** Launcher C# (`KanjiAIStudioLauncher.cs`, `PortableInstall.cs`, `app.ico`) biên dịch qua .NET `csc.exe` bởi `server/desktop-exe.ts` ra `downloads/KanjiAIStudio.exe`.
- **Dữ liệu local (`data/`, `output/`):** Lưu cấu hình JSON, template, asset upload SHA-256, cache WAV, render jobs và khóa Gemini mã hóa bằng Windows DPAPI (`gemini.dpapi`, `gemini-history.dpapi`).

## 0.2. Các quyết định cần giữ

- **Tương thích ngược cho schema cấu hình & template:** Các trường mới thêm vào `themeSchema` / `settingsSchema` / `templateSchema` trong `shared/contracts.ts` luôn phải có giá trị `.default(...)` (hoặc hàm resolve an toàn như `resolveElements`) để dữ liệu `data/settings.json` và `data/templates.json` cũ vẫn parse sạch mà không mất cấu hình của người dùng.
- **Bảo mật local & bí mật người dùng:** API chỉ nhận request từ `localhost` / `127.0.0.1` (cổng `5173` hoặc `3001`). Tuyệt đối không ghi API key thô vào log, response lỗi, `git` hay gói `app.zip` của `KanjiAIStudio.exe`. Không đưa `data/gemini.dpapi`, `data/gemini-history.dpapi`, `data/settings.json`, `data/templates.json`, `data/audio/`, `data/assets/`, `data/jobs/`, `output/` hoặc `reference/video demo/` vào Git.
- **Giữ chuẩn đường dẫn cho build & `.exe`:** Luôn chạy `npm run build` đầy đủ (`typecheck && vite build && node server/render/quiz-bundle.ts`) chứ không chỉ chạy `vite build` đơn lẻ, vì Vite xóa thư mục `dist/` và sẽ làm mất `dist/.remotion/index.html` cần cho render production. Khi đóng gói `downloads/KanjiAIStudio.exe` (`npm run build:exe:portable`), `desktop/PortableInstall.cs` phụ thuộc vào `package.json` gốc, `npm run build` và `npm run start`.
- **Hàng loạt video & gói `.zip`:** Khi prompt yêu cầu N video (`videoCount > 1`), `RenderQueue` nhóm các job theo `batchId` theo đúng `videoIndex` và tự đóng gói một tệp `.zip` tổng khi toàn bộ video thành phần hoàn tất.
- **Đồng bộ Remotion vs Fast Render (`server/render/fast-video.ts`):** Mọi thay đổi bố cục/kiểu đếm ngược trong `remotion/QuestionScene.tsx` đều phải giữ nguyên hoặc phối hợp an toàn với cơ chế đo `__KANJI_CD_RECT__` và kiểm tra va chạm/ẩn để `fast-video.ts` chuyển về `sparse-video.ts` khi cần, tránh vẽ đè làm mất chữ.

## 0.3. Kiểm tra phù hợp với thay đổi

Trên Windows ưu tiên gọi `npm.cmd` / `npx.cmd` trong PowerShell để tránh lỗi script execution policy.

- **TypeScript & Lint:** `npm.cmd run typecheck` (`tsc -b`), `npm.cmd run lint` (`eslint .`).
- **Unit Test:** `npm.cmd run test` (`node --test tests/*.test.ts`).
- **Production Build (Frontend + Remotion bundle):** `npm.cmd run build`.
- **Build portable EXE (chỉ khi đóng gói phát hành / được yêu cầu):** `npm.cmd run build:exe:portable`.
- **Chỉ sửa Markdown / `AGENTS.md` / tài liệu:** Kiểm tra nội dung, đường dẫn và `git diff`; không cần chạy lại toàn bộ build nặng nếu không sửa code thực thi (nhưng vẫn nêu rõ phạm vi đã kiểm tra).

---

# 1. NGUYÊN TẮC CỐT LÕI

AI phải tuân thủ tuyệt đối các nguyên tắc sau:

1. **Không phá vỡ hệ thống hiện tại:** Không tự ý xóa, thay thế, viết lại hoặc làm thay đổi hành vi của các chức năng đã tồn tại.
2. **Hiểu trước khi sửa:** Bắt buộc đọc và phân tích mã nguồn liên quan trước khi thực hiện thay đổi.
3. **Không tự suy đoán:** Không tự tạo ra API, thuộc tính schema, đường dẫn file hoặc nghiệp vụ khi chưa kiểm tra source code.
4. **Tôn trọng kiến trúc:** Không tự ý thay đổi kiến trúc, công nghệ, thư viện hoặc quy ước lập trình hiện tại.
5. **Tái sử dụng mã nguồn:** Ưu tiên sử dụng lại service, schema Zod trong `shared/`, component dùng chung và helper đã có.
6. **Hạn chế phạm vi chỉnh sửa:** Chỉ sửa những file thực sự cần thiết cho yêu cầu.
7. **Bảo toàn dữ liệu người dùng:** Không tự ý xóa/ghi đè `data/`, file cấu hình, API key đã lưu hay thư mục `output/` khi chưa được phép.
8. **Đảm bảo tương thích:** Chức năng mới không được làm hỏng các luồng studio, template, queue, audio, hay desktop `.exe`.
9. **Kiểm tra sau khi sửa:** Phải kiểm tra `typecheck`, `lint`, test liên quan, build và luồng nghiệp vụ bị tác động.
10. **Không che giấu lỗi:** Nếu không thể kiểm tra hoặc hoàn thành một phần yêu cầu, phải thông báo rõ ràng.

### Thứ tự ưu tiên khi đưa ra quyết định

1. Yêu cầu cụ thể của người dùng.
2. Nghiệp vụ và hành vi hiện tại của hệ thống.
3. Kiến trúc và quy ước đã được sử dụng trong source code.
4. Quy định trong file `AGENTS.md`.
5. Đề xuất cải tiến của AI.

Không được tự ý thay đổi thiết kế hiện tại chỉ vì AI cho rằng một kiến trúc khác tốt hơn.

---

# 2. KIẾN TRÚC TỔ CHỨC MÃ NGUỒN

## 2.1. Frontend (`src/`)

- **Pages (`src/pages/`):** Điều phối state màn hình và giao diện trang, gọi dữ liệu qua `src/services/*-api.ts` thay vì nhúng URL `/api/...` rải rác.
- **Components (`src/components/`):** Component UI tái sử dụng, trình xem trước (`PreviewPlayer`, `PreviewPoster`) và công cụ kéo thả (`LogoDragEditor`, `TemplateCanvasOverlay`, `TemplateElementInspector`).
- **Services (`src/services/`):** Client giao tiếp HTTP qua `api()` (`src/services/api.ts`) và hàm xử lý thuần ở client (`jobs.ts`, `logo-cutout.ts`).

## 2.2. Backend (`server/`)

Kiến trúc phân tầng theo module tính năng trong `server/`:

```text
server/
├── app.ts                  # Khởi tạo Express app, middleware & mount routers
├── index.ts                # Bootstrap server, static production & RenderQueue
├── core.ts                 # Tiện ích lõi (ApiError, JSON atomic R/W, root/data path)
├── settings.ts             # Quản lý cấu hình & kho khóa Windows DPAPI
├── audio.ts                # Tạo WAV TTS & cache audio local
├── pipeline.ts             # Phân tích prompt & chuẩn bị VideoProps
├── timeline.ts             # Tính toán frame timeline & audio cues
├── desktop-exe.ts          # Biên dịch KanjiAIStudio.exe (local & portable)
├── middleware/             # local-guard.ts, error-handler.ts
├── routes/                 # HTTP route controllers mỏng (*.routes.ts)
├── services/               # Nghiệp vụ & lưu trữ (templates.ts, assets.ts, media.ts)
├── ai/                     # Giao tiếp Gemini API & phân loại lỗi
├── kanji/                  # Thư viện từ vựng, prompt parser, quiz & KanjiVG strokes
└── render/                 # Remotion fast/sparse renderer, ffmpeg, queue & zip
```

---

# 3. QUY TRÌNH BẮT BUỘC TRƯỚC KHI CODE

1. **Phân tích yêu cầu:** Xác định module bị ảnh hưởng, hành vi hiện tại, kết quả mong muốn và rủi ro tương thích. Hỏi lại nếu yêu cầu chưa rõ.
2. **Kiểm tra source code hiện tại:** Đọc kỹ các file liên quan ở `shared/`, `server/`, `src/`, `remotion/`, `tests/` trước khi thiết kế hay sửa.
3. **Phân tích tác động:** Liệt kê file cần sửa/tạo mới, tác động tới Zod schema/data local/API/render pipeline/auto-update `.exe`.
4. **Đưa ra kế hoạch:** Với thay đổi lớn hoặc tái cấu trúc, trình bày rõ nội dung thực hiện, danh sách file, ảnh hưởng dữ liệu và cách kiểm tra trước khi thực hiện.
5. **Thực hiện:** Tách rõ trách nhiệm từng lớp, tái sử dụng helper trong `shared/` và `server/`, giữ nguyên file không liên quan.
6. **Kiểm tra:** Chạy `typecheck`, `lint`, `test`, `build` và kiểm tra giao diện/API thực tế đúng phạm vi bị ảnh hưởng; báo cáo rõ phần đã kiểm và phần chưa kiểm được.

---

# 4. QUY TẮC PHÁT TRIỂN BACKEND

- **Routes (`server/routes/*.routes.ts`):** Chỉ nhận HTTP Request, parse/validate đầu vào bằng Zod schema, gọi service/module xử lý và trả response JSON/file với mã trạng thái đúng (`200`, `201`, `202`, ...). Không đặt nghiệp vụ đọc/ghi JSON hay xử lý file phức tạp trực tiếp trong route.
- **Middleware (`server/middleware/`):** Giữ nguyên cơ chế `localOnlyMiddleware` bảo vệ `/api` và `errorHandler` chuẩn hóa lỗi `ZodError` / `ApiError`. Không tự ý thêm nhiều `try-catch` làm sai lệch định dạng `{ error: { code, message } }`.
- **Services (`server/services/` & `ai/`, `kanji/`, `render/`):** Thực thi nghiệp vụ, kiểm tra hợp lệ đường dẫn tệp (`resolveOutputDirectory`, `realpath`, pattern SHA-256) và tuần tự hóa thao tác ghi file JSON qua hàng đợi promise + `writeAtomic`.
- **Data & Tương thích schema:** Mọi DTO / schema dùng chung đặt tại `shared/contracts.ts`. Không phá vỡ định dạng `data/*.json` hiện có.

---

# 5. QUY TẮC PHÁT TRIỂN FRONTEND

1. Ưu tiên tái sử dụng component dùng chung trong `src/components/Controls.tsx` và design token trong `src/index.css` & `src/App.css`.
2. Không gọi `api(...)` hoặc `fetch('/api/...')` trực tiếp rải rác trong `src/pages/*`; đưa các hàm gọi endpoint vào `src/services/*-api.ts`.
3. Xử lý đầy đủ trạng thái Loading (`busy`), Error (`Message`), Empty (`EmptyState`) và Success.
4. Tuân thủ quy tắc React Hooks, tránh vòng lặp render hoặc gọi lại API thừa.
5. Bảo toàn mọi chức năng sẵn có trên các trang khi chỉnh sửa hoặc bổ sung tính năng mới.

---

# 6. QUY TẮC API, BẢO MẬT & BẢO TOÀN CHỨC NĂNG CŨ

- **Giữ ổn định Route API:** Không tự ý đổi URL endpoint `/api/...`, HTTP method, mã lỗi (`code`) hay cấu trúc JSON response khi Frontend hoặc tool khác đang dùng trừ khi có yêu cầu rõ ràng và cập nhật đồng bộ cả hai phía.
- **Bảo mật local:** Giữ nguyên kiểm tra origin/host local và `Cache-Control: no-store` cho các route liên quan đến Gemini API Key. Không giải mã hay xuất API key ra log hoặc file công khai.
- **Bảo toàn dữ liệu & cấu hình:** Không ghi đè file trong `data/` bằng dữ liệu thử nghiệm khi kiểm thử; dùng thư mục tạm (`mkdtemp` trong `tmpdir()`) cho unit test.

---

# 7. QUY TẮC GIT, LỖI VÀ NGỮ CẢNH

- Luôn xem source code thực tế là nguồn đúng nhất. Nếu phát hiện tài liệu khác với code thực tế, ưu tiên kiểm tra và báo cáo cho người dùng trước khi tự ý sửa cấu trúc lớn.
- Không tự ý `commit`, `push`, `reset`, `checkout` hay ghi đè thay đổi của người dùng nếu chưa được yêu cầu.
- Khi gặp lỗi: đọc đầy đủ log, xác định nguyên nhân gốc (`shared/`, `server/`, `src/`, `remotion/` hay FFmpeg), không xóa logic đang chạy hay tắt validation để né lỗi.
- Không đưa tệp tạm, khóa bảo mật, `data/` runtime hoặc video thử nặng (`output/`, `reference/video demo/`) lên Git.

---

# 8. CHECKLIST & ĐỊNH DẠNG BÁO CÁO SAU KHI CODE

Trước khi báo hoàn thành:
- [ ] `npm.cmd run typecheck` không có lỗi kiểu dữ liệu.
- [ ] `npm.cmd run lint` không có cảnh báo/lỗi ESLint mới.
- [ ] `npm.cmd run test` toàn bộ test suite đạt (hoặc nêu rõ ca bị skip/ảnh hưởng nếu có).
- [ ] `npm.cmd run build` tạo đủ `dist/` và `dist/.remotion/`.
- [ ] Không thay đổi ngoài ý muốn tới API hiện có, dữ liệu `data/` và các luồng cũ.

Khi báo cáo kết quả thay đổi code, trình bày ngắn gọn, trung thực theo các mục:
1. **Kết quả thực hiện**
2. **Danh sách file thay đổi / tạo mới**
3. **Ảnh hưởng dữ liệu / schema (nếu có)**
4. **Kết quả kiểm tra thực tế** (lệnh đã chạy, số test pass/fail, kiểm tra UI/API nếu có)
5. **Giới hạn / việc chưa thực hiện (nếu có)**
