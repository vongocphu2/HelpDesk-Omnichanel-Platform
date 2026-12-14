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

export default function RegisterWorkspace() {
  const [form, setForm] = useState({
    name: "",
    slug: "",
    admin_full_name: "",
    admin_email: "",
    admin_password: "",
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
      const response = await api.post("/tenants/register", {
        name: form.name.trim(),
        slug: form.slug.trim(),
        admin_full_name: form.admin_full_name.trim() || undefined,
        admin_email: form.admin_email.trim().toLowerCase(),
        admin_password: form.admin_password,
      });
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
                  Site Key: <code>{created.tenant?.site_key}</code>
                </div>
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
                Đã có tài khoản doanh nghiệp? <Link to="/login">Đăng nhập ngay</Link>
              </p>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
