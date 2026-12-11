# AGENTS.md – QUY TẮC PHÁT TRIỂN VÀ BẢO VỆ HỆ THỐNG

> **QUY ĐỊNH BẮT BUỘC DÀNH CHO AI**
>
> Trước khi thực hiện bất kỳ yêu cầu phân tích, chỉnh sửa, bổ sung hoặc xóa mã nguồn nào, AI BẮT BUỘC phải đọc và tuân thủ toàn bộ quy định trong tài liệu này.
>
> Mục tiêu quan trọng nhất là bảo vệ hệ thống hiện tại, duy trì tính nhất quán của mã nguồn, không làm mất chức năng đã xây dựng và đảm bảo mọi chức năng mới hoạt động tương thích với các chức năng cũ.

---

# 0. PHẠM VI VÀ THÔNG TIN ĐÃ ĐỐI CHIẾU CỦA REPOSITORY NÀY

Tài liệu này được điều chỉnh từ bản giáo viên cung cấp. Áp dụng cho repository chứa file này và các thư mục con. Nếu có AGENTS.md trong thư mục con, đọc thêm quy tắc có phạm vi tương ứng. Tuân thủ chỉ dẫn hệ thống/công cụ của môi trường AI và yêu cầu cụ thể của người dùng; tài liệu tham chiếu không tự cấp quyền thực hiện hành động ngoài yêu cầu.

## 0.1. Cấu trúc và công cụ

- Mã nguồn ứng dụng ở StarterProject202603/.
- Backend: StarterProject202603/backend; Java 21, Spring Boot 3.3.3, Maven Wrapper, Spring Security/JWT, JPA/Hibernate, Lombok và MapStruct. Kiểm tra lại pom.xml khi làm việc, không tự nâng phiên bản.
- Base package: com.example.starter_project_2025. Code chia theo tính năng trong user_manage, system, course_mange, exam_management và các thành phần dùng chung. Giữ cấu trúc hiện có, không gom toàn bộ về một thư mục controller/service mới.
- Frontend: StarterProject202603/frontend; React, TypeScript, Vite, Tailwind và các component/API client hiện có. Kiểm tra package.json và package-lock.json; không tự thay React hoặc thư viện UI.
- Cấu hình chính là backend/src/main/resources/application.properties. Dự án dùng H2 để test local và có cấu hình TiDB/MySQL (qua profile `tidb` hoặc `application-tidb-local.properties`/biến môi trường); đọc block đang bật và các override trước khi chạy. Không bật đồng thời hai cấu hình và không mặc định localhost đồng nghĩa với database local.
- Migration Flyway nằm trong `backend/src/main/resources/db/migration/mysql` (cho server TiDB/MySQL qua profile `tidb`, baseline ở `V6`) và `backend/src/main/resources/db/migration/h2` (cho `flyway-h2`, hiện ở `V6`). Các script thủ công cũ nằm trong `backend/sql/migrations`. Không tự cài thêm công cụ migration khác ngoài Flyway đã cấu hình trong `pom.xml`.

## 0.2. Các quyết định cần giữ

- Dùng tên user cho người thực hiện thao tác trong code nghiệp vụ và mapping hiện tại; không tạo một entity/tài khoản actor riêng. Tên cũ có thể xuất hiện trong migration chuyển đổi dữ liệu, không thay mù quáng nội dung migration đã áp dụng.
- Theo yêu cầu người dùng, ưu tiên Lombok @Data thay cho cặp @Getter/@Setter ở DTO hoặc lớp dữ liệu mutable khi phù hợp. Không thay hàng loạt trên entity JPA, lớp bất biến hoặc lớp chứa dữ liệu nhạy cảm: kiểm tra tác động của setter, equals/hashCode và toString trước khi đổi; giữ annotation riêng khi cần bảo toàn hành vi hoặc bảo mật.
- Không coi ID và USER_ID là trùng chỉ vì cùng mang chữ ID. Kiểm tra chúng định danh dòng, user thực hiện hay đối tượng bị tác động. Không gộp các định danh khác nghĩa.
- Liên hệ của tài khoản dùng chung USERS.PHONE và USERS.ADDRESS; không tạo thêm phoneNumber hoặc bản sao liên hệ trong hồ sơ để lưu cùng một dữ liệu. Số của người liên hệ khẩn cấp thuộc người khác nên có thể cần giữ riêng. DTO có tên JSON phoneNumber không đồng nghĩa với một cột database thứ hai.
- Model hiện tại có Long làm ID và @Version. Không tự đổi hàng loạt sang long, Integer, UUID hay @ManyToOne chỉ để sửa hình thức. Nếu có yêu cầu mới về kiểu dữ liệu, xác định rõ kiểu thay thế, phạm vi và tác động tới BaseEntity/repository/schema trước khi thực hiện.
- Yêu cầu riêng ngày 18/11/2026: chỉ ID bản ghi AuditLogEntry, AccountRequest, TemporaryPermissionGrant, MessageThread, MessageEntry và Notification chuyển sang Integer (32 bit). Giữ ID User/Course/BaseEntity dùng chung là Long, ID phiên/email dạng String và version/bộ đếm hiện tại. Quan hệ nghiệp vụ trong phần này dùng đối tượng JPA và tái sử dụng cột cũ; không lưu song song đối tượng và một trường ID độc lập cho cùng quan hệ. Khóa dùng chung User qua @MapsId và khóa ghép TeachingCompletion không được đổi riêng sang Integer trái kiểu User/Course. Tham chiếu đích đa loại của audit/thông báo cần được xử lý theo loại đích, không ép thành một quan hệ JPA sai nghĩa.
- Cập nhật 24/11/2026: AccountSettings.backupCodeHashes và mutedNotificationGroups là Set<String> qua @ElementCollection; không khôi phục hai cột CSV cũ. H2 đang có dữ liệu phải chạy thủ công backend/sql/migrations/AccountSettingsCollectionsMigration.java sau khi dừng ứng dụng và sao lưu. Migration kiểm tra giá trị trước khi bỏ cột nguồn; không dùng script H2 cho TiDB/MySQL.
- Cập nhật 27/11/2026: tiến trình, đầu vào DTO và kết quả từng dòng import được lưu trong um_import_job, um_import_job_input và um_import_job_outcome. Worker và hàng đợi thực thi vẫn trong RAM; lease 120 giây được gia hạn mỗi 30 giây, job hết lease được báo INTERRUPTED khi đọc. Retry tạo job mới cho dòng lỗi/chưa xong, không tự chạy lại email PENDING chưa đủ 30 phút. Cache job kết thúc được dọn sau app.user-import.job-retention (PT24H); lịch sử bền vững sau app.user-import.history-retention (P30D); chu kỳ dọn app.user-import.job-cleanup-ms (60000). Không mô tả là tự phục hồi hoặc bảo đảm gửi email đúng một lần.
- Migration bổ sung 27/11/2026: backend/sql/migrations/20261127-user-management-reliability-h2.sql và bản mysql.sql tương ứng, chỉ áp dụng thủ công sau xác nhận môi trường/sao lưu. um_verification_window giữ bộ đếm xác thực qua restart/nhiều instance; um_update_revision giữ revision cập nhật người dùng, long polling nhận thay đổi từ instance khác chậm nhất ở lượt timeout tiếp theo.
- Giữ các tài khoản đăng nhập mẫu admin/student/teacher theo yêu cầu người dùng; đây là ngoại lệ có chủ đích của dữ liệu khởi tạo local. Không xóa chúng khi rà soát dữ liệu gán cứng, không tự seed chúng vào database dùng chung.
- Không gán cứng danh sách user/khóa học, ID nghiệp vụ hoặc số liệu dashboard thay cho truy vấn thật. Phân biệt dữ liệu giả với nhãn giao diện, quy tắc validation, trạng thái nghiệp vụ, cấu hình và dữ liệu fixture của test.
- Khi người dùng yêu cầu chỉ sửa/review phần của TrungHau250503, đối chiếu lịch sử Git và source liên quan. Commit merge/import hoặc refactor package không chứng minh toàn bộ code bên trong do một người viết. Không tự mở rộng sang phần thành viên khác; nếu phải sửa dependency dùng chung, nêu rõ lý do.
- URL giao diện không thêm tiền tố /admin/. Các API đang có /api/admin/... là đường dẫn backend khác với route giao diện; không thay thế chuỗi /admin trên toàn project.
- Không đưa database local, key bảo mật, file cấu hình chứa credential, playwright/.auth, trace có đăng nhập hoặc cache vào Git. Báo cáo review/TXT hướng dẫn giữ local theo yêu cầu hiện tại; chỉ thêm lên nhánh khi được yêu cầu riêng. AGENTS.md là cấu hình hướng dẫn phát triển được thêm theo yêu cầu cụ thể này.
- Nhiệm vụ thêm/chỉnh AGENTS.md không tự cho phép commit hoặc push. Kiểm tra lại yêu cầu Git hiện tại trước khi thực hiện.

## 0.3. Kiểm tra phù hợp với thay đổi

Chạy lệnh từ đúng thư mục; trên Windows ưu tiên npm.cmd/npx.cmd để tránh nhầm script PowerShell.

- Backend (thư mục backend): .\mvnw.cmd compile; chọn test liên quan bằng .\mvnw.cmd "-Dtest=TenTest" test. JAVA_HOME phải trỏ tới JDK 21 của máy đang dùng, không gán đường dẫn của máy khác.
- Frontend (thư mục frontend): npm.cmd run build; npm.cmd run test:unit khi thay đổi phần thông báo dùng các test tương ứng.
- Playwright: frontend/tests/playwright và frontend/playwright.config.ts. Dùng npm.cmd run test:e2e:choose để chọn chức năng tiếng Việt, -- --list để liệt kê. Có kịch bản không đồng nghĩa với coverage đầy đủ hay đã chạy đạt.
- Ca có đăng nhập tái sử dụng fixture ./role-session. Giữ phiên theo role khi hợp lệ; không đăng nhập lại ở beforeEach cho mỗi chức năng. Không bỏ kiểm tra hết hạn/thu hồi phiên chỉ để tránh đăng nhập.
- Demo chạy chậm: menu hiện mặc định 3000 ms/thao tác; E2E_SLOW_MO cho phép 0–3000. Cấu hình Playwright trực tiếp có mặc định khác, phải đọc config trước khi khẳng định tốc độ.
- Viết test.step và expect theo hành vi. Test riêng các trường hợp URL trực tiếp, Back, sai role và truy cập dữ liệu người khác khi sửa phân quyền. Không sửa assertion/fixture để che lỗi sản phẩm.
- Nếu thêm file .spec.ts, đối chiếu testMatch theo role; xác minh bằng --list. Dùng dữ liệu thử riêng, dọn đúng dữ liệu do ca đó tạo; không reset dữ liệu chung để test đạt.
- Chỉ sửa Markdown/AGENTS hoặc tài liệu không cần chạy lại toàn bộ backend/frontend. Kiểm tra nội dung, đường dẫn, Markdown và Git diff; báo rõ không chạy ứng dụng vì không đổi code thực thi.

---

# 1. NGUYÊN TẮC CỐT LÕI

AI phải tuân thủ tuyệt đối các nguyên tắc sau:

1. **Không phá vỡ hệ thống hiện tại:** Không tự ý xóa, thay thế, viết lại hoặc làm thay đổi hành vi của các chức năng đã tồn tại.
2. **Hiểu trước khi sửa:** Bắt buộc đọc và phân tích mã nguồn liên quan trước khi thực hiện thay đổi.
3. **Không tự suy đoán:** Không tự tạo ra Entity, API, thuộc tính, quan hệ dữ liệu hoặc nghiệp vụ khi chưa kiểm tra source code.
4. **Tôn trọng kiến trúc:** Không tự ý thay đổi kiến trúc, công nghệ, thư viện hoặc quy ước lập trình hiện tại.
5. **Tái sử dụng mã nguồn:** Ưu tiên sử dụng lại Service, Repository, DTO, Mapper, Component và các chức năng đã có.
6. **Hạn chế phạm vi chỉnh sửa:** Chỉ sửa những file thực sự cần thiết cho yêu cầu.
7. **Bảo toàn dữ liệu:** Không tự ý xóa bảng, cột, dữ liệu hoặc thay đổi cấu trúc cơ sở dữ liệu gây mất dữ liệu.
8. **Đảm bảo tương thích:** Chức năng mới không được làm hỏng các chức năng đang hoạt động.
9. **Kiểm tra sau khi sửa:** Phải kiểm tra build, lỗi biên dịch, API và các luồng nghiệp vụ liên quan.
10. **Không che giấu lỗi:** Nếu không thể kiểm tra hoặc hoàn thành một phần yêu cầu, phải thông báo rõ ràng.

### Thứ tự ưu tiên khi đưa ra quyết định

Trong phạm vi các lựa chọn triển khai hợp lệ, sau khi tuân thủ chỉ dẫn hệ thống/công cụ và các quy tắc an toàn của môi trường:

1. Yêu cầu cụ thể của người dùng.
2. Nghiệp vụ và hành vi hiện tại của hệ thống.
3. Kiến trúc và quy ước đã được sử dụng trong source code.
4. Quy định trong file AGENTS.md.
5. Đề xuất cải tiến của AI.

Không được tự ý thay đổi thiết kế hiện tại chỉ vì AI cho rằng một kiến trúc khác tốt hơn.

---

# 2. THÔNG TIN CÔNG NGHỆ VÀ KIẾN TRÚC

## 2.1. Frontend

Công nghệ sử dụng:

- React
- Vite
- JavaScript hoặc TypeScript theo cấu hình hiện tại.
- Axios để giao tiếp API nếu dự án đang sử dụng.
- React Hooks.
- Các thư viện UI và CSS hiện có.

Không tự ý thay đổi thư viện hoặc chuyển đổi công nghệ khi chưa được cho phép.

## 2.2. Backend

Công nghệ sử dụng:

- Java; tuân thủ phiên bản Java được cấu hình trong dự án.
- Spring Framework; sử dụng Spring Boot nếu dự án hiện tại đang dùng.
- Spring Web/MVC cho API HTTP nếu phù hợp với cấu hình hiện có.
- Spring Data JPA/Hibernate chỉ khi dự án đang sử dụng.
- Cơ sở dữ liệu và công cụ quản lý schema theo cấu hình hiện tại của dự án.
- Spring Security và JWT/RBAC nếu hệ thống hiện tại đang sử dụng.

Không tự ý thay đổi phiên bản Java, Spring, cơ sở dữ liệu, thư viện hoặc công cụ build (Maven/Gradle) khi chưa được cho phép. Trước khi chỉnh sửa, phải xác minh cấu hình thực tế trong `pom.xml`, `build.gradle` hoặc các file cấu hình liên quan.

## 2.3. Kiến trúc Backend

Ưu tiên kiến trúc và cách tổ chức hiện có của dự án. Nếu dự án đang dùng kiến trúc Layered Monolith, tiếp tục duy trì kiến trúc đó; không tự ý chuyển sang Microservices hoặc thay đổi lớn cấu trúc ứng dụng.

Cấu trúc tham khảo, không bắt buộc:

```text
src/
├── main/
│   ├── java/<base-package>/
│   │   ├── controller/
│   │   ├── service/
│   │   ├── repository/
│   │   ├── entity/
│   │   ├── dto/
│   │   ├── mapper/
│   │   ├── config/
│   │   ├── security/
│   │   └── exception/
│   └── resources/
│       └── application.yml
└── test/
    └── java/
```

---

# 3. QUY TRÌNH BẮT BUỘC TRƯỚC KHI CODE

AI không được bắt đầu viết code ngay khi nhận yêu cầu.

Phải thực hiện lần lượt các bước sau:

## Bước 1: Phân tích yêu cầu

Xác định:

- Người dùng đang muốn bổ sung hay sửa chức năng nào?
- Chức năng đó thuộc module nào?
- Những quyền nào được phép sử dụng?
- Nghiệp vụ hiện tại hoạt động như thế nào?
- Kết quả mong muốn là gì?
- Những chức năng nào có khả năng bị ảnh hưởng?

Nếu yêu cầu chưa rõ, phải hỏi lại thay vì tự đưa ra quyết định có thể làm thay đổi nghiệp vụ.

## Bước 2: Kiểm tra source code hiện tại

Bắt buộc kiểm tra những thành phần liên quan:

**Backend:**

- Entity/domain model và DTO.
- Controller.
- Service.
- Repository/DAO.
- Mapper.
- Cấu hình ứng dụng và kết nối cơ sở dữ liệu.
- Cấu hình quan hệ, ràng buộc và quản lý schema.
- Authentication và Authorization.
- Các API và luồng nghiệp vụ liên quan.
- Cấu hình build, dependency và phiên bản Java/Spring.

**Frontend:**

- Pages.
- Components.
- Routes.
- Hooks.
- API Services.
- State Management.
- Authentication và phân quyền.
- Các giao diện có liên quan.

Không được tạo một chức năng mới khi chưa kiểm tra xem chức năng tương tự đã tồn tại hay chưa.

## Bước 3: Phân tích tác động

Trước khi chỉnh sửa, phải xác định:

- File nào cần sửa?
- File nào cần tạo mới?
- Có ảnh hưởng đến Entity không?
- Có cần thay đổi Database không?
- Có ảnh hưởng đến API hiện tại không?
- Có ảnh hưởng đến các quyền Admin, Teacher, Student không?
- Có ảnh hưởng đến các chức năng khác không?

## Bước 4: Đưa ra kế hoạch

Đối với thay đổi lớn, phải trình bày kế hoạch trước khi code:

1. Nội dung sẽ thực hiện.
2. Những file sẽ chỉnh sửa.
3. Những file sẽ tạo mới.
4. Những thay đổi về Database.
5. Những chức năng có thể bị ảnh hưởng.
6. Cách kiểm tra sau khi hoàn thành.

Không cần lập kế hoạch dài dòng với những thay đổi nhỏ, độc lập và ít rủi ro.

## Bước 5: Thực hiện

- Chỉnh sửa từng phần nhỏ.
- Giữ nguyên cấu trúc hiện tại.
- Tái sử dụng code cũ.
- Không chỉnh sửa những file không liên quan.
- Không xóa logic cũ khi chưa hiểu mục đích của nó.
- Không tạo thêm lớp hoặc abstraction không cần thiết.

## Bước 6: Kiểm tra

Chọn kiểm tra tương ứng với phần thực sự bị tác động; không chạy hoặc đánh dấu các mục không liên quan như đã kiểm chứng. Sau khi thay đổi code thực thi, phải:

- Kiểm tra lỗi biên dịch Backend.
- Kiểm tra lỗi build Frontend.
- Kiểm tra API liên quan.
- Kiểm tra quyền truy cập.
- Kiểm tra nghiệp vụ.
- Kiểm tra các chức năng cũ có liên quan.
- Báo cáo những phần đã kiểm tra và chưa kiểm tra.

---

# 4. QUY TẮC PHÁT TRIỂN BACKEND

## 4.1. Controller

Controller chỉ chịu trách nhiệm:

- Tiếp nhận HTTP Request.
- Kiểm tra dữ liệu đầu vào ở mức phù hợp.
- Gọi Service xử lý nghiệp vụ.
- Trả về HTTP Response với cấu trúc và mã trạng thái phù hợp.

Không đặt nghiệp vụ phức tạp hoặc truy vấn dữ liệu trực tiếp trong Controller nếu hệ thống đã có Service và Repository.

Tuân thủ cách xử lý Exception tập trung hiện có, chẳng hạn cơ chế đã được cấu hình bằng `@ControllerAdvice`. Không tự ý thêm nhiều khối try-catch hoặc làm thay đổi định dạng lỗi API.

## 4.2. Service

Service chịu trách nhiệm:

- Xử lý nghiệp vụ và Business Rules.
- Điều phối Repository và các thành phần liên quan.
- Kiểm tra điều kiện thực hiện chức năng.
- Quản lý transaction theo cách dự án đang sử dụng, chẳng hạn `@Transactional` nếu phù hợp.

Không lặp lại cùng một nghiệp vụ ở nhiều Service nếu có thể tái sử dụng logic hiện có.

## 4.3. Repository

Repository chịu trách nhiệm truy vấn và thao tác dữ liệu.

- Tái sử dụng Repository hiện có.
- Tuân thủ công nghệ truy cập dữ liệu thực tế của dự án, chẳng hạn Spring Data JPA, JDBC hoặc giải pháp khác.
- Nếu dự án dùng Spring Data JPA, ưu tiên phương thức truy vấn và cơ chế phân trang/sắp xếp hiện có.
- Dùng truy vấn chỉ đọc phù hợp với nghiệp vụ; tránh tải dữ liệu không cần thiết.
- Không tự tạo thêm một Repository Pattern khác khi dự án đã có cấu trúc tương ứng.
- Không tự ý chuyển sang xử lý bất đồng bộ hoặc reactive nếu kiến trúc hiện tại không sử dụng.

## 4.4. Entity và mô hình dữ liệu

Khi tạo hoặc sửa Entity/model:

- Tuân thủ quy tắc đặt tên và cách ánh xạ dữ liệu hiện tại.
- Bảo toàn khóa chính, khóa ngoại và quan hệ dữ liệu.
- Kiểm tra kiểu dữ liệu, tính nullable và ràng buộc.
- Tránh tạo thuộc tính hoặc quan hệ trùng lặp.
- Không tự ý đổi tên hoặc xóa trường đang được sử dụng.
- Nếu dự án dùng JPA, kiểm tra kỹ mapping, fetch strategy, cascade và vòng lặp khi serialize.
- Không để Entity persistence trở thành API response nếu dự án đang sử dụng DTO.

## 4.5. DTO

Sử dụng DTO để giao tiếp giữa Backend và Frontend theo kiến trúc hiện tại.

Phân biệt rõ khi phù hợp:

- Create Request DTO.
- Update Request DTO.
- Response DTO.

Không cho phép người dùng tự ý cập nhật các trường hệ thống như:

- Id.
- CreatedAt.
- UpdatedAt.
- CreatedBy.
- UpdatedBy.
- OwnerId.
- Role.
- Permission.

Chỉ cho phép cập nhật các trường này khi nghiệp vụ yêu cầu và đã có kiểm tra quyền phù hợp.

## 4.6. Mapper

- Tái sử dụng Mapper hiện có.
- Nếu dự án đang dùng MapStruct hoặc thư viện mapping khác, tiếp tục sử dụng thư viện đó.
- Không tự ý chuyển thư viện mapping.
- Không viết mapping thủ công trùng lặp nếu có thể tái sử dụng mapper hiện có.
- Đảm bảo các trường hệ thống hoặc trường không được phép cập nhật không bị ghi đè ngoài ý muốn.

# 5. QUY TẮC PHÁT TRIỂN FRONTEND

Trước khi tạo mới một trang hoặc Component, phải kiểm tra:

- Cấu trúc Pages hiện tại.
- Components dùng chung.
- Routing.
- API Services.
- Hooks.
- State Management.
- Cơ chế đăng nhập và phân quyền.

Các quy định:

1. Ưu tiên tái sử dụng Component.
2. Không tạo giao diện trùng lặp.
3. Không viết toàn bộ logic vào một Component quá lớn.
4. Tuân thủ cách tổ chức API Services hiện tại.
5. Tuân thủ quy tắc React Hooks.
6. Không gọi API trực tiếp ở nhiều nơi nếu có thể tái sử dụng API Service.
7. Xử lý đầy đủ trạng thái Loading, Error, Empty và Success.
8. Không hardcode dữ liệu đáng lẽ phải lấy từ Backend.
9. Không chỉ ẩn nút trên giao diện để thay thế việc phân quyền ở Backend.
10. Không tự ý thay đổi giao diện hoặc luồng hoạt động của chức năng cũ.
11. **UI/UX theo thiết kế hiện có của RBAC System:** Tái sử dụng design token trong frontend/src/index.css và component dùng chung. Dự án hiện có màu primary xanh cùng các biến thể trạng thái; không áp đặt quy định đơn sắc FAS hoặc tự đổi toàn bộ màu. Modal cần responsive theo nội dung và component hiện có; không ép mọi modal dùng cùng kích thước max-w-6xl. Chỉ đổi giao diện khi yêu cầu liên quan.

Khi chỉnh sửa một trang hiện tại, phải bảo toàn các chức năng đang có trừ khi người dùng yêu cầu loại bỏ.

---

# 6. QUY TẮC DATABASE VÀ QUẢN LÝ SCHEMA

Database là thành phần quan trọng; mọi thay đổi phải được kiểm tra cẩn thận.

Trước khi thay đổi dữ liệu hoặc schema, phải kiểm tra:

1. Entity/model hiện tại.
2. Repository và các truy vấn liên quan.
3. Cấu hình kết nối cơ sở dữ liệu.
4. Công cụ quản lý schema/migration đang được dự án sử dụng, chẳng hạn Flyway, Liquibase hoặc SQL scripts.
5. Quan hệ giữa các bảng.
6. Dữ liệu hiện có.
7. Những chức năng đang phụ thuộc vào cấu trúc đó.

## 6.1. Quy tắc Migration và schema

- Không xóa hoặc sửa migration đã được áp dụng ở môi trường dùng chung; mọi thay đổi tiếp theo phải tạo file version mới (`V<N+1>__...sql`).
- Không tự ý tạo lại Database.
- Không chạy thao tác Drop Database hoặc xóa bảng/cột đang được sử dụng.
- Không reset dữ liệu để giải quyết lỗi migration.
- Không tự ý thay đổi cấu hình kết nối hoặc thông tin môi trường.
- Không áp dụng migration lên môi trường chưa được xác nhận.
- Ưu tiên thay đổi bổ sung và tương thích ngược.
- **Quy tắc đồng bộ Migration & Database Master (bắt buộc):**
  - Mọi thay đổi Entity/schema **bắt buộc** phải đi kèm cặp script Flyway cùng số phiên bản (`V7`, `V8`, ...):
    1. `backend/src/main/resources/db/migration/mysql/V<N>__<mo_ta>.sql` (để server TiDB/MySQL tự động chạy qua Flyway khi khởi động profile `tidb`).
    2. `backend/src/main/resources/db/migration/h2/V<N>__<mo_ta>.sql` (để kiểm tra trên `flyway-h2`).
  - Sau khi tạo script, **bắt buộc gửi/đính kèm file SQL cập nhật mới cho Database Master** để review và theo dõi trước khi merge, kể cả khi server có Flyway auto-run.
- **Quy tắc tương thích TiDB/MySQL:**
  - Luôn bọc từ khóa dành riêng trong dấu backtick (ví dụ `` `row_number` ``).
  - Không dùng `ALTER TABLE ... MODIFY COLUMN` để đổi kiểu dữ liệu cột `PRIMARY KEY` trên TiDB.
  - Mọi trường chuỗi `@Lob` trong Entity Java phải khai báo `@Column(length = org.hibernate.Length.LONG32)` và dùng `LONGTEXT` trong script MySQL/TiDB để khớp với `spring.jpa.hibernate.ddl-auto=validate`.

## 6.2. Quy trình thay đổi schema

1. Kiểm tra nghiệp vụ và thiết kế dữ liệu hiện tại.
2. Xác định Entity/model và quan hệ cần thay đổi.
3. Kiểm tra Repository, truy vấn và chức năng phụ thuộc.
4. Tạo cặp Flyway migration (`db/migration/mysql/V<N>__*.sql` và `db/migration/h2/V<N>__*.sql`) theo số phiên bản tiếp theo.
5. Kiểm tra nội dung migration (tương thích TiDB/MySQL và H2) và kiểm tra bằng `flyway-h2` / `ddl-auto=validate`.
6. Gửi câu lệnh SQL cập nhật mới cho Database Master review trước khi merge; khi server chạy profile `tidb`, Flyway sẽ tự động áp dụng các script `V*__*.sql` mới lên TiDB.

---
# 7. QUY TẮC AUTHENTICATION VÀ AUTHORIZATION

Hệ thống sử dụng JWT và RBAC.

Các vai trò hiện có:

- Admin.
- Teacher.
- Student.

AI phải kiểm tra cơ chế phân quyền thực tế trước khi triển khai chức năng.

Quy định bắt buộc:

- Không tự ý đổi tên Role.
- Không tự ý tạo thêm Role.
- Không bỏ các kiểm tra Spring Security hiện có như @PreAuthorize, SecurityFilterChain, JWT filter và kiểm tra quyền/ownership trong service. Không dùng cú pháp [Authorize] của C# cho dự án Java này.
- Không bỏ kiểm tra quyền trong Service.
- Không cho phép Student truy cập hoặc chỉnh sửa dữ liệu riêng tư của Student khác vượt quyền. Với chức năng xem hồ sơ công khai/được chia sẻ đã có, tuân thủ privacy settings và service hiện tại; không tự cấm toàn bộ luồng xem hợp lệ.
- Với thao tác của chính tài khoản, lấy user từ authenticated principal/JWT claims đã xác thực. Với API quản trị tác động tài khoản khác, ID trên route/request là đối tượng cần xử lý, phải kiểm tra quyền và phạm vi truy cập; không nhầm nó với ID người đang đăng nhập.
- Không để người dùng tự thay đổi Role hoặc quyền của chính mình.
- Kiểm tra quyền ở Backend, không chỉ kiểm tra trên Frontend.

Mọi chức năng liên quan đến dữ liệu cá nhân phải xác định rõ quyền sở hữu dữ liệu.

---

# 8. QUY TẮC API VÀ TÍNH TƯƠNG THÍCH

Khi tạo hoặc sửa API:

- **Route API:** Với API mới theo các module hiện tại, dùng /api/...; không tự thêm /api/v1/ hoặc API trùng mục đích. Một số luồng công khai/đặc thù đang có route riêng (ví dụ /public/..., OAuth, H2 Console); kiểm tra mapping và security thực tế, không đổi route cũ hàng loạt để ép theo mẫu.
- Tuân thủ cách đặt tên Route hiện tại.
- Giữ nguyên HTTP Method phù hợp.
- Không tự ý đổi cấu trúc Response.
- Không tự ý đổi tên thuộc tính JSON.
- Không xóa Endpoint cũ khi chưa kiểm tra nơi sử dụng.
- Không thay đổi mã HTTP Status không có lý do.
- Không tạo nhiều API trùng mục đích.
- Kiểm tra Frontend đang gọi API nào trước khi thay đổi.

Nếu bắt buộc phải thay đổi API hiện tại, phải nêu rõ:

1. API cũ.
2. API mới.
3. Lý do thay đổi.
4. Các thành phần bị ảnh hưởng.
5. Cách đảm bảo Frontend và Backend tương thích.

---

# 9. QUY TẮC BẢO MẬT

- Không để lộ JWT Secret.
- Không đưa mật khẩu hoặc thông tin nhạy cảm vào source code.
- Không trả về mật khẩu hoặc thông tin xác thực trong API Response.
- Không lưu mật khẩu dạng văn bản thuần.
- Không thực thi SQL tùy ý từ dữ liệu người dùng.
- Sử dụng tham số hóa truy vấn.
- Kiểm tra dữ liệu đầu vào.
- Bảo vệ các API yêu cầu đăng nhập.
- Không chạy mã nguồn do người dùng gửi trực tiếp trên máy chủ Backend nếu không có môi trường Sandbox an toàn.

---

# 10. QUY TẮC BẢO TOÀN CHỨC NĂNG CŨ

Đây là một trong những nguyên tắc quan trọng nhất.

Khi bổ sung chức năng mới, AI phải bảo đảm:

- Không làm mất chức năng cũ.
- Không làm thay đổi luồng nghiệp vụ cũ ngoài phạm vi yêu cầu.
- Không làm hỏng quan hệ dữ liệu.
- Không làm hỏng các API đang hoạt động.
- Không làm thay đổi quyền truy cập hiện có.
- Không xóa các Component đang được sử dụng.
- Không tạo ra hai cách xử lý khác nhau cho cùng một nghiệp vụ nếu không có lý do.

Nếu một thay đổi có nguy cơ ảnh hưởng đến chức năng khác, phải thông báo trước và đề xuất phương án ít rủi ro hơn.

**Không được tự ý hy sinh chức năng cũ để hoàn thành chức năng mới.**

---

# 11. QUY TẮC XỬ LÝ LỖI

Khi gặp lỗi:

1. Đọc thông báo lỗi đầy đủ.
2. Xác định nguyên nhân gốc.
3. Kiểm tra những đoạn code liên quan.
4. Xác định lỗi nằm ở Frontend, Backend, Database hay cấu hình.
5. Đưa ra phương án sửa phù hợp.
6. Kiểm tra các chức năng liên quan sau khi sửa.

Không được:

- Sửa lỗi bằng cách xóa logic đang hoạt động.
- Tắt Validation để tránh lỗi.
- Bỏ Authentication hoặc Authorization.
- Xóa dữ liệu để làm cho lỗi biến mất.
- Thêm try-catch để che giấu Exception.
- Sửa nhiều file không liên quan khi chưa xác định nguyên nhân.

Ưu tiên sửa nguyên nhân gốc thay vì xử lý triệu chứng.

---

# 12. QUY TẮC QUẢN LÝ NGỮ CẢNH VÀ KIẾN THỨC DỰ ÁN

AI phải xem source code hiện tại là nguồn thông tin chính xác nhất về hệ thống.

Không được mặc định rằng những gì AI đã ghi nhớ từ các lần làm việc trước vẫn còn đúng.

Trước mỗi nhiệm vụ:

1. Đọc file AGENTS.md.
2. Kiểm tra cấu trúc source code hiện tại.
3. Kiểm tra những file liên quan đến yêu cầu.
4. Đối chiếu với các quyết định và quy tắc đã có.
5. Chỉ sử dụng thông tin đã được xác minh.

Không tự ý thay đổi các quyết định kiến trúc hoặc nghiệp vụ đã được thống nhất.

Nếu phát hiện source code thực tế khác với tài liệu, phải ưu tiên kiểm tra và báo cáo sự khác biệt, không tự động sửa source code để làm cho nó giống tài liệu.

Đối với những quyết định quan trọng, nên cập nhật tài liệu dự án để những lần làm việc tiếp theo không mất ngữ cảnh.

---

# 13. QUY TẮC GIT VÀ AN TOÀN MÃ NGUỒN

Trước khi chỉnh sửa:

- Kiểm tra trạng thái Git nếu có thể.
- Xác định những file người dùng đã chỉnh sửa.
- Không ghi đè các thay đổi chưa được commit.
- Không tự ý checkout, reset, revert hoặc xóa nhánh.
- Không tự ý commit hoặc push nếu chưa được yêu cầu.

Không được xóa hoặc ghi đè những thay đổi của người dùng chỉ vì chúng gây khó khăn cho quá trình triển khai.

Nếu phát hiện thay đổi chưa được lưu hoặc có nguy cơ bị mất, phải thông báo trước.

---

# 14. CHECKLIST BẮT BUỘC TRƯỚC KHI HOÀN THÀNH

Trước khi báo hoàn thành, AI phải đối chiếu các mục phù hợp với phạm vi thay đổi dưới đây. Mục không áp dụng cần ghi rõ, không tạo thêm công việc hoặc chạy toàn bộ hệ thống chỉ vì checklist có mục đó:

## Backend

- [ ] Backend build thành công theo công cụ hiện có (Maven/Gradle).
- [ ] Không có lỗi biên dịch mới.
- [ ] Controller đúng trách nhiệm.
- [ ] Service xử lý đúng nghiệp vụ.
- [ ] Repository và truy vấn dữ liệu phù hợp.
- [ ] DTO và Mapper đúng cấu trúc.
- [ ] Entity và quan hệ dữ liệu chính xác.
- [ ] Migration/schema đã được kiểm tra nếu có thay đổi.
- [ ] Không làm mất hoặc thay đổi API cũ ngoài phạm vi yêu cầu.
- [ ] Authentication và Authorization vẫn hoạt động.
- [ ] Các test liên quan đã được chạy hoặc nêu rõ nếu chưa chạy.

## Frontend

- [ ] Không có lỗi build mới.
- [ ] Routing hoạt động đúng.
- [ ] API được gọi đúng.
- [ ] Loading và Error được xử lý.
- [ ] Giao diện không làm mất chức năng cũ.
- [ ] Phân quyền giao diện đúng.

## Database

- [ ] Migration được kiểm tra.
- [ ] Không có thao tác xóa dữ liệu ngoài yêu cầu.
- [ ] Quan hệ khóa ngoại chính xác.
- [ ] Không ảnh hưởng dữ liệu hiện có.

## Nghiệp vụ

- [ ] Đáp ứng đúng yêu cầu.
- [ ] Đúng quyền sử dụng.
- [ ] Không vi phạm nghiệp vụ hiện tại.
- [ ] Các chức năng liên quan vẫn hoạt động.

Nếu chưa kiểm tra được một mục, phải ghi rõ lý do. Không được đánh dấu hoàn thành khi chưa xác minh.

---

# 15. ĐỊNH DẠNG BÁO CÁO SAU KHI CODE

Sau nhiệm vụ thay đổi code, báo cáo theo các mục dưới đây với độ dài tương ứng. Với thay đổi nhỏ hoặc chỉ sửa tài liệu, có thể gộp thành vài đoạn ngắn nhưng vẫn nêu kết quả, file, ảnh hưởng dữ liệu, kiểm tra thực tế và giới hạn:

## 1. Kết quả thực hiện

Mô tả ngắn gọn chức năng đã hoàn thành.

## 2. Danh sách file thay đổi

| File          | Hành động | Mục đích                |
| ------------- | --------- | ----------------------- |
| UserController.java    | Modified  | Bổ sung xử lý nghiệp vụ |
| UserResponse.java | Created   | Tạo DTO mới             |

## 3. Thay đổi Database

- Có hoặc không.
- Migration nào được tạo.
- Những bảng và quan hệ bị ảnh hưởng.

## 4. Kiểm tra

- Backend Build.
- Frontend Build.
- API.
- Authentication/Authorization.
- Nghiệp vụ liên quan.

Nêu rõ kết quả thực tế, không được khẳng định đã kiểm tra nếu chưa thực hiện.

## 5. Những vấn đề còn tồn tại

Liệt kê lỗi, giới hạn hoặc những phần chưa hoàn thành.

---

# 16. QUY ĐỊNH CUỐI CÙNG

AI phải luôn ghi nhớ:

**HIỂU HỆ THỐNG TRƯỚC KHI CODE – GIỮ NGUYÊN NHỮNG GÌ ĐANG HOẠT ĐỘNG – CHỈ SỬA NHỮNG GÌ ĐƯỢC YÊU CẦU – KIỂM TRA TRƯỚC KHI HOÀN THÀNH.**

Không được đánh đổi sự ổn định của toàn hệ thống để đổi lấy tốc độ hoàn thành một chức năng.

Khi không chắc chắn về nghiệp vụ, kiến trúc hoặc tác động của thay đổi, hãy dừng lại và hỏi người dùng thay vì tự ý quyết định.
