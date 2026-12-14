import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import api from "./services/api.js";

const PLAN_PRICES_VND = {
  plus: { monthly: 390000, yearly: 3744000 },
  pro: { monthly: 990000, yearly: 9504000 },
};

function formatPlanLabel(tier) {
  if (tier === "pro") return "Pro";
  if (tier === "plus") return "Plus";
  return "Free";
}

function buildRefCode(slug, tier) {
  const clean = String(slug || "SHOP")
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .slice(0, 18);
  return `HDP-${clean}-${String(tier || "PLUS").toUpperCase()}`;
}

function responseData(response) {
  return response?.data ?? response;
}

function errorMessage(error) {
  const message = error.response?.data?.message ?? error.message;
  return Array.isArray(message) ? message.join(". ") : message;
}

function makeSlug(value) {
  return value
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export default function WorkspaceSettings({ currentUser }) {
  const isPlatformAdmin = currentUser?.role === "platform_admin";
  const [shops, setShops] = useState([]);
  const [selectedId, setSelectedId] = useState("");
  const [form, setForm] = useState({
    name: "",
    slug: "",
    admin_full_name: "",
    admin_email: "",
    admin_password: "",
  });
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revealedApiKey, setRevealedApiKey] = useState("");
  const [copied, setCopied] = useState(false);
  const [upgradeTier, setUpgradeTier] = useState("plus");
  const [upgradeCycle, setUpgradeCycle] = useState("monthly");
  const [requestingUpgrade, setRequestingUpgrade] = useState(false);

  const selectedShop = useMemo(
    () => shops.find((shop) => shop.tenant_id === selectedId) ?? null,
    [shops, selectedId],
  );

  const reload = async () => {
    setLoading(true);
    setError("");
    try {
      const rawData = responseData(await api.get("/tenants"));
      if (!Array.isArray(rawData))
        throw new Error("Phản hồi danh sách doanh nghiệp không hợp lệ.");
      const data = isPlatformAdmin
        ? rawData.filter(
            (shop) =>
              shop.tenant_id !== currentUser?.tenant_id &&
              shop.slug !== "helpdesk-platform",
          )
        : rawData;
      setShops(data);
      setSelectedId((current) =>
        data.some((shop) => shop.tenant_id === current)
          ? current
          : (data[0]?.tenant_id ?? ""),
      );
    } catch (requestError) {
      setError(errorMessage(requestError) || "Không tải được danh sách Shop.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
  }, []);

  useEffect(() => {
    if (!selectedShop || creating) return;
    setForm((prev) => ({
      ...prev,
      name: selectedShop.name,
      slug: selectedShop.slug,
    }));
    setUpgradeTier(selectedShop.plan_tier === "plus" ? "pro" : "plus");
  }, [selectedShop, creating]);

  const updateShop = (shop) => {
    setShops((current) =>
      current.map((item) => (item.tenant_id === shop.tenant_id ? shop : item)),
    );
  };

  const saveShop = async (event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");

    try {
      if (creating) {
        const createPayload = {
          name: form.name.trim(),
          slug: form.slug.trim(),
        };
        if (form.admin_email.trim() || form.admin_password) {
          createPayload.admin_full_name = form.admin_full_name.trim() || undefined;
          createPayload.admin_email = form.admin_email.trim();
          createPayload.admin_password = form.admin_password;
        }
        const result = responseData(
          await api.post("/tenants", createPayload),
        );
        if (!result?.tenant || !result?.api_key) {
          throw new Error("Máy chủ không trả đủ thông tin Shop và API key.");
        }
        setShops((current) =>
          [...current, result.tenant].sort((a, b) =>
            a.name.localeCompare(b.name),
          ),
        );
        setSelectedId(result.tenant.tenant_id);
        setRevealedApiKey(result.api_key);
        setCreating(false);
        setNotice(
          result.admin_user?.email
            ? `Đã tạo doanh nghiệp "${result.tenant.name}", khởi tạo 3 kênh mặc định và cấp tài khoản Admin (${result.admin_user.email}). Sao chép API key ngay; key này chỉ hiển thị một lần.`
            : "Đã tạo doanh nghiệp và khởi tạo 3 kênh mặc định. Sao chép API key ngay; key này chỉ hiển thị một lần.",
        );
      } else if (selectedShop) {
        const shop = responseData(
          await api.patch(`/tenants/${selectedShop.tenant_id}`, {
            name: form.name.trim(),
            slug: form.slug.trim(),
          }),
        );
        updateShop(shop);
        setNotice("Đã lưu thông tin Shop.");
      }
    } catch (requestError) {
      setError(errorMessage(requestError) || "Không lưu được thông tin Shop.");
    } finally {
      setSaving(false);
    }
  };

  const rotateKey = async (kind) => {
    if (!selectedShop || saving) return;
    const label = kind === "api-key" ? "API key" : "Site key";
    if (!window.confirm(`Xoay vòng ${label}? Key hiện tại sẽ mất hiệu lực.`))
      return;

    setSaving(true);
    setError("");
    setNotice("");
    setRevealedApiKey("");
    try {
      const result = responseData(
        await api.post(`/tenants/${selectedShop.tenant_id}/rotate-${kind}`),
      );
      if (!result?.tenant)
        throw new Error("Máy chủ trả về dữ liệu Shop không hợp lệ.");
      updateShop(result.tenant);
      if (kind === "api-key") {
        if (!result.api_key) throw new Error("Máy chủ không trả API key mới.");
        setRevealedApiKey(result.api_key);
        setNotice(
          "API key mới chỉ hiển thị lần này. Cập nhật các hệ thống đang tích hợp.",
        );
      } else {
        setNotice(
          "Site key đã được xoay vòng. Cập nhật mã nhúng trên website.",
        );
      }
    } catch (requestError) {
      setError(errorMessage(requestError) || `Không thể xoay vòng ${label}.`);
    } finally {
      setSaving(false);
    }
  };

  const setShopStatus = async (status) => {
    if (!selectedShop || saving) return;
    const message =
      status === "inactive"
        ? `Vô hiệu hóa Shop "${selectedShop.name}"? Các key của Shop sẽ ngừng hoạt động.`
        : `Kích hoạt lại Shop "${selectedShop.name}"?`;
    if (!window.confirm(message)) return;

    setSaving(true);
    setError("");
    setNotice("");
    setRevealedApiKey("");
    try {
      const shop = responseData(
        await api.patch(`/tenants/${selectedShop.tenant_id}`, { status }),
      );
      updateShop(shop);
      setNotice(
        status === "inactive"
          ? "Shop đã được vô hiệu hóa."
          : "Shop đã được kích hoạt.",
      );
    } catch (requestError) {
      setError(
        errorMessage(requestError) || "Không cập nhật được trạng thái Shop.",
      );
    } finally {
      setSaving(false);
    }
  };

  const deleteShop = async () => {
    if (!selectedShop || saving) return;
    if (
      !window.confirm(
        `Vô hiệu hóa Shop "${selectedShop.name}"? Dữ liệu vẫn được giữ lại.`,
      )
    )
      return;

    setSaving(true);
    setError("");
    setNotice("");
    setRevealedApiKey("");
    try {
      const shop = responseData(
        await api.delete(`/tenants/${selectedShop.tenant_id}`),
      );
      updateShop(shop);
      setNotice("Shop đã được vô hiệu hóa; dữ liệu vẫn được giữ lại.");
    } catch (requestError) {
      setError(errorMessage(requestError) || "Không thể vô hiệu hóa Shop.");
    } finally {
      setSaving(false);
    }
  };

  const submitUpgradeRequest = async (event) => {
    event.preventDefault();
    if (!selectedShop || requestingUpgrade) return;
    setRequestingUpgrade(true);
    setError("");
    setNotice("");
    try {
      const result = responseData(
        await api.post(`/tenants/${selectedShop.tenant_id}/upgrade-request`, {
          plan_tier: upgradeTier,
          billing_cycle: upgradeCycle,
        }),
      );
      if (result?.tenant) {
        updateShop(result.tenant);
      }
      const refCode =
        result?.transfer_info?.reference_code ||
        buildRefCode(selectedShop.slug, upgradeTier);
      setNotice(
        `Đã gửi yêu cầu nâng lên gói ${formatPlanLabel(upgradeTier)} (Mã đối soát: ${refCode}). Chủ nền tảng sẽ xác nhận và kích hoạt sớm nhất.`,
      );
    } catch (requestError) {
      setError(
        errorMessage(requestError) || "Không gửi được yêu cầu nâng cấp gói.",
      );
    } finally {
      setRequestingUpgrade(false);
    }
  };

  const portalUrl = selectedShop
    ? `${window.location.origin}/customer-portal?siteKey=${encodeURIComponent(selectedShop.site_key)}`
    : "";
  const embedScript = portalUrl
    ? `<script>
(function () {
  var frame = document.createElement("iframe");
  frame.src = ${JSON.stringify(portalUrl)};
  frame.title = "Liên hệ hỗ trợ";
  frame.loading = "lazy";
  frame.style.cssText = "width:100%;height:680px;border:0;border-radius:12px";
  document.currentScript.insertAdjacentElement("afterend", frame);
})();
</script>`
    : "";

  const copyText = async (text, message) => {
    setError("");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setNotice(message);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (copyError) {
      setError(
        errorMessage(copyError) || "Trình duyệt không cho phép sao chép.",
      );
    }
  };

  return (
    <div className="settings-section-stack workspace-settings">
      <section className="settings-card workspace-shop-card">
        <div className="settings-card-heading workspace-shop-heading">
          <div>
            <h3>
              {isPlatformAdmin ? "Quản lý Doanh nghiệp" : "Thông tin doanh nghiệp"}
            </h3>
            <p>
              {isPlatformAdmin
                ? "Tạo mới, cấu hình và quản lý các doanh nghiệp trên nền tảng."
                : "Cập nhật thông tin và mã tích hợp cho doanh nghiệp của bạn."}
            </p>
          </div>
          {isPlatformAdmin && !creating && (
            <button
              type="button"
              className="settings-primary-button"
              onClick={() => {
                setError("");
                setNotice("");
                setForm({
                  name: "",
                  slug: "",
                  admin_full_name: "",
                  admin_email: "",
                  admin_password: "",
                });
                setCreating(true);
              }}
            >
              <Plus size={15} aria-hidden="true" /> Thêm doanh nghiệp
            </button>
          )}
        </div>

        {loading && !creating ? (
          <p className="workspace-settings-status" role="status">
            Đang tải Shop...
          </p>
        ) : creating ? (
          <form className="workspace-shop-form" onSubmit={saveShop}>
            <label className="settings-field">
              <span>Tên doanh nghiệp (Shop)</span>
              <input
                required
                minLength={2}
                maxLength={150}
                placeholder="VD: Thế Giới Di Động"
                value={form.name}
                onChange={(event) =>
                  setForm({
                    ...form,
                    name: event.target.value,
                    slug: makeSlug(event.target.value),
                  })
                }
              />
            </label>
            <label className="settings-field">
              <span>Slug doanh nghiệp</span>
              <input
                required
                minLength={2}
                maxLength={80}
                pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                placeholder="VD: the-gioi-di-dong"
                value={form.slug}
                onChange={(event) =>
                  setForm({ ...form, slug: event.target.value.toLowerCase() })
                }
              />
              <small>Chỉ dùng chữ thường, số và dấu gạch nối.</small>
            </label>
            <label className="settings-field">
              <span>Họ tên Admin đầu tiên của doanh nghiệp</span>
              <input
                minLength={2}
                maxLength={150}
                placeholder="VD: Quản trị Thế Giới Di Động"
                value={form.admin_full_name}
                onChange={(event) =>
                  setForm({ ...form, admin_full_name: event.target.value })
                }
              />
            </label>
            <label className="settings-field">
              <span>Email đăng nhập Admin doanh nghiệp</span>
              <input
                type="email"
                placeholder="VD: admin@tgdd.vn"
                value={form.admin_email}
                onChange={(event) =>
                  setForm({ ...form, admin_email: event.target.value })
                }
              />
              <small>
                Hệ thống sẽ tự khởi tạo 3 kênh mặc định (Web, Email, Telegram)
                và cấp quyền Admin cho email này.
              </small>
            </label>
            <label className="settings-field">
              <span>Mật khẩu ban đầu cho Admin</span>
              <input
                type="password"
                minLength={8}
                maxLength={72}
                placeholder="Tối thiểu 8 ký tự (vd: Password123456!)"
                value={form.admin_password}
                onChange={(event) =>
                  setForm({ ...form, admin_password: event.target.value })
                }
              />
            </label>
            <footer className="workspace-shop-actions">
              <button
                type="button"
                className="workspace-secondary-button"
                onClick={() => setCreating(false)}
              >
                Hủy
              </button>
              <button
                className="settings-save-button"
                type="submit"
                disabled={saving}
              >
                <Check size={15} aria-hidden="true" />{" "}
                {saving ? "Đang tạo..." : "Tạo doanh nghiệp"}
              </button>
            </footer>
          </form>
        ) : error && shops.length === 0 ? (
          <p className="workspace-settings-message is-error" role="alert">
            {error}
          </p>
        ) : shops.length === 0 ? (
          <p className="workspace-settings-status">
            {isPlatformAdmin
              ? "Chưa có doanh nghiệp khách hàng nào. Bấm \"+ Thêm doanh nghiệp\" ở góc trên để tạo doanh nghiệp đầu tiên."
              : "Tài khoản chưa có doanh nghiệp khả dụng."}
          </p>
        ) : (
          <>
            {isPlatformAdmin && shops.length > 1 && (
              <label className="settings-field workspace-shop-picker">
                <span>Shop</span>
                <select
                  value={selectedShop?.tenant_id ?? ""}
                  onChange={(event) => {
                    setSelectedId(event.target.value);
                    setNotice("");
                    setError("");
                    setRevealedApiKey("");
                    setCopied(false);
                  }}
                >
                  {shops.map((shop) => (
                    <option key={shop.tenant_id} value={shop.tenant_id}>
                      {shop.name} ({shop.slug})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {selectedShop && (
              <>
                <div className="workspace-shop-meta">
                  <span
                    className={`workspace-shop-status status-${selectedShop.status}`}
                  >
                    {selectedShop.status === "active"
                      ? "Đang hoạt động"
                      : "Đã vô hiệu hóa"}
                  </span>
                  <span className="workspace-shop-id">
                    {selectedShop.tenant_id}
                  </span>
                </div>
                <form className="workspace-shop-form" onSubmit={saveShop}>
                  <label className="settings-field">
                    <span>Tên doanh nghiệp</span>
                    <input
                      required
                      minLength={2}
                      maxLength={150}
                      value={form.name}
                      onChange={(event) =>
                        setForm({ ...form, name: event.target.value })
                      }
                    />
                  </label>
                  <label className="settings-field">
                    <span>Mã định danh (slug)</span>
                    <input
                      required
                      minLength={2}
                      maxLength={80}
                      pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                      value={form.slug}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          slug: event.target.value.toLowerCase(),
                        })
                      }
                    />
                  </label>
                  <footer className="workspace-shop-actions">
                    <span>
                      API key:{" "}
                      {selectedShop.api_key_configured
                        ? "Đã cấu hình"
                        : "Chưa cấu hình"}
                    </span>
                    <button
                      className="settings-save-button"
                      type="submit"
                      disabled={saving}
                    >
                      <Check size={15} />{" "}
                      {saving ? "Đang lưu..." : "Lưu thay đổi"}
                    </button>
                  </footer>
                </form>
                {isPlatformAdmin && (
                  <div className="workspace-shop-admin-actions">
                    {selectedShop.status === "active" ? (
                      <button
                        type="button"
                        className="workspace-danger-button"
                        disabled={
                          saving ||
                          selectedShop.tenant_id === currentUser?.tenant_id
                        }
                        title={
                          selectedShop.tenant_id === currentUser?.tenant_id
                            ? "Không thể vô hiệu hóa Shop đang gắn với tài khoản platform admin."
                            : undefined
                        }
                        onClick={deleteShop}
                      >
                        <Trash2 size={15} /> Vô hiệu hóa Shop
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="workspace-secondary-button"
                        disabled={saving}
                        onClick={() => setShopStatus("active")}
                      >
                        Kích hoạt Shop
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {(error || notice) && (shops.length > 0 || creating) && (
          <p
            className={`workspace-settings-message ${error ? "is-error" : ""}`}
            role={error ? "alert" : "status"}
          >
            {error || notice}
          </p>
        )}
      </section>

      {selectedShop && selectedShop.status === "active" && !creating && (
        <>
          <section className="settings-card workspace-key-card">
            <div className="settings-card-heading">
              <div>
                <h3>
                  <Sparkles
                    size={16}
                    style={{ verticalAlign: "-2px", marginRight: 6, color: "#059669" }}
                  />
                  Gói dịch vụ &amp; Nâng cấp
                </h3>
                <p>
                  Quản lý hạn mức nhân sự, kênh kết nối và tính năng AI của doanh nghiệp.
                </p>
              </div>
              <span
                className="workspace-shop-status status-active"
                style={{ fontWeight: 700 }}
              >
                Gói {formatPlanLabel(selectedShop.plan_tier)}
                {selectedShop.plan_tier !== "free"
                  ? selectedShop.plan_billing_cycle === "yearly"
                    ? " · Theo năm"
                    : " · Theo tháng"
                  : " · Miễn phí"}
              </span>
            </div>

            {selectedShop.entitlements && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                  gap: 10,
                  marginBottom: 14,
                  padding: 12,
                  borderRadius: 10,
                  background: "var(--bg-subtle, #f6faf7)",
                  border: "1px solid var(--border-subtle, #e2ece6)",
                  fontSize: 13,
                }}
              >
                <div>
                  <div style={{ color: "var(--text-muted, #5c7065)", fontSize: 12 }}>Nhân sự tối đa</div>
                  <strong>
                    {selectedShop.entitlements.maxStaff == null
                      ? "Không giới hạn"
                      : `${selectedShop.entitlements.maxStaff} tài khoản`}
                  </strong>
                </div>
                <div>
                  <div style={{ color: "var(--text-muted, #5c7065)", fontSize: 12 }}>Kho tri thức (KB)</div>
                  <strong>
                    {selectedShop.entitlements.maxKbArticles == null
                      ? "Không giới hạn"
                      : `${selectedShop.entitlements.maxKbArticles} bài`}
                    {selectedShop.entitlements.allowKbUrlAndPdf ? " · URL & PDF" : " · Thủ công"}
                  </strong>
                </div>
                <div>
                  <div style={{ color: "var(--text-muted, #5c7065)", fontSize: 12 }}>Kênh hỗ trợ</div>
                  <strong>
                    {selectedShop.entitlements.allowEmailChannel &&
                    selectedShop.entitlements.allowTelegramChannel
                      ? "Web · Email · Telegram"
                      : "Chỉ Web Chatbox"}
                  </strong>
                </div>
                <div>
                  <div style={{ color: "var(--text-muted, #5c7065)", fontSize: 12 }}>Tự động hóa &amp; AI RAG</div>
                  <strong>
                    {selectedShop.entitlements.allowCustomRagThreshold
                      ? "Full + Tùy chỉnh Cosine"
                      : selectedShop.entitlements.allowRoundRobin
                        ? "Round-robin · Đồng hỗ trợ · API"
                        : "AI mặc định (0.65)"}
                  </strong>
                </div>
              </div>
            )}

            {selectedShop.requested_plan_tier && (
              <div
                role="status"
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "#fffbeb",
                  border: "1px solid #f59e0b",
                  color: "#78350f",
                  fontSize: 13,
                  marginBottom: 12,
                }}
              >
                <strong>
                  Đang chờ Chủ nền tảng duyệt nâng lên gói{" "}
                  {formatPlanLabel(selectedShop.requested_plan_tier)} (
                  {selectedShop.requested_billing_cycle === "yearly"
                    ? "theo năm -20%"
                    : "theo tháng"}
                  )
                </strong>
                <div style={{ marginTop: 4 }}>
                  Mã đối soát chuyển khoản:{" "}
                  <code>
                    {buildRefCode(selectedShop.slug, selectedShop.requested_plan_tier)}
                  </code>{" "}
                  · Số tiền:{" "}
                  <strong>
                    {(
                      PLAN_PRICES_VND[selectedShop.requested_plan_tier]?.[
                        selectedShop.requested_billing_cycle === "yearly"
                          ? "yearly"
                          : "monthly"
                      ] ?? 0
                    ).toLocaleString("vi-VN")}
                    đ
                  </strong>
                </div>
              </div>
            )}

            {!isPlatformAdmin && selectedShop.plan_tier !== "pro" && (
              <form
                onSubmit={submitUpgradeRequest}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "flex-end",
                  gap: 10,
                }}
              >
                <label className="settings-field" style={{ minWidth: 160, margin: 0 }}>
                  <span>Nâng lên gói</span>
                  <select
                    value={upgradeTier}
                    onChange={(e) => setUpgradeTier(e.target.value)}
                  >
                    {selectedShop.plan_tier === "free" && (
                      <option value="plus">Plus — 390.000đ/tháng</option>
                    )}
                    <option value="pro">Pro — 990.000đ/tháng</option>
                  </select>
                </label>

                <label className="settings-field" style={{ minWidth: 160, margin: 0 }}>
                  <span>Chu kỳ thanh toán</span>
                  <select
                    value={upgradeCycle}
                    onChange={(e) => setUpgradeCycle(e.target.value)}
                  >
                    <option value="monthly">Theo tháng</option>
                    <option value="yearly">Theo năm (giảm 20%)</option>
                  </select>
                </label>

                <div style={{ flex: 1, minWidth: 200, fontSize: 12.5, color: "var(--text-muted, #4d6257)" }}>
                  <div>
                    Số tiền:{" "}
                    <strong>
                      {(
                        PLAN_PRICES_VND[upgradeTier]?.[upgradeCycle] ?? 0
                      ).toLocaleString("vi-VN")}
                      đ
                    </strong>{" "}
                    · Nội dung CK:{" "}
                    <code>{buildRefCode(selectedShop.slug, upgradeTier)}</code>
                  </div>
                </div>

                <button
                  type="submit"
                  className="settings-primary-button"
                  disabled={requestingUpgrade}
                >
                  <Sparkles size={14} />{" "}
                  {requestingUpgrade
                    ? "Đang gửi..."
                    : selectedShop.requested_plan_tier
                      ? "Cập nhật yêu cầu nâng gói"
                      : "Gửi yêu cầu nâng gói"}
                </button>
              </form>
            )}
          </section>

          <section className="settings-card workspace-key-card">
            <div className="settings-card-heading">
              <div>
                <h3>Khóa tích hợp</h3>
                <p>
                  Site key dùng công khai trong widget; API key là bí mật, chỉ
                  hiển thị khi tạo hoặc xoay vòng.
                </p>
              </div>
            </div>
            <div className="workspace-key-row">
              <div>
                <span className="workspace-key-label">Site key</span>
                <code>{selectedShop.site_key}</code>
              </div>
              <button
                type="button"
                className="workspace-secondary-button"
                disabled={saving}
                onClick={() => rotateKey("site-key")}
              >
                <RefreshCw size={15} /> Xoay Site key
              </button>
            </div>
            <div className="workspace-key-row">
              <div>
                <span className="workspace-key-label">API key</span>
                <span>
                  {selectedShop.api_key_configured
                    ? "Đã được cấp"
                    : "Chưa được cấp"}
                </span>
              </div>
              <button
                type="button"
                className="workspace-secondary-button"
                disabled={saving}
                onClick={() => rotateKey("api-key")}
              >
                <KeyRound size={15} />{" "}
                {selectedShop.api_key_configured
                  ? "Xoay API key"
                  : "Tạo API key"}
              </button>
            </div>
            {revealedApiKey && (
              <div className="workspace-secret-reveal" role="status">
                <div>
                  <strong>
                    <ShieldCheck size={16} /> Sao chép API key ngay
                  </strong>
                  <p>
                    Key không thể xem lại sau khi đóng hoặc rời khỏi trang này.
                  </p>
                </div>
                <code>{revealedApiKey}</code>
                <button
                  type="button"
                  className="settings-primary-button"
                  onClick={() =>
                    copyText(revealedApiKey, "Đã sao chép API key.")
                  }
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  {copied ? "Đã sao chép" : "Sao chép"}
                </button>
              </div>
            )}
          </section>

          <section className="settings-card workspace-embed-card">
            <div className="settings-card-heading">
              <div>
                <h3>Mã nhúng website</h3>
                <p>
                  Dán đoạn mã này trước thẻ đóng &lt;/body&gt; trên website của
                  bạn.
                </p>
              </div>
            </div>
            <textarea
              className="workspace-embed-code"
              aria-label="Mã nhúng widget hỗ trợ"
              readOnly
              value={embedScript}
            />
            <footer className="workspace-shop-actions">
              <span>Khách hàng gửi yêu cầu vào Shop {selectedShop.name}.</span>
              <button
                type="button"
                className="settings-primary-button"
                onClick={() => copyText(embedScript, "Đã sao chép mã nhúng.")}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
                Sao chép mã
              </button>
            </footer>
          </section>
        </>
      )}
    </div>
  );
}
