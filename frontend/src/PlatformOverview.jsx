import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Check,
  Cpu,
  Database,
  Lock,
  MessageSquareText,
  Plus,
  RefreshCw,
  Server,
  Settings,
  Unlock,
  Users,
  X,
} from "lucide-react";
import api from "./services/api.js";
import {
  EmptyState,
  FeedbackBanner,
  StatCard,
  StatusBadge,
} from "./components/ui/Primitives.jsx";

function unwrap(response) {
  return response?.data?.data ?? response?.data ?? response;
}

function errorMessage(error) {
  const message = error?.response?.data?.message ?? error?.message;
  return Array.isArray(message) ? message.join(". ") : message;
}

function formatPlanLabel(tier) {
  if (tier === "pro") return "Pro";
  if (tier === "plus") return "Plus";
  return "Free";
}

function planTone(tier) {
  if (tier === "pro") return "success";
  if (tier === "plus") return "info";
  return "neutral";
}

export default function PlatformOverview({ currentUser, onOpenTenants }) {
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [notice, setNotice] = useState("");

  const loadOverview = async () => {
    setLoading(true);
    setError("");
    try {
      const data = unwrap(await api.get("/tenants/overview"));
      setOverview(data);
    } catch (err) {
      setError(errorMessage(err) || "Không tải được tổng quan nền tảng.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  const toggleTenantStatus = async (tenant) => {
    if (busyId) return;
    const nextStatus = tenant.status === "active" ? "inactive" : "active";
    if (
      nextStatus === "inactive" &&
      !window.confirm(
        `Khóa doanh nghiệp "${tenant.name}"? Mọi tài khoản và mã tích hợp của doanh nghiệp này sẽ bị tạm ngừng ngay lập tức.`,
      )
    ) {
      return;
    }
    setBusyId(tenant.tenant_id);
    setError("");
    setNotice("");
    try {
      await api.patch(`/tenants/${tenant.tenant_id}`, { status: nextStatus });
      setNotice(
        nextStatus === "inactive"
          ? `Đã khóa doanh nghiệp "${tenant.name}".`
          : `Đã mở khóa doanh nghiệp "${tenant.name}".`,
      );
      await loadOverview();
    } catch (err) {
      setError(errorMessage(err) || "Không thể cập nhật trạng thái doanh nghiệp.");
    } finally {
      setBusyId("");
    }
  };

  const updateTenantPlan = async (tenant, payload, successMessage) => {
    if (busyId) return;
    setBusyId(tenant.tenant_id);
    setError("");
    setNotice("");
    try {
      await api.patch(`/tenants/${tenant.tenant_id}/plan`, payload);
      setNotice(successMessage);
      await loadOverview();
    } catch (err) {
      setError(errorMessage(err) || "Không thể cập nhật gói dịch vụ.");
    } finally {
      setBusyId("");
    }
  };

  const resolveIncident = async (incident) => {
    if (busyId) return;
    const note = window.prompt(
      "Ghi chú xử lý (tùy chọn — sẽ hiển thị cho doanh nghiệp nếu là báo lỗi đối tác):",
      incident.resolution_note || "",
    );
    if (note === null) return;
    setBusyId(incident.incident_id);
    setError("");
    setNotice("");
    try {
      await api.patch(`/tenants/incidents/${incident.incident_id}/resolve`, {
        resolution_note: note.trim() || undefined,
      });
      setNotice(`Đã đánh dấu xử lý sự cố "${incident.title}".`);
      await loadOverview();
    } catch (err) {
      setError(errorMessage(err) || "Không thể cập nhật trạng thái sự cố.");
    } finally {
      setBusyId("");
    }
  };

  const allTenants = overview?.tenants ?? [];
  // Loại bỏ không gian gốc của chủ nền tảng — chỉ hiển thị & thống kê các doanh nghiệp khách hàng B2B
  const tenants = allTenants.filter(
    (t) =>
      t.tenant_id !== currentUser?.tenant_id &&
      t.slug !== "helpdesk-platform",
  );
  const summary = overview
    ? {
        total_tenants: tenants.length,
        active_tenants: tenants.filter((t) => t.status === "active").length,
        inactive_tenants: tenants.filter((t) => t.status !== "active").length,
        pending_upgrades: tenants.filter((t) => Boolean(t.requested_plan_tier)).length,
        total_staff: tenants.reduce((sum, t) => sum + (t.staff_count ?? 0), 0),
        total_tickets: tenants.reduce(
          (sum, t) => sum + (t.ticket_count ?? 0),
          0,
        ),
        unresolved_tickets: tenants.reduce(
          (sum, t) => sum + (t.unresolved_count ?? 0),
          0,
        ),
        urgent_tickets: tenants.reduce(
          (sum, t) => sum + (t.urgent_count ?? 0),
          0,
        ),
      }
    : null;
  const infra = overview?.infrastructure;
  const incidents = overview?.incidents ?? [];
  const openIncidents = incidents.filter((item) => item.status === "open");

  const formatIncidentCategory = (category) => {
    if (category === "ai_model") return "AI / Model";
    if (category === "channel") return "Kênh Email/Telegram";
    if (category === "widget") return "Chatbox Widget";
    return "Khác";
  };

  return (
    <div className="dashboard-content">
      <div className="hd-platform-header">
        <div>
          <h1 className="hd-platform-title">Tổng quan nền tảng</h1>
          <p className="hd-platform-lead">
            Theo dõi hoạt động các doanh nghiệp và trạng thái hệ thống (chỉ hiển
            thị số liệu tổng hợp, không truy cập nội dung hội thoại).
          </p>
        </div>
        <div className="hd-platform-actions">
          <button
            type="button"
            className="workspace-secondary-button"
            onClick={() => void loadOverview()}
            disabled={loading}
          >
            <RefreshCw size={15} aria-hidden="true" /> Làm mới
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={onOpenTenants}
          >
            <Plus size={17} aria-hidden="true" /> Thêm doanh nghiệp
          </button>
        </div>
      </div>

      <FeedbackBanner tone="success">{notice}</FeedbackBanner>
      <FeedbackBanner tone="danger">{error}</FeedbackBanner>
      {openIncidents.length > 0 && (
        <FeedbackBanner tone="danger">
          Có <strong>{openIncidents.length} cảnh báo sự cố / báo lỗi vận hành</strong> đang chờ xử lý.{" "}
          <a href="#platform-incidents" style={{ color: "inherit", fontWeight: 700, textDecoration: "underline" }}>
            Xem chi tiết bên dưới ↓
          </a>
        </FeedbackBanner>
      )}
      {summary?.pending_upgrades > 0 && (
        <FeedbackBanner tone="warning">
          Có {summary.pending_upgrades} doanh nghiệp đang chờ xác nhận nâng cấp gói dịch vụ. Kiểm tra đối soát chuyển khoản và bấm &ldquo;Duyệt nâng gói&rdquo; ngay trong bảng bên dưới.
        </FeedbackBanner>
      )}

      <section className="hd-stat-grid" aria-label="Chỉ số toàn nền tảng">
        <StatCard
          label="Doanh nghiệp hoạt động"
          value={
            summary ? `${summary.active_tenants}/${summary.total_tenants}` : "—"
          }
          caption={
            !summary || summary.total_tenants === 0
              ? "Chưa có doanh nghiệp khách hàng nào"
              : summary.inactive_tenants
                ? `${summary.inactive_tenants} doanh nghiệp đang tạm khóa`
                : "Tất cả doanh nghiệp đang hoạt động"
          }
          icon={Building2}
        />
        <StatCard
          label="Tổng nhân sự CSKH"
          value={summary?.total_staff}
          caption="Quản trị, quản lý & nhân viên CSKH"
          icon={Users}
        />
        <StatCard
          label="Tổng yêu cầu hỗ trợ"
          value={summary?.total_tickets}
          caption={
            summary
              ? `${summary.unresolved_tickets} yêu cầu chưa xử lý`
              : "Đang tải dữ liệu..."
          }
          icon={MessageSquareText}
        />
        <StatCard
          label="Khẩn cấp đang mở"
          value={summary?.urgent_tickets}
          caption="Ưu tiên cao & AI cảnh báo khẩn"
          icon={AlertTriangle}
        />
      </section>

      {infra && (
        <section className="hd-infra-strip" aria-label="Trạng thái hạ tầng">
          <div className="hd-infra-item">
            <Database size={16} aria-hidden="true" />
            <strong>Cơ sở dữ liệu PostgreSQL:</strong>
            <StatusBadge
              tone={infra.database?.status === "connected" ? "success" : "danger"}
              dot
            >
              {infra.database?.status === "connected"
                ? `Kết nối (${infra.database.latency_ms}ms)`
                : "Mất kết nối"}
            </StatusBadge>
          </div>
          <div className="hd-infra-item">
            <Server size={16} aria-hidden="true" />
            <strong>Hàng đợi Redis:</strong>
            <StatusBadge tone="neutral">
              {infra.redis_configured
                ? "Đã cấu hình (chưa đo độ trễ)"
                : "Cấu hình mặc định"}
            </StatusBadge>
          </div>
          <div className="hd-infra-item">
            <Cpu size={16} aria-hidden="true" />
            <strong>Mô hình AI:</strong>
            <StatusBadge tone={openIncidents.some((i) => i.category === "ai_model") ? "warning" : "neutral"}>
              {infra.ai_model}
              {Array.isArray(infra.ai_fallback_models) && infra.ai_fallback_models.length > 0
                ? ` (+ dự phòng ${infra.ai_fallback_models[0]})`
                : ""}
            </StatusBadge>
          </div>
        </section>
      )}

      <section className="hd-platform-panel" aria-label="Danh sách doanh nghiệp">
        <div className="hd-panel-header">
          <div>
            <h2 className="hd-panel-title">Danh sách doanh nghiệp</h2>
            <p className="hd-panel-subtitle">
              Quản lý trạng thái hoạt động, nhân sự, kênh và số lượng yêu cầu
              của từng doanh nghiệp.
            </p>
          </div>
        </div>

        {loading && !overview ? (
          <EmptyState live>Đang tải danh sách doanh nghiệp...</EmptyState>
        ) : tenants.length === 0 ? (
          <EmptyState>
            Chưa có doanh nghiệp khách hàng nào trên nền tảng. Bấm{" "}
            <strong>+ Thêm doanh nghiệp</strong> để khởi tạo doanh nghiệp đầu
            tiên.
          </EmptyState>
        ) : (
          <div className="hd-table-scroll">
            <table className="hd-data-table">
              <thead>
                <tr>
                  <th scope="col">Doanh nghiệp</th>
                  <th scope="col" className="hd-col-status">
                    Gói dịch vụ
                  </th>
                  <th scope="col" className="hd-col-status">
                    Trạng thái
                  </th>
                  <th scope="col" className="hd-col-num">
                    Nhân sự
                  </th>
                  <th scope="col" className="hd-col-num">
                    Kênh
                  </th>
                  <th scope="col" className="hd-col-num">
                    Yêu cầu (Chưa xử lý / Tổng)
                  </th>
                  <th scope="col" className="hd-col-num">
                    Khẩn cấp
                  </th>
                  <th scope="col" className="hd-col-actions">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody>
                {tenants.map((t) => {
                  const isActive = t.status === "active";
                  return (
                    <tr key={t.tenant_id}>
                      <td>
                        <strong>{t.name}</strong>
                        <div className="hd-tenant-meta">
                          mã định danh: <code>{t.slug}</code>
                        </div>
                      </td>
                      <td className="hd-col-status">
                        <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
                          <StatusBadge tone={planTone(t.plan_tier)}>
                            {formatPlanLabel(t.plan_tier)}
                            {t.plan_tier !== "free" && t.plan_billing_cycle === "yearly"
                              ? " · Năm"
                              : ""}
                          </StatusBadge>
                          {t.requested_plan_tier && (
                            <span style={{ fontSize: 11.5, fontWeight: 600, color: "#b45309" }}>
                              Chờ duyệt → {formatPlanLabel(t.requested_plan_tier)} (
                              {t.requested_billing_cycle === "yearly" ? "năm" : "tháng"})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="hd-col-status">
                        <StatusBadge tone={isActive ? "success" : "danger"} dot>
                          {isActive ? "Đang hoạt động" : "Tạm khóa"}
                        </StatusBadge>
                      </td>
                      <td className="hd-col-num">{t.staff_count}</td>
                      <td className="hd-col-num">{t.channel_count}</td>
                      <td className="hd-col-num">
                        <strong>{t.unresolved_count}</strong> / {t.ticket_count}
                      </td>
                      <td className="hd-col-num">
                        <span
                          className={
                            t.urgent_count > 0 ? "hd-urgent-value" : undefined
                          }
                        >
                          {t.urgent_count}
                        </span>
                      </td>
                      <td className="hd-col-actions">
                        <div className="hd-row-actions">
                          {t.requested_plan_tier && (
                            <>
                              <button
                                type="button"
                                className="primary-button"
                                style={{ padding: "6px 10px", fontSize: 12.5 }}
                                disabled={busyId === t.tenant_id}
                                onClick={() =>
                                  void updateTenantPlan(
                                    t,
                                    { action: "approve" },
                                    `Đã xác nhận thanh toán & kích hoạt gói ${formatPlanLabel(t.requested_plan_tier)} cho "${t.name}".`,
                                  )
                                }
                              >
                                <Check size={14} aria-hidden="true" /> Duyệt nâng gói
                              </button>
                              <button
                                type="button"
                                className="workspace-secondary-button"
                                disabled={busyId === t.tenant_id}
                                onClick={() =>
                                  void updateTenantPlan(
                                    t,
                                    { action: "reject" },
                                    `Đã từ chối yêu cầu nâng gói của "${t.name}".`,
                                  )
                                }
                                title="Từ chối yêu cầu nâng gói"
                              >
                                <X size={14} aria-hidden="true" /> Từ chối
                              </button>
                            </>
                          )}
                          <select
                            aria-label={`Đổi gói dịch vụ của ${t.name}`}
                            value={t.plan_tier || "free"}
                            disabled={busyId === t.tenant_id}
                            onChange={(event) => {
                              const nextTier = event.target.value;
                              if (nextTier === (t.plan_tier || "free")) return;
                              void updateTenantPlan(
                                t,
                                { plan_tier: nextTier },
                                `Đã chuyển "${t.name}" sang gói ${formatPlanLabel(nextTier)}.`,
                              );
                            }}
                            style={{
                              padding: "6px 8px",
                              borderRadius: 8,
                              border: "1px solid var(--border-subtle, #cbd5e1)",
                              fontSize: 12.5,
                              background: "#ffffff",
                            }}
                          >
                            <option value="free">Gói Free</option>
                            <option value="plus">Gói Plus</option>
                            <option value="pro">Gói Pro</option>
                          </select>
                          <button
                            type="button"
                            className="workspace-secondary-button"
                            onClick={onOpenTenants}
                            title="Mở cài đặt doanh nghiệp và mã tích hợp"
                          >
                            <Settings size={14} aria-hidden="true" /> Cấu hình &amp; Mã tích hợp
                          </button>
                          <button
                            type="button"
                            className="workspace-secondary-button"
                            disabled={busyId === t.tenant_id}
                            onClick={() => void toggleTenantStatus(t)}
                          >
                            {isActive ? (
                              <>
                                <Lock size={14} aria-hidden="true" /> Khóa
                              </>
                            ) : (
                              <>
                                <Unlock size={14} aria-hidden="true" /> Mở khóa
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        id="platform-incidents"
        className="hd-platform-panel"
        aria-label="Cảnh báo hệ thống và báo lỗi từ doanh nghiệp"
      >
        <div className="hd-panel-header">
          <div>
            <h2 className="hd-panel-title">
              Cảnh báo hệ thống &amp; Báo lỗi từ doanh nghiệp ({openIncidents.length} đang mở)
            </h2>
            <p className="hd-panel-subtitle">
              Ghi nhận tự động khi model AI quá tải/chuyển dự phòng và tiếp nhận báo lỗi vận hành trực tiếp từ Admin doanh nghiệp đối tác (không lộ nội dung hội thoại khách hàng).
            </p>
          </div>
        </div>

        {incidents.length === 0 ? (
          <EmptyState>
            Hệ thống vận hành ổn định — chưa có cảnh báo lỗi hay báo cáo sự cố nào.
          </EmptyState>
        ) : (
          <div className="hd-table-scroll">
            <table className="hd-data-table">
              <thead>
                <tr>
                  <th scope="col">Nguồn &amp; Mức độ</th>
                  <th scope="col">Doanh nghiệp</th>
                  <th scope="col">Nội dung sự cố</th>
                  <th scope="col" className="hd-col-status">Trạng thái</th>
                  <th scope="col" className="hd-col-actions">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {incidents.map((item) => {
                  const isOpen = item.status === "open";
                  const isSystem = item.source === "system";
                  return (
                    <tr key={item.incident_id}>
                      <td>
                        <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
                          <StatusBadge tone={isSystem ? "info" : "warning"}>
                            {isSystem ? "Hệ thống tự báo" : "Doanh nghiệp báo lỗi"}
                          </StatusBadge>
                          <span style={{ fontSize: 12, color: "var(--text-muted, #64748b)" }}>
                            {formatIncidentCategory(item.category)}
                            {item.error_code ? ` · ${item.error_code}` : ""}
                            {item.occurrences > 1 ? ` (×${item.occurrences})` : ""}
                          </span>
                        </div>
                      </td>
                      <td>
                        <strong>{item.tenant_name || "Toàn nền tảng"}</strong>
                        {item.reporter_email && (
                          <div className="hd-tenant-meta">{item.reporter_email}</div>
                        )}
                      </td>
                      <td>
                        <strong>{item.title}</strong>
                        <div className="hd-tenant-meta" style={{ whiteSpace: "normal", maxWidth: 420 }}>
                          {item.details}
                        </div>
                        {item.resolution_note && (
                          <div style={{ fontSize: 12, color: "#047857", marginTop: 4 }}>
                            Phản hồi xử lý: {item.resolution_note}
                          </div>
                        )}
                      </td>
                      <td className="hd-col-status">
                        <StatusBadge
                          tone={!isOpen ? "success" : item.severity === "critical" ? "danger" : "warning"}
                          dot
                        >
                          {!isOpen
                            ? "Đã xử lý"
                            : item.severity === "critical"
                              ? "Nghiêm trọng"
                              : "Đang mở"}
                        </StatusBadge>
                      </td>
                      <td className="hd-col-actions">
                        {isOpen ? (
                          <button
                            type="button"
                            className="primary-button"
                            style={{ padding: "6px 10px", fontSize: 12.5 }}
                            disabled={busyId === item.incident_id}
                            onClick={() => void resolveIncident(item)}
                          >
                            <Check size={14} aria-hidden="true" /> Đánh dấu đã xử lý
                          </button>
                        ) : (
                          <span style={{ fontSize: 12, color: "var(--text-muted, #64748b)" }}>
                            Hoàn tất
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
