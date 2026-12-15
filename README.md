# HelpDesk+ — Omnichannel Customer Support Platform with AI

> **Đồ án Tốt nghiệp Capstone Project (C1SE.92) — Đại học Duy Tân (DTU)**  
> **Giảng viên hướng dẫn:** ThS. Võ Văn Thuận  
> **Hệ thống Quản lý Hỗ trợ Khách hàng Đa kênh Tích hợp Trí tuệ Nhân tạo**

---

## 📌 1. Giới Thiệu Dự Án

**HelpDesk+** là nền tảng quản lý yêu cầu hỗ trợ khách hàng đa kênh (Omnichannel Helpdesk) thu nhỏ, hiện đại và tập trung. Hệ thống tiếp nhận khiếu nại và thắc mắc từ nhiều nguồn kênh khác nhau (**Web Form, Email IMAP/SMTP, Telegram Bot Webhook**), chuẩn hóa dữ liệu thành các Ticket duy nhất và điều phối đến các nhân viên hỗ trợ (Agent) thông qua giao diện hội thoại tập trung (**Unified Inbox**) với khả năng cập nhật thời gian thực (Realtime WebSocket).

Điểm khác biệt cốt lõi của **HelpDesk+** là việc tích hợp sâu **2 tính năng Trí tuệ nhân tạo (AI Engine)** vào quy trình vận hành dịch vụ khách hàng:

1. **Phân tích Cảm xúc, Mức độ Cấp bách & Trả lời Tự động bằng Vector RAG (AI Triage + RAG 768d)**:
   * AI tự động quét nội dung tin nhắn đến từ mọi kênh, nhận diện cảm xúc (*Tức giận / Bực bội / Trung tính / Hài lòng*) và tín hiệu cấp bách để tự động nâng độ ưu tiên (`Urgent`), gắn nhãn cảnh báo đỏ và đẩy lên đầu hàng đợi.
   * **Vector RAG chống ảo giác 2 lớp**: Vector hóa kho tri thức (nhập tay, tải PDF, quét URL công khai có chống SSRF) bằng `gemini-embedding-001` (768 chiều chuẩn hóa L2, đối chiếu Cosine Similarity trên PostgreSQL 16 + FORCE RLS); định tuyến ý định trước RAG và chỉ tự trả lời khi đạt ngưỡng tương đồng kèm trích dẫn nguồn `used_chunk_ids`, ngược lại chuyển nhân viên kèm câu trấn an.
2. **Gợi ý Câu trả lời Chuẩn mực (AI Auto-Draft Smart Reply)**:
   * Khi nhân viên CSKH mở giao diện Unified Inbox, AI quét yêu cầu của khách hàng, lịch sử hội thoại gộp kênh và kho tri thức của riêng doanh nghiệp để sinh câu trả lời mẫu chuẩn mực.
   * Nhân viên chỉ cần xem nhanh, điều chỉnh nhẹ và bấm nút **"1-Click Áp dụng & Gửi"** (hỗ trợ gửi kèm hình ảnh 2 chiều trên Web Widget, Email và Telegram).
3. **Kiến trúc B2B Multi-Tenant SaaS & Gói dịch vụ (Free → Plus → Pro)**:
   * Cách ly dữ liệu từng cửa hàng ngay tầng CSDL bằng PostgreSQL `FORCE ROW LEVEL SECURITY` (`helpdesk_app` không có `BYPASSRLS`), mã hóa `AES-256-GCM` khóa kênh, hỗ trợ 3 gói dịch vụ (`Free`, `Plus`, `Pro`) với quy trình yêu cầu nâng cấp & Chủ nền tảng duyệt kích hoạt 1 chạm.

---

## 👥 2. Thành Viên Nhóm Thực Hiện (C1SE.92)

| STT | Họ và tên | MSSV | Vai trò chính trong đồ án | Email liên hệ |
| :---: | :--- | :---: | :--- | :--- |
| 1 | **Võ Ngọc Phú** | 29211162610 | **Scrum Master, Lead Dev (Backend & AI)** | `vongocphu136@gmail.com` |
| 2 | **Võ Thị Thu Lộc** | 29209224248 | **Developer (Backend, Channels & Queue)** | `votthuloc@dtu.edu.vn` |
| 3 | **Võ Hồng Phúc** | 29219021591 | **Developer (Frontend Lead & UI/UX)** | `vohongphucnt05@gmail.com` |
| 4 | **Trương Đình Thảo Đoan** | 29204138095 | **QA / Tester Chuyên trách (Test Plan, Automation & Report)** | `thaodoan29082005@gmail.com` |

---

## 🛠️ 3. Ngăn Xếp Công Nghệ (Tech Stack)

* **Backend**: Node.js, [NestJS](https://nestjs.com/) (TypeScript), TypeORM.
* **Database & Cache**: [PostgreSQL 16](https://www.postgresql.org/), [Redis 7](https://redis.io/).
* **Message Queue & Async Processing**: [BullMQ](https://docs.bullmq.io/) (xử lý hàng đợi bất đồng bộ tránh nghẽn API tiếp nhận và AI inference).
* **Realtime Communication**: [Socket.IO](https://socket.io/) (WebSocket Gateway cho Unified Inbox và Live Ticket Status).
* **Channel Adapters**:
  * **Web Form**: RESTful API Ingestion.
  * **Email**: IMAP (nhận thư tự động định kỳ) & SMTP ([Nodemailer](https://nodemailer.com/) gửi phản hồi).
  * **Telegram**: Telegram Bot API qua cơ chế Webhook.
* **AI Copilot Engine**: LLM API ([Google Gemini API](https://ai.google.dev/) / [OpenAI API](https://openai.com/)) với kỹ thuật Prompt Engineering có cấu trúc.
* **Frontend**: [React.js](https://react.dev/), [Vite](https://vitejs.dev/), [Tailwind CSS](https://tailwindcss.com/), Axios, Zustand.
* **Local DevOps**: Docker, Docker Compose (chạy PostgreSQL và Redis trên môi trường phát triển local).

---

## 🏛️ 4. Kiến Trúc Hệ Thống 4 Tầng

```
+-------------------------------------------------------------------------+
|                        1. CHANNEL INGESTION LAYER                       |
|   [Web Customer Portal]  |  [Email: IMAP / SMTP]  |  [Telegram Bot API] |
+-------------------------------------------------------------------------+
                                     │
                                     ▼
+-------------------------------------------------------------------------+
|                  2. CORE BACKEND & ASYNC QUEUE (NestJS)                 |
|   • Channel Adapters (Normalize to unified Ticket/Message DTO)          |
|   • Message Queue: BullMQ (Redis) chống nghẽn tác vụ nặng               |
|   • Routing & Dispatcher: Phân công vé Round-Robin / Phân quyền RBAC    |
|   • Outbound Reply Gateway: Định tuyến câu trả lời về đúng kênh gốc    |
+-------------------------------------------------------------------------+
                    │                                     │
                    ▼                                     ▼
+-----------------------------------+   +---------------------------------+
|      3. AI INTELLIGENCE ENGINE     |   |    4. PRESENTATION & REALTIME   |
| • Sentiment & Urgency Detection   |   | • WebSocket Server (Socket.IO)  |
| • Auto Priority Bump to "Urgent"  |   | • Unified Inbox (Agent Chat)    |
| • AI Auto-Draft Smart Reply       |   | • SLA & Analytics Dashboard     |
+-----------------------------------+   +---------------------------------+
```

---

## 🚀 5. Hướng Dẫn Cài Đặt & Chạy Môi Trường Phát Triển Local

### Yêu cầu tiên quyết:
* [Node.js](https://nodejs.org/) (phiên bản v18 trở lên hoặc v20 LTS).
* [Docker Desktop](https://www.docker.com/products/docker-desktop/) (đã cài đặt và đang chạy).
* [Git](https://git-scm.com/).

### Bước 1: Khởi động CSDL & Hàng đợi bằng Docker Compose
Mở terminal tại thư mục gốc dự án:
```bash
docker compose up -d
```
> Lệnh này sẽ khởi động container `helpdesk_postgres` (cổng 5432) và `helpdesk_redis` (cổng 6379) ở chế độ chạy nền.

### Bước 2: Thiết lập biến môi trường
Tạo file `.env` từ file mẫu:
```bash
cp .env.example .env
```
*(Điền API Key của mô hình AI, thông tin Telegram Bot Token và mật khẩu ứng dụng Gmail vào file `.env`).*

* **Bước 2b — Chạy Migration CSDL**:
```bash
cd backend
npm install
npm run build
npm run migration:run
```

### Bước 3: Khởi chạy Backend (NestJS)
```bash
cd backend
npm run start:dev
```
Backend API sẽ hoạt động tại: `http://localhost:3000` (Swagger Docs: `http://localhost:3000/api/docs`).

### Bước 4: Khởi chạy Frontend (React + Vite)
Mở một cửa sổ terminal mới:
```bash
cd frontend
npm install
npm run dev
```
Giao diện người dùng (Landing Page, Unified Inbox, Cổng khách hàng) sẽ chạy tại: `http://localhost:5173`.

---

## 🌐 5b. Hướng Dẫn Deploy Production (`docker-compose.prod.yml`)

> Backend cần chạy liên tục cho IMAP cron, BullMQ worker, Socket.IO và lưu trạng thái đồng bộ tại volume `/app/data`. Nên triển khai Backend + PostgreSQL + Redis trên 1 VPS/VM Docker, còn Frontend tĩnh đặt trên Vercel hoặc Cloudflare Pages (đã có sẵn `frontend/vercel.json` và `frontend/public/_redirects`).

1. Tạo file `.env.prod` từ `.env.example` (điền mật khẩu mạnh cho `DB_PASSWORD`, `DB_MIGRATION_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET` đúng 64 ký tự hex, `CHANNEL_SECRETS_KEY`, `PUBLIC_API_URL`, `FRONTEND_URL`, `PLATFORM_ADMIN_EMAIL`, `PLATFORM_ADMIN_PASSWORD`).
2. Khởi động dịch vụ lõi và chạy migration + khởi tạo tài khoản Chủ nền tảng (không xóa dữ liệu):
```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build postgres redis backend
docker compose -f docker-compose.prod.yml exec backend npm run migration:run
docker compose -f docker-compose.prod.yml exec backend npm run seed:prod
```
3. Build/Deploy thư mục `frontend/` với biến môi trường `VITE_API_URL=https://<api-domain>/api/v1` (lệnh `npm run build` tự động xuất kèm `dist/widget.js`).
4. Thiết lập HTTPS (Cloudflare Tunnel hoặc Nginx/Caddy) trỏ tới cổng Backend và đăng ký Telegram Webhook theo `PUBLIC_API_URL`.

---

## 📅 6. Lộ Trình Thực Hiện 7 Giai Đoạn (Agile/Scrum — Đã Hoàn Thành)

* **Sprint 1**: Khảo sát SRS, kiến trúc 4 tầng, ERD CSDL, Docker Compose local, khung NestJS & React/Vite/Tailwind, thiết kế Figma & nghiên cứu LLM Prompting — **Hoàn thành**.
* **Sprint 2**: Tiếp nhận Ticket qua Web Form/Chatbox & Email (IMAP/SMTP), Customer Portal, chuẩn hóa email thành ticket — **Hoàn thành**.
* **Sprint 3**: Kênh Telegram Bot Webhook (2 chiều, menu tương tác, gửi ảnh) & **AI Feature 1: Cảm xúc + Tự động nâng Priority** — **Hoàn thành**.
* **Sprint 4**: Quản lý vòng đời Ticket, phân quyền RBAC (`platform_admin` / `admin` / `manager` / `agent`), phân công Round-robin & Đồng hỗ trợ (Collaborators) — **Hoàn thành**.
* **Sprint 5**: Giao diện **Unified Inbox realtime** (Socket.IO), gộp phiên đa kênh theo khách hàng, gửi/nhận ảnh 2 chiều & **AI Feature 2: AI Auto-Draft Smart Reply** — **Hoàn thành**.
* **Sprint 6**: Hàng đợi BullMQ, Dashboard Recharts SLA/Cảm xúc/CSAT 5⭐, **Multi-Tenant FORCE RLS**, **Vector RAG 768d chống ảo giác 2 lớp**, Landing Page & gói **Free/Plus/Pro** — **Hoàn thành**.
* **Sprint 7 (Buffer & Delivery)**: Hardening production deploy, kiểm thử tích hợp/tải/regression, hoàn thiện Test Report, Slide & Poster bảo vệ — **Hoàn thành**.

---

## 📜 7. Quy Ước Đóng Góp (Git Workflow)
Vui lòng tham khảo tài liệu [CONTRIBUTING.md](CONTRIBUTING.md) để nắm rõ:
* Quy tắc đặt tên nhánh (`feature/`, `bugfix/`).
* Quy chuẩn đặt tên Commit Message (Conventional Commits).
* Quy trình tạo Pull Request (PR) và nghiệm thu DoD trước khi merge code vào nhánh `develop`.

---

*© 2026 Capstone Project Team C1SE.92 — Trường Đại học Duy Tân (Duy Tan University)*
