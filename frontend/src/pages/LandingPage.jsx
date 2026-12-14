import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowDown,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  Headset,
  Image as ImageIcon,
  Layers,
  Lock,
  Mail,
  MessageSquare,
  Monitor,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
  X,
  Zap,
} from "lucide-react";
import { resolveApiOrigin } from "../services/api.js";
import "./LandingPage.css";

const CHANNEL_DEMOS = {
  web: {
    id: "web",
    label: "Web Widget",
    icon: MessageSquare,
    channelBadge: "Web Chatbox · NOAH Retail",
    ticketCode: "TK-9042",
    customerName: "Minh Khang",
    customerMsg:
      "Tai nghe Arc Wireless mình mua đơn #NH-2041 bị rè một bên, shop hỗ trợ đổi gấp giúp mình nhé!",
    hasImage: true,
    imageCaption: "anh-loi-tai-nghe.jpg · 420 KB",
    sentiment: "Cần hỗ trợ gấp",
    urgency: "91%",
    bumped: true,
    ragScore: "0.784 / 0.65",
    ragChunks: [
      { title: "Chính sách bảo hành 1 đổi 1 lỗi NSX", score: "0.784", used: true },
      { title: "Hướng dẫn đổi trả sản phẩm âm thanh", score: "0.712", used: true },
      { title: "Thời gian xử lý bảo hành NOAH", score: "0.608", used: false },
    ],
    aiDraft:
      "Chào Minh Khang, rất tiếc về sự cố với tai nghe Arc Wireless thuộc đơn #NH-2041. Theo chính sách bảo hành 1 đổi 1 lỗi nhà sản xuất, shop đã tiếp nhận ảnh bạn gửi và ưu tiên xác nhận đổi mới ngay trong hôm nay.",
  },
  telegram: {
    id: "telegram",
    label: "Telegram Bot",
    icon: Send,
    channelBadge: "Telegram Webhook · 2 chiều",
    ticketCode: "TK-9042",
    customerName: "Minh Khang",
    customerMsg:
      "Mình gửi thêm ảnh hóa đơn chuyển khoản qua Telegram, shop kiểm tra luôn trên phiếu cũ giúp mình nhé.",
    hasImage: true,
    imageCaption: "hoa-don-chuyen-khoan.png · Telegram Photo",
    sentiment: "Trung tính",
    urgency: "42%",
    bumped: false,
    ragScore: "0.731 / 0.65",
    ragChunks: [
      { title: "Quy trình đối soát thanh toán & đơn hàng", score: "0.731", used: true },
      { title: "Đồng bộ đa kênh Web · Email · Telegram", score: "0.664", used: false },
    ],
    aiDraft:
      "Cảm ơn Minh Khang đã gửi ảnh hóa đơn qua Telegram! Hệ thống đã tự động gộp vào đúng phiên TK-9042 của bạn. Nhân viên CSKH đang đối soát và gửi phản hồi kèm ảnh xác nhận trực tiếp tại đây.",
  },
  email: {
    id: "email",
    label: "Email IMAP/SMTP",
    icon: Mail,
    channelBadge: "Email Thread · Re: [TK-9042]",
    ticketCode: "TK-9042",
    customerName: "Minh Khang",
    customerMsg:
      "Cảm ơn shop đã hỗ trợ nhanh, mình đã nhận được mã vận đơn đổi mới rồi. Không còn yêu cầu gì thêm nhé!",
    hasImage: false,
    sentiment: "Hài lòng",
    urgency: "12%",
    bumped: false,
    ragScore: "Ý định: Đóng phiên",
    ragChunks: [
      { title: "Nhận diện ý định kết thúc → Gợi ý đánh giá 5⭐", score: "AUTO", used: true },
    ],
    aiDraft:
      "Cảm ơn bạn đã tin tưởng NOAH Retail! Bạn có thể bấm nút Kết thúc cuộc trò chuyện và để lại đánh giá 1–5 sao để giúp đội ngũ CSKH phục vụ tốt hơn nhé.",
  },
};

const PRODUCT_SCREENS = [
  {
    id: "inbox",
    label: "Hộp thư đa kênh & AI RAG",
    title: "Unified Inbox tập trung kèm kiểm chứng nguồn AI RAG",
    description:
      "Mọi tin nhắn và hình ảnh từ Web, Email, Telegram của cùng một khách hàng hội tụ trong 1 luồng duy nhất. Cột bên phải hiển thị trực tiếp thái độ AI đánh giá, Top-K đoạn tri thức kèm điểm Cosine và đội ngũ phụ trách.",
    src: "/screenshots/unified-inbox.png",
    alt: "Màn hình Unified Inbox của HelpDesk+ hiển thị hội thoại đa kênh và kết quả phân tích Vector RAG",
    highlights: ["Realtime Socket.IO", "AI Auto-Draft 1-click", "Top-K Cosine Audit", "Ảnh 2 chiều + Lightbox"],
  },
  {
    id: "dashboard",
    label: "Báo cáo SLA & Cảm xúc",
    title: "Dashboard theo dõi hiệu suất SLA, cảm xúc & hài lòng CSAT",
    description:
      "Giúp quản lý nắm ngay bức tranh vận hành theo thời gian thực: tổng yêu cầu đang mở, tỷ lệ xử lý đúng hạn SLA, biểu đồ phân bổ cảm xúc khách hàng và điểm hài lòng 1–5 sao sau khi đóng phiên.",
    src: "/screenshots/dashboard-sla.png",
    alt: "Màn hình Dashboard thống kê SLA, biểu đồ cảm xúc và tỷ lệ giải quyết yêu cầu trên HelpDesk+",
    highlights: ["Biểu đồ Recharts", "Tỷ lệ đạt SLA", "Thống kê cảm xúc AI", "Đánh giá CSAT 1–5⭐"],
  },
  {
    id: "widget",
    label: "Chatbox trên Website thật",
    title: "Chatbox Widget nhúng trực tiếp trên cửa hàng đối tác NOAH Retail",
    description:
      "Khách hàng trò chuyện ngay trên website bán hàng, dán ảnh chụp màn hình bằng Ctrl+V, giữ nguyên lịch sử khi tải lại trang và tự động nối cùng phiên nếu chuyển sang nhắn qua Telegram hoặc Email.",
    src: "/screenshots/noah-widget.png",
    alt: "Chatbox HelpDesk+ nhúng thực tế trên website thương mại điện tử NOAH Retail",
    highlights: ["Shadow DOM cách ly CSS", "Gửi & phóng to ảnh", "Giữ lịch sử khi F5", "Kết thúc & chấm 5⭐"],
  },
];

const TECH_STACK = [
  { name: "NestJS + TypeScript", role: "Kiến trúc Backend 4 tầng, REST API & Guard phân quyền RBAC" },
  { name: "PostgreSQL 16 (FORCE RLS)", role: "CSDL đa doanh nghiệp cách ly chặt & hàm Cosine Similarity 768d" },
  { name: "Redis 7 + BullMQ", role: "Hàng đợi bất đồng bộ xử lý AI, vector hóa tri thức & cache embedding" },
  { name: "React 19 + Vite", role: "Giao diện Unified Inbox, Dashboard Recharts & Widget Shadow DOM" },
  { name: "Socket.IO Realtime", role: "Đẩy tin nhắn, hình ảnh và trạng thái đang nhập tức thì 2 chiều" },
  { name: "Gemini AI", role: "gemini-3.5-flash-lite (Triage/Draft) & gemini-embedding-001 (768d)" },
];

const PRICING_PLANS = [
  {
    tier: "free",
    name: "Free",
    badge: "Bắt đầu ngay",
    tagline: "Cho cửa hàng nhỏ trải nghiệm CSKH & AI thực tế",
    monthlyPrice: 0,
    yearlyMonthlyPrice: 0,
    cta: "Tạo Workspace Free",
    featured: false,
    features: [
      "Tối đa 2 nhân viên CSKH",
      "Kênh Web Chatbox (Shadow DOM + gửi ảnh 2 chiều)",
      "Tối đa 5 bài tri thức (nhập thủ công)",
      "AI cảm xúc, nâng ưu tiên khẩn & AI Auto-Draft",
      "Vector RAG 768d (ngưỡng mặc định 0.65) + RLS",
    ],
  },
  {
    tier: "plus",
    name: "Plus",
    badge: "Phổ biến nhất",
    tagline: "Đủ 3 kênh & tự động hóa cho shop tăng trưởng",
    monthlyPrice: 390000,
    yearlyMonthlyPrice: 312000,
    cta: "Đăng ký gói Plus",
    featured: true,
    features: [
      "Tối đa 10 nhân viên CSKH",
      "Đủ 3 kênh: Web Widget + Email IMAP/SMTP + Telegram Bot",
      "Tối đa 50 bài tri thức + quét URL & tải lên PDF",
      "Phân công tự động Round-robin & thêm Đồng hỗ trợ",
      "Đồng bộ đơn hàng đối tác qua X-API-Key",
    ],
  },
  {
    tier: "pro",
    name: "Pro",
    badge: "Không giới hạn",
    tagline: "Cho đội ngũ lớn cần tinh chỉnh độ sâu AI RAG",
    monthlyPrice: 990000,
    yearlyMonthlyPrice: 792000,
    cta: "Đăng ký gói Pro",
    featured: false,
    features: [
      "Không giới hạn nhân viên CSKH",
      "Không giới hạn bài kho tri thức & quét URL / PDF",
      "Toàn bộ tính năng đa kênh & điều phối gói Plus",
      "Tùy chỉnh ngưỡng Cosine RAG (0.40 – 0.90) theo shop",
      "Ưu tiên kích hoạt & hỗ trợ triển khai tích hợp riêng",
    ],
  },
];

const FAQ_ITEMS = [
  {
    q: "Dán mã nhúng HelpDesk+ vào website đang chạy có làm vỡ giao diện không?",
    a: "Không. Chatbox Widget được đóng gói chạy hoàn toàn bên trong Shadow DOM, tách biệt tuyệt đối CSS với website chủ. Hệ thống tương thích tốt với React, Next.js, Vue, WordPress, Shopify hay HTML thuần.",
  },
  {
    q: "Khi nào AI tự trả lời và khi nào hệ thống chuyển sang nhân viên CSKH?",
    a: "Trước tiên bộ định tuyến ý định phân tách câu chào hỏi, tra cứu đơn hàng và câu hỏi chính sách. Với câu hỏi tri thức, AI chỉ trả lời khi đạt cả 2 lớp bảo vệ: độ tương đồng ngữ nghĩa vượt ngưỡng (mặc định 0.65) và có trích dẫn nguồn hợp lệ trong tài liệu của shop. Nếu ngoài phạm vi hoặc khách yêu cầu gặp người thật, phiếu được chuyển ngay cho nhân viên kèm lời trấn an.",
  },
  {
    q: "Vì sao nhóm lưu vector trên PostgreSQL 16 thay vì dùng pgvector ngay, và mở rộng thế nào?",
    a: "Ở quy mô đồ án và doanh nghiệp vừa & nhỏ (vài trăm đến vài nghìn đoạn tri thức mỗi shop), lưu mảng float8[] 768 chiều chuẩn hóa L2 kết hợp hàm SQL cosine_similarity giúp giữ hạ tầng gọn nhẹ trên postgres:16-alpine (đo thực tế ~2.2 ms trên 8 chunk demo) và tái sử dụng trọn vẹn FORCE RLS. Khi dữ liệu lớn hơn, lộ trình nâng cấp chỉ cần chuyển sang image pgvector/pgvector:pg16 và thêm chỉ mục HNSW mà không đổi kiến trúc nghiệp vụ.",
  },
  {
    q: "Dữ liệu hội thoại giữa các cửa hàng khác nhau có bị xem chéo không?",
    a: "Tuyệt đối không. Mọi bảng nghiệp vụ đều bật PostgreSQL FORCE ROW LEVEL SECURITY, Backend kết nối bằng tài khoản không có quyền superuser (NOBYPASSRLS) và gán app.current_tenant_id theo từng transaction. Token kênh Telegram và mật khẩu Email cũng được mã hóa AES-256-GCM trong CSDL.",
  },
  {
    q: "Chủ cửa hàng cần chuẩn bị gì để kết nối đủ 3 kênh Web, Email và Telegram?",
    a: "Kênh Web sẵn sàng ngay sau khi đăng ký Workspace (chỉ cần dán 1 dòng script và khai báo Allowed Domains). Kênh Email cần App Password của hộp thư IMAP/SMTP, còn kênh Telegram chỉ cần Bot Token tạo từ @BotFather và bấm 1 nút Đăng ký Webhook ngay trong trang Cài đặt.",
  },
];

export default function LandingPage({ isAuthenticated = false }) {
  const navigate = useNavigate();
  const [bannerOpen, setBannerOpen] = useState(true);
  const [workEmail, setWorkEmail] = useState("");
  const [activeChannel, setActiveChannel] = useState("web");
  const [activeScreen, setActiveScreen] = useState("inbox");
  const [failedScreens, setFailedScreens] = useState({});
  const [lightboxScreen, setLightboxScreen] = useState(null);
  const [openFaqIndex, setOpenFaqIndex] = useState(0);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [billingCycle, setBillingCycle] = useState("monthly");

  const demo = CHANNEL_DEMOS[activeChannel] || CHANNEL_DEMOS.web;
  const currentScreen =
    PRODUCT_SCREENS.find((item) => item.id === activeScreen) || PRODUCT_SCREENS[0];

  // Tránh lộ localhost trong đoạn snippet mẫu khi xem preview cục bộ;
  // khi deploy trên domain thật sẽ tự động hiển thị đúng origin production.
  const isLocalPreview =
    typeof window === "undefined" ||
    /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
  const resolvedApi = resolveApiOrigin();
  const snippetWidgetOrigin = isLocalPreview
    ? "https://helpdesk.your-domain.com"
    : window.location.origin;
  const snippetApiOrigin =
    isLocalPreview || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(resolvedApi)
      ? "https://api.your-domain.com"
      : resolvedApi;
  const sampleSnippet = `<script src="${snippetWidgetOrigin}/widget.js"\n  data-helpdesk-site-key="pk_your_shop_site_key"\n  data-api-url="${snippetApiOrigin}"></script>`;

  const handleHeroStart = (event) => {
    event.preventDefault();
    const cleaned = workEmail.trim();
    if (cleaned) {
      navigate(`/register?email=${encodeURIComponent(cleaned)}`);
    } else {
      navigate("/register");
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(sampleSnippet.replace(/\n\s+/g, " "));
      setCopiedSnippet(true);
      window.setTimeout(() => setCopiedSnippet(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="lp-page">
      {bannerOpen && (
        <div className="lp-announcement" role="region" aria-label="Thông báo phát hành">
          <div className="lp-announcement-inner">
            <span className="lp-announcement-pill">Mới</span>
            <p>
              <strong>HelpDesk+ B2B SaaS (C1SE.92)</strong> — Tích hợp{" "}
              <strong>Vector RAG 768 chiều</strong> chống ảo giác &amp; gửi/nhận hình ảnh 2 chiều trên Web · Email · Telegram.
            </p>
            <a href="#ai-rag" className="lp-announcement-link">
              Xem kiến trúc AI RAG <ArrowRight size={13} />
            </a>
          </div>
          <button
            type="button"
            className="lp-announcement-close"
            aria-label="Đóng thông báo"
            onClick={() => setBannerOpen(false)}
          >
            <X size={15} />
          </button>
        </div>
      )}

      <header className="lp-header">
        <div className="lp-container lp-header-inner">
          <Link to="/" className="lp-brand" aria-label="HelpDesk+ Trang chủ">
            <span className="lp-brand-mark">
              <Headset size={20} strokeWidth={2.2} />
            </span>
            <span className="lp-brand-word">
              HelpDesk<strong>+</strong>
            </span>
          </Link>

          <nav className="lp-nav" aria-label="Điều hướng chính">
            <a href="#tinh-nang">Tính năng</a>
            <a href="#giao-dien">Giao diện thật</a>
            <a href="#ai-rag">AI &amp; RAG</a>
            <a href="#tich-hop">Tích hợp 3 bước</a>
            <a href="#bang-gia">Bảng giá</a>
            <a href="#faq">Hỏi đáp</a>
          </nav>

          <div className="lp-header-actions">
            {isAuthenticated ? (
              <Link to="/" className="lp-btn lp-btn-lime">
                Vào Không gian làm việc <ArrowRight size={15} />
              </Link>
            ) : (
              <>
                <Link to="/portal" className="lp-link-plain">
                  Cổng khách hàng
                </Link>
                <Link to="/login" className="lp-link-signin">
                  Đăng nhập
                </Link>
                <Link to="/register" className="lp-btn lp-btn-lime">
                  Dùng thử miễn phí
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* HERO SECTION */}
        <section className="lp-hero-wrap">
          <div className="lp-container">
            <div className="lp-hero-card">
              <div className="lp-hero-copy">
                <span className="lp-eyebrow">
                  <Sparkles size={13} /> NỀN TẢNG CSKH ĐA KÊNH TÍCH HỢP AI
                </span>
                <h1>
                  Gộp mọi kênh CSKH.
                  <br />
                  <span>Phản hồi chuẩn xác</span> với AI RAG.
                </h1>
                <p className="lp-hero-lead">
                  Hợp nhất yêu cầu từ <strong>Web Chatbox</strong>, <strong>Email</strong> và{" "}
                  <strong>Telegram</strong> vào một phiên duy nhất cho mỗi khách hàng. AI tự đẩy
                  yêu cầu khẩn cấp lên đầu và chỉ trả lời khi có căn cứ từ chính tài liệu của cửa hàng.
                </p>

                <form className="lp-hero-form" onSubmit={handleHeroStart}>
                  <label htmlFor="lp-work-email" className="lp-sr-only">
                    Email công việc của bạn
                  </label>
                  <input
                    id="lp-work-email"
                    type="email"
                    placeholder="Email công việc (vd: admin@shop.vn)"
                    value={workEmail}
                    onChange={(e) => setWorkEmail(e.target.value)}
                    autoComplete="email"
                  />
                  <button type="submit" className="lp-btn lp-btn-lime lp-btn-lg">
                    Tạo Workspace miễn phí <ArrowRight size={16} />
                  </button>
                </form>

                <div className="lp-hero-secondary-row">
                  <a href="#giao-dien" className="lp-btn lp-btn-ghost-dark">
                    <Monitor size={15} /> Xem giao diện sản phẩm thực tế <ArrowDown size={14} />
                  </a>
                  <span className="lp-hero-subnote">
                    3 bước tích hợp · Dưới 3 phút · Không cần thẻ tín dụng
                  </span>
                </div>

                <div className="lp-hero-trust">
                  <span>
                    <Check size={14} /> Cấp ngay Site Key &amp; mã nhúng 1 dòng
                  </span>
                  <span>
                    <Check size={14} /> Cách ly dữ liệu từng cửa hàng bằng RLS
                  </span>
                </div>
              </div>

              {/* INTERACTIVE LIVE PREVIEW STAGE */}
              <div className="lp-stage" aria-label="Mô phỏng luồng xử lý đa kênh và AI RAG">
                <div className="lp-stage-tabs" role="tablist" aria-label="Chọn kênh mô phỏng">
                  {Object.values(CHANNEL_DEMOS).map((tab) => {
                    const Icon = tab.icon;
                    const active = activeChannel === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`lp-stage-tab${active ? " is-active" : ""}`}
                        onClick={() => setActiveChannel(tab.id)}
                      >
                        <Icon size={14} />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="lp-stage-window">
                  <div className="lp-stage-topbar">
                    <div className="lp-stage-meta">
                      <span className="lp-ticket-pill">{demo.ticketCode}</span>
                      <strong>{demo.customerName}</strong>
                      <small>{demo.channelBadge}</small>
                    </div>
                    <span
                      className={`lp-priority-pill${demo.bumped ? " is-urgent" : ""}`}
                    >
                      {demo.bumped ? "Khẩn cấp · AI đẩy ưu tiên" : demo.sentiment}
                    </span>
                  </div>

                  <div className="lp-stage-bubble">
                    <p>{demo.customerMsg}</p>
                    {demo.hasImage && (
                      <div className="lp-stage-img-chip">
                        <ImageIcon size={14} />
                        <span>{demo.imageCaption}</span>
                        <em>Ảnh 2 chiều</em>
                      </div>
                    )}
                  </div>

                  <div className="lp-stage-ai-grid">
                    <div className="lp-rag-box">
                      <div className="lp-rag-head">
                        <span>
                          <Database size={13} /> Vector RAG (Cosine 768d)
                        </span>
                        <strong>{demo.ragScore}</strong>
                      </div>
                      <div className="lp-rag-rows">
                        {demo.ragChunks.map((ch) => (
                          <div
                            key={ch.title}
                            className={`lp-rag-row${ch.used ? " is-used" : ""}`}
                          >
                            <span>
                              {ch.used ? "✓ " : ""}
                              {ch.title}
                            </span>
                            <strong>{ch.score}</strong>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="lp-draft-box">
                      <div className="lp-draft-head">
                        <span>
                          <Sparkles size={13} /> AI gợi ý câu trả lời chuẩn mực
                        </span>
                        <span className="lp-urgency-chip">
                          Khẩn cấp · {demo.urgency}
                        </span>
                      </div>
                      <p>{demo.aiDraft}</p>
                      <div className="lp-draft-foot">
                        <span>1-click áp dụng &amp; gửi về đúng kênh gốc</span>
                        <Link to="/login" className="lp-draft-cta">
                          Mở Inbox <ArrowRight size={12} />
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* METRICS STRIP (SOURCED & HONEST) */}
        <section className="lp-metrics" aria-label="Thông số kỹ thuật đo kiểm thực tế">
          <div className="lp-container lp-metrics-grid">
            <div className="lp-metric-item">
              <strong>3 kênh → 1 phiên</strong>
              <span>Gộp xuyên suốt Web Widget, Email &amp; Telegram theo Email/SĐT khách hàng</span>
            </div>
            <div className="lp-metric-item">
              <strong>768 chiều · 2.2 ms</strong>
              <span>
                Đo EXPLAIN ANALYZE trên 8 chunk demo (PostgreSQL 16); mở rộng sang{" "}
                <code>pgvector</code> khi dữ liệu lớn
              </span>
            </div>
            <div className="lp-metric-item">
              <strong>95.7% (22/23 câu)</strong>
              <span>
                Độ chính xác phân định RAG vs chuyển nhân viên trên bộ test nội bộ NOAH Retail (ngưỡng 0.65)
              </span>
            </div>
            <div className="lp-metric-item">
              <strong>15/15 bảng RLS</strong>
              <span>Cách ly dữ liệu từng cửa hàng bằng PostgreSQL FORCE ROW LEVEL SECURITY</span>
            </div>
          </div>
        </section>

        {/* FEATURES SECTION (BUSINESS BENEFIT FIRST, TECH CHIPS BELOW) */}
        <section id="tinh-nang" className="lp-section lp-section-tight-top">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="lp-section-kicker">HỘP THƯ ĐA KÊNH HỢP NHẤT</span>
              <h2>Mọi cuộc trò chuyện hội tụ trên một màn hình duy nhất</h2>
              <p>
                Khách hàng nhắn trên website, gửi ảnh hóa đơn qua Telegram hay phản hồi qua Email
                đều được gom chung vào đúng một phiếu hỗ trợ — nhân viên không bỏ sót ngữ cảnh.
              </p>
            </div>

            <div className="lp-feature-grid">
              <article className="lp-feature-card">
                <div className="lp-feature-icon">
                  <Layers size={20} />
                </div>
                <h3>Nhận diện khách &amp; Gộp 1 phiên duy nhất</h3>
                <p>
                  Tự động nhận diện khách hàng theo Email hoặc SĐT, giữ nguyên lịch sử khi tải lại
                  trang và gửi phản hồi ngược về đúng kênh khách vừa nhắn gần nhất.
                </p>
                <div className="lp-spec-chips">
                  <span>Web · Email · Telegram</span>
                  <span>Socket.IO Realtime</span>
                  <span>Hiệu ứng đang nhập</span>
                </div>
              </article>

              <article className="lp-feature-card">
                <div className="lp-feature-icon">
                  <ImageIcon size={20} />
                </div>
                <h3>Gửi &amp; nhận hình ảnh 2 chiều tức thì</h3>
                <p>
                  Khách hàng chụp ảnh sản phẩm lỗi hoặc hóa đơn chuyển khoản, nhân viên gửi lại ảnh
                  hướng dẫn bằng một cú nhấn hoặc dán nhanh <code>Ctrl+V</code>, bấm vào để phóng to rõ nét.
                </p>
                <div className="lp-spec-chips">
                  <span>Canvas tự nén ảnh</span>
                  <span>Telegram sendPhoto</span>
                  <span>Email SMTP &amp; Lightbox</span>
                </div>
              </article>

              <article className="lp-feature-card">
                <div className="lp-feature-icon">
                  <Users size={20} />
                </div>
                <h3>Phân công công bằng &amp; Đồng hỗ trợ ca khó</h3>
                <p>
                  Tự động chia đều yêu cầu mới cho nhân viên đang trực. Mỗi nhân viên chỉ nhìn thấy
                  khách mình phụ trách, quản lý có thể mời thêm đồng hỗ trợ khi cần phối hợp xử lý.
                </p>
                <div className="lp-spec-chips">
                  <span>Round-robin</span>
                  <span>Agent Ticket Scope</span>
                  <span>Collaborators RBAC</span>
                </div>
              </article>

              <article className="lp-feature-card">
                <div className="lp-feature-icon">
                  <Star size={20} />
                </div>
                <h3>Đóng phiên thông minh &amp; Đánh giá CSAT 1–5⭐</h3>
                <p>
                  Khi khách bày tỏ đã được giải quyết xong, hệ thống tự mời kết thúc cuộc trò chuyện
                  và chấm điểm hài lòng đồng bộ trên cả Web lẫn Telegram, cập nhật thẳng lên báo cáo.
                </p>
                <div className="lp-spec-chips">
                  <span>Closing Intent</span>
                  <span>CSAT 1–5 sao</span>
                  <span>Dashboard Recharts</span>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* REAL PRODUCT SCREENSHOTS GALLERY */}
        <section id="giao-dien" className="lp-section lp-section-muted">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="lp-section-kicker">ẢNH GIAO DIỆN SẢN PHẨM THỰC TẾ</span>
              <h2>Trực quan màn hình vận hành &amp; trải nghiệm khách hàng thật</h2>
              <p>
                Toàn bộ giao diện dưới đây được chụp trực tiếp từ hệ thống HelpDesk+ đang chạy thực
                tế cùng website cửa hàng đối tác NOAH Retail.
              </p>
            </div>

            <div className="lp-gallery-tabs" role="tablist" aria-label="Chọn màn hình sản phẩm">
              {PRODUCT_SCREENS.map((item) => {
                const isActive = item.id === currentScreen.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`lp-gallery-tab${isActive ? " is-active" : ""}`}
                    onClick={() => setActiveScreen(item.id)}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="lp-gallery-stage">
              <div className="lp-gallery-frame">
                <div className="lp-browser-chrome" aria-hidden="true">
                  <span className="lp-dot lp-dot-red" />
                  <span className="lp-dot lp-dot-yellow" />
                  <span className="lp-dot lp-dot-green" />
                  <span className="lp-browser-url">
                    HelpDesk+ · {currentScreen.label}
                  </span>
                </div>

                {!failedScreens[currentScreen.id] ? (
                  <button
                    type="button"
                    className="lp-gallery-img-btn"
                    title="Bấm để xem ảnh kích thước lớn"
                    onClick={() => setLightboxScreen(currentScreen)}
                  >
                    <img
                      src={currentScreen.src}
                      alt={currentScreen.alt}
                      className="lp-gallery-img"
                      onError={() =>
                        setFailedScreens((prev) => ({ ...prev, [currentScreen.id]: true }))
                      }
                    />
                  </button>
                ) : (
                  <div className="lp-gallery-fallback">
                    <Monitor size={32} />
                    <p>Đang chờ nạp ảnh màn hình {currentScreen.label}.</p>
                    <Link to="/login" className="lp-btn lp-btn-outline">
                      Đăng nhập xem trực tiếp
                    </Link>
                  </div>
                )}
              </div>

              <div className="lp-gallery-caption">
                <div>
                  <h3>{currentScreen.title}</h3>
                  <p>{currentScreen.description}</p>
                </div>
                <div className="lp-spec-chips">
                  {currentScreen.highlights.map((chip) => (
                    <span key={chip}>{chip}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* AI & VECTOR RAG SECTION (BENEFIT FIRST + CONSISTENT NUMBERING) */}
        <section id="ai-rag" className="lp-section lp-section-dark">
          <div className="lp-container lp-rag-layout">
            <div className="lp-rag-copy">
              <span className="lp-eyebrow">
                <Bot size={13} /> HAI TÍNH NĂNG AI CỐT LÕI + VECTOR RAG
              </span>
              <h2>AI chỉ trả lời khi có căn cứ trong tài liệu của shop</h2>
              <p>
                Giảm tải các câu hỏi lặp lại cho đội ngũ CSKH mà vẫn tránh tình trạng chatbot tự bịa
                chính sách. Mọi câu hỏi vượt ngoài kho tri thức đều được chuyển mượt sang nhân viên thật.
              </p>

              <div className="lp-ai-pillars">
                <div className="lp-ai-pillar">
                  <Zap size={18} />
                  <div>
                    <span className="lp-pillar-badge">Tính năng AI cốt lõi</span>
                    <h4>Đọc cảm xúc &amp; Tự nâng ưu tiên khẩn cấp</h4>
                    <p>
                      Phát hiện khách hàng đang bức xúc hoặc có từ ngữ gấp rút để gắn cảnh báo đỏ và
                      đẩy yêu cầu lên đầu hàng đợi xử lý ngay lập tức.
                    </p>
                    <div className="lp-spec-chips lp-spec-chips-dark">
                      <span>Sentiment Analysis</span>
                      <span>Priority Auto-Bump</span>
                    </div>
                  </div>
                </div>

                <div className="lp-ai-pillar">
                  <Sparkles size={18} />
                  <div>
                    <span className="lp-pillar-badge">Tính năng AI cốt lõi</span>
                    <h4>Gợi ý câu trả lời chuẩn mực 1-click</h4>
                    <p>
                      Quét lịch sử hội thoại cùng chính sách cửa hàng để soạn sẵn phản hồi lịch sự,
                      đúng nghiệp vụ — nhân viên chỉ duyệt nhẹ và bấm gửi.
                    </p>
                    <div className="lp-spec-chips lp-spec-chips-dark">
                      <span>AI Auto-Draft Reply</span>
                      <span>gemini-3.5-flash-lite</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="lp-pipeline-card" aria-label="Quy trình 3 bước Vector RAG chống ảo giác">
              <div className="lp-pipeline-title">Quy trình Vector RAG chống ảo giác</div>
              <div className="lp-pipeline-step">
                <span className="lp-step-num">01</span>
                <div>
                  <strong>Nạp tài liệu tự động từ web hoặc file</strong>
                  <p>
                    Dán link trang chính sách hoặc tải lên file PDF/TXT/MD — hệ thống tự tách đoạn
                    và chuyển thành vector ngữ nghĩa chạy nền không làm treo màn hình.
                  </p>
                  <div className="lp-spec-chips lp-spec-chips-dark">
                    <span>Chunk Overlap 14%</span>
                    <span>gemini-embedding-001 (768d)</span>
                    <span>BullMQ Worker</span>
                  </div>
                </div>
              </div>

              <div className="lp-pipeline-step">
                <span className="lp-step-num">02</span>
                <div>
                  <strong>Đối chiếu ngữ nghĩa chính xác theo từng shop</strong>
                  <p>
                    Chỉ tìm kiếm trong kho tri thức của chính cửa hàng đó và chặn ngay các câu hỏi
                    không đạt ngưỡng tương đồng.
                  </p>
                  <div className="lp-spec-chips lp-spec-chips-dark">
                    <span>Cosine Similarity</span>
                    <span>Ngưỡng cấu hình (0.65)</span>
                    <span>Redis Cache</span>
                  </div>
                </div>
              </div>

              <div className="lp-pipeline-step">
                <span className="lp-step-num">03</span>
                <div>
                  <strong>Kiểm duyệt nguồn trích dẫn &amp; Chuyển nhân viên</strong>
                  <p>
                    Bắt buộc AI trích dẫn đúng đoạn tài liệu đã dùng. Thiếu nguồn hoặc ngoài giờ làm
                    việc, hệ thống tự gửi lời trấn an và bàn giao nhân viên CSKH.
                  </p>
                  <div className="lp-spec-chips lp-spec-chips-dark">
                    <span>used_chunk_ids Guard</span>
                    <span>temperature = 0.1</span>
                    <span>Human Handoff</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3-STEP INTEGRATION SECTION (CONSISTENT 3 STEPS / < 3 MIN) */}
        <section id="tich-hop" className="lp-section">
          <div className="lp-container lp-integrate-layout">
            <div>
              <span className="lp-section-kicker">3 BƯỚC TÍCH HỢP · DƯỚI 3 PHÚT</span>
              <h2>Dán đúng 1 dòng script vào bất kỳ website nào</h2>
              <p className="lp-integrate-desc">
                Tương thích React, Next.js, Vue, WordPress, Shopify hay HTML thuần. Chatbox chạy
                tách biệt hoàn toàn giao diện để không xung đột CSS với website cửa hàng.
              </p>

              <ol className="lp-steps-list">
                <li>
                  <CheckCircle2 size={18} />
                  <div>
                    <strong>Bước 1: Đăng ký Workspace doanh nghiệp</strong>
                    <span>Nhận ngay Site Key công khai cho Widget và API Key đồng bộ đơn hàng.</span>
                  </div>
                </li>
                <li>
                  <CheckCircle2 size={18} />
                  <div>
                    <strong>Bước 2: Nhúng thẻ &lt;script&gt; trước &lt;/body&gt;</strong>
                    <span>Thêm tên miền website vào danh sách cho phép (Allowed Domains).</span>
                  </div>
                </li>
                <li>
                  <CheckCircle2 size={18} />
                  <div>
                    <strong>Bước 3: Nạp Kho tri thức &amp; bật Email/Telegram</strong>
                    <span>Dán URL trang chính sách hoặc tải PDF và kết nối hộp thư / Telegram Bot.</span>
                  </div>
                </li>
              </ol>
            </div>

            <div className="lp-code-card">
              <div className="lp-code-head">
                <span>
                  <Code2 size={15} /> index.html — Mã nhúng Chatbox Widget
                </span>
                <button
                  type="button"
                  className="lp-copy-btn"
                  onClick={handleCopySnippet}
                >
                  {copiedSnippet ? <Check size={13} /> : <Copy size={13} />}
                  {copiedSnippet ? "Đã sao chép" : "Sao chép"}
                </button>
              </div>
              <pre>
                <code>{sampleSnippet}</code>
              </pre>
              <div className="lp-code-foot">
                <span>
                  {isLocalPreview
                    ? "Địa chỉ mẫu minh họa — tự động lấy domain deploy thật sau khi phát hành."
                    : "Tự động nạp tên thương hiệu, màu chủ đạo & lời chào từ trang Cài đặt."}
                </span>
                <Link to="/register">
                  Lấy Site Key của bạn <ArrowRight size={13} />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* SECURITY & TECH STACK SECTION */}
        <section id="bao-mat" className="lp-section lp-section-muted">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="lp-section-kicker">BẢO MẬT &amp; CÔNG NGHỆ CỐT LÕI</span>
              <h2>Thiết kế cách ly đa doanh nghiệp trên ngăn xếp hiện đại</h2>
            </div>

            <div className="lp-security-grid">
              <div className="lp-security-card">
                <ShieldCheck size={20} />
                <h4>Cách ly dữ liệu từng shop</h4>
                <p>
                  Mỗi doanh nghiệp chỉ truy cập đúng dữ liệu của mình ngay từ tầng CSDL, ngăn rò rỉ
                  chéo kể cả khi lỗi tầng ứng dụng.
                </p>
                <div className="lp-spec-chips">
                  <span>PostgreSQL FORCE RLS</span>
                  <span>NOBYPASSRLS</span>
                </div>
              </div>

              <div className="lp-security-card">
                <Lock size={20} />
                <h4>Bảo vệ khóa kết nối kênh</h4>
                <p>
                  Mật khẩu hộp thư Email và Bot Token Telegram của từng cửa hàng đều được mã hóa
                  trước khi lưu trữ.
                </p>
                <div className="lp-spec-chips">
                  <span>AES-256-GCM</span>
                  <span>JWT RBAC</span>
                </div>
              </div>

              <div className="lp-security-card">
                <CheckCircle2 size={20} />
                <h4>Chống nhúng Widget trái phép</h4>
                <p>
                  Khách hàng trên website được cấp token phiên riêng và chỉ những tên miền đã duyệt
                  mới mở được kết nối chat.
                </p>
                <div className="lp-spec-chips">
                  <span>X-Visitor-Token</span>
                  <span>Allowed Domains</span>
                </div>
              </div>

              <div className="lp-security-card">
                <Database size={20} />
                <h4>An toàn khi quét URL &amp; AI</h4>
                <p>
                  Tự chặn truy cập dải IP nội bộ khi quét website tri thức và cô lập dữ liệu khách
                  khỏi chỉ thị hệ thống của AI.
                </p>
                <div className="lp-spec-chips">
                  <span>SSRF Guard</span>
                  <span>Prompt Isolation</span>
                </div>
              </div>
            </div>

            <div className="lp-stack-block" aria-label="Công nghệ sử dụng trong đồ án">
              <div className="lp-stack-head">
                <Cpu size={16} />
                <strong>Ngăn xếp công nghệ triển khai (HelpDesk+ · C1SE.92)</strong>
              </div>
              <div className="lp-stack-grid">
                {TECH_STACK.map((tech) => (
                  <div key={tech.name} className="lp-stack-item">
                    <strong>{tech.name}</strong>
                    <span>{tech.role}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* PRICING SECTION */}
        <section id="bang-gia" className="lp-section">
          <div className="lp-container">
            <div className="lp-pricing-head">
              <div className="lp-section-head" style={{ marginBottom: 0 }}>
                <span className="lp-section-kicker">BẢNG GIÁ MINH BẠCH (B2B SAAS)</span>
                <h2>Chọn gói phù hợp quy mô đội ngũ CSKH</h2>
                <p>
                  Bắt đầu miễn phí trên gói <strong>Free</strong> không cần thẻ. Khi chọn{" "}
                  <strong>Plus</strong> hoặc <strong>Pro</strong>, hệ thống tạo sẵn mã đối soát
                  chuyển khoản để Chủ nền tảng xác nhận kích hoạt nhanh.
                </p>
              </div>
              <div className="lp-billing-toggle" role="group" aria-label="Chu kỳ thanh toán">
                <button
                  type="button"
                  className={billingCycle === "monthly" ? "is-active" : ""}
                  onClick={() => setBillingCycle("monthly")}
                >
                  Theo tháng
                </button>
                <button
                  type="button"
                  className={billingCycle === "yearly" ? "is-active" : ""}
                  onClick={() => setBillingCycle("yearly")}
                >
                  Theo năm <span>-20%</span>
                </button>
              </div>
            </div>

            <div className="lp-pricing-grid">
              {PRICING_PLANS.map((plan) => {
                const shownPrice =
                  billingCycle === "yearly" ? plan.yearlyMonthlyPrice : plan.monthlyPrice;
                const registerUrl =
                  plan.tier === "free"
                    ? "/register?plan=free"
                    : `/register?plan=${plan.tier}&cycle=${billingCycle}`;
                return (
                  <article
                    key={plan.tier}
                    className={`lp-pricing-card${plan.featured ? " is-featured" : ""}`}
                  >
                    <div className="lp-pricing-top">
                      <span className="lp-pricing-name">{plan.name}</span>
                      <span className="lp-pricing-badge">{plan.badge}</span>
                    </div>
                    <p className="lp-pricing-tagline">{plan.tagline}</p>
                    <div className="lp-pricing-price">
                      <strong>
                        {shownPrice === 0
                          ? "0đ"
                          : `${shownPrice.toLocaleString("vi-VN")}đ`}
                      </strong>
                      <span>
                        {shownPrice === 0
                          ? "/ mãi mãi"
                          : billingCycle === "yearly"
                            ? "/ tháng (trả theo năm)"
                            : "/ tháng"}
                      </span>
                    </div>
                    <ul className="lp-pricing-list">
                      {plan.features.map((feat) => (
                        <li key={feat}>
                          <Check size={15} />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                    <Link
                      to={registerUrl}
                      className={`lp-btn lp-pricing-cta ${plan.featured ? "lp-btn-lime" : "lp-btn-outline"}`}
                    >
                      {plan.cta} <ArrowRight size={15} />
                    </Link>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* FAQ SECTION */}
        <section id="faq" className="lp-section lp-section-muted">
          <div className="lp-container">
            <div className="lp-section-head">
              <span className="lp-section-kicker">CÂU HỎI THƯỜNG GẶP</span>
              <h2>Giải đáp nhanh về triển khai &amp; kiến trúc kỹ thuật</h2>
            </div>

            <div className="lp-faq-list">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div
                    key={item.q}
                    className={`lp-faq-item${isOpen ? " is-open" : ""}`}
                  >
                    <button
                      type="button"
                      className="lp-faq-trigger"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIndex(isOpen ? -1 : idx)}
                    >
                      <span>{item.q}</span>
                      <ChevronDown size={18} />
                    </button>
                    {isOpen && <p className="lp-faq-answer">{item.a}</p>}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* BOTTOM CTA */}
        <section className="lp-cta-section">
          <div className="lp-container">
            <div className="lp-cta-banner">
              <div>
                <h2>Sẵn sàng hợp nhất toàn bộ kênh CSKH của bạn?</h2>
                <p>
                  Hoàn tất thiết lập với 3 bước tích hợp, dưới 3 phút — hoặc đăng nhập để trải
                  nghiệm ngay Unified Inbox &amp; AI Vector RAG.
                </p>
              </div>
              <div className="lp-cta-actions">
                <Link to="/register" className="lp-btn lp-btn-lime lp-btn-lg">
                  Tạo Workspace miễn phí <ArrowRight size={16} />
                </Link>
                <Link to="/login" className="lp-btn lp-btn-ghost-dark lp-btn-lg">
                  Đăng nhập hệ thống
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-container lp-footer-inner">
          <div className="lp-footer-brand">
            <span className="lp-brand-mark lp-brand-mark-sm">
              <Headset size={16} strokeWidth={2.2} />
            </span>
            <div>
              <strong>HelpDesk+ Omnichannel AI Platform</strong>
              <span>
                Đồ án Capstone C1SE.92 · Võ Ngọc Phú · Võ Thị Thu Lộc · Võ Hồng Phúc · Trương Đình Thảo Đoan
              </span>
            </div>
          </div>
          <div className="lp-footer-links">
            <a
              href="https://github.com/vongocphu2/HelpDesk-Omnichanel-Platform"
              target="_blank"
              rel="noreferrer"
              className="lp-footer-external"
            >
              GitHub <ExternalLink size={13} />
            </a>
            <Link to="/login">Đăng nhập</Link>
            <Link to="/register">Đăng ký Workspace</Link>
            <Link to="/portal">Cổng khách hàng</Link>
          </div>
        </div>
      </footer>

      {lightboxScreen && (
        <div
          className="lp-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxScreen.title}
          onClick={() => setLightboxScreen(null)}
        >
          <button
            type="button"
            className="lp-lightbox-close"
            aria-label="Đóng xem ảnh"
            onClick={() => setLightboxScreen(null)}
          >
            <X size={20} />
          </button>
          <img
            src={lightboxScreen.src}
            alt={lightboxScreen.alt}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
