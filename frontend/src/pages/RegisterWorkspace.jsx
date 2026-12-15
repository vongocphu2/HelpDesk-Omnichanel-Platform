import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  Building2,
  Check,
  Copy,
  Headset,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import api, { resolveApiOrigin } from "../services/api.js";

function makeSlug(value) {
  return value
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const REGISTER_PLANS = [
  { tier: "free", label: "Free", priceMonthly: 0, priceYearly: 0, hint: "2 NV · Web · 5 KB" },
  { tier: "plus", label: "Plus", priceMonthly: 390000, priceYearly: 312000, hint: "10 NV · 3 kênh · 50 KB" },
  { tier: "pro", label: "Pro", priceMonthly: 990000, priceYearly: 792000, hint: "Không giới hạn · RAG tùy chỉnh" },
];

export default function RegisterWorkspace() {
  const params =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const initialEmail = params?.get("email")?.trim() || "";
  const rawPlan = params?.get("plan")?.trim().toLowerCase();
  const initialPlan = ["free", "plus", "pro"].includes(rawPlan) ? rawPlan : "free";
  const initialCycle = params?.get("cycle") === "yearly" ? "yearly" : "monthly";

  const [form, setForm] = useState({
    name: "",
    slug: "",
    admin_full_name: "",
    admin_email: initialEmail,
    admin_password: "",
    requested_plan_tier: initialPlan,
    requested_billing_cycle: initialCycle,
  });
  const [slugTouched, setSlugTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);

  const apiOrigin = resolveApiOrigin();
  const widgetScriptOrigin =
    typeof window !== "undefined" ? window.location.origin : "http://localhost:5173";

  const embedSnippet = created?.tenant?.site_key
    ? `<script src="${widgetScriptOrigin}/widget.js" data-helpdesk-site-key="${created.tenant.site_key}" data-api-url="${apiOrigin}"></script>`
    : "";

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const payload = {
        name: form.name.trim(),
        slug: form.slug.trim(),
        admin_full_name: form.admin_full_name.trim() || undefined,
        admin_email: form.admin_email.trim().toLowerCase(),
        admin_password: form.admin_password,
      };
      if (form.requested_plan_tier !== "free") {
        payload.requested_plan_tier = form.requested_plan_tier;
        payload.requested_billing_cycle = form.requested_billing_cycle;
      }
      const response = await api.post("/tenants/register", payload);
      setCreated(response?.data?.data ?? response?.data ?? null);
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || "Đăng ký thất bại.";
      setError(Array.isArray(msg) ? msg.join(". ") : msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async () => {
    if (!embedSnippet) return;
    try {
      await navigator.clipboard.writeText(embedSnippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="auth-shell">
      <aside className="auth-brand-panel">
        <div className="auth-brand-lockup">
          <span className="auth-brand-mark">
            <Headset size={22} />
          </span>
          <span>HelpDesk+</span>
        </div>
        <div className="auth-brand-copy">
          <span className="auth-kicker">KHỞI TẠO KHÔNG GIAN DOANH NGHIỆP</span>
          <h1>Sẵn sàng CSKH đa kênh trong vài phút.</h1>
          <p>
            Không gian độc lập cho doanh nghiệp với Web Chatbox, Email, Telegram và trợ lý AI.
          </p>
          <div className="auth-feature-list">
            <span>
              <Sparkles size={14} /> AI phân tích cảm xúc &amp; gợi ý câu trả lời
            </span>
            <span>
              <ShieldCheck size={14} /> Phân tách dữ liệu độc lập theo từng doanh nghiệp
            </span>
            <span>
              <Activity size={14} /> Nhận mã nhúng Chatbox ngay sau khi đăng ký
            </span>
          </div>
        </div>
        <div className="auth-brand-footer">
          <span className="auth-status-dot" />
          Nền tảng HelpDesk+ đang hoạt động
        </div>
      </aside>

      <main className="auth-main">
        <section className="auth-form-wrap auth-form-wrap--wide">
          <div className="auth-main-brand">
            <span className="auth-brand-mark">
              <Headset size={20} />
            </span>
            <strong>HelpDesk+</strong>
          </div>
          <header className="auth-form-header">
            <span className="auth-kicker">ĐĂNG KÝ DOANH NGHIỆP (B2B)</span>
            <h2>Đăng ký Không gian làm việc</h2>
            <p>
              Tạo không gian CSKH đa kênh độc lập trên nền tảng HelpDesk+ và nhận mã nhúng Chatbox ngay lập tức.
            </p>
          </header>

          {created ? (
            <div className="register-success">
              <div role="status" className="register-success-box">
                <strong>Đăng ký thành công doanh nghiệp &ldquo;{created.tenant?.name}&rdquo;!</strong>
                <div className="register-success-meta">
                  Mã định danh (slug): <code>{created.tenant?.slug}</code> · Quản trị:{" "}
                  <code>{created.admin_user?.email || form.admin_email}</code>
                </div>
                <div className="register-success-meta">
                  Site Key: <code>{created.tenant?.site_key}</code> · Gói hiện tại:{" "}
                  <strong>{(created.tenant?.plan_tier || "free").toUpperCase()}</strong>
                </div>
                {created.tenant?.requested_plan_tier && (
                  <div
                    className="register-success-meta"
                    style={{
                      marginTop: 8,
                      paddingTop: 8,
                      borderTop: "1px dashed rgba(5, 150, 105, 0.35)",
                    }}
                  >
                    <strong>
                      Yêu cầu nâng lên gói {created.tenant.requested_plan_tier.toUpperCase()} (
                      {created.tenant.requested_billing_cycle === "yearly" ? "trả năm -20%" : "theo tháng"}) đã được ghi nhận.
                    </strong>
                    <div>
                      Nội dung đối soát chuyển khoản:{" "}
                      <code>
                        {`HDP-${(created.tenant.slug || "").toUpperCase().slice(0, 18)}-${created.tenant.requested_plan_tier.toUpperCase()}`}
                      </code>
                    </div>
                    <div>
                      Bạn có thể đăng nhập dùng ngay gói Free trong lúc Chủ nền tảng xác nhận kích hoạt.
                    </div>
                  </div>
                )}
              </div>

              <div>
                <strong className="register-snippet-label">
                  Mã nhúng Chatbox (dán trước thẻ đóng &lt;/body&gt; website doanh nghiệp):
                </strong>
                <pre className="hd-code-snippet">{embedSnippet}</pre>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="workspace-secondary-button register-copy-btn"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? "Đã sao chép mã nhúng" : "Sao chép mã nhúng"}
                </button>
              </div>

              <Link to="/login" className="auth-submit register-login-cta">
                Đăng nhập vào không gian làm việc <ArrowRight size={16} />
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="auth-form">
              {error && (
                <p className="auth-error" role="alert">
                  {error}
                </p>
              )}

              <div className="auth-field">
                <span>Chọn gói dịch vụ khởi tạo</span>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
                  {REGISTER_PLANS.map((plan) => {
                    const active = form.requested_plan_tier === plan.tier;
                    const price =
                      form.requested_billing_cycle === "yearly"
                        ? plan.priceYearly
                        : plan.priceMonthly;
                    return (
                      <button
                        key={plan.tier}
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({ ...prev, requested_plan_tier: plan.tier }))
                        }
                        style={{
                          textAlign: "left",
                          padding: "10px 11px",
                          borderRadius: 10,
                          border: active ? "2px solid #059669" : "1px solid #d5e2da",
                          background: active ? "#eefaf3" : "#ffffff",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ fontWeight: 700, fontSize: 13.5, color: "#0f241b" }}>
                          {plan.label}{" "}
                          <span style={{ color: "#047857", fontWeight: 600 }}>
                            {price === 0 ? "· 0đ" : `· ${Math.round(price / 1000)}k`}
                          </span>
                        </div>
                        <div style={{ fontSize: 11.5, color: "#4c6358", marginTop: 2 }}>
                          {plan.hint}
                        </div>
                      </button>
                    );
                  })}
                </div>
                {form.requested_plan_tier !== "free" && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      marginTop: 6,
                      fontSize: 12,
                      color: "#355043",
                    }}
                  >
                    <span>
                      Workspace khởi chạy ngay gói Free và gửi yêu cầu nâng cấp cho Chủ nền tảng.
                    </span>
                    <select
                      aria-label="Chu kỳ thanh toán"
                      value={form.requested_billing_cycle}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          requested_billing_cycle: e.target.value,
                        }))
                      }
                      style={{
                        padding: "4px 8px",
                        borderRadius: 8,
                        border: "1px solid #cbd9d1",
                        fontSize: 12,
                      }}
                    >
                      <option value="monthly">Theo tháng</option>
                      <option value="yearly">Theo năm (-20%)</option>
                    </select>
                  </div>
                )}
              </div>

              <label className="auth-field" htmlFor="regName">
                <span>Tên doanh nghiệp</span>
                <span className="auth-input-wrap">
                  <Building2 size={17} />
                  <input
                    id="regName"
                    required
                    minLength={2}
                    placeholder="Ví dụ: KidoMart Express"
                    value={form.name}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        name: nextName,
                        slug: slugTouched ? prev.slug : makeSlug(nextName),
                      }));
                    }}
                  />
                </span>
              </label>

              <label className="auth-field" htmlFor="regSlug">
                <span>Mã định danh (slug)</span>
                <span className="auth-input-wrap">
                  <input
                    id="regSlug"
                    required
                    minLength={2}
                    pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
                    placeholder="kido-mart"
                    value={form.slug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setForm((prev) => ({ ...prev, slug: e.target.value.toLowerCase() }));
                    }}
                  />
                </span>
              </label>

              <label className="auth-field" htmlFor="regAdminName">
                <span>Họ tên Quản trị viên doanh nghiệp</span>
                <span className="auth-input-wrap">
                  <UserRound size={17} />
                  <input
                    id="regAdminName"
                    required
                    minLength={2}
                    placeholder="Ví dụ: Trần Minh Khoa"
                    value={form.admin_full_name}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, admin_full_name: e.target.value }))
                    }
                  />
                </span>
              </label>

              <label className="auth-field" htmlFor="regAdminEmail">
                <span>Email quản trị viên</span>
                <span className="auth-input-wrap">
                  <Mail size={17} />
                  <input
                    id="regAdminEmail"
                    type="email"
                    required
                    placeholder="admin@kidomart.vn"
                    value={form.admin_email}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, admin_email: e.target.value }))
                    }
                  />
                </span>
              </label>

              <label className="auth-field" htmlFor="regAdminPassword">
                <span>Mật khẩu (tối thiểu 8 ký tự)</span>
                <span className="auth-input-wrap">
                  <LockKeyhole size={17} />
                  <input
                    id="regAdminPassword"
                    type="password"
                    required
                    minLength={8}
                    placeholder="Nhập mật khẩu bảo mật"
                    value={form.admin_password}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, admin_password: e.target.value }))
                    }
                  />
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="auth-submit"
              >
                {submitting ? "Đang khởi tạo..." : "Tạo Không gian Doanh nghiệp"}
                <ArrowRight size={17} />
              </button>

              <p className="auth-switch">
                Đã có tài khoản doanh nghiệp? <Link to="/login">Đăng nhập ngay</Link> ·{" "}
                <Link to="/">Về trang chủ</Link>
              </p>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
