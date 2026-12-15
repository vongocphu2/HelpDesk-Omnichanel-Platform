# HelpDesk+ · Chạy và trình bày Sprint 6 trên Windows

Bản tích hợp gồm Unified Inbox của Sprint 5 và task 6.1–6.2 của Thu Lộc ở commit `9a33f1a`. Mở PowerShell trong worktree `D:\HELPDESK\sprint6-review`. Trên máy này đã có dependency, tài khoản QA, bảy bài Knowledge Base và ba container demo.

## Chạy lại trên máy đã chuẩn bị

1. Mở Docker Desktop. Trong PowerShell thứ nhất, chạy:

   ```powershell
   Set-Location D:\HELPDESK\sprint6-review\backend
   docker start helpdesk-s6-review-pg helpdesk-s6-review-redis helpdesk-s6-mailpit
   npm.cmd run build
   npm.cmd run demo:sprint6 -- D:\HELPDESK\backend\.env
   ```

   Lệnh cuối chỉ lấy khóa Gemini và tên model từ file được chỉ định nếu phiên chạy còn thiếu. Database, Redis và SMTP dùng cấu hình demo ở `backend/.env`. Nếu khóa Gemini đã có sẵn trong môi trường hoặc file demo, chạy `npm.cmd run demo:sprint6`. Chờ thông báo API đã khởi động; BullMQ worker chạy cùng backend.

2. Trong PowerShell thứ hai, chạy:

   ```powershell
   Set-Location D:\HELPDESK\sprint6-review\frontend
   npm.cmd run dev -- --host 127.0.0.1 --port 5176 --strictPort
   ```

3. Mở ba tab: [Customer Portal](http://127.0.0.1:5176/customer-portal), [đăng nhập Inbox](http://127.0.0.1:5176/login) và [hộp thư Mailpit](http://127.0.0.1:58026). Đăng nhập Inbox bằng `agent@example.com`. Lấy mật khẩu QA trên máy bằng lệnh sau từ thư mục backend, trước khi chia sẻ màn hình:

   ```powershell
   node --env-file=.env -p "process.env.AUTH_TEST_PASSWORD"
   ```

4. Kiểm tra [health](http://127.0.0.1:3316/api/v1/health) có `database.status = connected`. Redis kiểm tra bằng `docker exec helpdesk-s6-review-redis redis-cli ping`, kết quả `PONG`. [Swagger](http://127.0.0.1:3316/api/docs) có các API ticket, hội thoại, Smart Reply và Auto-Pilot.

Nếu các URL trên đã mở được, có thể dùng ngay các phiên đang chạy. Khi kết thúc, nhấn Ctrl+C ở hai cửa sổ rồi chạy `docker stop helpdesk-s6-mailpit helpdesk-s6-review-redis helpdesk-s6-review-pg` để giữ dữ liệu cho lần sau.

## Kịch bản demo với giảng viên · khoảng 5 phút

| Thời gian | Thao tác | Lời trình bày và bằng chứng |
|---|---|---|
| 0:00–0:30 | Mở Portal và Inbox ở hai tab. | “Khách gửi yêu cầu ở Portal. Nhân viên theo dõi các kênh tại Unified Inbox. Sprint 5 cho phép nhân viên xem và chỉnh bản nháp. Sprint 6 bổ sung xử lý nền và gửi tự động cho yêu cầu đủ điều kiện.” |
| 0:30–2:00 | Tạo ticket Web, mức thường, email `mentor-faq@example.test`, tiêu đề **Giờ làm việc**, nội dung **Cho tôi hỏi giờ làm việc của bộ phận hỗ trợ từ thứ Hai đến thứ Sáu?** Ghi lại mã ticket. | “Yêu cầu đã được lưu vào PostgreSQL. Hệ thống đưa ticket đã lưu vào BullMQ trên Redis. Worker tìm bài kiến thức liên quan và gọi Gemini.” Đợi một chu kỳ quét khoảng 5 giây, cộng thời gian model trả lời. Trong Inbox, mở đúng mã ticket và xem người gửi **AI Auto-Pilot**. Mở Mailpit, tìm theo mã ticket và đối chiếu nguyên văn nội dung với Timeline. |
| 2:00–3:20 | Tạo ticket thứ hai với email `mentor-urgent@example.test`, tiêu đề **Giao dịch bị trừ tiền hai lần**, nội dung **Tôi bị trừ tiền hai lần, nhờ kiểm tra giao dịch khẩn cấp.** | “Quy tắc từ khóa nhận diện rủi ro thanh toán trước khi gọi model. Ticket được nâng Urgent và chuyển cho nhân viên.” Chỉ ra ưu tiên trong Inbox và trạng thái còn mở. Mailpit không có thư trả lời Auto-Pilot cho mã này. |
| 3:20–4:30 | Chọn ticket khẩn, nhấn **Generate AI Draft Reply**, xem bản nháp, chèn vào ô soạn và sửa một câu. | “Đây là Copilot của Sprint 5. Tạo hoặc chèn nháp chưa phát đi tin nhắn. Nhân viên chịu trách nhiệm duyệt và gửi.” Nếu bấm gửi, đối chiếu tin nhắn mới trên Timeline. Với phản hồi Web do nhân viên gửi, Sprint 5 lưu DB và phát WebSocket. |
| 4:30–5:00 | Mở thư FAQ và ticket khẩn cạnh nhau. | “Cùng một luồng tiếp nhận nhưng kết quả khác nhau. Với FAQ, chúng em chứng minh bằng nội dung phản hồi ở cả DB và hộp thư. Với yêu cầu tài chính, chúng em chứng minh hệ thống giữ lại cho nhân viên.” |

**Khi mentor hỏi về ngưỡng 85%:** đây là điểm tự đánh giá do model trả về cho từng yêu cầu. Nó chưa phải số liệu đo độ chính xác của sản phẩm. Auto-Pilot còn kiểm tra mức ưu tiên hiện tại, nhãn khẩn cấp, cảm xúc, nội dung trả lời và quyền tự giải quyết. Kết quả Gemini có thể khác giữa các lần chạy. Nếu một FAQ được chuyển nhân viên, mở lý do ghi trên ticket.

**Khi mentor hỏi “đã gửi thật chưa?”:** Gemini là dịch vụ thật. Backend mở kết nối SMTP và gửi thư vào Mailpit trên máy demo. Có thể kiểm tra mã ticket, người nhận và nội dung. Cấu hình này không chuyển thư ra Gmail của khách. Nếu SMTP báo thất bại, ticket vẫn ở luồng nhân viên. Tình trạng chuyển phát cuối cùng ở nhà cung cấp email bên ngoài cần kiểm thử riêng.

## Kiểm thử trước buổi bảo vệ

Giữ backend demo đang chạy và mở một PowerShell khác:

```powershell
Set-Location D:\HELPDESK\sprint6-review\backend
npm.cmd test
node node_modules/typescript/bin/tsc --noEmit --incremental false
npm.cmd run test:e2e
npm.cmd run test:sprint6:live
```

Lệnh cuối tạo hai ticket mới và kiểm tra trạng thái API, số tin nhắn AI và nội dung email lấy từ Mailpit. Hai dòng PASS cần thấy là `escalated_to_agent, priority=urgent, mail=0` và `auto_resolved, priority=medium, mail=1`. Có thể mở các mã ticket được in ra nếu mạng chập chờn lúc demo; hãy nói rõ đó là kết quả lần chạy trước.

```powershell
Set-Location D:\HELPDESK\sprint6-review\frontend
npm.cmd run test:auth
npm.cmd run build
```

Bộ hồi quy `npm.cmd run test:sprint5` tự mở backend trên cổng 3055 và cần Gemini cho bước tạo nháp. Chạy với khóa Gemini trong môi trường PowerShell hoặc trong `backend/.env` của worktree demo. Test UI dùng React, DOM mô phỏng và kết nối Socket.IO thật.

## Chuẩn bị một máy Windows mới

Dùng Node.js 24, npm và Docker Desktop ở chế độ Linux containers. Chạy từ thư mục gốc của nhánh tích hợp. Chỉ chạy các lệnh `docker run` lần đầu:

```powershell
docker run -d --name helpdesk-s6-review-pg -e POSTGRES_DB=helpdesk_s6_test -e POSTGRES_PASSWORD=local_s6_test -p 127.0.0.1:55436:5432 postgres:16-alpine
docker run -d --name helpdesk-s6-review-redis -p 127.0.0.1:56386:6379 redis:7-alpine
docker run -d --name helpdesk-s6-mailpit -p 127.0.0.1:51026:1025 -p 127.0.0.1:58026:8025 -e MP_SMTP_AUTH_ACCEPT_ANY=1 -e MP_SMTP_AUTH_ALLOW_INSECURE=1 axllent/mailpit:v1.24.2
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
```

Tạo `frontend/.env.local` chứa `VITE_API_URL=http://localhost:3316/api/v1`. Tạo `backend/.env` theo mẫu sau. Điền khóa Gemini của nhóm và model tài khoản có quyền sử dụng. Sinh giá trị riêng cho JWT và webhook bằng `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Đặt mật khẩu QA dài ít nhất 12 ký tự. Giữ file này trên máy.

```dotenv
PORT=3316
DB_HOST=127.0.0.1
DB_PORT=55436
DB_DATABASE=helpdesk_s6_test
DB_USERNAME=postgres
DB_PASSWORD=local_s6_test
DB_SYNCHRONIZE=false
REDIS_HOST=127.0.0.1
REDIS_PORT=56386
JWT_SECRET=<chuỗi ngẫu nhiên>
TELEGRAM_WEBHOOK_SECRET=<chuỗi ngẫu nhiên khác>
AUTH_TEST_PASSWORD=<mật khẩu QA>
AI_TRIAGE_ENABLED=true
LLM_PROVIDER=gemini
LLM_MODEL=gemini-3.5-flash-lite
GEMINI_API_KEY=<khóa Gemini của nhóm>
EMAIL_SMTP_HOST=127.0.0.1
EMAIL_SMTP_PORT=51026
EMAIL_SMTP_SECURE=false
EMAIL_USER=helpdesk@example.test
EMAIL_PASSWORD=demo-mailpit
EMAIL_FROM=helpdesk@example.test
```

Sau khi PostgreSQL sẵn sàng, khởi tạo dữ liệu demo rồi chạy backend và frontend như ở phần đầu:

```powershell
Set-Location backend
npm.cmd run build
node --env-file=.env scripts/init-sprint6-demo.mjs
node scripts/seed-auth-test.mjs
node --env-file=.env scripts/seed-knowledge-base.mjs
npm.cmd run demo:sprint6
```

Script khởi tạo dành riêng cho database cục bộ `helpdesk_s6_test`. Với database đã được quản lý bằng migration của dự án, dùng trình migration của backend. Không dùng lệnh dọn database để chuẩn bị buổi demo.
