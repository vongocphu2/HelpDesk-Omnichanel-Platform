================================================================================
HELPDESK+ — HỆ THỐNG QUẢN LÝ HỖ TRỢ KHÁCH HÀNG ĐA KÊNH TÍCH HỢP AI
Đồ án Tốt nghiệp Capstone Project (C1SE.92) — Trường Đại học Duy Tân (DTU)
Giảng viên hướng dẫn: ThS. Võ Văn Thuận
================================================================================

1. THÔNG TIN DỰ ÁN & NHÓM THỰC HIỆN
--------------------------------------------------------------------------------
- Tên dự án   : HelpDesk+ (Omnichannel Customer Support Platform with AI)
- Mã lớp/nhóm : C1SE.92
- Thành viên  :
    1. Võ Ngọc Phú         (MSSV: 29211162610) - Scrum Master, Backend & AI Lead
    2. Võ Thị Thu Lộc      (MSSV: 29209224248) - Backend, Channels & Queue Dev
    3. Võ Hồng Phúc        (MSSV: 29219021591) - Frontend Lead & UI/UX
    4. Trương Đình Thảo Đoan (MSSV: 29204138095) - QA / Tester chuyên trách

- Tính năng chính:
    + Tiếp nhận và phản hồi đa kênh: Web Chat Widget / Portal, Email (IMAP/SMTP),
      Telegram Bot (Polling / Webhook).
    + Giao diện Unified Inbox thời gian thực (Socket.IO) + Hàng đợi bất đồng bộ (BullMQ/Redis).
    + AI Feature 1: Phân tích cảm xúc & mức độ cấp bách (tự động nâng Priority -> Urgent)
      kết hợp Vector RAG 768 chiều (Cosine Similarity) trả lời tự động có trích dẫn nguồn.
    + AI Feature 2: Gợi ý câu trả lời chuẩn mực (AI Auto-Draft Smart Reply) 1-Click gửi.
    + Kiến trúc B2B Multi-Tenant SaaS (PostgreSQL 16 FORCE RLS), mã hóa AES-256-GCM,
      phân quyền RBAC (platform_admin, admin, manager, agent), gói dịch vụ Free/Plus/Pro.

2. CẤU TRÚC THƯ MỤC MÃ NGUỒN
--------------------------------------------------------------------------------
HelpDesk-Omnichanel-Platform/
├── backend/                # Mã nguồn Backend (NestJS, TypeORM, BullMQ, Socket.IO)
│   ├── src/                # Modules: auth, tickets, ai, email, telegram, webform,
│   │                       #          dashboard, tenants, knowledge-base, integrations...
│   ├── scripts/            # Script seed production, dọn DB, đăng ký Telegram Webhook
│   ├── test/               # Kiểm thử tự động (Vitest)
│   └── Dockerfile          # Đóng gói container Backend cho production
├── frontend/               # Mã nguồn Frontend (React 19, Vite, Tailwind CSS v4)
│   ├── src/                # Unified Inbox, Landing Page, Customer Portal, Settings,
│   │                       # Dashboard SLA, Embeddable Web Widget (widget.js)
│   ├── public/             # Tài nguyên tĩnh (screenshots, _redirects)
│   └── Dockerfile          # Đóng gói container Frontend (Nginx) cho production
├── docker-compose.yml      # Khởi chạy PostgreSQL 16 & Redis 7 cho môi trường Local
├── docker-compose.prod.yml # Triển khai Production (PostgreSQL, Redis, Backend, Frontend)
├── .env.example            # File mẫu cấu hình biến môi trường (Backend & Docker)
├── frontend/.env.example   # File mẫu cấu hình biến môi trường Frontend
├── package.json            # Script điều phối chung tại thư mục gốc
├── README.md               # Tài liệu giới thiệu tổng quan (Markdown)
└── readme.txt              # Tài liệu hướng dẫn cài đặt & triển khai này

3. YÊU CẦU MÔI TRƯỜNG (PREREQUISITES)
--------------------------------------------------------------------------------
- Hệ điều hành : Windows 10/11, macOS hoặc Linux (Ubuntu 20.04+).
- Node.js      : Phiên bản v20 LTS trở lên (khuyến nghị v20.x hoặc v22.x) kèm npm.
- Docker       : Docker Desktop (Windows/macOS) hoặc Docker Engine + Docker Compose v2 (Linux).
- Git          : Để clone mã nguồn từ GitHub.
- Tài khoản API (tùy chọn để chạy đầy đủ AI & kênh ngoài):
    + Google Gemini API Key (hoặc OpenAI API Key) cho tính năng AI Triage / RAG / Auto-Draft.
    + Telegram Bot Token (tạo qua @BotFather) nếu kiểm thử kênh Telegram.
    + Tài khoản Gmail bật App Password (16 ký tự) nếu kiểm thử kênh Email IMAP/SMTP.

4. HƯỚNG DẪN CÀI ĐẶT & CHẠY MÔI TRƯỜNG PHÁT TRIỂN (LOCAL)
--------------------------------------------------------------------------------

Bước 1: Clone mã nguồn từ GitHub
    git clone https://github.com/vongocphu2/HelpDesk-Omnichanel-Platform.git
    cd HelpDesk-Omnichanel-Platform

Bước 2: Khởi động cơ sở dữ liệu PostgreSQL 16 và Redis 7 bằng Docker
    (Đảm bảo Docker Desktop đang chạy)
    docker compose up -d

    Kiểm tra container đang chạy:
    docker compose ps
    -> Yêu cầu thấy 2 container: helpdesk_postgres (cổng 5432) và helpdesk_redis (cổng 6379)
       ở trạng thái Up / Healthy.

Bước 3: Cấu hình biến môi trường (.env)
    3.1. Tạo file .env cho Backend (copy từ .env.example tại thư mục gốc):
         - Trên Windows (PowerShell):
             Copy-Item .env.example .env
             Copy-Item .env.example backend\.env
         - Trên Linux/macOS:
             cp .env.example .env
             cp .env.example backend/.env

    3.2. Mở file backend/.env và cập nhật các thông số cần thiết:
         - Cơ sở dữ liệu (khớp với docker-compose.yml mặc định):
             DB_HOST=localhost
             DB_PORT=5432
             DB_USERNAME=helpdesk_app
             DB_PASSWORD=helpdesk_app_pass
             DB_MIGRATION_USERNAME=postgres
             DB_MIGRATION_PASSWORD=postgres
             DB_DATABASE=helpdesk_db
         - Bảo mật (tạo chuỗi hex 64 ký tự bằng lệnh:
           node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"):
             JWT_SECRET=<chuỗi_64_ký_tự_hex>
             CHANNEL_SECRETS_KEY=<chuỗi_64_ký_tự_hex>
         - Tài khoản Chủ nền tảng (Platform Admin) để seed:
             PLATFORM_ADMIN_EMAIL=platform@helpdeskplus.vn
             PLATFORM_ADMIN_PASSWORD=<mật_khẩu_mạnh>
         - Tích hợp AI (bật AI Triage & Auto-Draft):
             AI_TRIAGE_ENABLED=true
             LLM_PROVIDER=gemini
             GEMINI_API_KEY=<api_key_của_bạn>
         - Kênh Telegram (môi trường local dùng polling):
             TELEGRAM_MODE=polling
             TELEGRAM_BOT_TOKEN=<bot_token_nếu_có>
         - Kênh Email (tùy chọn — mỗi doanh nghiệp có thể cấu hình riêng trên giao diện Cài đặt):
             EMAIL_USER=<gmail_của_bạn>
             EMAIL_PASSWORD=<gmail_app_password_16_ký_tự>

    3.3. Tạo file .env cho Frontend:
         - Windows (PowerShell): Copy-Item frontend\.env.example frontend\.env
         - Linux/macOS         : cp frontend/.env.example frontend/.env
         Nội dung mặc định:
             VITE_API_URL=http://localhost:3000/api/v1
             VITE_WS_URL=http://localhost:3000

Bước 4: Cài đặt thư viện, build và chạy Migration CSDL cho Backend
    cd backend
    npm install
    npm run build
    npm run migration:run
    npm run seed:prod

    Ghi chú:
    - `npm run migration:run` tạo toàn bộ bảng, chỉ mục, role `helpdesk_app` và chính sách FORCE RLS.
    - `npm run seed:prod` khởi tạo tài khoản Chủ nền tảng theo biến `PLATFORM_ADMIN_EMAIL` /
      `PLATFORM_ADMIN_PASSWORD` trong file `.env` (an toàn, không xóa dữ liệu hiện có).

Bước 5: Khởi chạy Backend (NestJS)
    (Đang ở thư mục backend/)
    npm run start:dev

    Khi chạy thành công:
    - API Backend  : http://localhost:3000/api/v1
    - Swagger Docs : http://localhost:3000/api/docs

Bước 6: Cài đặt thư viện và khởi chạy Frontend (React + Vite)
    Mở một cửa sổ Terminal mới tại thư mục gốc dự án:
    cd frontend
    npm install
    npm run dev

    Khi chạy thành công:
    - Giao diện Web (Landing Page, Unified Inbox, Customer Portal): http://localhost:5173

5. HƯỚNG DẪN CHẠY KIỂM THỬ (TESTING) & BUILD
--------------------------------------------------------------------------------
- Chạy Unit Test Backend (Vitest):
    cd backend
    npm test

- Build sản phẩm (Backend + Frontend + Embeddable Chat Widget):
    Tại thư mục gốc:
    npm run build
    (Lệnh này tự động build NestJS `backend/dist/` và Vite `frontend/dist/` kèm `widget.js`).

6. HƯỚNG DẪN TRIỂN KHAI PRODUCTION (DOCKER COMPOSE)
--------------------------------------------------------------------------------
Hệ thống hỗ trợ triển khai Production đầy đủ bằng Docker (khuyến nghị đặt Backend +
PostgreSQL + Redis trên 1 VPS/VM Docker có HTTPS, còn Frontend có thể chạy qua Nginx
trong docker-compose.prod.yml hoặc deploy tĩnh lên Vercel / Cloudflare Pages).

Bước 1: Tạo file `.env.prod` từ `.env.example` tại thư mục gốc và điền đầy đủ:
    - DB_PASSWORD, DB_MIGRATION_PASSWORD, REDIS_PASSWORD (mật khẩu mạnh)
    - JWT_SECRET, CHANNEL_SECRETS_KEY (64 ký tự hex ngẫu nhiên)
    - PUBLIC_API_URL=https://<domain-api-cua-ban>
    - FRONTEND_URL=https://<domain-frontend-cua-ban>
    - PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD
    - GEMINI_API_KEY (và cấu hình kênh nếu cần)

Bước 2: Build và khởi chạy các dịch vụ Production:
    docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build postgres redis backend

Bước 3: Chạy Migration và Seed tài khoản Chủ nền tảng:
    docker compose -f docker-compose.prod.yml exec backend npm run migration:run
    docker compose -f docker-compose.prod.yml exec backend npm run seed:prod

Bước 4: Deploy Frontend:
    - Cách A (Vercel / Cloudflare Pages):
      Trỏ Root Directory vào thư mục `frontend/`, thiết lập biến môi trường
      `VITE_API_URL=https://<domain-api-cua-ban>/api/v1` và `VITE_WS_URL=https://<domain-api-cua-ban>`,
      sau đó chạy lệnh build `npm run build` (thư mục output: `dist`).
    - Cách B (Docker Nginx cùng server):
      docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build frontend

Bước 5: Thiết lập HTTPS (Nginx Reverse Proxy / Caddy / Cloudflare Tunnel) trỏ vào
        cổng Backend và đăng ký Telegram Webhook theo `PUBLIC_API_URL`.

7. XỬ LÝ SỰ CỐ THƯỜNG GẶP (TROUBLESHOOTING)
--------------------------------------------------------------------------------
- Lỗi kết nối PostgreSQL / Redis:
  Kiểm tra Docker Desktop đã bật chưa và chạy lại `docker compose up -d`.
- Lỗi không chạy được migration (`DB_MIGRATION_USERNAME` / `DB_MIGRATION_PASSWORD`):
  Đảm bảo tài khoản migration trong `.env` là user superuser (`postgres`) trùng với
  `POSTGRES_USER`/`POSTGRES_PASSWORD` trong `docker-compose.yml`.
- Lỗi AI không phản hồi hoặc trả về fallback:
  Kiểm tra lại `GEMINI_API_KEY` trong `backend/.env` và đảm bảo `AI_TRIAGE_ENABLED=true`.
- Lỗi không hiển thị giao diện hoặc CORS khi mở trình duyệt:
  Kiểm tra `FRONTEND_URL=http://localhost:5173` trong `backend/.env` và
  `VITE_API_URL=http://localhost:3000/api/v1` trong `frontend/.env`.

================================================================================
© 2026 Capstone Project Team C1SE.92 — Đại học Duy Tân (Duy Tan University)
================================================================================
