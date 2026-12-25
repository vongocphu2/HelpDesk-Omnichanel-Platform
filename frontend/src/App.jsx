import {
  getTicketTriage,
  getTicketStatus,
  getTicketPriorityLabel,
  normalizeTicketStatus,
  normalizeTicketPriority,
} from "./services/ticket-triage.js";
import { ticketService, watchTickets } from "./services/ticket.service.js";
import { connectInboxSocket } from "./services/socket.js";
import { authService } from "./services/auth.js";
import { normalizeMessage, normalizeMessages } from "./services/ticketConversationApi.js";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import SettingsPage from "./SettingsPage.jsx";
import PlatformOverview from "./PlatformOverview.jsx";
import AssignTicketModal from "./AssignTicketModal.jsx";
import CustomerPortal from "./pages/CustomerPortal.jsx";
import DemoStorefront from "./pages/DemoStorefront.jsx";
import RegisterWorkspace from "./pages/RegisterWorkspace.jsx";
import LandingPage from "./pages/LandingPage.jsx";
import { FeedbackBanner } from "./components/ui/Primitives.jsx";
import api from "./services/api.js";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Bell,
  BookOpen,
  Building2,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  FileText,
  Eye,
  EyeOff,
  Globe2,
  Headset,
  Inbox,
  LayoutDashboard,
  LockKeyhole,
  Mail,
  MessageCircle,
  LogOut,
  Menu,
  MoreHorizontal,
  Moon,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Smile,
  Users,
  UserRound,
  Sun,
  Trash2,
  X,
} from "lucide-react";

const navigation = [
  { label: "Dashboard", title: "Báo cáo", icon: LayoutDashboard },
  { label: "Unified Inbox", title: "Hộp thư", icon: Inbox },
  { label: "Ticket List", title: "Danh sách yêu cầu", icon: FileText },
  { label: "Settings", title: "Cài đặt", icon: Settings },
];

const teamMembers = [
  { name: "Võ Ngọc Phú", email: "admin@example.com", role: "admin", roleLabel: "Quản trị viên", initials: "NP", color: "mint" },
  { name: "Võ Thị Thu Lộc", email: "manager@example.com", role: "manager", roleLabel: "Quản lý CSKH", initials: "TL", color: "peach" },
  { name: "Võ Hồng Phúc", email: "agent@example.com", role: "agent", roleLabel: "Nhân viên CSKH", initials: "HP", color: "lilac" },
  { name: "Trương Đình Thảo Đoan", email: "thaodoan29082005@gmail.com", role: "agent", roleLabel: "Nhân viên CSKH", initials: "TĐ", color: "blue" },
];

const DashboardCharts = lazy(() => import("./DashboardCharts.jsx"));

const AVATAR_TONES = ["mint", "blue", "peach", "lilac"];

function computeInitials(name, fallback = "?") {
  const clean = String(name || "").trim();
  if (!clean) return fallback;
  return (
    clean
      .split(/\s+/)
      .slice(-2)
      .map((part) => part[0])
      .join("")
      .toLocaleUpperCase("vi-VN") || fallback
  );
}

function getAssigneeDisplay(identity) {
  const raw = String(identity || "").trim();
  if (!raw || raw.toLowerCase() === "chưa phân công") {
    return {
      name: "Chưa phân công",
      initials: "?",
      color: "slate",
      unassigned: true,
    };
  }
  const known = teamMembers.find(
    (member) =>
      member.name === raw ||
      member.initials === raw ||
      member.email === raw,
  );
  if (known) {
    return { ...known, unassigned: false };
  }
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
  }
  return {
    name: raw,
    initials: computeInitials(raw, "NV"),
    color: AVATAR_TONES[hash % AVATAR_TONES.length],
    unassigned: false,
  };
}

function getUserDisplay(user) {
  const roleKey = String(user?.role || "admin").toLowerCase();
  const roleLabel =
    roleKey === "platform_admin"
      ? "Quản trị nền tảng"
      : roleKey === "admin"
        ? "Quản trị viên"
        : roleKey === "manager"
          ? "Quản lý CSKH"
          : "Nhân viên CSKH";
  const matchedByEmail = user?.email
    ? teamMembers.find((m) => m.email.toLowerCase() === String(user.email).toLowerCase())
    : null;
  const matchedByRole = teamMembers.find((m) => m.role === roleKey);
  const rawName = user?.full_name || user?.name || "";
  const isGenericSeedName = /^sprint\s*4\s*test/i.test(rawName);
  const name =
    (!isGenericSeedName && rawName) ||
    matchedByEmail?.name ||
    matchedByRole?.name ||
    "Võ Ngọc Phú";
  const member =
    teamMembers.find((m) => m.name === name) ||
    matchedByEmail ||
    matchedByRole ||
    teamMembers[0];
  const initials =
    name
      .trim()
      .split(/\s+/)
      .map((w) => w[0])
      .slice(-2)
      .join("")
      .toUpperCase() || member.initials;
  return {
    name,
    email: user?.email || member.email,
    roleKey,
    roleLabel,
    initials,
    color: member.color || "mint",
    avatarUrl: user?.avatar_url || null,
  };
}

function ChannelIcon({ channel, size = 14 }) {
  const Icon =
    channel === "Email" ? Mail : channel === "Telegram" ? Send : Globe2;
  return <Icon size={size} aria-hidden="true" />;
}

function parseDate(dateInput) {
  if (!dateInput) return null;
  if (dateInput instanceof Date) return isNaN(dateInput.getTime()) ? null : dateInput;
  let str = String(dateInput).trim();
  if (!str) return null;
  // Chuẩn hóa chuỗi ngày giờ từ server nếu thiếu hậu tố Z (múi giờ UTC)
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(str) && !str.endsWith("Z") && !/[+-]\d{2}:?\d{2}$/.test(str)) {
    str = str.replace(" ", "T") + "Z";
  }
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

function formatRelativeTime(dateInput) {
  const d = parseDate(dateInput);
  if (!d) return "Vừa xong";
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 0) return "Vừa xong";
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return "Vừa xong";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} giờ trước`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} ngày trước`;
}

function formatClockTime(dateInput) {
  const d = parseDate(dateInput) || new Date();
  return d.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatDateHeader(dateInput) {
  const d = parseDate(dateInput) || new Date();
  const timeStr = formatClockTime(d);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) {
    return `HÔM NAY, ${timeStr}`;
  }
  const dateStr = `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  return `${dateStr}, ${timeStr}`;
}

function calculateSla(ticketOrDate, isUrgentFallback = false) {
  const isObj = ticketOrDate && typeof ticketOrDate === "object" && !(ticketOrDate instanceof Date);
  const dateInput = isObj ? ticketOrDate.created_at : ticketOrDate;
  const priority = String(
    isObj ? ticketOrDate.priority || (isUrgentFallback ? "urgent" : "medium") : isUrgentFallback ? "urgent" : "medium",
  ).toLowerCase();
  const status = isObj ? String(ticketOrDate.status || "").toLowerCase() : "";
  const breachedAt = isObj ? ticketOrDate.sla_breached_at : null;
  const messages = isObj && Array.isArray(ticketOrDate.messages) ? ticketOrDate.messages : [];
  const hasAgentReply = messages.some((m) => m?.sender_type === "agent");
  const defaultMinutesByPriority = { urgent: 15, high: 30, medium: 60, low: 120 };
  const policyMinutes = Number(isObj ? ticketOrDate.sla?.response_minutes : 0);
  const totalMinutes =
    policyMinutes > 0 ? policyMinutes : defaultMinutesByPriority[priority] || 60;

  if (status === "resolved" || status === "closed" || hasAgentReply) {
    if (breachedAt) {
      return { sla: "Quá hạn SLA", slaPercent: 100 };
    }
    return { sla: `Đạt SLA (${totalMinutes}p)`, slaPercent: 100 };
  }

  if (breachedAt) {
    return { sla: "Quá hạn SLA", slaPercent: 100 };
  }

  const d = parseDate(dateInput);
  if (!d) return { sla: `Hạn ${totalMinutes} phút`, slaPercent: 10 };
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
  const remainingMinutes = totalMinutes - elapsedMinutes;
  if (remainingMinutes <= 0) {
    return { sla: "Quá hạn SLA", slaPercent: 100 };
  }
  const percent = Math.min(100, Math.round(((totalMinutes - remainingMinutes) / totalMinutes) * 100));
  if (remainingMinutes < 60) {
    return { sla: `Còn ${remainingMinutes} phút`, slaPercent: percent };
  }
  const hours = Math.floor(remainingMinutes / 60);
  const mins = remainingMinutes % 60;
  return { sla: `Còn ${hours} giờ ${mins > 0 ? `${mins}p` : ""}`.trim(), slaPercent: percent };
}

function sortTicketsUrgentFirst(a, b) {
  const bumpDiff = Number(Boolean(b.isAiBumped)) - Number(Boolean(a.isAiBumped));
  if (bumpDiff !== 0) return bumpDiff;
  const timeA = parseDate(a.created_at)?.getTime() || 0;
  const timeB = parseDate(b.created_at)?.getTime() || 0;
  return timeB - timeA;
}

function mapTicketCollaborators(rawCollaborators) {
  if (!Array.isArray(rawCollaborators)) return [];
  return rawCollaborators
    .map((item) => {
      const user = item?.user || item;
      const userId = item?.user_id || user?.user_id || "";
      if (!userId) return null;
      return {
        user_id: userId,
        full_name: user?.full_name || item?.full_name || "Nhân viên",
        email: user?.email || item?.email || "",
      };
    })
    .filter(Boolean);
}

function isTicketAssignedToUser(ticket, currentUser, fallbackName) {
  if (!ticket) return false;
  if (currentUser?.user_id) {
    const uid = String(currentUser.user_id).toLowerCase();
    if (ticket.assigneeId && String(ticket.assigneeId).toLowerCase() === uid) {
      return true;
    }
    if (
      Array.isArray(ticket.collaborators) &&
      ticket.collaborators.some((c) => String(c.user_id).toLowerCase() === uid)
    ) {
      return true;
    }
  }
  if (currentUser?.email && ticket.assigneeEmail) {
    return (
      String(ticket.assigneeEmail).toLowerCase() ===
      String(currentUser.email).toLowerCase()
    );
  }
  if (!ticket.assignee || ticket.assignee === "Chưa phân công") return false;
  const targetName = currentUser?.full_name || fallbackName || "";
  return Boolean(targetName && ticket.assignee === targetName);
}

function TicketFeedStatus({ state }) {
  if (state === "ready") return null;
  return <p className="ticket-feed-status" role="status">
    {state === "loading" ? "Đang tải yêu cầu…" : "Chưa cập nhật được dữ liệu. Hệ thống sẽ tự thử lại."}
  </p>;
}

function TriageBadge({ ticket }) {
  return <span
    className={"unified-sentiment sentiment-" + (ticket.sentiment || ticket.aiStatus || "skipped")}
    title={ticket.aiReason || ticket.sentimentLabel || "Chưa phân tích AI"}
  >
    {ticket.sentimentLabel || "Chưa phân tích AI"}
    {ticket.sentimentScore != null && <strong>{ticket.sentimentScore}</strong>}
  </span>;
}

function TriageDetails({ ticket }) {
  const [retrieving, setRetrieving] = useState(false);
  const [error, setError] = useState("");
  const recheck = async () => {
    setRetrieving(true);
    setError("");
    try {
      await ticketService.reTriage(ticket.id);
    } catch (err) {
      setError(err.response?.data?.message || "Chưa phân tích được ticket.");
    } finally {
      setRetrieving(false);
    }
  };
  return <section className="ticket-detail-panel ai-triage-details" aria-label="Kết quả phân tích AI">
    <h3><Sparkles size={15} /> Kết quả phân tích AI</h3>
    <TriageBadge ticket={ticket} />
    {['pending', 'failed'].includes(ticket.aiStatus) && !['closed', 'resolved'].includes(normalizeTicketStatus(ticket.status)) &&
      <button type="button" onClick={recheck} disabled={retrieving}>{retrieving ? "Đang phân tích…" : "Phân tích lại (chỉ tạo nháp)"}</button>}
    {error && <p role="alert">{error}</p>}
    {ticket.autoPilotAction === 'auto_resolved' && <p>Auto-Pilot đã gửi phản hồi và giải quyết yêu cầu.</p>}
    {ticket.autoPilotAction === 'escalated_to_agent' && <p>Yêu cầu đã được chuyển cho nhân viên xử lý.</p>}
    {ticket.aiReason && <p>{ticket.aiReason}</p>}
    {ticket.urgencyScore != null && <p>Mức khẩn cấp AI đánh giá · {ticket.urgencyScore}</p>}
    {ticket.aiKeywords?.length > 0 && <p>Dấu hiệu nhận diện · {ticket.aiKeywords.join(" · ")}</p>}
    {ticket.aiModel && <p className="ai-model-name">Mô hình · {ticket.aiModel}</p>}
    {ticket.ragMode && ticket.ragMode !== "none" && (
      <div className={`ai-rag-audit${ticket.ragMode === "vector" ? "" : " is-fallback"}`}>
        <div className="ai-rag-audit-head">
          <strong className="ai-rag-audit-title">
            {ticket.ragMode === "vector"
              ? "Vector RAG (Cosine 768d)"
              : "Chế độ dự phòng (Keyword)"}
          </strong>
          {ticket.ragTopScore != null && (
            <span className="ai-rag-audit-score">
              {ticket.ragMode === "vector"
                ? `${Number(ticket.ragTopScore).toFixed(3)} / ${Number(ticket.ragThresholdUsed ?? 0.65).toFixed(2)}`
                : `${ticket.ragTopScore} từ khóa`}
            </span>
          )}
        </div>
        {Array.isArray(ticket.ragMatchedChunks) && ticket.ragMatchedChunks.length > 0 && (
          <div className="ai-rag-audit-list">
            <span className="ai-rag-audit-caption">
              Top-{ticket.ragMatchedChunks.length} đoạn tri thức đối chiếu:
            </span>
            {ticket.ragMatchedChunks.map((ch, idx) => {
              const chunkLabel = ch.title || ch.chunk_id || `Đoạn #${idx + 1}`;
              return (
                <div
                  key={ch.chunk_id || idx}
                  className={`ai-rag-chunk-row${ch.used ? " is-used" : ""}`}
                >
                  <span className="ai-rag-chunk-title" title={chunkLabel}>
                    {ch.used ? "✓ " : ""}
                    {chunkLabel}
                  </span>
                  <strong className="ai-rag-chunk-score">
                    {ticket.ragMode === "vector"
                      ? Number(ch.score).toFixed(3)
                      : `${ch.score} kw`}
                  </strong>
                </div>
              );
            })}
          </div>
        )}
      </div>
    )}
    <p className={ticket.isAiBumped ? "ai-bump-label" : "ai-model-name"}>
      {ticket.isAiBumped ? "AI đã nâng ưu tiên lên khẩn cấp" : "Ưu tiên tiêu chuẩn (AI chưa nâng khẩn cấp)"}
    </p>
  </section>;
}

function formatOrderAmount(amount, currency = "VND") {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return "Chưa có giá";
  try {
    return new Intl.NumberFormat("vi-VN", {
      style: "currency",
      currency: currency || "VND",
      maximumFractionDigits: 0,
    }).format(numericAmount);
  } catch {
    return `${numericAmount.toLocaleString("vi-VN")} ${currency || "VND"}`;
  }
}

function OrderCard({ order }) {
  const items = Array.isArray(order?.items) ? order.items : [];
  return (
    <section className="ticket-detail-panel order-card" aria-label="Thông tin đơn hàng">
      <h3>
        <FileText size={15} /> Đơn hàng
      </h3>
      {order ? (
        <>
          <div className="ticket-detail-panel-row">
            <span>Mã đơn</span>
            <strong>{order.external_order_id || "Chưa có mã"}</strong>
          </div>
          <div className="ticket-detail-panel-row">
            <span>Trạng thái</span>
            <strong>{order.status || "Chưa cập nhật"}</strong>
          </div>
          <div className="ticket-detail-panel-row">
            <span>Tổng tiền</span>
            <strong>{formatOrderAmount(order.total_amount, order.currency)}</strong>
          </div>
          {items.length > 0 ? (
            <ul className="order-items">
              {items.map((item, index) => (
                <li key={`${item.sku || item.name || "item"}-${index}`}>
                  <span>
                    <strong>{item.name || "Sản phẩm"}</strong>
                    <small>{item.sku || "Không có SKU"} · SL {item.qty ?? 0}</small>
                  </span>
                  <strong>{formatOrderAmount(item.price, order.currency)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="order-empty">Đơn hàng chưa có sản phẩm.</p>
          )}
        </>
      ) : (
        <p className="order-empty">Ticket này chưa liên kết đơn hàng.</p>
      )}
    </section>
  );
}

function mergeConversationMessages(existing = [], incoming = []) {
  const byId = new Map();
  for (const rawItem of [...existing, ...incoming]) {
    const item = normalizeMessage(rawItem);
    if (!item || typeof item !== "object") continue;
    const key =
      item.message_id ||
      `${item.sender_type || "msg"}-${item.created_at || ""}-${item.content || ""}`;
    const prev = byId.get(key);
    byId.set(key, {
      ...prev,
      ...item,
      sender_name: item.sender_name || prev?.sender_name || null,
      attachments: item.attachments ?? prev?.attachments ?? null,
      source_channel: item.source_channel || prev?.source_channel || null,
      deliveryWarning: item.deliveryWarning ?? prev?.deliveryWarning ?? null,
    });
  }
  return Array.from(byId.values()).sort((a, b) => {
    const tA = parseDate(a.created_at)?.getTime() || 0;
    const tB = parseDate(b.created_at)?.getTime() || 0;
    return tA - tB;
  });
}

function normalizeChannelKey(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "telegram") return "telegram";
  if (raw === "email") return "email";
  return "web";
}

function formatChannelLabel(value) {
  const key = normalizeChannelKey(value);
  if (key === "telegram") return "Telegram";
  if (key === "email") return "Email";
  return "Web";
}

function InboxScreen({ initialQuery = "", currentUser, onDetailOpenChange }) {
  const userDisplay = getUserDisplay(currentUser);
  const currentAgent = userDisplay.name;
  const canAssign =
    userDisplay.roleKey === "admin" || userDisplay.roleKey === "manager";
  const [feedState, setFeedState] = useState("loading");
  const [ticketList, setTicketList] = useState([]);
  const [serverTotal, setServerTotal] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);
  const [tabCounts, setTabCounts] = useState(null);
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [query, setQuery] = useState(initialQuery);
  const [activeFilter, setActiveFilter] = useState("Tất cả");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("ALL");
  const [sentimentFilter, setSentimentFilter] = useState("ALL");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [selectedTicketId, setSelectedTicketId] = useState(null);
  const [assignmentTicket, setAssignmentTicket] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionFeedback, setActionFeedback] = useState(null);
  const [conversationMessages, setConversationMessages] = useState([]);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [conversationError, setConversationError] = useState(null);
  const [sendingReply, setSendingReply] = useState(false);
  const [replyChannel, setReplyChannel] = useState("");
  const [draft, setDraft] = useState("");
  const [replyAttachment, setReplyAttachment] = useState(null);
  const [lightboxImage, setLightboxImage] = useState(null);
  const [draftFromAi, setDraftFromAi] = useState(false);
  const [aiDraftOpen, setAiDraftOpen] = useState(false);
  const [aiDraftByTicket, setAiDraftByTicket] = useState({});
  const [aiDraftLoading, setAiDraftLoading] = useState(false);
  const [aiDraftError, setAiDraftError] = useState(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [remoteTypingLabel, setRemoteTypingLabel] = useState("");
  const socketClientRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const agentTypingLastSentRef = useRef(0);
  const agentTypingIdleRef = useRef(null);
  const selectedTicketRef = useRef(null);
  const composerTextareaRef = useRef(null);
  const replyAttachInputRef = useRef(null);
  const timelineEndRef = useRef(null);

  const isRenderableAttachmentImage = (value) =>
    typeof value === "string" &&
    (value.startsWith("data:image/") ||
      /\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(value) ||
      (value.startsWith("http") && !value.toLowerCase().endsWith(".pdf")));

  const prepareReplyAttachmentFile = async (file) => {
    if (!file) return;
    const allowed = new Set([
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
      "application/pdf",
    ]);
    const mime = (file.type || "").toLowerCase();
    if (!allowed.has(mime)) {
      setActionFeedback({
        type: "warning",
        text: "Chỉ hỗ trợ đính kèm ảnh PNG, JPG, WEBP, GIF hoặc tệp PDF.",
      });
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setActionFeedback({
        type: "warning",
        text: "Tệp đính kèm quá lớn (tối đa 12 MB cho ảnh, 5 MB cho PDF).",
      });
      return;
    }
    if (mime === "application/pdf" && file.size > 5 * 1024 * 1024) {
      setActionFeedback({
        type: "warning",
        text: "Tệp PDF vượt quá giới hạn 5 MB.",
      });
      return;
    }

    const rawDataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Không đọc được tệp đính kèm."));
      reader.readAsDataURL(file);
    });

    let finalDataUrl = rawDataUrl;
    const isImage = mime.startsWith("image/");
    if (isImage && mime !== "image/gif" && file.size > 1_200_000) {
      finalDataUrl = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          try {
            const maxDim = 1280;
            let { width, height } = img;
            if (width > maxDim || height > maxDim) {
              const ratio = Math.min(maxDim / width, maxDim / height);
              width = Math.max(1, Math.round(width * ratio));
              height = Math.max(1, Math.round(height * ratio));
            }
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              resolve(rawDataUrl);
              return;
            }
            ctx.drawImage(img, 0, 0, width, height);
            const outMime = mime === "image/png" ? "image/png" : "image/jpeg";
            let compressed = canvas.toDataURL(outMime, 0.82);
            if (compressed.length > 2_000_000 && outMime === "image/png") {
              compressed = canvas.toDataURL("image/jpeg", 0.8);
            }
            resolve(compressed);
          } catch {
            resolve(rawDataUrl);
          }
        };
        img.onerror = () => resolve(rawDataUrl);
        img.src = rawDataUrl;
      });
    }

    setReplyAttachment({
      dataUrl: finalDataUrl,
      name: file.name || (isImage ? "hinh-anh.png" : "tai-lieu.pdf"),
      isImage,
    });
    setActionFeedback(null);
  };

  useEffect(() => {
    setReplyAttachment(null);
    if (replyAttachInputRef.current) {
      replyAttachInputRef.current.value = "";
    }
  }, [selectedTicketId]);

  useEffect(() => {
    onDetailOpenChange?.(Boolean(selectedTicketId));
    return () => onDetailOpenChange?.(false);
  }, [selectedTicketId, onDetailOpenChange]);

  useEffect(() => {
    if (selectedTicketId) {
      timelineEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [selectedTicketId, conversationMessages.length]);

  useEffect(() => {
    setQuery(initialQuery);
    setPage(1);
  }, [initialQuery]);

  const effectivePriorityParam =
    priorityFilter !== "ALL" && priorityFilter !== "AI_BUMP"
      ? priorityFilter
      : activeFilter === "Khẩn cấp" && priorityFilter === "ALL"
        ? "urgent"
        : undefined;
  const effectiveBumpedParam =
    priorityFilter === "AI_BUMP" ? "true" : undefined;
  const effectiveStatusParam =
    statusFilter !== "ALL" ? statusFilter : undefined;
  const effectiveSentimentParam =
    sentimentFilter !== "ALL" ? sentimentFilter : undefined;
  const effectiveSearchParam = query.trim() || undefined;
  const effectiveAssignedAgentId =
    activeFilter === "Của tôi" && currentUser?.user_id
      ? currentUser.user_id
      : undefined;
  const effectiveUnassigned =
    activeFilter === "Chưa phân công" ? "true" : undefined;

  useEffect(
    () =>
      watchTickets(
        {
          page,
          limit: 20,
          status: effectiveStatusParam,
          priority: effectivePriorityParam,
          is_urgent_bumped: effectiveBumpedParam,
          sentiment_label: effectiveSentimentParam,
          search: effectiveSearchParam,
          assigned_agent_id: effectiveAssignedAgentId,
          unassigned: effectiveUnassigned,
          sort: "latest",
        },
        (items, meta) => {
          const mapped = items.map((rt) => {
            const custName =
              rt.customer?.full_name ||
              rt.customer_name ||
              rt.customer?.name ||
              "Khách hàng";
            const rawInitials = custName
              ? custName
                .trim()
                .split(/\s+/)
                .map((w) => w[0])
                .slice(-2)
                .join("")
                .toUpperCase()
              : "KH";
            const sortedMsgs = Array.isArray(rt.messages)
              ? [...rt.messages].sort(
                (a, b) =>
                  (parseDate(a.created_at)?.getTime() || 0) -
                  (parseDate(b.created_at)?.getTime() || 0),
              )
              : [];
            const firstMsg =
              rt.description ||
              sortedMsgs[0]?.content ||
              "";
            const latestMsg =
              sortedMsgs[sortedMsgs.length - 1]?.content ||
              firstMsg;
            const attachment =
              sortedMsgs[0]?.attachments ||
              sortedMsgs.find((m) => m.attachments)?.attachments ||
              rt.attachment_url ||
              null;
            const apiStatus = normalizeTicketStatus(rt.status);
            const apiPriority = normalizeTicketPriority(rt.priority);
            const isUrgent =
              Boolean(rt.is_urgent_bumped) || apiPriority === "urgent";
            return {
              ...getTicketTriage(rt),
              id:
                rt.ticket_code ||
                rt.ticket_id ||
                rt.id ||
                "Ticket",
              ticketUuid: rt.ticket_id || rt.id || "",
              isUrgentBumped: rt.is_urgent_bumped === true,
              orderMetadata: rt.order_metadata || null,
              customer: custName,
              initials: rawInitials || "KH",
              email:
                rt.customer?.email ||
                rt.customer_email ||
                "customer@example.com",
              phone:
                rt.customer?.phone ||
                rt.customer_phone ||
                "+84 900 000 000",
              company: rt.customer?.company || "Khách hàng cá nhân",
              plan: rt.customer?.plan || "Gói tiêu chuẩn",
              subject: rt.subject || "Yêu cầu hỗ trợ",
              channel:
                rt.channel?.channel_type === "telegram" ||
                  rt.channel_type === "telegram"
                  ? "Telegram"
                  : rt.channel?.channel_type === "email" ||
                    rt.channel_type === "email"
                    ? "Email"
                    : "Web Form",
              lastActiveChannel: normalizeChannelKey(
                rt.last_active_channel ||
                  rt.channel?.channel_type ||
                  rt.channel_type,
              ),
              channelTone:
                rt.channel?.channel_type === "telegram" ||
                  rt.channel_type === "telegram"
                  ? "indigo"
                  : rt.channel?.channel_type === "email" ||
                    rt.channel_type === "email"
                    ? "sky"
                    : "teal",
              priority: apiPriority,
              priorityLabel: getTicketPriorityLabel(
                apiPriority,
                Boolean(rt.is_urgent_bumped),
              ),
              ragMode: rt.rag_mode || null,
              ragTopScore: rt.rag_top_score ?? null,
              ragThresholdUsed: rt.rag_threshold_used ?? null,
              ragMatchedChunks: Array.isArray(rt.rag_matched_chunks)
                ? rt.rag_matched_chunks
                : [],
              priorityTone: isUrgent
                ? "urgent"
                : apiPriority === "high"
                  ? "high"
                  : "normal",
              status: apiStatus,
              assigneeId:
                rt.assigned_agent_id || rt.assigned_agent?.user_id || "",
              assigneeEmail: rt.assigned_agent?.email || "",
              assignee:
                rt.assigned_agent?.full_name ||
                rt.assignee?.name ||
                rt.assignee_name ||
                "",
              collaborators: mapTicketCollaborators(rt.collaborators),
              created_at: rt.created_at || new Date().toISOString(),
              time: formatRelativeTime(rt.created_at),
              sla: calculateSla(rt, isUrgent).sla,
              slaPercent: calculateSla(rt, isUrgent).slaPercent,
              preview: latestMsg
                ? latestMsg.slice(0, 75) + (latestMsg.length > 75 ? "..." : "")
                : rt.subject || "Yêu cầu hỗ trợ",
              message:
                firstMsg ||
                rt.subject ||
                "Khách hàng không để lại nội dung chi tiết.",
              attachment,
              autoPilotAction: rt.auto_pilot_action,
              draftReply: rt.ai_draft_reply ? String(rt.ai_draft_reply).trim() : "",
              ragMode: rt.rag_mode || null,
              ragTopScore: rt.rag_top_score ?? null,
              ragThresholdUsed: rt.rag_threshold_used ?? null,
              ragMatchedChunks: Array.isArray(rt.rag_matched_chunks)
                ? rt.rag_matched_chunks
                : [],
            };
          });
          const sortLatest = (a, b) =>
            (parseDate(b.created_at)?.getTime() || 0) -
            (parseDate(a.created_at)?.getTime() || 0);
          setTicketList(mapped.sort(sortLatest));
          setServerTotal(meta?.total ?? mapped.length);
          setServerTotalPages(Math.max(1, meta?.totalPages ?? 1));
          if (meta?.tabCounts) setTabCounts(meta.tabCounts);
          setFeedState("ready");
        },
        () => setFeedState("error"),
      ),
    [
      page,
      effectiveStatusParam,
      effectivePriorityParam,
      effectiveBumpedParam,
      effectiveSentimentParam,
      effectiveSearchParam,
      effectiveAssignedAgentId,
      effectiveUnassigned,
      refreshKey,
    ],
  );

  const selectedTicket = ticketList.find((t) => t.id === selectedTicketId);
  selectedTicketRef.current = selectedTicket || null;
  const selectedStatus = selectedTicket ? selectedTicket.status : "open";
  const selectedTicketUuid = selectedTicket?.ticketUuid || "";

  // Task 5.5 — Nạp lịch sử hội thoại gộp kênh từ API GET /tickets/:id/conversation
  useEffect(() => {
    setReplyChannel("");
    setRemoteTypingLabel("");
    if (!selectedTicketId) {
      setConversationMessages([]);
      setConversationError(null);
      setConversationLoading(false);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setConversationLoading(true);
    setConversationError(null);

    const loadConversation = async () => {
      try {
        const firstPage = await ticketService.getConversation(
          selectedTicketId,
          { page: 1, limit: 100 },
          { signal: controller.signal },
        );
        let allMsgs = normalizeMessages(firstPage?.messages);
        const totalPages = Number(firstPage?.totalPages || 1);
        for (let p = 2; p <= Math.min(totalPages, 10); p += 1) {
          if (cancelled) return;
          const nextPage = await ticketService.getConversation(
            selectedTicketId,
            { page: p, limit: 100 },
            { signal: controller.signal },
          );
          if (Array.isArray(nextPage?.messages)) {
            allMsgs = [...allMsgs, ...normalizeMessages(nextPage.messages)];
          }
        }
        if (!cancelled) {
          if (firstPage?.last_active_channel) {
            const nextCh = normalizeChannelKey(firstPage.last_active_channel);
            setTicketList((current) =>
              current.map((item) =>
                item.id === selectedTicketId
                  ? { ...item, lastActiveChannel: nextCh }
                  : item,
              ),
            );
          }
          setConversationMessages((prev) =>
            mergeConversationMessages(prev, allMsgs),
          );
          setConversationLoading(false);
        }
      } catch (err) {
        if (cancelled || err?.name === "CanceledError" || err?.code === "ERR_CANCELED") {
          return;
        }
        setConversationError(
          err?.response?.data?.message ||
          "Không tải được đầy đủ lịch sử hội thoại. Đang hiển thị nội dung tóm tắt.",
        );
        setConversationLoading(false);
      }
    };

    void loadConversation();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedTicketId]);

  // Task 5.6 — Kết nối Socket.IO realtime tới namespace /ws
  useEffect(() => {
    const token =
      typeof localStorage !== "undefined" ? localStorage.getItem("token") : null;
    if (!token) return undefined;

    const client = connectInboxSocket({
      token,
      onConnect: (isReconnect) => {
        setWsConnected(true);
        if (isReconnect) {
          setRefreshKey((k) => k + 1);
          const active = selectedTicketRef.current;
          if (active?.id) {
            ticketService
              .getConversation(active.id, { page: 1, limit: 100 })
              .then((res) => {
                if (Array.isArray(res?.messages)) {
                  setConversationMessages((prev) =>
                    mergeConversationMessages(prev, normalizeMessages(res.messages)),
                  );
                }
              })
              .catch(() => { });
          }
        }
      },
      onDisconnect: () => {
        setWsConnected(false);
      },
      onNewMessage: (payload) => {
        const previewText = payload.content
          ? payload.content.slice(0, 75) +
          (payload.content.length > 75 ? "..." : "")
          : "";
        let matchedInList = false;
        setTicketList((current) => {
          const updated = current.map((item) => {
            if (
              (payload.ticket_id && item.ticketUuid === payload.ticket_id) ||
              (payload.ticket_code && item.id === payload.ticket_code)
            ) {
              matchedInList = true;
              const nextActiveChannel =
                payload.sender_type === "customer" && payload.source_channel
                  ? normalizeChannelKey(payload.source_channel)
                  : item.lastActiveChannel;
              return {
                ...item,
                preview: previewText || item.preview,
                lastActiveChannel: nextActiveChannel,
              };
            }
            return item;
          });
          return updated.sort(sortTicketsUrgentFirst);
        });
        if (!matchedInList) {
          setRefreshKey((k) => k + 1);
        }

        const active = selectedTicketRef.current;
        if (
          active &&
          ((payload.ticket_id && active.ticketUuid === payload.ticket_id) ||
            (payload.ticket_code && active.id === payload.ticket_code))
        ) {
          setRemoteTypingLabel("");
          setConversationMessages((prev) =>
            mergeConversationMessages(prev, [
              normalizeMessage({
                message_id: payload.message_id,
                ticket_id: payload.ticket_id,
                ticket_code: payload.ticket_code,
                sender_type: payload.sender_type || "customer",
                sender_name:
                  payload.sender_type === "customer" ? active.customer : null,
                content: payload.content || "",
                attachments: payload.attachments || null,
                created_at: payload.created_at || new Date().toISOString(),
                is_ai_draft: Boolean(payload.is_ai_draft),
                source_channel: payload.source_channel || null,
              }),
            ]),
          );
        }
      },
      onTicketUpdated: (payload) => {
        let matched = false;
        let assigneeChanged = false;
        setTicketList((current) => {
          const next = current.map((item) => {
            if (
              (payload.ticket_id && item.ticketUuid === payload.ticket_id) ||
              (payload.ticket_code && item.id === payload.ticket_code)
            ) {
              matched = true;
              const nextStatus = payload.status
                ? normalizeTicketStatus(payload.status)
                : item.status;
              const nextPriority = payload.priority
                ? normalizeTicketPriority(payload.priority)
                : item.priority;
              const nextBumped =
                payload.is_urgent_bumped !== undefined
                  ? Boolean(payload.is_urgent_bumped)
                  : Boolean(item.isAiBumped);
              const isUrgent = nextBumped || nextPriority === "urgent";
              if (
                (payload.assigned_agent_id !== undefined &&
                  payload.assigned_agent_id !== item.assigneeId) ||
                Array.isArray(payload.collaborator_ids)
              ) {
                assigneeChanged = true;
              }
              return {
                ...item,
                status: nextStatus,
                priority: nextPriority,
                isAiBumped: nextBumped,
                isUrgentBumped: nextBumped,
                priorityLabel: getTicketPriorityLabel(nextPriority, nextBumped),
                priorityTone: isUrgent
                  ? "urgent"
                  : nextPriority === "high"
                    ? "high"
                    : "normal",
                assigneeId:
                  payload.assigned_agent_id !== undefined
                    ? payload.assigned_agent_id || ""
                    : item.assigneeId,
                assignee:
                  payload.assigned_agent_id === null ? "" : item.assignee,
              };
            }
            return item;
          });
          return next.sort(
            (a, b) =>
              (parseDate(b.created_at)?.getTime() || 0) -
              (parseDate(a.created_at)?.getTime() || 0),
          );
        });
        if (!matched || assigneeChanged) {
          setRefreshKey((k) => k + 1);
        }
        // Nếu Agent vừa bị gỡ phân công / gỡ đồng hỗ trợ khỏi ticket đang mở -> tự thoát về danh sách
        if (
          !canAssign &&
          currentUser?.user_id &&
          selectedId &&
          (payload.ticket_code === selectedId ||
            ticketList.find((t) => t.id === selectedId)?.ticketUuid ===
              payload.ticket_id)
        ) {
          const uid = String(currentUser.user_id).toLowerCase();
          const hasPrimary =
            payload.assigned_agent_id !== undefined
              ? String(payload.assigned_agent_id || "").toLowerCase() === uid
              : true;
          const hasCollab = Array.isArray(payload.collaborator_ids)
            ? payload.collaborator_ids.some((c) => String(c).toLowerCase() === uid)
            : false;
          if (
            (payload.assigned_agent_id !== undefined ||
              Array.isArray(payload.collaborator_ids)) &&
            !hasPrimary &&
            !hasCollab
          ) {
            setSelectedId("");
            setActionFeedback({
              type: "info",
              text: `Yêu cầu ${payload.ticket_code || selectedId} đã được chuyển phân công cho nhân viên khác.`,
            });
          }
        }
      },
      onTriageCompleted: (payload) => {
        setTicketList((current) => {
          const next = current.map((item) => {
            if (
              (payload.ticket_id && item.ticketUuid === payload.ticket_id) ||
              (payload.ticket_code && item.id === payload.ticket_code)
            ) {
              const triage = getTicketTriage({
                sentiment_label: payload.sentiment_label,
                urgency_score: payload.urgency_score,
                is_urgent_bumped: payload.is_urgent_bumped,
                ai_triage_status: "completed",
              });
              const nextPriority = payload.is_urgent_bumped
                ? "urgent"
                : item.priority;
              const isUrgent =
                Boolean(payload.is_urgent_bumped) || nextPriority === "urgent";
              return {
                ...item,
                ...triage,
                isUrgentBumped: payload.is_urgent_bumped === true,
                priority: nextPriority,
                priorityLabel: getTicketPriorityLabel(
                  nextPriority,
                  Boolean(payload.is_urgent_bumped),
                ),
                priorityTone: isUrgent
                  ? "urgent"
                  : nextPriority === "high"
                    ? "high"
                    : "normal",
              };
            }
            return item;
          });
          return next.sort(
            (a, b) =>
              (parseDate(b.created_at)?.getTime() || 0) -
              (parseDate(a.created_at)?.getTime() || 0),
          );
        });
        setRefreshKey((k) => k + 1);
      },
      onTyping: (payload) => {
        const active = selectedTicketRef.current;
        if (
          !active ||
          !((payload.ticket_id && active.ticketUuid === payload.ticket_id) ||
            (payload.ticket_code && active.id === payload.ticket_code))
        ) {
          return;
        }
        if (payload.sender_type === "agent") return;
        if (typingTimeoutRef.current) {
          clearTimeout(typingTimeoutRef.current);
          typingTimeoutRef.current = null;
        }
        if (payload.is_typing) {
          const label =
            payload.sender_type === "ai"
              ? "Trợ lý AI đang soạn phản hồi"
              : `${active.customer} đang nhập`;
          setRemoteTypingLabel(label);
          typingTimeoutRef.current = setTimeout(() => {
            setRemoteTypingLabel("");
          }, 9000);
        } else {
          setRemoteTypingLabel("");
        }
      },
    });

    socketClientRef.current = client;
    if (selectedTicketRef.current?.ticketUuid) {
      client.joinTicket(selectedTicketRef.current.ticketUuid);
    }

    return () => {
      socketClientRef.current = null;
      setWsConnected(false);
      client.disconnect();
    };
  }, [currentUser?.user_id]);

  // Tham gia / rời phòng ticket:<UUID> khi mở hoặc đổi ticket
  useEffect(() => {
    const client = socketClientRef.current;
    if (!client || !selectedTicketUuid) return undefined;
    client.joinTicket(selectedTicketUuid);
    return () => {
      client.leaveTicket(selectedTicketUuid);
    };
  }, [selectedTicketUuid]);

  const visibleTickets = ticketList
    .filter((ticket) => {
      const matchesFilter =
        activeFilter === "Khẩn cấp"
          ? ticket.priorityTone === "urgent"
          : activeFilter === "Chưa phân công"
            ? !ticket.assignee && !ticket.assigneeId
            : activeFilter === "Của tôi"
              ? isTicketAssignedToUser(ticket, currentUser, currentAgent)
              : true;
      const matchesStatus =
        statusFilter === "ALL" || ticket.status === statusFilter;
      const matchesPriority =
        priorityFilter === "ALL"
          ? true
          : priorityFilter === "AI_BUMP"
            ? Boolean(ticket.isAiBumped)
            : priorityFilter === "urgent"
              ? ticket.priorityTone === "urgent" || ticket.priority === "urgent"
              : ticket.priority === priorityFilter;
      const matchesSentiment =
        sentimentFilter === "ALL" || ticket.sentiment === sentimentFilter;
      return (
        matchesFilter && matchesStatus && matchesPriority && matchesSentiment
      );
    })
    .sort(
      (a, b) =>
        (parseDate(b.created_at)?.getTime() || 0) -
        (parseDate(a.created_at)?.getTime() || 0),
    );

  // Task 5.7 — Gọi API GET /tickets/:id/smart-reply lấy bản nháp AI thật
  const handleGenerateAiDraft = async (forceRefresh = false) => {
    if (!selectedTicket || aiDraftLoading) return;
    const cached =
      aiDraftByTicket[selectedTicket.id] ||
      (selectedTicket.draftReply
        ? { draft: selectedTicket.draftReply, model: selectedTicket.aiModel || null }
        : null);

    setAiDraftOpen(true);
    setAiDraftError(null);
    if (cached?.draft && !forceRefresh) {
      return;
    }

    setAiDraftLoading(true);
    try {
      const response = await api.get(
        `/tickets/${encodeURIComponent(selectedTicket.id)}/smart-reply`,
        { timeout: 60000 },
      );
      const result = response?.data?.data || response?.data || response;
      if (!result?.draft || !String(result.draft).trim()) {
        throw new Error("AI không trả về nội dung gợi ý hợp lệ.");
      }
      setAiDraftByTicket((prev) => ({
        ...prev,
        [selectedTicket.id]: {
          draft: String(result.draft).trim(),
          model: result.model || null,
          confidence: result.confidence ?? null,
          based_on_similar: Boolean(result.based_on_similar),
        },
      }));
    } catch (err) {
      const status = err?.response?.status;
      const serverMsg = err?.response?.data?.message;
      let friendlyMsg =
        (Array.isArray(serverMsg) ? serverMsg.join(". ") : serverMsg) ||
        err?.message ||
        "Không thể tạo gợi ý AI lúc này.";
      if (status === 503) {
        friendlyMsg =
          "Dịch vụ gợi ý AI hiện chưa sẵn sàng (503). Vui lòng kiểm tra cấu hình hoặc hạn mức AI.";
      } else if (status === 504 || err?.code === "ECONNABORTED") {
        friendlyMsg = "Dịch vụ AI phản hồi quá chậm (504). Vui lòng thử lại.";
      } else if (status === 502) {
        friendlyMsg = "AI không tạo được bản nháp hợp lệ (502). Vui lòng thử lại.";
      }
      setAiDraftError(friendlyMsg);
    } finally {
      setAiDraftLoading(false);
    }
  };

  // Task 5.4 & 5.5 — Gửi phản hồi qua POST /tickets/:id/reply (hỗ trợ ảnh đính kèm đa kênh)
  const sendReply = async (event) => {
    event.preventDefault();
    if (!selectedTicket || sendingReply) return;
    const content = draft.trim();
    const attachmentToSend = replyAttachment?.dataUrl || undefined;
    if (!content && !attachmentToSend) return;

    setSendingReply(true);
    setActionFeedback(null);
    try {
      const result = await ticketService.sendReply(selectedTicket.id, {
        content,
        attachment_url: attachmentToSend,
        is_ai_draft: draftFromAi,
        reply_channel: replyChannel || undefined,
      });
      const actualChannelKey = normalizeChannelKey(
        result?.channel ||
          replyChannel ||
          selectedTicket.lastActiveChannel ||
          selectedTicket.channel,
      );
      const actualChannelLabel = formatChannelLabel(actualChannelKey);
      const deliveryFailed = result?.delivered === false;
      const warningNote = deliveryFailed
        ? result?.delivery_note ||
        `Đã lưu vào CSDL nhưng kênh ${actualChannelLabel} chưa xác nhận gửi thành công.`
        : null;

      const displayContent = content || "Nhân viên CSKH đã gửi hình ảnh đính kèm.";
      setConversationMessages((prev) =>
        mergeConversationMessages(prev, [
          {
            message_id: result?.message_id || `local-${Date.now()}`,
            sender_type: "agent",
            sender_name: currentAgent,
            content: displayContent,
            attachments: result?.attachments || attachmentToSend || null,
            created_at: new Date().toISOString(),
            is_ai_draft: draftFromAi,
            source_channel: actualChannelKey,
            deliveryWarning: warningNote,
          },
        ]),
      );

      setTicketList((current) =>
        current.map((item) =>
          item.id === selectedTicket.id
            ? {
              ...item,
              preview:
                displayContent.slice(0, 75) +
                (displayContent.length > 75 ? "..." : ""),
            }
            : item,
        ),
      );

      setDraft("");
      setDraftFromAi(false);
      setReplyAttachment(null);
      if (replyAttachInputRef.current) {
        replyAttachInputRef.current.value = "";
      }
      socketClientRef.current?.emitTyping?.(selectedTicket.ticketUuid, selectedTicket.id, false);

      if (deliveryFailed) {
        setActionFeedback({
          type: "warning",
          text: `⚠️ Tin nhắn đã được lưu vào CSDL nhưng gửi qua kênh ${actualChannelLabel} chưa thành công. ${result?.delivery_note || ""}`.trim(),
        });
      } else {
        setActionFeedback({
          type: "success",
          text: attachmentToSend
            ? `Đã lưu và gửi phản hồi kèm tệp đính kèm qua kênh ${actualChannelLabel}.`
            : `Đã lưu và gửi phản hồi qua kênh ${actualChannelLabel}.`,
        });
      }
    } catch (error) {
      const msg =
        error?.response?.data?.message ||
        error?.message ||
        "Không thể gửi phản hồi. Vui lòng thử lại.";
      setActionFeedback({
        type: "error",
        text: Array.isArray(msg) ? msg.join(". ") : msg,
      });
    } finally {
      setSendingReply(false);
    }
  };

  const handleStatusUpdate = async (nextStatus) => {
    if (!selectedTicket || actionLoading) return;
    const normalized = normalizeTicketStatus(nextStatus);
    setActionLoading(true);
    setActionFeedback(null);
    try {
      const updated = await ticketService.updateTicket(selectedTicket.id, {
        status: normalized,
      });
      const savedStatus = normalizeTicketStatus(
        updated?.status || updated?.data?.status || normalized,
      );
      setTicketList((current) =>
        current.map((item) =>
          item.id === selectedTicket.id
            ? { ...item, status: savedStatus }
            : item,
        ),
      );
      setRefreshKey((k) => k + 1);
      setActionFeedback({
        type: "success",
        text: `Đã lưu trạng thái "${getTicketStatus(savedStatus)}" vào CSDL.`,
      });
    } catch (error) {
      const msg =
        error.response?.data?.message ||
        error.message ||
        "Không thể cập nhật trạng thái ticket.";
      setActionFeedback({
        type: "error",
        text: Array.isArray(msg) ? msg.join(". ") : msg,
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleStatus = () => {
    if (!selectedTicket) return;
    const nextStatus = selectedStatus === "closed" ? "open" : "closed";
    void handleStatusUpdate(nextStatus);
  };

  const assignmentSaved = (updated) => {
    const payload = updated?.data || updated;
    const nextCollaborators = mapTicketCollaborators(payload?.collaborators);
    setTicketList((current) =>
      current.map((ticket) =>
        ticket.id === assignmentTicket.id
          ? {
              ...ticket,
              assigneeId:
                payload?.assigned_agent_id !== undefined
                  ? payload.assigned_agent_id || ""
                  : ticket.assigneeId,
              assignee:
                payload?.assigned_agent?.full_name !== undefined
                  ? payload.assigned_agent?.full_name || ""
                  : ticket.assignee,
              assigneeEmail:
                payload?.assigned_agent?.email !== undefined
                  ? payload.assigned_agent?.email || ""
                  : ticket.assigneeEmail,
              collaborators: Array.isArray(payload?.collaborators)
                ? nextCollaborators
                : ticket.collaborators,
            }
          : ticket,
      ),
    );
    setAssignmentTicket((prev) =>
      prev && prev.id === assignmentTicket.id
        ? {
            ...prev,
            assigneeId:
              payload?.assigned_agent_id !== undefined
                ? payload.assigned_agent_id || ""
                : prev.assigneeId,
            assignee:
              payload?.assigned_agent?.full_name !== undefined
                ? payload.assigned_agent?.full_name || ""
                : prev.assignee,
            collaborators: Array.isArray(payload?.collaborators)
              ? nextCollaborators
              : prev.collaborators,
          }
        : prev,
    );
    setRefreshKey((key) => key + 1);
    setActionFeedback({ type: "success", text: "Đã cập nhật phân công & đồng hỗ trợ." });
  };

  const activeAdvancedFilterCount =
    Number(statusFilter !== "ALL") +
    Number(priorityFilter !== "ALL") +
    Number(sentimentFilter !== "ALL");

  return (
    <section className="unified-inbox">
      {assignmentTicket && canAssign && <AssignTicketModal key={assignmentTicket.id} ticket={assignmentTicket}
        onClose={() => setAssignmentTicket(null)} onAssigned={assignmentSaved} />}
      {!selectedTicket ? (
        <div className="unified-queue">
          <div className="unified-queue-heading">
            <div>
              <span className="inbox-eyebrow">HỖ TRỢ KHÁCH HÀNG / HỘP THƯ</span>
              <h1>Hộp thư hợp nhất</h1>
              <p>
                {canAssign
                  ? "Ưu tiên những cuộc hội thoại cần được xử lý ngay."
                  : "Chỉ hiển thị các yêu cầu bạn đang phụ trách hoặc được thêm đồng hỗ trợ."}
              </p>
            </div>
            <div className="queue-live-status">
              <i className={wsConnected ? "ws-dot-online" : "ws-dot-reconnecting"} />{" "}
              {wsConnected ? "Trực tuyến (Realtime)" : "Hàng đợi trực tiếp"}{" "}
              <span>{serverTotal} yêu cầu</span>
            </div>
          </div>
          <div className="unified-queue-toolbar">
            <div className="unified-filter-tabs-wrap">
              <div
                className="unified-filter-tabs"
                role="tablist"
                aria-label="Lọc hàng đợi"
              >
                {(canAssign
                  ? ["Tất cả", "Khẩn cấp", "Chưa phân công", "Của tôi"]
                  : ["Tất cả", "Khẩn cấp"]
                ).map(label => {
                  const countByTab = {
                    "Tất cả": tabCounts?.all,
                    "Khẩn cấp": tabCounts?.urgent,
                    "Chưa phân công": tabCounts?.unassigned,
                    "Của tôi": tabCounts?.mine,
                  };
                  const unresolvedCount = countByTab[label];
                  const isUrgentTab = label === "Khẩn cấp";
                  return (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeFilter === label}
                      className={
                        activeFilter === label ? "unified-filter-active" : ""
                      }
                      key={label}
                      onClick={() => {
                        setActiveFilter(label);
                        setPage(1);
                      }}
                    >
                      {isUrgentTab && <span aria-hidden="true">🔥 </span>}
                      {label}
                      {unresolvedCount !== undefined && (
                        <span
                          className={`unified-filter-count${isUrgentTab && unresolvedCount > 0 ? " unified-filter-count-urgent" : ""}`}
                          title="Số yêu cầu chưa xử lý"
                        >
                          {unresolvedCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="unified-queue-search">
              <Search size={16} aria-hidden="true" />
              <input
                aria-label="Tìm trong hàng đợi"
                placeholder="Tìm mã yêu cầu, khách hàng..."
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
              />
            </label>
          </div>
          <button
            type="button"
            className={`inbox-filter-toggle-mobile ${mobileFiltersOpen || activeAdvancedFilterCount > 0 ? "inbox-filter-toggle-mobile--active" : ""}`}
            aria-expanded={mobileFiltersOpen}
            onClick={() => setMobileFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>Bộ lọc nâng cao</span>
            {activeAdvancedFilterCount > 0 && (
              <span className="inbox-filter-toggle-count">{activeAdvancedFilterCount}</span>
            )}
          </button>
          <div
            className={`advanced-filter-bar inbox-advanced-filter ${!mobileFiltersOpen ? "is-mobile-collapsed" : ""}`}
            aria-label="Bộ lọc hàng đợi nâng cao"
          >
            <select
              aria-label="Lọc trạng thái"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">Trạng thái: Tất cả</option>
              <option value="new">Mới</option>
              <option value="open">Đang mở</option>
              <option value="pending">Đang chờ</option>
              <option value="resolved">Đã giải quyết</option>
              <option value="closed">Đã đóng</option>
            </select>
            <select
              aria-label="Lọc độ ưu tiên"
              value={priorityFilter}
              onChange={(event) => {
                setPriorityFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">Ưu tiên: Tất cả</option>
              <option value="AI_BUMP">🔥 AI nâng khẩn cấp</option>
              <option value="urgent">Khẩn cấp</option>
              <option value="high">Cao</option>
              <option value="medium">Trung bình</option>
              <option value="low">Thấp</option>
            </select>
            <select
              aria-label="Lọc cảm xúc AI"
              value={sentimentFilter}
              onChange={(event) => {
                setSentimentFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">Cảm xúc AI: Tất cả</option>
              <option value="frustrated">😡 Bực bội / Tiêu cực</option>
              <option value="neutral">😐 Trung tính</option>
              <option value="positive">😊 Hài lòng / Tích cực</option>
            </select>
          </div>
          {activeAdvancedFilterCount > 0 && (
              <div className="active-filter-row inbox-active-filter-row">
                {statusFilter !== "ALL" && (
                  <span className="active-filter-pill">
                    Trạng thái: {getTicketStatus(statusFilter)}
                  </span>
                )}
                {priorityFilter !== "ALL" && (
                  <span className="active-filter-pill">
                    Ưu tiên:{" "}
                    {priorityFilter === "AI_BUMP"
                      ? "🔥 AI nâng khẩn cấp"
                      : getTicketPriorityLabel(priorityFilter, false)}
                  </span>
                )}
                {sentimentFilter !== "ALL" && (
                  <span className="active-filter-pill">
                    Cảm xúc:{" "}
                    {sentimentFilter === "frustrated"
                      ? "Bực bội"
                      : sentimentFilter === "positive"
                        ? "Hài lòng"
                        : "Trung tính"}
                  </span>
                )}
                <span className="active-filter-count">
                  {serverTotal} yêu cầu khớp
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter("ALL");
                    setPriorityFilter("ALL");
                    setSentimentFilter("ALL");
                    setPage(1);
                  }}
                >
                  <X size={13} /> Xóa bộ lọc
                </button>
              </div>
            )}
          <TicketFeedStatus state={feedState} />
          <div className="unified-ticket-list">
            {visibleTickets.map((ticket) => {
              const assigneeDisplay = getAssigneeDisplay(ticket.assignee);
              return (
                <button
                  type="button"
                  className={`unified-ticket-card ${ticket.priorityTone === "urgent"
                      ? "unified-ticket-urgent"
                      : ""
                    }`}
                  key={ticket.id}
                  onClick={() => {
                    setSelectedTicketId(ticket.id);
                    setAiDraftOpen(Boolean(ticket.draftReply || aiDraftByTicket[ticket.id]));
                    setAiDraftError(null);
                    setActionFeedback(null);
                  }}
                >
                  <span className="unified-ticket-topline">
                    <span className="unified-ticket-id">{ticket.id}</span>
                    {ticket.isUrgentBumped && (
                      <span className="urgent-flag">KHẨN CẤP</span>
                    )}
                    <span
                      className={`unified-channel-badge channel-tone-${ticket.channelTone}`}
                    >
                      {ticket.channel === "Email" ? (
                        <Mail size={13} />
                      ) : ticket.channel === "Telegram" ? (
                        <Send size={13} />
                      ) : (
                        <Globe2 size={13} />
                      )}
                      {ticket.channel}
                    </span>
                    <time>{ticket.time}</time>
                    <MoreHorizontal size={17} aria-hidden="true" />
                  </span>
                  <span className="unified-ticket-person">
                    <Avatar
                      initials={ticket.initials}
                      color={
                        ticket.priorityTone === "urgent" ? "peach" : "mint"
                      }
                    />
                    <strong>{ticket.customer}</strong>
                  </span>
                  <span className="unified-ticket-subject">
                    {ticket.subject}
                  </span>
                  <span className="unified-ticket-preview">
                    {ticket.preview}
                  </span>
                  <span className="unified-ticket-bottom">
                    <span
                      className={`unified-priority-badge priority-tone-${ticket.priorityTone}`}
                    >
                      {ticket.priorityLabel}
                    </span>
                    <TriageBadge ticket={ticket} />
                    <span className="unified-ticket-assignee">
                      <Avatar
                        initials={assigneeDisplay.initials}
                        color={assigneeDisplay.color}
                        small
                      />
                      {assigneeDisplay.name}
                    </span>
                    <span
                      className={`unified-ticket-status ${ticket.status === "closed" ? "is-closed" : ""
                        }`}
                    >
                      <i /> {getTicketStatus(ticket.status)}
                    </span>
                  </span>
                </button>
              );
            })}
            {visibleTickets.length === 0 && (
              <div className="unified-empty-state">
                <Inbox size={42} className="hd-empty-icon" />
                <h3 className="hd-empty-title">Hàng đợi hiện đang trống</h3>
                <p className="hd-empty-body">
                  Chưa có yêu cầu hỗ trợ nào khớp điều kiện. Khi khách hàng gửi
                  yêu cầu qua Cổng hỗ trợ, Email hoặc Telegram, yêu cầu mới sẽ tự động
                  hiển thị tại đây.
                </p>
              </div>
            )}
          </div>
          {serverTotalPages > 1 && (
            <footer className="ticket-pagination hd-ticket-pagination-wrap">
              <span>
                Trang {page} / {serverTotalPages} ({serverTotal} yêu cầu)
              </span>
              <nav aria-label="Phân trang hộp thư">
                <button
                  type="button"
                  className="pagination-arrow"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={15} /> Trước
                </button>
                <button
                  type="button"
                  className="pagination-arrow"
                  disabled={page >= serverTotalPages}
                  onClick={() =>
                    setPage((p) => Math.min(serverTotalPages, p + 1))
                  }
                >
                  Sau <ChevronRight size={15} />
                </button>
              </nav>
            </footer>
          )}
        </div>
      ) : (
        <div className="ticket-detail-view">
          <header className="ticket-detail-header">
            <div className="ticket-detail-header-inner">
              <div className="ticket-detail-title">
                <button
                  type="button"
                  className="detail-back-button"
                  onClick={() => setSelectedTicketId(null)}
                >
                  <ChevronLeft size={17} /> Quay lại
                </button>
                <div>
                  <span className="inbox-eyebrow">
                    CHI TIẾT YÊU CẦU / {selectedTicket.channel.toUpperCase()}
                  </span>
                  <h1>
                    <span>{selectedTicket.id}</span> —{" "}
                    {selectedTicket.subject.replace("...", "")}
                  </h1>
                </div>
              </div>
              <div className="ticket-detail-actions">
                <span
                  className={`detail-status-pill ${selectedStatus === "closed" ? "detail-status-closed" : ""
                    }`}
                >
                  <i /> {getTicketStatus(selectedStatus)}
                </span>
                <span
                  className={`detail-priority-pill ${selectedTicket.priorityTone !== "urgent"
                      ? "detail-priority-other"
                      : ""
                    }`}
                >
                  <i /> Ưu tiên: {selectedTicket.priorityLabel}
                </span>
                {canAssign && (
                  <button
                    type="button"
                    className="detail-assign-button"
                    disabled={actionLoading}
                    onClick={() => setAssignmentTicket(selectedTicket)}
                  >
                    <UserRound size={15} />{" "}
                    Phân công Agent
                  </button>
                )}
                <select
                  aria-label="Đổi trạng thái ticket"
                  className="detail-status-button"
                  disabled={actionLoading}
                  value={selectedStatus}
                  onChange={(e) => void handleStatusUpdate(e.target.value)}
                >
                  <option value="new">{getTicketStatus("new")}</option>
                  <option value="open">{getTicketStatus("open")}</option>
                  <option value="pending">{getTicketStatus("pending")}</option>
                  <option value="resolved">{getTicketStatus("resolved")}</option>
                  <option value="closed">{getTicketStatus("closed")}</option>
                </select>
                <button
                  type="button"
                  className="detail-status-button"
                  disabled={actionLoading}
                  onClick={handleToggleStatus}
                >
                  {selectedStatus === "closed" ? "Mở lại yêu cầu" : "Đóng yêu cầu"}
                </button>
                <span
                  className={`detail-ws-badge ${wsConnected ? "is-live" : "is-reconnecting"}`}
                  title={
                    wsConnected
                      ? "Đã kết nối WebSocket /ws nhận tin nhắn trực tuyến"
                      : "Đang tự động đồng bộ hàng đợi"
                  }
                >
                  <i /> {wsConnected ? "Trực tuyến" : "Đồng bộ"}
                </span>
              </div>
            </div>
          </header>
          {actionFeedback && (
            <p
              role={actionFeedback.type === "error" ? "alert" : "status"}
              className={`detail-feedback-banner detail-feedback-banner--${actionFeedback.type}`}
            >
              {actionFeedback.text}
            </p>
          )}

          <div className="ticket-detail-content">
            {/* CỘT TRÁI: TIMELINE HỘI THOẠI & SOẠN THẢO */}
            <div className="ticket-detail-main">
              <div className="ticket-timeline">
                <div className="timeline-date">
                  <span /> {formatDateHeader(selectedTicket.created_at)} <span />
                </div>
                {conversationError && (
                  <p className="conversation-inline-warning" role="status">
                    {conversationError}
                  </p>
                )}
                {conversationMessages.length > 0 ? (
                  conversationMessages.map((msg, idx) => {
                    const msgChannelKey = normalizeChannelKey(
                      msg.source_channel || selectedTicket.channel,
                    );
                    const msgChannelLabel = formatChannelLabel(msgChannelKey);
                    const msgAttachment =
                      msg.attachments ||
                      (idx === 0 && msg.sender_type === "customer"
                        ? selectedTicket.attachment
                        : null);
                    if (msg.sender_type === "agent" || msg.sender_type === "ai") {
                      return (
                        <article
                          className="agent-message"
                          key={msg.message_id || `${selectedTicket.id}-agent-${idx}`}
                        >
                          <div className="agent-message-bubble">
                            <div className="agent-message-head">
                              <strong>{msg.sender_type === "ai" ? "AI Auto-Pilot" : msg.sender_name || "Nhân viên CSKH"}</strong>
                              <span className="agent-message-badges">
                                <span className={`msg-channel-pill msg-channel-on-agent msg-channel-${msgChannelKey}`}>
                                  {msgChannelLabel}
                                </span>
                                {msg.is_ai_draft && msg.sender_type !== "ai" && (
                                  <span className="agent-ai-draft-pill">
                                    <Sparkles size={11} /> AI Draft
                                  </span>
                                )}
                              </span>
                            </div>
                            <p>{msg.content}</p>
                            {msgAttachment && (
                              <div
                                className="agent-attachment-card"
                                aria-label="Tệp đính kèm phản hồi"
                              >
                                {isRenderableAttachmentImage(msgAttachment) ? (
                                  <button
                                    type="button"
                                    className="attachment-img-trigger"
                                    title="Bấm để xem ảnh kích thước gốc"
                                    onClick={() => setLightboxImage(msgAttachment)}
                                  >
                                    <img
                                      src={msgAttachment}
                                      alt="Ảnh đính kèm phản hồi"
                                      className="customer-attachment-img"
                                    />
                                  </button>
                                ) : (
                                  <div className="customer-attachment-file-wrap">
                                    <FileText size={16} />
                                    <span>Tệp PDF đính kèm</span>
                                  </div>
                                )}
                              </div>
                            )}
                            <time
                              className={
                                msg.deliveryWarning ? "agent-time-warning" : ""
                              }
                              title={msg.deliveryWarning || undefined}
                            >
                              {formatClockTime(msg.created_at)} ·{" "}
                              {msg.deliveryWarning
                                ? "Đã lưu CSDL · Chưa gửi được kênh ngoài"
                                : msg.sender_type === "ai"
                                  ? `Auto-Pilot · ${msgChannelLabel}`
                                  : `Đã gửi (${msgChannelLabel})`}
                            </time>
                          </div>
                        </article>
                      );
                    }
                    if (msg.sender_type === "system") {
                      return (
                        <div
                          className="timeline-system-note"
                          key={msg.message_id || `${selectedTicket.id}-sys-${idx}`}
                          role="status"
                        >
                          <Clock3 size={14} /> {msg.content}
                        </div>
                      );
                    }
                    return (
                      <article
                        className="customer-message"
                        key={msg.message_id || `${selectedTicket.id}-cust-${idx}`}
                      >
                        <Avatar initials={selectedTicket.initials} color="peach" />
                        <div className="customer-message-content">
                          <div className="customer-message-meta">
                            <strong>
                              {msg.sender_name || selectedTicket.customer}
                            </strong>
                            <span className={`msg-channel-pill msg-channel-${msgChannelKey}`}>
                              {msgChannelLabel}
                            </span>
                            <time>
                              {formatClockTime(msg.created_at)}
                            </time>
                          </div>
                          <div className="customer-message-bubble">
                            <p>{msg.content}</p>
                            {msgAttachment && (
                              <div
                                className="customer-attachment-card"
                                aria-label="Tệp đính kèm của khách hàng"
                              >
                                <div className="customer-attachment-head">
                                  <Paperclip size={14} />
                                  <span>TỆP ĐÍNH KÈM TỪ KHÁCH HÀNG</span>
                                </div>
                                {isRenderableAttachmentImage(msgAttachment) ? (
                                  <button
                                    type="button"
                                    title="Bấm để xem ảnh kích thước gốc"
                                    className="customer-attachment-img-wrap attachment-img-trigger"
                                    onClick={() => setLightboxImage(msgAttachment)}
                                  >
                                    <img
                                      src={msgAttachment}
                                      alt="Ảnh đính kèm"
                                      className="customer-attachment-img"
                                    />
                                  </button>
                                ) : (
                                  <div className="customer-attachment-file-wrap">
                                    <FileText size={18} />
                                    <span>{msgAttachment.startsWith("data:application/pdf") ? "Tài liệu PDF đính kèm" : msgAttachment}</span>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })
                ) : (
                  <article className="customer-message">
                    <Avatar initials={selectedTicket.initials} color="peach" />
                    <div className="customer-message-content">
                      <div className="customer-message-meta">
                        <strong>{selectedTicket.customer}</strong>
                        <span className={`msg-channel-pill msg-channel-${normalizeChannelKey(selectedTicket.channel)}`}>
                          {formatChannelLabel(selectedTicket.channel)}
                        </span>
                        <time>
                          {formatClockTime(selectedTicket.created_at)}
                        </time>
                      </div>
                      <div className="customer-message-bubble">
                        <p>
                          {selectedTicket.message ||
                            selectedTicket.preview ||
                            selectedTicket.subject ||
                            "Khách hàng không để lại nội dung chi tiết."}
                        </p>
                        {selectedTicket.attachment && (
                          <div
                            className="customer-attachment-card"
                            aria-label="Tệp đính kèm của khách hàng"
                          >
                            <div className="customer-attachment-head">
                              <Paperclip size={14} />
                              <span>TỆP ĐÍNH KÈM TỪ KHÁCH HÀNG</span>
                            </div>
                            {isRenderableAttachmentImage(selectedTicket.attachment) ? (
                              <button
                                type="button"
                                title="Bấm để xem ảnh kích thước gốc"
                                className="customer-attachment-img-wrap attachment-img-trigger"
                                onClick={() => setLightboxImage(selectedTicket.attachment)}
                              >
                                <img
                                  src={selectedTicket.attachment}
                                  alt="Ảnh đính kèm"
                                  className="customer-attachment-img"
                                />
                              </button>
                            ) : (
                              <div className="customer-attachment-file-wrap">
                                <FileText size={18} />
                                <span>{selectedTicket.attachment.startsWith("data:application/pdf") ? "Tài liệu PDF đính kèm" : selectedTicket.attachment}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                )}
                {conversationLoading && conversationMessages.length === 0 && (
                  <p className="conversation-loading-hint" role="status">
                    Đang tải lịch sử hội thoại từ máy chủ…
                  </p>
                )}
                {selectedTicket.isAiBumped && (
                  <div className="timeline-system-note" role="status">
                    <Sparkles size={14} /> AI đã phát hiện tín hiệu gấp rút và nâng ưu tiên lên khẩn cấp
                  </div>
                )}
                <div className="ticket-context-note">
                  <Clock3 size={15} />
                  <span>
                    <strong>
                      {formatRelativeTime(selectedTicket.created_at) === "Vừa xong"
                        ? "Vé vừa mới được tạo"
                        : `Vé được tạo ${formatRelativeTime(selectedTicket.created_at)}`}
                    </strong>
                    <small>
                      {conversationMessages.some((m) => m.sender_type === "agent" || m.sender_type === "ai")
                        ? "Đã có phản hồi từ nhân viên CSKH"
                        : "Khách hàng đang chờ phản hồi đầu tiên"}
                    </small>
                  </span>
                </div>
                {remoteTypingLabel && (
                  <div className="inbox-typing-indicator" role="status">
                    <span>{remoteTypingLabel}</span>
                    <span className="inbox-typing-dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                )}
                <div ref={timelineEndRef} />
              </div>

              <div className="ticket-reply-area">
                {(() => {
                  const activeAiDraft =
                    aiDraftByTicket[selectedTicket.id] ||
                    (selectedTicket.draftReply
                      ? {
                        draft: selectedTicket.draftReply,
                        model: selectedTicket.aiModel || null,
                      }
                      : null);
                  return (
                    aiDraftOpen && (
                      <aside
                        className="ai-auto-draft-card"
                        aria-label="AI Auto-Draft Card"
                      >
                        <div className="ai-draft-heading">
                          <span className="ai-draft-icon">
                            <Sparkles size={16} />
                          </span>
                          <span>
                            <strong>Gợi ý phản hồi AI</strong>
                            <small>
                              {activeAiDraft?.model
                                ? `Mô hình · ${activeAiDraft.model} · Gợi ý chuẩn mực`
                                : "Gợi ý phản hồi · Chuyên nghiệp, đồng cảm"}
                            </small>
                          </span>
                          <button
                            type="button"
                            aria-label="Đóng bản nháp AI"
                            onClick={() => setAiDraftOpen(false)}
                          >
                            <X size={15} />
                          </button>
                        </div>
                        {aiDraftLoading ? (
                          <p className="ai-draft-loading" role="status">
                            Đang đọc ngữ cảnh hội thoại và tạo câu trả lời gợi ý từ AI…
                          </p>
                        ) : aiDraftError ? (
                          <div className="ai-draft-error-box" role="alert">
                            <p>{aiDraftError}</p>
                            <button
                              type="button"
                              className="ai-retry-button"
                              onClick={() => void handleGenerateAiDraft(true)}
                            >
                              Thử lại
                            </button>
                          </div>
                        ) : activeAiDraft?.draft ? (
                          <>
                            <p>{activeAiDraft.draft}</p>
                            <div className="ai-draft-actions">
                              <button
                                type="button"
                                className="ai-apply-button"
                                onClick={() => {
                                  setDraft(activeAiDraft.draft);
                                  setDraftFromAi(true);
                                  setAiDraftOpen(false);
                                  setTimeout(
                                    () => composerTextareaRef.current?.focus(),
                                    0,
                                  );
                                }}
                              >
                                <Sparkles size={15} /> Chèn vào ô soạn
                              </button>
                              <button
                                type="button"
                                className="ai-regenerate-button"
                                onClick={() => void handleGenerateAiDraft(true)}
                              >
                                Tạo lại gợi ý AI
                              </button>
                            </div>
                          </>
                        ) : (
                          <p className="ai-draft-loading">
                            Nhấn nút bên dưới để AI sinh bản nháp phản hồi theo ngữ cảnh.
                          </p>
                        )}
                      </aside>
                    )
                  );
                })()}
                <button
                  type="button"
                  className="generate-ai-draft"
                  disabled={aiDraftLoading}
                  onClick={() => void handleGenerateAiDraft(false)}
                >
                  <Sparkles size={15} />{" "}
                  {aiDraftLoading
                    ? "Đang tạo bản nháp AI..."
                    : "Tạo gợi ý AI"}
                </button>
                <form className="unified-reply-composer" onSubmit={sendReply}>
                  {replyAttachment && (
                    <div className="unified-attach-preview">
                      {replyAttachment.isImage ? (
                        <img
                          src={replyAttachment.dataUrl}
                          alt={replyAttachment.name}
                          className="unified-attach-preview-thumb"
                        />
                      ) : (
                        <FileText size={18} />
                      )}
                      <span className="unified-attach-preview-name" title={replyAttachment.name}>
                        {replyAttachment.name}
                      </span>
                      <button
                        type="button"
                        className="unified-attach-remove"
                        aria-label="Xóa tệp đính kèm"
                        onClick={() => {
                          setReplyAttachment(null);
                          if (replyAttachInputRef.current) {
                            replyAttachInputRef.current.value = "";
                          }
                        }}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )}
                  <textarea
                    ref={composerTextareaRef}
                    aria-label="Soạn phản hồi"
                    placeholder={`Trả lời ${selectedTicket.customer}... (có thể Ctrl+V để dán ảnh)`}
                    disabled={sendingReply}
                    value={draft}
                    onPaste={(event) => {
                      const items = Array.from(event.clipboardData?.items || []);
                      const imgItem = items.find((item) =>
                        item.type?.startsWith("image/"),
                      );
                      if (imgItem) {
                        const file = imgItem.getAsFile();
                        if (file) {
                          event.preventDefault();
                          void prepareReplyAttachmentFile(file);
                        }
                      }
                    }}
                    onChange={(event) => {
                      const val = event.target.value;
                      setDraft(val);
                      if (!val.trim()) setDraftFromAi(false);
                      const now = Date.now();
                      if (val.trim() && now - agentTypingLastSentRef.current > 2500) {
                        agentTypingLastSentRef.current = now;
                        socketClientRef.current?.emitTyping?.(
                          selectedTicket.ticketUuid,
                          selectedTicket.id,
                          true,
                        );
                      }
                      if (agentTypingIdleRef.current) {
                        clearTimeout(agentTypingIdleRef.current);
                      }
                      agentTypingIdleRef.current = setTimeout(() => {
                        socketClientRef.current?.emitTyping?.(
                          selectedTicket.ticketUuid,
                          selectedTicket.id,
                          false,
                        );
                      }, 3500);
                    }}
                    onBlur={() => {
                      socketClientRef.current?.emitTyping?.(
                        selectedTicket.ticketUuid,
                        selectedTicket.id,
                        false,
                      );
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        event.currentTarget.form.requestSubmit();
                      }
                    }}
                  />
                  <div className="unified-composer-actions">
                    <input
                      ref={replyAttachInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,.pdf"
                      style={{ display: "none" }}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void prepareReplyAttachmentFile(file);
                      }}
                    />
                    <button
                      type="button"
                      className="unified-attach-button"
                      aria-label="Đính kèm hình ảnh hoặc PDF"
                      disabled={sendingReply}
                      title="Đính kèm ảnh (PNG/JPG/WEBP/GIF) hoặc PDF · Hoặc nhấn Ctrl+V để dán ảnh"
                      onClick={() => replyAttachInputRef.current?.click()}
                    >
                      <Paperclip size={17} />
                    </button>
                    <span className="unified-composer-hint">
                      {draftFromAi
                        ? "✨ Đang dùng bản nháp AI (có thể chỉnh sửa trước khi gửi)"
                        : replyAttachment
                          ? `📎 Đã đính kèm: ${replyAttachment.name}`
                          : "Enter để gửi · Ctrl+V dán ảnh · Shift + Enter xuống dòng"}
                    </span>
                    <select
                      className="unified-channel-select"
                      aria-label="Chọn kênh gửi phản hồi"
                      value={replyChannel}
                      onChange={(e) => setReplyChannel(e.target.value)}
                      disabled={sendingReply}
                      title="Mặc định tự động trả lời về kênh khách hàng vừa nhắn gần nhất"
                    >
                      <option value="">
                        Tự động ({formatChannelLabel(selectedTicket.lastActiveChannel || selectedTicket.channel)})
                      </option>
                      <option value="web">Gửi qua Web</option>
                      <option value="email">Gửi qua Email</option>
                      <option value="telegram">Gửi qua Telegram</option>
                    </select>
                    <button
                      type="submit"
                      className="unified-send-button"
                      disabled={(!draft.trim() && !replyAttachment) || sendingReply}
                    >
                      <span>{sendingReply ? "Đang gửi..." : "Gửi phản hồi"}</span>
                      <Send size={15} />
                    </button>
                  </div>
                </form>
              </div>
            </div>

            {/* CỘT PHẢI: THÔNG TIN KHÁCH HÀNG & THUỘC TÍNH VÉ (FIGMA BASE 3 & BASE 5) */}
            <aside className="ticket-detail-aside" aria-label="Thông tin khách hàng & vé">
              <div className="ticket-detail-panel">
                <h3>
                  <UserRound size={15} /> Thông tin khách hàng
                </h3>
                <div className="ticket-detail-panel-row">
                  <span>Họ và tên</span>
                  <strong>{selectedTicket.customer}</strong>
                </div>
                <div className="ticket-detail-panel-row">
                  <span>Email</span>
                  <strong>{selectedTicket.email || "Chưa có"}</strong>
                </div>
                <div className="ticket-detail-panel-row">
                  <span>Điện thoại</span>
                  <strong>{selectedTicket.phone || "Chưa có"}</strong>
                </div>
                <div className="ticket-detail-panel-row">
                  <span>Công ty</span>
                  <strong>{selectedTicket.company || "Cá nhân"}</strong>
                </div>
                <div className="ticket-detail-panel-row">
                  <span>Gói dịch vụ</span>
                  <strong className="detail-value-brand">{selectedTicket.plan || "Tiêu chuẩn"}</strong>
                </div>
                <div className="ticket-detail-panel-row">
                  <span>Kênh tiếp nhận</span>
                  <strong className="detail-channel">
                    <ChannelIcon channel={selectedTicket.channel} /> {selectedTicket.channel}
                  </strong>
                </div>
              </div>

              <OrderCard order={selectedTicket.orderMetadata} />

              <div className="ticket-detail-panel">
                <h3>
                  <Clock3 size={15} /> Cam kết SLA
                </h3>
                {(() => {
                  const isSlaCritical =
                    selectedTicket.priorityTone === "urgent" ||
                    selectedTicket.sla === "Quá hạn SLA" ||
                    Number(selectedTicket.slaPercent) >= 100;
                  return (
                    <>
                      <div className="ticket-detail-panel-row">
                        <span>Thời gian SLA</span>
                        <strong
                          className={
                            isSlaCritical
                              ? "detail-value-urgent"
                              : "detail-value-brand"
                          }
                        >
                          {selectedTicket.sla || "Còn 28 phút"}
                        </strong>
                      </div>
                      <div className="sla-progress-wrap">
                        <div className="sla-progress-bar">
                          <div
                            className={`sla-progress-fill ${isSlaCritical ? "urgent" : ""}`}
                            style={{ width: `${selectedTicket.slaPercent || 70}%` }}
                          />
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>

              <TriageDetails ticket={selectedTicket} />
              <div className="ticket-detail-panel">
                <h3>
                  <Users size={15} /> Đội ngũ phụ trách
                </h3>
                <div className="ticket-detail-panel-row">
                  <span>Phụ trách chính</span>
                  <strong>
                    {selectedTicket.assignee || "Chưa phân công"}
                  </strong>
                </div>
                <div className="ticket-detail-panel-row" style={{ alignItems: "flex-start" }}>
                  <span>Đồng hỗ trợ</span>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", justifyContent: "flex-end" }}>
                    {Array.isArray(selectedTicket.collaborators) &&
                    selectedTicket.collaborators.length > 0 ? (
                      selectedTicket.collaborators.map((c) => (
                        <span
                          key={c.user_id}
                          style={{
                            padding: "2px 8px",
                            borderRadius: "999px",
                            fontSize: "12px",
                            fontWeight: 600,
                            background: "#ecfdf5",
                            color: "#065f46",
                            border: "1px solid #a7f3d0",
                          }}
                        >
                          {c.full_name}
                        </span>
                      ))
                    ) : (
                      <strong style={{ color: "var(--muted, #64748b)", fontWeight: 500 }}>
                        Chưa có
                      </strong>
                    )}
                  </div>
                </div>
                {canAssign ? (
                  <label className="detail-assign-block">
                    <span className="detail-assign-label">
                      Điều phối &amp; Thêm đồng hỗ trợ:
                    </span>
                    <button type="button" className="ticket-detail-assign-select"
                      disabled={actionLoading} onClick={() => setAssignmentTicket(selectedTicket)}>
                      Phân công &amp; Đồng hỗ trợ
                    </button>
                  </label>
                ) : (
                  <p className="detail-assign-note">
                    Chỉ Quản trị viên hoặc Quản lý CSKH mới có quyền phân công hoặc thêm nhân viên đồng hỗ trợ.
                  </p>
                )}
              </div>
            </aside>
          </div>
        </div>
      )}
      {lightboxImage && (
        <div
          className="image-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh phóng to"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            className="image-lightbox-close"
            aria-label="Đóng ảnh"
            onClick={() => setLightboxImage(null)}
          >
            <X size={20} />
          </button>
          <img
            src={lightboxImage}
            alt="Ảnh đính kèm phóng to"
            className="image-lightbox-img"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </section>
  );
}

function Avatar({ initials, color = "mint", small = false, title, src }) {
  return (
    <span
      className={`avatar avatar-${color} ${small ? "avatar-small" : ""}`}
      title={title}
      style={src ? { padding: 0, overflow: "hidden" } : undefined}
    >
      {src ? (
        <img
          src={src}
          alt={title || "Avatar"}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      ) : (
        initials
      )}
    </span>
  );
}

const helpArticles = [
  {
    question: "Cách tạo yêu cầu mới?",
    answer:
      "Mở Danh sách yêu cầu, chọn Tạo yêu cầu mới, nhập thông tin khách hàng và nội dung cần hỗ trợ, sau đó lưu ticket.",
  },
  {
    question: "Cách phân công công việc cho thành viên?",
    answer:
      "Mở ticket cần xử lý, chọn Người phụ trách trong bảng thông tin bên phải và chọn thành viên phù hợp trong nhóm.",
  },
  {
    question: "Cách kết nối Email hỗ trợ?",
    answer:
      "Vào Cài đặt → Kênh hỗ trợ, bật Email Support và cấu hình địa chỉ nhận thư của workspace.",
  },
  {
    question: "Làm sao để đổi trạng thái ticket?",
    answer:
      "Trong chi tiết ticket, chọn Chờ xử lý hoặc Đã xong tại mục Thuộc tính ticket. Trạng thái mới được cập nhật ngay.",
  },
];

const workspacePlans = [
  {
    id: "free",
    name: "Miễn phí",
    price: "0đ",
    period: "/tháng",
    features: ["Tối đa 3 thành viên", "1 kênh hỗ trợ", "100 ticket / tháng"],
  },
  {
    id: "basic",
    name: "Cơ bản",
    price: "299.000đ",
    period: "/tháng",
    features: [
      "Tối đa 10 thành viên",
      "3 kênh hỗ trợ",
      "Ticket không giới hạn",
    ],
  },
  {
    id: "pro",
    name: "Chuyên nghiệp",
    price: "799.000đ",
    period: "/tháng",
    features: [
      "Thành viên không giới hạn",
      "Tất cả kênh hỗ trợ",
      "Báo cáo nâng cao",
    ],
  },
];

function HelpDrawer({ onClose, currentUser }) {
  const [tab, setTab] = useState("faq");
  const [query, setQuery] = useState("");
  const [openArticle, setOpenArticle] = useState(null);
  const [category, setCategory] = useState("ai_model");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [reportNotice, setReportNotice] = useState("");
  const [reportError, setReportError] = useState("");
  const [myIncidents, setMyIncidents] = useState([]);
  const [loadingIncidents, setLoadingIncidents] = useState(false);

  const roleKey = String(currentUser?.role ?? "").trim().toLowerCase();
  const canReportIncident = roleKey === "admin" || roleKey === "manager";

  const filteredArticles = helpArticles.filter((article) =>
    `${article.question} ${article.answer}`
      .toLocaleLowerCase("vi-VN")
      .includes(query.toLocaleLowerCase("vi-VN")),
  );

  const loadMyIncidents = async () => {
    if (!canReportIncident) return;
    setLoadingIncidents(true);
    try {
      const res = await api.get("/tenants/incidents/mine");
      setMyIncidents(res?.data?.data ?? res?.data ?? []);
    } catch {
      setMyIncidents([]);
    } finally {
      setLoadingIncidents(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (tab === "report" && canReportIncident) {
      void loadMyIncidents();
    }
  }, [tab, canReportIncident]);

  const submitIncident = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setReportError("");
    setReportNotice("");
    if (title.trim().length < 4 || details.trim().length < 8) {
      setReportError("Vui lòng nhập tiêu đề (≥ 4 ký tự) và mô tả chi tiết sự cố (≥ 8 ký tự).");
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/tenants/incidents", {
        category,
        title: title.trim(),
        details: details.trim(),
      });
      setTitle("");
      setDetails("");
      setReportNotice("Đã gửi báo lỗi trực tiếp tới Chủ nền tảng HelpDesk+. Bạn có thể theo dõi trạng thái xử lý ngay bên dưới.");
      await loadMyIncidents();
    } catch (err) {
      const msg = err?.response?.data?.message ?? err?.message ?? "Không gửi được báo cáo sự cố.";
      setReportError(Array.isArray(msg) ? msg.join(". ") : msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="help-drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        className="help-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-drawer-title"
      >
        <header className="help-drawer-header">
          <span className="help-drawer-mark">
            <CircleHelp size={19} />
          </span>
          <div>
            <span className="help-drawer-eyebrow">TRUNG TÂM HỖ TRỢ</span>
            <h2 id="help-drawer-title">Trung tâm trợ giúp</h2>
          </div>
          <button
            className="icon-button help-drawer-close"
            aria-label="Đóng trợ giúp"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <div className="help-drawer-content">
          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            <button
              type="button"
              className={tab === "faq" ? "primary-button" : "workspace-secondary-button"}
              style={{ flex: 1, justifyContent: "center", padding: "8px 10px", fontSize: 13 }}
              onClick={() => setTab("faq")}
            >
              Hướng dẫn nhanh
            </button>
            <button
              type="button"
              className={tab === "report" ? "primary-button" : "workspace-secondary-button"}
              style={{ flex: 1, justifyContent: "center", padding: "8px 10px", fontSize: 13 }}
              onClick={() => setTab("report")}
            >
              Báo lỗi Chủ nền tảng
            </button>
          </div>

          {tab === "faq" ? (
            <>
              <div className="help-drawer-intro">
                <h3>Chúng tôi có thể giúp gì?</h3>
                <p>Tìm câu trả lời nhanh cho các thao tác thường dùng.</p>
              </div>
              <label className="help-search">
                <Search size={16} />
                <input
                  aria-label="Tìm tài liệu hướng dẫn"
                  placeholder="Tìm hướng dẫn..."
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Xóa tìm kiếm trợ giúp"
                    onClick={() => setQuery("")}
                  >
                    <X size={14} />
                  </button>
                )}
              </label>
              <section className="help-faq-section">
                <div className="help-section-label">
                  <BookOpen size={15} /> CÂU HỎI THƯỜNG GẶP
                </div>
                <div className="help-faq-list">
                  {filteredArticles.map((article, index) => {
                    const expanded = openArticle === index;
                    return (
                      <article
                        className={`help-faq-item ${expanded ? "help-faq-item-open" : ""}`}
                        key={article.question}
                      >
                        <button
                          aria-expanded={expanded}
                          onClick={() => setOpenArticle(expanded ? null : index)}
                        >
                          <span>{article.question}</span>
                          <ChevronDown size={16} />
                        </button>
                        {expanded && <p>{article.answer}</p>}
                      </article>
                    );
                  })}
                  {filteredArticles.length === 0 && (
                    <p className="help-no-results">
                      Không tìm thấy hướng dẫn phù hợp.
                    </p>
                  )}
                </div>
              </section>
              <div className="help-drawer-bottom">
                <span className="help-online-status">
                  <i /> Đội ngũ kỹ thuật nền tảng đang trực tuyến
                </span>
                <button
                  type="button"
                  className="help-support-cta"
                  onClick={() => setTab("report")}
                >
                  <AlertCircle size={16} /> Báo lỗi vận hành cho Chủ nền tảng
                  <ArrowRight size={15} />
                </button>
                <p>Sự cố sẽ hiện ngay trên bảng Tổng quan của Chủ nền tảng.</p>
              </div>
            </>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="help-drawer-intro">
                <h3>Báo lỗi về Chủ nền tảng HelpDesk+</h3>
                <p>
                  Dùng khi gặp sự cố kỹ thuật (AI không phản hồi, lỗi kênh Email/Telegram, lỗi nhúng Widget). Báo cáo không gửi kèm nội dung chat khách hàng.
                </p>
              </div>

              {!canReportIncident ? (
                <p style={{ fontSize: 13.5, color: "#475569", background: "#f8fafc", padding: 12, borderRadius: 10, border: "1px solid #e2e8f0" }}>
                  Chỉ <strong>Quản trị viên (Admin)</strong> hoặc <strong>Quản lý (Manager)</strong> của doanh nghiệp mới có quyền gửi báo lỗi trực tiếp lên Chủ nền tảng. Vui lòng thông báo cho Quản trị viên của bạn.
                </p>
              ) : (
                <>
                  {reportNotice && (
                    <div style={{ padding: "10px 12px", borderRadius: 10, background: "#ecfdf5", border: "1px solid #a7f3d0", color: "#065f46", fontSize: 13 }}>
                      {reportNotice}
                    </div>
                  )}
                  {reportError && (
                    <div style={{ padding: "10px 12px", borderRadius: 10, background: "#fef2f2", border: "1px solid #fecaca", color: "#991b1b", fontSize: 13 }}>
                      {reportError}
                    </div>
                  )}
                  <form onSubmit={submitIncident} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, fontWeight: 600 }}>
                      <span>Nhóm sự cố</span>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", background: "#fff", fontSize: 13.5 }}
                      >
                        <option value="ai_model">AI không phản hồi / chậm</option>
                        <option value="channel">Lỗi kênh Email / Telegram</option>
                        <option value="widget">Lỗi Chatbox Widget nhúng trên web</option>
                        <option value="other">Sự cố kỹ thuật khác</option>
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, fontWeight: 600 }}>
                      <span>Tiêu đề sự cố</span>
                      <input
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="VD: AI không tự trả lời trên khung chat web"
                        maxLength={200}
                        style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13.5 }}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, fontWeight: 600 }}>
                      <span>Mô tả chi tiết</span>
                      <textarea
                        rows={4}
                        value={details}
                        onChange={(e) => setDetails(e.target.value)}
                        placeholder="Ghi rõ thời điểm gặp lỗi, mã ticket (nếu có) và triệu chứng..."
                        maxLength={2000}
                        style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13.5, resize: "vertical" }}
                      />
                    </label>
                    <button
                      type="submit"
                      className="primary-button"
                      disabled={submitting}
                      style={{ justifyContent: "center" }}
                    >
                      {submitting ? "Đang gửi báo cáo..." : "Gửi báo cáo sự cố"}
                    </button>
                  </form>

                  <div style={{ marginTop: 6 }}>
                    <div className="help-section-label">LỊCH SỬ BÁO LỖI ĐÃ GỬI</div>
                    {loadingIncidents ? (
                      <p style={{ fontSize: 13, color: "#64748b" }}>Đang tải...</p>
                    ) : myIncidents.length === 0 ? (
                      <p style={{ fontSize: 13, color: "#64748b" }}>Doanh nghiệp chưa gửi báo lỗi nào.</p>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
                        {myIncidents.map((inc) => (
                          <div
                            key={inc.incident_id}
                            style={{ padding: 10, borderRadius: 10, border: "1px solid #e2e8f0", background: "#f8fafc", fontSize: 12.5 }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                              <strong style={{ color: "#0f172a" }}>{inc.title}</strong>
                              <span
                                style={{
                                  padding: "2px 8px",
                                  borderRadius: 999,
                                  fontSize: 11,
                                  fontWeight: 600,
                                  background: inc.status === "resolved" ? "#dcfce7" : "#fef3c7",
                                  color: inc.status === "resolved" ? "#166534" : "#92400e",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {inc.status === "resolved" ? "Đã xử lý" : "Đang chờ"}
                              </span>
                            </div>
                            <p style={{ margin: "4px 0 0", color: "#475569" }}>{inc.details}</p>
                            {inc.resolution_note && (
                              <p style={{ margin: "6px 0 0", color: "#047857", fontWeight: 500 }}>
                                Phản hồi Chủ nền tảng: {inc.resolution_note}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function Sidebar({
  active,
  currentUser,
  tenantInfo,
  onNavigate,
  open,
  onClose,
  stats = { total: 0, pending: 0 },
}) {
  const userDisplay = getUserDisplay(currentUser);
  const [helpOpen, setHelpOpen] = useState(false);
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [workspaces, setWorkspaces] = useState([
    {
      id: "helpdesk",
      name: "HelpDesk",
      plan: "Gói chuyên nghiệp",
      planId: "pro",
    },
    {
      id: "support-team",
      name: "HelpDesk Support Team",
      plan: "Gói Cơ bản",
      planId: "basic",
    },
    {
      id: "test-project",
      name: "Dự án Thử nghiệm",
      plan: "Gói Miễn phí",
      planId: "free",
    },
  ]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState("helpdesk");
  const selectedWorkspace =
    workspaces.find((workspace) => workspace.id === selectedWorkspaceId) ??
    workspaces[0];

  const emailDomain = userDisplay.email?.includes("@")
    ? userDisplay.email.split("@")[1]
    : "";
  const workspacePrimaryLabel =
    userDisplay.roleKey === "platform_admin"
      ? "Nền tảng HelpDesk+"
      : tenantInfo?.name || "Không gian CSKH";
  const workspaceSecondaryLabel =
    userDisplay.roleKey === "platform_admin"
      ? "Điều hành đa doanh nghiệp"
      : tenantInfo?.slug
        ? `@${tenantInfo.slug}`
        : emailDomain && emailDomain !== "example.com"
          ? emailDomain
          : userDisplay.roleLabel;

  return (
    <>
      {open && (
        <button
          className="sidebar-backdrop"
          aria-label="Đóng menu"
          onClick={onClose}
        />
      )}
      <aside className={`sidebar ${open ? "sidebar-open" : ""}`}>
        <a
          className="brand"
          href={
            userDisplay.roleKey === "platform_admin"
              ? "#platform-overview"
              : userDisplay.roleKey === "agent"
                ? "#inbox"
                : "#dashboard"
          }
          onClick={(event) => {
            event.preventDefault();
            onNavigate(
              userDisplay.roleKey === "platform_admin"
                ? "Platform Overview"
                : userDisplay.roleKey === "agent"
                  ? "Unified Inbox"
                  : "Dashboard",
            );
          }}
        >
          <span className="brand-mark">
            <Headset size={21} aria-hidden="true" />
          </span>
          <span>
            HelpDesk+
            <small>HỆ THỐNG CSKH ĐA KÊNH</small>
          </span>
          <button
            className="icon-button sidebar-close"
            aria-label="Đóng menu"
            onClick={(event) => {
              event.preventDefault();
              onClose();
            }}
          >
            <X size={19} />
          </button>
        </a>
        <div className="workspace-switcher-anchor">
          <div
            className="workspace-switcher"
            aria-label={
              userDisplay.roleKey === "platform_admin"
                ? "Không gian điều hành nền tảng"
                : "Doanh nghiệp đang đăng nhập"
            }
          >
            <span className="workspace-mark" aria-hidden="true">
              {userDisplay.roleKey === "platform_admin" ? (
                <ShieldCheck size={17} />
              ) : (
                <Building2 size={17} />
              )}
            </span>
            <span className="workspace-copy">
              <strong title={workspacePrimaryLabel}>
                {workspacePrimaryLabel}
              </strong>
              <small title={workspaceSecondaryLabel}>
                {workspaceSecondaryLabel}
              </small>
            </span>
          </div>
        </div>
        <p className="nav-caption">
          {userDisplay.roleKey === "platform_admin"
            ? "QUẢN TRỊ NỀN TẢNG"
            : "ĐIỀU HƯỚNG CHÍNH"}
        </p>
        <nav className="nav-list" aria-label="Menu chính">
          {[
            ...(userDisplay.roleKey === "platform_admin"
              ? [
                {
                  label: "Platform Overview",
                  title: "Tổng quan nền tảng",
                  icon: LayoutDashboard,
                },
              ]
              : []),
            ...(userDisplay.roleKey !== "agent" &&
              userDisplay.roleKey !== "platform_admin"
              ? [
                {
                  label: "Dashboard",
                  title:
                    userDisplay.roleKey === "manager"
                      ? "Giám sát SLA"
                      : "Báo cáo",
                  icon: LayoutDashboard,
                },
              ]
              : []),
            ...(userDisplay.roleKey === "platform_admin"
              ? []
              : [
                {
                  label: "Unified Inbox",
                  title: "Hộp thư",
                  icon: Inbox,
                  badge: stats?.pending > 0 ? String(stats.pending) : null,
                },
                {
                  label: "Ticket List",
                  title:
                    userDisplay.roleKey === "manager"
                      ? "Điều phối yêu cầu"
                      : "Danh sách yêu cầu",
                  icon: FileText,
                  badge: stats?.total > 0 ? String(stats.total) : null,
                },
              ]),
            {
              label: "Settings",
              title:
                userDisplay.roleKey === "platform_admin"
                  ? "Quản lý Doanh nghiệp"
                  : userDisplay.roleKey === "agent"
                    ? "Hồ sơ & Cài đặt"
                    : "Cài đặt",
              icon: Settings,
            },
          ].map(({ label, title, icon: Icon, badge }) => (
            <button
              key={label}
              className={`nav-item ${active === label ? "nav-item-active" : ""}`}
              onClick={() => onNavigate(label)}
            >
              <Icon size={18} />
              <span>{title}</span>
              {badge && <span className="nav-badge">{badge}</span>}
            </button>
          ))}
          {userDisplay.roleKey !== "platform_admin" && (
            <a
              href="/customer-portal"
              target="_blank"
              rel="noreferrer"
              className="nav-item hd-portal-link"
              title="Mở cổng gửi yêu cầu dành cho khách hàng"
            >
              <Globe2 size={18} aria-hidden="true" />
              <span>Cổng khách hàng ↗</span>
            </a>
          )}
        </nav>
        <div className="sidebar-bottom">
          {userDisplay.roleKey !== "platform_admin" && (
            <button
              className="help-card"
              type="button"
              onClick={() => setHelpOpen(true)}
            >
              <span className="help-card-icon">
                <CircleHelp size={17} />
              </span>
              <div>
                <strong>Cần hỗ trợ?</strong>
                <p>Hướng dẫn &amp; báo lỗi nền tảng.</p>
              </div>
              <ArrowRight size={15} />
            </button>
          )}
        </div>
      </aside>
      {helpOpen && (
        <HelpDrawer
          currentUser={currentUser}
          onClose={() => setHelpOpen(false)}
        />
      )}
      {createWorkspaceOpen && (
        <div
          className="workspace-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget)
              setCreateWorkspaceOpen(false);
          }}
        >
          <section
            className="workspace-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-create-title"
          >
            <header className="workspace-modal-header">
              <div>
                <span>HELPDESK WORKSPACE</span>
                <h2 id="workspace-create-title">Tạo không gian làm việc</h2>
              </div>
              <button
                className="icon-button"
                aria-label="Đóng"
                onClick={() => setCreateWorkspaceOpen(false)}
              >
                <X size={17} />
              </button>
            </header>
            <form
              className="workspace-modal-form"
              onSubmit={(event) => {
                event.preventDefault();
                const name = newWorkspaceName.trim();
                if (!name) return;
                const workspace = {
                  id: `workspace-${Date.now()}`,
                  name,
                  plan: "Gói Miễn phí",
                  planId: "free",
                };
                setWorkspaces((current) => [...current, workspace]);
                setSelectedWorkspaceId(workspace.id);
                setCreateWorkspaceOpen(false);
              }}
            >
              <label>
                Tên không gian làm việc
                <input
                  autoFocus
                  required
                  value={newWorkspaceName}
                  onChange={(event) => setNewWorkspaceName(event.target.value)}
                  placeholder="Ví dụ: Nhóm chăm sóc khách hàng"
                />
              </label>
              <p>
                Workspace mới bắt đầu với gói Miễn phí. Bạn có thể nâng cấp bất
                cứ lúc nào.
              </p>
              <footer>
                <button
                  type="button"
                  className="workspace-cancel-button"
                  onClick={() => setCreateWorkspaceOpen(false)}
                >
                  Hủy
                </button>
                <button type="submit" className="primary-button">
                  <Plus size={15} /> Tạo workspace
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
      {plansOpen && (
        <div
          className="workspace-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPlansOpen(false);
          }}
        >
          <section
            className="workspace-plans-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-plans-title"
          >
            <header className="workspace-modal-header">
              <div>
                <span>CHỌN GÓI PHÙ HỢP</span>
                <h2 id="workspace-plans-title">Gói dịch vụ HelpDesk</h2>
              </div>
              <button
                className="icon-button"
                aria-label="Đóng"
                onClick={() => setPlansOpen(false)}
              >
                <X size={17} />
              </button>
            </header>
            <div className="workspace-plan-grid">
              {workspacePlans.map((plan) => (
                <article
                  className={`workspace-plan-card ${selectedWorkspace.planId === plan.id ? "workspace-plan-current" : ""}`}
                  key={plan.id}
                >
                  {selectedWorkspace.planId === plan.id && (
                    <span className="workspace-plan-current-label">
                      <Check size={12} /> Gói hiện tại
                    </span>
                  )}
                  <h3>{plan.name}</h3>
                  <p className="workspace-plan-price">
                    <strong>{plan.price}</strong>
                    <span>{plan.period}</span>
                  </p>
                  <ul>
                    {plan.features.map((feature) => (
                      <li key={feature}>
                        <Check size={13} />
                        {feature}
                      </li>
                    ))}
                  </ul>
                  <button
                    className={
                      selectedWorkspace.planId === plan.id
                        ? "workspace-plan-button workspace-plan-button-current"
                        : "workspace-plan-button"
                    }
                    disabled={selectedWorkspace.planId === plan.id}
                    onClick={() => {
                      setWorkspaces((current) =>
                        current.map((workspace) =>
                          workspace.id === selectedWorkspaceId
                            ? {
                              ...workspace,
                              plan: `Gói ${plan.name}`,
                              planId: plan.id,
                            }
                            : workspace,
                        ),
                      );
                      setPlansOpen(false);
                    }}
                  >
                    {selectedWorkspace.planId === plan.id
                      ? "Đang sử dụng"
                      : "Chọn gói này"}
                  </button>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  );
}

const notificationSamples = [];

function GlobalSearchModal({ onClose, onSelect, currentUser }) {
  const roleKey = getUserDisplay(currentUser).roleKey;
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [realTickets, setRealTickets] = useState([]);
  const inputRef = useRef(null);

  useEffect(() => {
    if (roleKey === "platform_admin") return;
    if (typeof ticketService !== "undefined" && ticketService.getTickets) {
      ticketService
        .getTickets({ limit: 50 })
        .then((res) => {
          const items =
            res?.data?.data ||
            res?.data?.items ||
            res?.data ||
            res?.items ||
            [];
          if (Array.isArray(items)) setRealTickets(items);
        })
        .catch(() => setRealTickets([]));
    }
  }, [roleKey]);

  const customerMap = new Map();
  realTickets.forEach((rt) => {
    const custName = rt.customer?.full_name || rt.customer_name || rt.customer?.name;
    if (custName && !customerMap.has(custName)) {
      customerMap.set(custName, {
        name: custName,
        email: rt.customer?.email || rt.customer_email || "Khách hàng HelpDesk",
        initials: custName.split(/\s+/).map((w) => w[0]).slice(-2).join("").toUpperCase() || "KH",
        color: "mint",
      });
    }
  });
  const customers = [...customerMap.values()];
  const searchText = query.trim().toLocaleLowerCase("vi-VN");
  const ticketResults = realTickets
    .filter((rt) => {
      const code = rt.ticket_code || rt.id || "";
      const subj = rt.subject || "";
      const desc = rt.description || "";
      return `${code} ${subj} ${desc}`
        .toLocaleLowerCase("vi-VN")
        .includes(searchText);
    })
    .slice(0, searchText ? 6 : 4)
    .map((rt) => {
      const code = rt.ticket_code || rt.id || `#TK-${String(rt.id).slice(0, 4)}`;
      const apiStatus = normalizeTicketStatus(rt.status);
      return {
        id: `ticket-${code}`,
        type: "ticket",
        title: rt.subject || "Yêu cầu hỗ trợ",
        detail: `${code} · ${getTicketStatus(apiStatus)}`,
        icon: FileText,
        destination: "Ticket List",
        search: code,
      };
    });
  const customerResults = customers
    .filter((customer) =>
      `${customer.name} ${customer.email}`
        .toLocaleLowerCase("vi-VN")
        .includes(searchText),
    )
    .slice(0, searchText ? 5 : 3)
    .map((customer) => ({
      id: `customer-${customer.name}`,
      type: "customer",
      title: customer.name,
      detail: customer.email,
      initials: customer.initials,
      color: customer.color,
      destination: "Unified Inbox",
      search: customer.name,
    }));
  const allowedPages =
    roleKey === "platform_admin"
      ? [
          { label: "Platform Overview", title: "Tổng quan nền tảng", icon: LayoutDashboard },
          { label: "Settings", title: "Quản lý Doanh nghiệp", icon: Settings },
        ]
      : roleKey === "agent"
        ? navigation.filter((item) => item.label !== "Dashboard")
        : navigation;
  const pageResults = allowedPages
    .filter((item) =>
      `${item.title} ${item.label}`
        .toLocaleLowerCase("vi-VN")
        .includes(searchText),
    )
    .map((item) => ({
      id: `page-${item.label}`,
      type: "page",
      title: item.title,
      detail: "Chuyển tới trang",
      icon: item.icon,
      destination: item.label,
    }));
  const groups = [
    { label: "Yêu cầu / Ticket", items: ticketResults },
    { label: "Khách hàng", items: customerResults },
    { label: "Trang chức năng", items: pageResults },
  ].filter((group) => group.items.length > 0);
  const flattenedResults = groups.flatMap((group) => group.items);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
      if (!flattenedResults.length) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((current) => (current + 1) % flattenedResults.length);
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex(
          (current) =>
            (current - 1 + flattenedResults.length) % flattenedResults.length,
        );
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const result = flattenedResults[activeIndex];
        if (result) onSelect(result);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeIndex, flattenedResults, onClose, onSelect]);

  let resultIndex = -1;
  return (
    <div
      className="global-search-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="global-search-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Tìm kiếm toàn cục"
      >
        <label className="global-search-input-wrap">
          <Search size={19} />
          <input
            ref={inputRef}
            aria-label="Tìm kiếm ticket, khách hàng hoặc trang"
            placeholder="Tìm ticket, khách hàng hoặc trang..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <kbd>ESC</kbd>
        </label>
        <div
          className="global-search-results"
          role="listbox"
          aria-label="Kết quả tìm kiếm"
        >
          {groups.map((group) => (
            <section className="global-search-group" key={group.label}>
              <h3>{group.label}</h3>
              {group.items.map((result) => {
                resultIndex += 1;
                const itemIndex = resultIndex;
                const Icon = result.icon;
                return (
                  <button
                    key={result.id}
                    className={`global-search-result ${activeIndex === itemIndex ? "global-search-result-active" : ""}`}
                    role="option"
                    aria-selected={activeIndex === itemIndex}
                    onMouseEnter={() => setActiveIndex(itemIndex)}
                    onClick={() => onSelect(result)}
                  >
                    {result.type === "customer" ? (
                      <Avatar
                        initials={result.initials}
                        color={result.color}
                        small
                      />
                    ) : (
                      <span className="global-search-result-icon">
                        <Icon size={16} />
                      </span>
                    )}
                    <span className="global-search-result-copy">
                      <strong>{result.title}</strong>
                      <small>{result.detail}</small>
                    </span>
                    <ChevronRight size={15} />
                  </button>
                );
              })}
            </section>
          ))}
          {flattenedResults.length === 0 && (
            <p className="global-search-empty">
              Không tìm thấy kết quả phù hợp.
            </p>
          )}
        </div>
        <footer className="global-search-footer">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> di chuyển
          </span>
          <span>
            <kbd>↵</kbd> mở kết quả
          </span>
          <span>
            <kbd>ESC</kbd> đóng
          </span>
        </footer>
      </section>
    </div>
  );
}

function Header({
  onMenu,
  currentUser,
  onLogout,
  onNavigate,
  onOpenSearch,
  onToggleTheme,
  onMarkAllRead,
  unreadCount,
  darkMode,
  sectionTitle,
}) {
  const userDisplay = getUserDisplay(currentUser);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const notificationsRef = useRef(null);
  const accountRef = useRef(null);

  useEffect(() => {
    if (!notificationsOpen && !accountOpen) return undefined;
    const handlePointerDown = (event) => {
      if (!notificationsRef.current?.contains(event.target)) {
        setNotificationsOpen(false);
      }
      if (!accountRef.current?.contains(event.target)) {
        setAccountOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setNotificationsOpen(false);
        setAccountOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [notificationsOpen, accountOpen]);

  const navigateSettings = (options = {}) => {
    setAccountOpen(false);
    onNavigate("Settings", options);
  };

  const navigateNotification = (notification) => {
    setNotificationsOpen(false);
    onNavigate(notification.destination, { search: notification.search });
  };

  return (
    <header className="topbar">
      <button
        className="icon-button mobile-menu"
        aria-label="Mở menu"
        onClick={onMenu}
      >
        <Menu size={21} />
      </button>
      <div className="breadcrumbs">
        <span>Không gian làm việc</span>
        <span className="breadcrumb-slash">/</span>
        <strong>{sectionTitle}</strong>
      </div>
      <div className="topbar-actions">
        <button
          className="search-box global-search-trigger"
          type="button"
          aria-label="Tìm kiếm nhanh"
          onClick={onOpenSearch}
        >
          <Search size={17} />
          <span>Tìm kiếm...</span>
          <kbd>Ctrl K</kbd>
        </button>
        <div className="header-popover-anchor" ref={notificationsRef}>
          <button
            className="icon-button notification-button"
            aria-label="Thông báo"
            aria-haspopup="dialog"
            aria-expanded={notificationsOpen}
            onClick={() => {
              setAccountOpen(false);
              setNotificationsOpen((current) => !current);
            }}
          >
            <Bell size={18} />
            {unreadCount > 0 && <i />}
          </button>
          {notificationsOpen && (
            <section className="notification-popover" aria-label="Thông báo">
              <header className="notification-popover-header">
                <div>
                  <h2>Thông báo</h2>
                  {unreadCount > 0 && <span>{unreadCount} mới</span>}
                </div>
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  disabled={unreadCount === 0}
                >
                  Đánh dấu tất cả là đã đọc
                </button>
              </header>
              <div className="notification-list">
                {notificationSamples.length === 0 ? (
                  <div className="hd-inline-empty">
                    Không có thông báo mới.
                  </div>
                ) : (
                  notificationSamples.map((notification) => {
                    const Icon = notification.icon;
                    return (
                      <button
                        className="notification-item"
                        key={notification.id}
                        onClick={() => navigateNotification(notification)}
                      >
                        <span
                          className={`notification-item-icon notification-${notification.tone}`}
                        >
                          <Icon size={15} />
                        </span>
                        <span className="notification-item-copy">
                          <strong>{notification.title}</strong>
                          <span>{notification.message}</span>
                          <small>{notification.time}</small>
                        </span>
                        {unreadCount > 0 && (
                          <i className="notification-unread-dot" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>
              <button
                className="notification-see-all"
                onClick={() => {
                  setNotificationsOpen(false);
                  onNavigate("Unified Inbox");
                }}
              >
                Xem tất cả <ArrowRight size={14} />
              </button>
            </section>
          )}
        </div>
        <span className="topbar-divider" />
        <div
          className="header-popover-anchor account-popover-anchor"
          ref={accountRef}
        >
          <button
            className="user-menu"
            aria-haspopup="menu"
            aria-expanded={accountOpen}
            onClick={() => {
              setNotificationsOpen(false);
              setAccountOpen((current) => !current);
            }}
          >
            <Avatar
              initials={userDisplay.initials}
              color={userDisplay.color}
              small
              title={userDisplay.name}
              src={userDisplay.avatarUrl}
            />
            <span className="topbar-user-copy">
              <strong>{userDisplay.name}</strong>
              <small>{userDisplay.roleLabel}</small>
            </span>
            <ChevronDown size={15} />
          </button>
          {accountOpen && (
            <div className="header-account-menu" role="menu">
              <button
                role="menuitem"
                onClick={() => navigateSettings({ tab: "profile" })}
              >
                <UserRound size={15} /> Hồ sơ của tôi
              </button>
              <button
                role="menuitem"
                onClick={() =>
                  navigateSettings({ tab: "profile", focusPassword: true })
                }
              >
                <LockKeyhole size={15} /> Đổi mật khẩu
              </button>
              {userDisplay.roleKey === "admin" && (
                <button
                  role="menuitem"
                  onClick={() => navigateSettings({ tab: "workspace" })}
                >
                  <Settings size={15} /> Cài đặt hệ thống
                </button>
              )}
              <button
                role="menuitem"
                onClick={() => {
                  setAccountOpen(false);
                  onToggleTheme();
                }}
              >
                {darkMode ? <Sun size={15} /> : <Moon size={15} />}
                {darkMode
                  ? "Chuyển sang chế độ Sáng"
                  : "Chuyển sang chế độ Tối"}
              </button>
              <span className="header-account-divider" />
              <button
                className="header-account-logout"
                role="menuitem"
                onClick={() => {
                  setAccountOpen(false);
                  onLogout();
                }}
              >
                <LogOut size={15} /> Đăng xuất
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

function MetricCard({ metric }) {
  const Icon = metric.icon;
  return (
    <article className="metric-card">
      <div className="metric-top">
        <span className={`metric-icon metric-${metric.tone}`}>
          <Icon size={18} />
        </span>
      </div>
      <p className="metric-label">{metric.label}</p>
      <div className="metric-bottom">
        <strong className="metric-value">{metric.value}</strong>
        {metric.change && (
          <span
            className={`metric-change ${metric.down ? "down" : ""} ${metric.neutral ? "neutral" : ""}`}
          >
            {metric.change}
          </span>
        )}
      </div>
      <p className="metric-footnote">
        {metric.footnote ?? "Dữ liệu theo doanh nghiệp hiện tại"}
      </p>
    </article>
  );
}

function formatAvgResponseTime(minutes) {
  if (minutes === null || minutes === undefined || Number.isNaN(Number(minutes))) {
    return "—";
  }
  const value = Number(minutes);
  if (value < 1) return "< 1 phút";
  if (value < 60) {
    const rounded = Math.round(value * 10) / 10;
    return `${rounded} phút`;
  }
  const hours = Math.round((value / 60) * 10) / 10;
  return `${hours} giờ`;
}

function formatActivityTime(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  const diffMinutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (diffMinutes < 1) return "Vừa xong";
  if (diffMinutes < 60) return `${diffMinutes} phút trước`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours} giờ trước`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} ngày trước`;
}

function ActivityPanel({ recentTickets = [], onOpenTickets }) {
  const [staffList, setStaffList] = useState([]);

  useEffect(() => {
    let active = true;
    api
      .get("/users")
      .then((res) => {
        if (!active) return;
        const rows = res?.data?.data ?? res?.data ?? [];
        if (Array.isArray(rows) && rows.length > 0) {
          setStaffList(
            rows.map((u, idx) => ({
              name: u.full_name || u.email || "Thành viên",
              initials: computeInitials(u.full_name || u.email || "NV"),
              color: AVATAR_TONES[idx % AVATAR_TONES.length],
            })),
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const displayedTeam = staffList.length > 0 ? staffList : teamMembers;
  const activityItems = recentTickets.slice(0, 5).map((ticket, index) => {
    const status = normalizeTicketStatus(ticket.status);
    const assigneeName =
      ticket.assigned_agent?.full_name ||
      ticket.assignee_name ||
      (typeof ticket.assignee === "string" ? ticket.assignee : "");
    const customerName =
      ticket.customer?.name || ticket.customer_name || "Khách hàng";
    const actorName =
      status === "resolved" || status === "closed"
        ? assigneeName || "Hệ thống AI"
        : status === "in_progress"
          ? assigneeName || "Nhân viên CSKH"
          : customerName;
    const action =
      status === "resolved" || status === "closed"
        ? "đã giải quyết yêu cầu"
        : status === "in_progress"
          ? "đang xử lý yêu cầu"
          : "vừa gửi yêu cầu mới";
    const code = ticket.ticket_code || `#${String(ticket.ticket_id || "").slice(0, 8)}`;
    return {
      key: ticket.ticket_id || code || index,
      name: actorName,
      initials: computeInitials(actorName),
      color: AVATAR_TONES[index % AVATAR_TONES.length],
      action,
      ticket: code,
      isResolved: status === "resolved" || status === "closed",
      time: formatActivityTime(ticket.updated_at || ticket.created_at),
    };
  });

  return (
    <section className="panel activity-panel">
      <div className="panel-heading">
        <div>
          <h2>Hoạt động gần đây</h2>
          <p>Cập nhật mới từ nhóm của bạn</p>
        </div>
      </div>
      <div className="activity-list">
        {activityItems.length === 0 ? (
          <div className="hd-inline-empty">
            Chưa có hoạt động mới.
          </div>
        ) : (
          activityItems.map((item) => (
            <div className="activity-item" key={item.key}>
              <div className="activity-avatar-wrap">
                <Avatar initials={item.initials} color={item.color} />
                <span className="activity-indicator">
                  {item.isResolved ? <Check size={10} /> : <ArrowUpRight size={10} />}
                </span>
              </div>
              <div className="activity-copy">
                <p>
                  <strong>{item.name}</strong> {item.action}{" "}
                  <a
                    href={`#${item.ticket}`}
                    onClick={(event) => {
                      event.preventDefault();
                      onOpenTickets?.();
                    }}
                  >
                    {item.ticket}
                  </a>
                </p>
                <span>{item.time}</span>
              </div>
            </div>
          ))
        )}
      </div>
      <div className="team-summary">
        <div className="team-avatars">
          {displayedTeam.slice(0, 6).map((member, idx) => (
            <Avatar
              key={`${member.name}-${idx}`}
              initials={member.initials}
              color={member.color}
              small
              title={member.name}
            />
          ))}
        </div>
        <span>
          <strong>{displayedTeam.length} thành viên</strong> trong nhóm hỗ trợ
        </span>
      </div>
    </section>
  );
}

function TicketTable({ onViewAll }) {
  const [feedState, setFeedState] = useState("loading");
  const [recentTickets, setRecentTickets] = useState([]);

  useEffect(() => watchTickets(
    { limit: 5 },
    (items) => {
      const mapped = items.map((rt) => {
        const custName =
          rt.customer?.full_name ||
          rt.customer_name ||
          rt.customer?.name ||
          "Khách hàng";
        const rawInitials = custName
          ? custName
            .trim()
            .split(/\s+/)
            .map((w) => w[0])
            .slice(-2)
            .join("")
            .toUpperCase()
          : "KH";
        const apiStatus = normalizeTicketStatus(rt.status);
        const apiPriority = normalizeTicketPriority(rt.priority);
        return {
          ...getTicketTriage(rt),
          id: rt.ticket_code || rt.ticket_id || rt.id || "Ticket",
          isUrgentBumped: rt.is_urgent_bumped === true,
          subject: rt.subject || "Yêu cầu hỗ trợ",
          name: custName,
          initials: rawInitials || "KH",
          color: rt.is_urgent_bumped || apiPriority === "urgent" ? "peach" : "mint",
          channel:
            rt.channel?.channel_type === "telegram" || rt.channel_type === "telegram"
              ? "Telegram"
              : rt.channel?.channel_type === "email" || rt.channel_type === "email"
                ? "Email"
                : "Web Form",
          status: apiStatus,
          tone:
            rt.is_urgent_bumped || apiPriority === "urgent"
              ? "high"
              : ["resolved", "closed"].includes(apiStatus)
                ? "waiting"
                : "progress",
          created_at: rt.created_at,
          time: formatRelativeTime(rt.created_at),
          assignee: rt.assigned_agent?.full_name || rt.assignee?.name || rt.assignee_name || "Chưa phân công",
        };
      });
      setRecentTickets(mapped.sort(sortTicketsUrgentFirst));
      setFeedState("ready");
    }, () => setFeedState("error"),
  ), []);

  return (
    <section className="panel ticket-panel">
      <div className="panel-heading ticket-heading">
        <div>
          <div className="heading-title-row">
            <h2>Yêu cầu gần đây</h2>
            <span className="subtle-count">{recentTickets.length}</span>
          </div>
          <p>Các yêu cầu cần được chú ý</p>
        </div>
        <button className="text-action" onClick={onViewAll}>
          Xem tất cả <ArrowRight size={15} />
        </button>
      </div>
      <TicketFeedStatus state={feedState} />
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>YÊU CẦU</th>
              <th>TRẠNG THÁI</th>
              <th>THỜI GIAN</th>
              <th>PHỤ TRÁCH</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {recentTickets.length === 0 ? (
              <tr>
                <td colSpan={5} className="hd-inline-empty">
                  Chưa có yêu cầu hỗ trợ nào gần đây.
                </td>
              </tr>
            ) : (
              recentTickets.map((ticket) => {
                const assigneeDisplay = getAssigneeDisplay(ticket.assignee);
                return (
                  <tr key={ticket.id}>
                    <td>
                      <div className="ticket-cell">
                        <Avatar initials={ticket.initials} color={ticket.color} />
                        <div className="ticket-copy">
                          <strong>{ticket.subject}</strong>
                          <div className="ticket-copy-badges">
                            {ticket.isUrgentBumped && (
                              <span className="urgent-flag">KHẨN CẤP</span>
                            )}
                            <TriageBadge ticket={ticket} />
                            {ticket.isAiBumped && (
                              <span className="ai-bump-label">AI nâng khẩn cấp</span>
                            )}
                          </div>
                          <span>
                            {ticket.id}
                            <i />
                            {ticket.name}
                            <i />
                            {ticket.channel}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`status status-${ticket.tone}`}>
                        <i />
                        {getTicketStatus(ticket.status)}
                      </span>
                    </td>
                    <td className="time-cell">{ticket.time}</td>
                    <td>
                      <Avatar
                        initials={assigneeDisplay.initials}
                        color={assigneeDisplay.color}
                        small
                        title={assigneeDisplay.name}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="row-more"
                        aria-label={`Xem yêu cầu ${ticket.id}`}
                        title="Xem trong Danh sách yêu cầu"
                        onClick={onViewAll}
                      >
                        <ArrowRight size={16} />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const ticketStatusOptions = [
  { value: "ALL", label: "Tất cả" },
  { value: "new", label: "Mới" },
  { value: "open", label: "Đang mở" },
  { value: "pending", label: "Đang chờ" },
  { value: "resolved", label: "Đã giải quyết" },
  { value: "closed", label: "Đã đóng" },
];

const ticketStatusClasses = {
  new: "open",
  open: "open",
  in_progress: "progress",
  pending: "waiting",
  resolved: "resolved",
  closed: "resolved",
};

const ticketChannelIcons = {
  Email: Mail,
  "Web Form": Globe2,
  Telegram: Send,
  Livechat: MessageCircle,
  Hotline: Headset,
};

function TicketManagement({ initialSearch = "", currentUser }) {
  const userDisplay = getUserDisplay(currentUser);
  const canAssign =
    userDisplay.roleKey === "admin" || userDisplay.roleKey === "manager";
  const [feedState, setFeedState] = useState("loading");
  const [rows, setRows] = useState([]);
  const [serverTotal, setServerTotal] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);
  const [tabCounts, setTabCounts] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [assignmentTicket, setAssignmentTicket] = useState(null);
  const [actionNotice, setActionNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [search, setSearch] = useState(initialSearch);
  const [filter, setFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("ALL");
  const [sentimentFilter, setSentimentFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [openMenu, setOpenMenu] = useState(null);
  const actionMenuRef = useRef(null);
  const [dialog, setDialog] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState({});

  useEffect(() => {
    if (!openMenu) return undefined;
    const handlePointerDown = (event) => {
      if (
        actionMenuRef.current?.contains(event.target) ||
        event.target.closest?.(".ticket-row-menu-button")
      ) {
        return;
      }
      setOpenMenu(null);
    };
    const handleDismiss = () => setOpenMenu(null);
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("scroll", handleDismiss, true);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("scroll", handleDismiss, true);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu]);

  useEffect(() => {
    setSearch(initialSearch);
    setPage(1);
  }, [initialSearch]);

  const effectiveStatusParam = filter !== "ALL" ? filter : undefined;
  const effectivePriorityParam =
    priorityFilter !== "ALL" && priorityFilter !== "AI_BUMP"
      ? priorityFilter
      : undefined;
  const effectiveBumpedParam =
    priorityFilter === "AI_BUMP" ? "true" : undefined;
  const effectiveSentimentParam =
    sentimentFilter !== "ALL" ? sentimentFilter : undefined;
  const effectiveSearchParam = search.trim() || undefined;

  useEffect(
    () =>
      watchTickets(
        {
          page,
          limit: 10,
          status: effectiveStatusParam,
          priority: effectivePriorityParam,
          is_urgent_bumped: effectiveBumpedParam,
          sentiment_label: effectiveSentimentParam,
          search: effectiveSearchParam,
        },
        (items, meta) => {
          const mapped = items.map((rt) => {
            const custName =
              rt.customer?.full_name ||
              rt.customer_name ||
              rt.customer?.name ||
              "Khách hàng";
            const rawInitials = custName
              ? custName
                .trim()
                .split(/\s+/)
                .map((w) => w[0])
                .slice(-2)
                .join("")
                .toUpperCase()
              : "KH";
            const firstMsg =
              rt.description ||
              rt.messages?.[0]?.content ||
              rt.messages?.[rt.messages.length - 1]?.content ||
              "";
            const apiStatus = normalizeTicketStatus(rt.status);
            const apiPriority = normalizeTicketPriority(rt.priority);
            return {
              ...getTicketTriage(rt),
              id:
                rt.ticket_code ||
                rt.ticket_id ||
                rt.id ||
                "Ticket",
              isUrgentBumped: rt.is_urgent_bumped === true,
              subject: rt.subject || "Yêu cầu hỗ trợ",
              preview: firstMsg
                ? firstMsg.slice(0, 75) + "..."
                : "Không có nội dung chi tiết",
              customer: custName,
              customerEmail:
                rt.customer?.email ||
                rt.customer_email ||
                "customer@example.com",
              initials: rawInitials || "KH",
              color:
                rt.is_urgent_bumped || apiPriority === "urgent"
                  ? "peach"
                  : "mint",
              channel:
                rt.channel?.channel_type === "telegram" ||
                  rt.channel_type === "telegram"
                  ? "Telegram"
                  : rt.channel?.channel_type === "email" ||
                    rt.channel_type === "email"
                    ? "Email"
                    : "Web Form",
              lastActiveChannel: normalizeChannelKey(
                rt.last_active_channel ||
                  rt.channel?.channel_type ||
                  rt.channel_type,
              ),
              assigneeId:
                rt.assigned_agent_id || rt.assigned_agent?.user_id || "",
              assignee:
                rt.assigned_agent?.full_name ||
                rt.assignee?.name ||
                rt.assignee_name ||
                "Chưa phân công",
              collaborators: mapTicketCollaborators(rt.collaborators),
              priority: apiPriority,
              priorityLabel: getTicketPriorityLabel(
                apiPriority,
                Boolean(rt.is_urgent_bumped),
              ),
              ragMode: rt.rag_mode || null,
              ragTopScore: rt.rag_top_score ?? null,
              ragThresholdUsed: rt.rag_threshold_used ?? null,
              ragMatchedChunks: Array.isArray(rt.rag_matched_chunks)
                ? rt.rag_matched_chunks
                : [],
              status: apiStatus,
              created_at: rt.created_at,
              time: formatRelativeTime(rt.created_at),
            };
          });
          setRows(mapped.sort(sortTicketsUrgentFirst));
          setServerTotal(meta?.total ?? mapped.length);
          setServerTotalPages(Math.max(1, meta?.totalPages ?? 1));
          setFeedState("ready");
        },
        () => setFeedState("error"),
      ),
    [
      page,
      effectiveStatusParam,
      effectivePriorityParam,
      effectiveBumpedParam,
      effectiveSentimentParam,
      effectiveSearchParam,
      refreshKey,
    ],
  );

  const selectedTicket = rows.find((ticket) => ticket.id === selectedId);
  const totalCount = serverTotal;
  const totalPages = Math.max(1, serverTotalPages);
  const visibleStart = totalCount === 0 ? 0 : (page - 1) * 10 + 1;
  const visibleEnd = Math.min(page * 10, totalCount);
  const pageRows = rows;
  const pageNumbers =
    totalPages <= 4
      ? Array.from({ length: totalPages }, (_, index) => index + 1)
      : page <= 3
        ? [1, 2, 3, "...", totalPages]
        : [
          1,
          "...",
          page - 1,
          page,
          Math.min(page + 1, totalPages),
          "...",
          totalPages,
        ];

  const openCreateDialog = () => {
    setEditingId(null);
    setFormError("");
    setDraft({
      subject: "",
      preview: "",
      customer: "",
      customerEmail: "customer@example.com",
      initials: "",
      color: "lilac",
      channel: "Web Form",
      assigneeId: "",
      assignee: "Chưa phân công",
      priority: "medium",
      status: "new",
    });
    setDialog("form");
  };

  const openEditDialog = (ticket) => {
    setEditingId(ticket.id);
    setFormError("");
    setDraft({
      ...ticket,
      status: normalizeTicketStatus(ticket.status),
      priority: normalizeTicketPriority(ticket.priority),
    });
    setOpenMenu(null);
    setDialog("form");
  };

  const saveTicket = async (event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormError("");
    try {
      const apiStatus = normalizeTicketStatus(draft.status);
      const apiPriority = normalizeTicketPriority(draft.priority);
      if (editingId) {
        await ticketService.updateTicket(editingId, {
          status: apiStatus,
          priority: apiPriority,
        });
        setRows((current) =>
          current.map((item) =>
            item.id === editingId
              ? {
                ...item,
                status: apiStatus,
                priority: apiPriority,
                priorityLabel: getTicketPriorityLabel(
                  apiPriority,
                  Boolean(item.isAiBumped && apiPriority === "urgent"),
                ),
              }
              : item,
          ),
        );
      } else {
        const channelType =
          draft.channel === "Email"
            ? "email"
            : draft.channel === "Telegram"
              ? "telegram"
              : "web";
        const descText =
          draft.preview?.trim().length >= 10
            ? draft.preview.trim()
            : `${draft.preview?.trim() || draft.subject?.trim() || "Yêu cầu hỗ trợ"} - chi tiết yêu cầu`;
        await ticketService.createTicket({
          customer_name: draft.customer?.trim() || "Khách hàng",
          customer_email:
            draft.customerEmail?.trim() || "customer@example.com",
          subject:
            draft.subject?.trim().length >= 5
              ? draft.subject.trim()
              : `${draft.subject?.trim() || "Hỗ trợ"} #ticket`,
          description: descText,
          channel_type: channelType,
          priority: apiPriority,
        });
        setPage(1);
      }
      setRefreshKey((k) => k + 1);
      setDialog(null);
    } catch (error) {
      const msg =
        error.response?.data?.message ||
        error.message ||
        "Không thể lưu yêu cầu vào cơ sở dữ liệu.";
      setFormError(Array.isArray(msg) ? msg.join(". ") : msg);
    } finally {
      setSaving(false);
    }
  };

  const closeTicketAction = async () => {
    if (!selectedId || saving) return;
    setSaving(true);
    try {
      await ticketService.updateTicket(selectedId, { status: "closed" });
      setRefreshKey((k) => k + 1);
      setDialog(null);
      setSelectedId(null);
      setOpenMenu(null);
    } catch (error) {
      const msg =
        error.response?.data?.message ||
        error.message ||
        "Không thể đóng yêu cầu.";
      setFormError(Array.isArray(msg) ? msg.join(". ") : msg);
    } finally {
      setSaving(false);
    }
  };

  const openDetails = (ticket) => {
    setSelectedId(ticket.id);
    setOpenMenu(null);
    setDialog("details");
  };

  return (
    <div className="ticket-management">
      <div className="ticket-management-heading">
        <div>
          <div className="ticket-management-title-line">
            <h1>
              {userDisplay.roleKey === "manager"
                ? "Điều phối & Danh sách yêu cầu"
                : "Danh sách yêu cầu"}
            </h1>
            <span className="ticket-total-badge">{serverTotal} yêu cầu</span>
          </div>
          <p>
            {canAssign
              ? "Theo dõi, phân công Agent (Thủ công / Round-robin) và điều chỉnh độ ưu tiên."
              : "Chế độ Nhân viên CSKH: Xem danh sách và cập nhật trạng thái xử lý yêu cầu."}
          </p>
        </div>
        {canAssign && (
          <button
            className="primary-button ticket-create-button"
            onClick={openCreateDialog}
          >
            <Plus size={16} /> Tạo yêu cầu mới
          </button>
        )}
      </div>

      <TicketFeedStatus state={feedState} />
      {actionNotice && <FeedbackBanner tone="success">{actionNotice}</FeedbackBanner>}
      <section className="ticket-management-panel">
        {assignmentTicket && canAssign && (
          <AssignTicketModal
            key={assignmentTicket.id}
            ticket={assignmentTicket}
            onClose={() => setAssignmentTicket(null)}
            onAssigned={(updated) => {
              const payload = updated?.data || updated;
              const assignedName = payload?.assigned_agent?.full_name || "";
              const nextCollabs = mapTicketCollaborators(payload?.collaborators);
              setRows((prev) =>
                prev.map((row) =>
                  row.id === assignmentTicket.id
                    ? {
                      ...row,
                      assigneeId: payload?.assigned_agent_id || row.assigneeId,
                      assignee: assignedName || row.assignee,
                      collaborators: Array.isArray(payload?.collaborators)
                        ? nextCollabs
                        : row.collaborators,
                    }
                    : row,
                ),
              );
              setAssignmentTicket((prev) =>
                prev && prev.id === assignmentTicket.id
                  ? {
                      ...prev,
                      assigneeId: payload?.assigned_agent_id || prev.assigneeId,
                      assignee: assignedName || prev.assignee,
                      collaborators: Array.isArray(payload?.collaborators)
                        ? nextCollabs
                        : prev.collaborators,
                    }
                  : prev,
              );
              setRefreshKey((key) => key + 1);
              setActionNotice(
                assignedName
                  ? `Đã cập nhật phân công & đồng hỗ trợ cho ${assignmentTicket.id} (${assignedName}).`
                  : `Đã cập nhật phân công & đồng hỗ trợ cho ${assignmentTicket.id}.`,
              );
              window.setTimeout(() => setActionNotice(""), 4000);
            }}
          />
        )}
        <div className="ticket-toolbar">
          <label className="ticket-search">
            <Search size={16} />
            <input
              aria-label="Tìm ticket theo mã hoặc nội dung"
              placeholder="Tìm theo mã ticket hoặc nội dung..."
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
            {search && (
              <button
                type="button"
                aria-label="Xóa tìm kiếm"
                onClick={() => {
                  setSearch("");
                  setPage(1);
                }}
              >
                <X size={14} />
              </button>
            )}
          </label>
          <span className="ticket-toolbar-summary">
            <i /> Cập nhật trực tiếp
          </span>
        </div>

        <div
          className="ticket-filter-tabs"
          role="tablist"
          aria-label="Lọc theo trạng thái"
        >
          {ticketStatusOptions.map((opt) => {
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={filter === opt.value}
                className={filter === opt.value ? "ticket-filter-active" : ""}
                onClick={() => {
                  setFilter(opt.value);
                  setPage(1);
                }}
              >
                {opt.label} {filter === opt.value && <span>{serverTotal}</span>}
              </button>
            );
          })}
        </div>

        <div
          className="advanced-filter-bar ticket-advanced-filter"
          aria-label="Bộ lọc ticket nâng cao"
        >
          <select
            aria-label="Lọc độ ưu tiên"
            value={priorityFilter}
            onChange={(event) => {
              setPriorityFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="ALL">Ưu tiên: Tất cả</option>
            <option value="AI_BUMP">🔥 AI nâng khẩn cấp</option>
            <option value="urgent">Khẩn cấp</option>
            <option value="high">Cao</option>
            <option value="medium">Trung bình</option>
            <option value="low">Thấp</option>
          </select>
          <select
            aria-label="Lọc cảm xúc AI"
            value={sentimentFilter}
            onChange={(event) => {
              setSentimentFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="ALL">Cảm xúc AI: Tất cả</option>
            <option value="frustrated">😡 Bực bội / Tiêu cực</option>
            <option value="neutral">😐 Trung tính</option>
            <option value="positive">😊 Hài lòng / Tích cực</option>
          </select>
        </div>

        {(filter !== "ALL" ||
          priorityFilter !== "ALL" ||
          sentimentFilter !== "ALL") && (
            <div className="active-filter-row">
              {filter !== "ALL" && (
                <span className="active-filter-pill">
                  Trạng thái: {getTicketStatus(filter)}
                </span>
              )}
              {priorityFilter !== "ALL" && (
                <span className="active-filter-pill">
                  Ưu tiên:{" "}
                  {priorityFilter === "AI_BUMP"
                    ? "🔥 AI nâng khẩn cấp"
                    : getTicketPriorityLabel(priorityFilter, false)}
                </span>
              )}
              {sentimentFilter !== "ALL" && (
                <span className="active-filter-pill">
                  Cảm xúc:{" "}
                  {sentimentFilter === "frustrated"
                    ? "Bực bội"
                    : sentimentFilter === "positive"
                      ? "Hài lòng"
                      : "Trung tính"}
                </span>
              )}
              <span className="active-filter-count">
                {serverTotal} yêu cầu khớp
              </span>
              <button
                type="button"
                onClick={() => {
                  setFilter("ALL");
                  setPriorityFilter("ALL");
                  setSentimentFilter("ALL");
                  setPage(1);
                }}
              >
                <X size={13} /> Xóa bộ lọc
              </button>
            </div>
          )}

        <div className="ticket-management-scroll">
          <table className="ticket-management-table">
            <thead>
              <tr>
                <th>YÊU CẦU</th>
                <th>KHÁCH HÀNG</th>
                <th>KÊNH</th>
                <th>NGƯỜI PHỤ TRÁCH</th>
                <th>ƯU TIÊN</th>
                <th>TRẠNG THÁI</th>
                <th>THỜI GIAN</th>
                <th>THAO TÁC</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((ticket) => {
                const assigneeDisplay = getAssigneeDisplay(ticket.assignee);
                const ChannelIconComponent =
                  ticketChannelIcons[ticket.channel] ?? Mail;
                const priorityClass =
                  ticket.isAiBumped || ticket.priority === "urgent"
                    ? "urgent"
                    : ticket.priority === "high"
                      ? "high"
                      : ticket.priority === "low"
                        ? "low"
                        : "medium";
                const statusClass =
                  ticketStatusClasses[ticket.status] || "open";
                return (
                  <tr key={ticket.id}>
                    <td data-label="Yêu cầu">
                      <div className="management-ticket-cell">
                        <div className="management-ticket-id-row">
                          <strong className="management-ticket-id">
                            {ticket.id}
                          </strong>
                          {ticket.isUrgentBumped && (
                            <span className="urgent-flag">KHẨN CẤP</span>
                          )}
                        </div>
                        <span className="management-ticket-subject">
                          {ticket.subject}
                        </span>
                        <small>{ticket.preview}</small>
                        <TriageBadge ticket={ticket} />
                      </div>
                    </td>
                    <td data-label="Khách hàng">
                      <div className="management-person-cell">
                        <Avatar
                          initials={ticket.initials}
                          color={ticket.color}
                          title={ticket.customer}
                        />
                        <span>{ticket.customer}</span>
                      </div>
                    </td>
                    <td data-label="Kênh">
                      <span
                        className={`management-channel channel-${ticket.channel.toLowerCase().replaceAll(" ", "-")}`}
                      >
                        <ChannelIconComponent size={15} /> {ticket.channel}
                      </span>
                    </td>
                    <td data-label="Phụ trách">
                      <div className="management-person-cell management-assignee">
                        <Avatar
                          initials={assigneeDisplay.initials}
                          color={assigneeDisplay.color}
                          small
                          title={assigneeDisplay.name}
                        />
                        <span>{assigneeDisplay.name}</span>
                      </div>
                    </td>
                    <td data-label="Ưu tiên">
                      <span
                        className={`ticket-priority ticket-priority-${priorityClass}`}
                      >
                        <i />
                        {ticket.priorityLabel}
                      </span>
                    </td>
                    <td data-label="Trạng thái">
                      <span
                        className={`ticket-status ticket-status-${statusClass}`}
                      >
                        <i />
                        {getTicketStatus(ticket.status)}
                      </span>
                    </td>
                    <td data-label="Thời gian">
                      <time className="management-time">{ticket.time}</time>
                    </td>
                    <td data-label="Thao tác">
                      <div className="ticket-row-actions">
                        <button
                          type="button"
                          className="icon-button ticket-row-menu-button"
                          aria-label={`Thao tác ${ticket.id}`}
                          aria-expanded={openMenu?.id === ticket.id}
                          onClick={(event) => {
                            if (openMenu?.id === ticket.id) {
                              setOpenMenu(null);
                              return;
                            }
                            const rect = event.currentTarget.getBoundingClientRect();
                            const menuHeight = canAssign ? 132 : 92;
                            const menuWidth = 196;
                            const spaceBelow = window.innerHeight - rect.bottom;
                            const openUp =
                              spaceBelow < menuHeight + 12 &&
                              rect.top > menuHeight + 12;
                            const top = openUp
                              ? Math.max(8, rect.top - menuHeight - 6)
                              : Math.min(
                                  window.innerHeight - menuHeight - 8,
                                  rect.bottom + 4,
                                );
                            const left = Math.max(
                              8,
                              Math.min(
                                window.innerWidth - menuWidth - 8,
                                rect.right - menuWidth,
                              ),
                            );
                            setOpenMenu({ id: ticket.id, ticket, top, left });
                          }}
                        >
                          <MoreHorizontal size={18} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {pageRows.length === 0 && (
                <tr>
                  <td className="ticket-empty-cell" colSpan={8}>
                    Chưa có yêu cầu hỗ trợ nào khớp điều kiện. Hãy tạo yêu cầu mới từ
                    Cổng hỗ trợ hoặc gửi qua Email / Telegram.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <footer className="ticket-pagination">
          <span>
            Hiển thị {visibleStart}-{visibleEnd} trong tổng số {totalCount} yêu
            cầu
          </span>
          <nav aria-label="Phân trang yêu cầu">
            <button
              className="pagination-arrow"
              aria-label="Trang trước"
              disabled={page === 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              <ChevronLeft size={15} /> Trước
            </button>
            {pageNumbers.map((pageNumber, index) =>
              pageNumber === "..." ? (
                <span className="pagination-ellipsis" key={`ellipsis-${index}`}>
                  …
                </span>
              ) : (
                <button
                  key={pageNumber}
                  className={`pagination-page ${page === pageNumber ? "pagination-page-active" : ""}`}
                  aria-current={page === pageNumber ? "page" : undefined}
                  onClick={() => setPage(pageNumber)}
                >
                  {pageNumber}
                </button>
              ),
            )}
            <button
              className="pagination-arrow"
              aria-label="Trang sau"
              disabled={page === totalPages}
              onClick={() =>
                setPage((current) => Math.min(totalPages, current + 1))
              }
            >
              Sau <ChevronRight size={15} />
            </button>
          </nav>
        </footer>
      </section>

      {openMenu &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={actionMenuRef}
            className="ticket-action-menu ticket-action-menu--floating"
            role="menu"
            style={{ top: `${openMenu.top}px`, left: `${openMenu.left}px` }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => openDetails(openMenu.ticket)}
            >
              <Eye size={15} /> Mở xem chi tiết
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => openEditDialog(openMenu.ticket)}
            >
              <Pencil size={15} />{" "}
              {canAssign ? "Chỉnh sửa & Phân công" : "Cập nhật trạng thái"}
            </button>
            {canAssign && (
              <button
                type="button"
                role="menuitem"
                className="ticket-action-danger"
                onClick={() => {
                  setSelectedId(openMenu.ticket.id);
                  setOpenMenu(null);
                  setDialog("delete");
                }}
              >
                <Trash2 size={15} /> Đóng yêu cầu
              </button>
            )}
          </div>,
          document.body,
        )}

      {dialog && (
        <div
          className="ticket-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null);
          }}
        >
          <section
            className="ticket-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ticket-dialog-title"
          >
            <header className="ticket-dialog-header">
              <div>
                <span className="ticket-dialog-eyebrow">
                  HELPDESK · YÊU CẦU
                </span>
                <h2 id="ticket-dialog-title">
                  {dialog === "delete"
                    ? "Đóng yêu cầu?"
                    : dialog === "details"
                      ? `Chi tiết ${selectedTicket?.id ?? "ticket"}`
                      : editingId
                        ? "Chỉnh sửa yêu cầu (Lưu CSDL)"
                        : "Tạo yêu cầu mới (Lưu CSDL)"}
                </h2>
              </div>
              <button
                className="icon-button"
                aria-label="Đóng"
                onClick={() => setDialog(null)}
              >
                <X size={18} />
              </button>
            </header>
            {formError && (
              <p role="alert" className="ticket-dialog-error">
                {formError}
              </p>
            )}
            {dialog === "form" ? (
              <form className="ticket-dialog-form" onSubmit={saveTicket}>
                {canAssign && editingId && <button type="button" className="secondary-button"
                  onClick={() => { setAssignmentTicket(rows.find(item => item.id === editingId)); setDialog(null); }}>
                  Phân công Agent
                </button>}
                <label>
                  Tiêu đề yêu cầu
                  <input
                    required
                    disabled={Boolean(editingId)}
                    value={draft.subject ?? ""}
                    onChange={(event) =>
                      setDraft({ ...draft, subject: event.target.value })
                    }
                    placeholder="Ví dụ: Không thể đăng nhập tài khoản"
                  />
                </label>
                <label>
                  Nội dung mô tả
                  <textarea
                    required
                    disabled={Boolean(editingId)}
                    rows={3}
                    value={draft.preview ?? ""}
                    onChange={(event) =>
                      setDraft({ ...draft, preview: event.target.value })
                    }
                    placeholder="Tóm tắt nội dung khách hàng cần hỗ trợ (tối thiểu 10 ký tự)"
                  />
                </label>
                <div className="ticket-dialog-form-grid">
                  <label>
                    Khách hàng
                    <input
                      required
                      disabled={Boolean(editingId)}
                      value={draft.customer ?? ""}
                      onChange={(event) =>
                        setDraft({ ...draft, customer: event.target.value })
                      }
                      placeholder="Ví dụ: Nguyễn Văn A"
                    />
                  </label>
                  <label>
                    Email khách hàng
                    <input
                      type="email"
                      required
                      disabled={Boolean(editingId)}
                      value={draft.customerEmail ?? "customer@example.com"}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          customerEmail: event.target.value,
                        })
                      }
                      placeholder="customer@example.com"
                    />
                  </label>
                  <label>
                    Kênh tiếp nhận
                    <select
                      disabled={Boolean(editingId)}
                      value={draft.channel || "Web Form"}
                      onChange={(event) =>
                        setDraft({ ...draft, channel: event.target.value })
                      }
                    >
                      <option value="Web Form">Web Form</option>
                      <option value="Email">Email</option>
                      <option value="Telegram">Telegram</option>
                    </select>
                  </label>

                  <label>
                    Độ ưu tiên {!canAssign && "(Chỉ Quản trị / Quản lý)"}
                    <select
                      disabled={!canAssign}
                      value={normalizeTicketPriority(draft.priority)}
                      onChange={(event) =>
                        setDraft({ ...draft, priority: event.target.value })
                      }
                    >
                      <option value="urgent">Khẩn cấp</option>
                      <option value="high">Cao</option>
                      <option value="medium">Trung bình</option>
                      <option value="low">Thấp</option>
                    </select>
                  </label>
                  <label>
                    Trạng thái
                    <select
                      disabled={!editingId}
                      value={normalizeTicketStatus(draft.status)}
                      onChange={(event) =>
                        setDraft({ ...draft, status: event.target.value })
                      }
                    >
                      {ticketStatusOptions.slice(1).map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <footer className="ticket-dialog-actions">
                  <button
                    type="button"
                    className="ticket-secondary-button"
                    disabled={saving}
                    onClick={() => setDialog(null)}
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="primary-button"
                    disabled={saving}
                  >
                    <Check size={15} />{" "}
                    {saving ? "Đang lưu CSDL..." : "Lưu yêu cầu"}
                  </button>
                </footer>
              </form>
            ) : dialog === "details" && selectedTicket ? (
              <div className="ticket-detail-content">
                <span className="ticket-detail-id">{selectedTicket.id}</span>
                <h3>{selectedTicket.subject}</h3>
                <p>{selectedTicket.preview}</p>
                <TriageDetails ticket={selectedTicket} />
                <dl>
                  <div>
                    <dt>Khách hàng</dt>
                    <dd>{selectedTicket.customer}</dd>
                  </div>
                  <div>
                    <dt>Kênh tiếp nhận</dt>
                    <dd>{selectedTicket.channel}</dd>
                  </div>
                  <div>
                    <dt>Người phụ trách</dt>
                    <dd>{selectedTicket.assignee}</dd>
                  </div>
                  <div>
                    <dt>Độ ưu tiên</dt>
                    <dd>{selectedTicket.priorityLabel}</dd>
                  </div>
                  <div>
                    <dt>Trạng thái</dt>
                    <dd>{getTicketStatus(selectedTicket.status)}</dd>
                  </div>
                  <div>
                    <dt>Thời gian</dt>
                    <dd>{selectedTicket.time}</dd>
                  </div>
                </dl>
                <footer className="ticket-dialog-actions">
                  <button
                    className="ticket-secondary-button"
                    onClick={() => setDialog(null)}
                  >
                    Đóng
                  </button>
                  <button
                    className="primary-button"
                    onClick={() => openEditDialog(selectedTicket)}
                  >
                    <Pencil size={15} /> Chỉnh sửa
                  </button>
                </footer>
              </div>
            ) : (
              <div className="ticket-delete-content">
                <p>
                  Yêu cầu <strong>{selectedTicket?.id}</strong> sẽ được chuyển
                  sang trạng thái <strong>Đã đóng</strong> trong cơ sở
                  dữ liệu.
                </p>
                <footer className="ticket-dialog-actions">
                  <button
                    className="ticket-secondary-button"
                    disabled={saving}
                    onClick={() => setDialog(null)}
                  >
                    Giữ lại
                  </button>
                  <button
                    className="ticket-delete-button"
                    disabled={saving}
                    onClick={closeTicketAction}
                  >
                    <Trash2 size={15} />{" "}
                    {saving ? "Đang đóng..." : "Đóng yêu cầu"}
                  </button>
                </footer>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function RoleWorkspaceBanner({ currentUser, onNavigate }) {
  const userDisplay = getUserDisplay(currentUser);
  const roleKey = userDisplay.roleKey;
  const config =
    roleKey === "platform_admin"
      ? {
        tone: "platform",
        badge: "Quản trị nền tảng",
        desc: "Quản lý vòng đời doanh nghiệp, xoay khóa tích hợp và giám sát toàn nền tảng.",
        actions: [
          {
            label: "Tổng quan nền tảng",
            onClick: () => onNavigate("Platform Overview"),
          },
          {
            label: "Quản lý Doanh nghiệp",
            onClick: () => onNavigate("Settings", { tab: "workspace" }),
          },
        ],
      }
      : roleKey === "admin"
        ? {
          tone: "admin",
          badge: "Quản trị viên",
          desc: "Quản trị kênh hỗ trợ, kho tri thức AI, thành viên và điều phối yêu cầu.",
          actions: [
            {
              label: "Phân quyền thành viên",
              onClick: () => onNavigate("Settings", { tab: "team" }),
            },
            {
              label: "Cấu hình kênh hỗ trợ",
              onClick: () => onNavigate("Settings", { tab: "channels" }),
            },
          ],
        }
        : roleKey === "manager"
          ? {
            tone: "manager",
            badge: "Quản lý CSKH",
            desc: "Giám sát SLA, cảnh báo cảm xúc AI và phân công đội ngũ xử lý.",
            actions: [
              {
                label: "Điều phối Hộp thư",
                onClick: () => onNavigate("Unified Inbox"),
              },
              {
                label: "Xem đội ngũ CSKH",
                onClick: () => onNavigate("Settings", { tab: "team" }),
              },
            ],
          }
          : {
            tone: "agent",
            badge: "Nhân viên CSKH",
            desc: "Xử lý hội thoại đa kênh, dùng gợi ý phản hồi AI và cập nhật trạng thái.",
            actions: [
              {
                label: "Danh sách yêu cầu",
                onClick: () => onNavigate("Ticket List"),
              },
              {
                label: "Hồ sơ cá nhân",
                onClick: () => onNavigate("Settings", { tab: "profile" }),
              },
            ],
          };

  return (
    <div className="role-workspace-banner-shell">
      <section
        className={`role-workspace-banner role-banner-${config.tone}`}
        aria-label={`Không gian vai trò ${userDisplay.roleLabel}`}
      >
        <div className="role-banner-copy">
          <span className="role-banner-badge">{config.badge}</span>
          <p>{config.desc}</p>
        </div>
        <div className="role-banner-actions">
          {config.actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className="role-banner-btn"
              onClick={action.onClick}
            >
              {action.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function SectionPlaceholder({ section, onDashboard }) {
  const current = navigation.find((item) => item.label === section);
  const Icon = current?.icon ?? Activity;
  return (
    <div className="empty-section">
      <span className="empty-section-icon">
        <Icon size={24} />
      </span>
      <h2>{current?.title ?? section}</h2>
      <p>Khu vực này đã sẵn sàng để kết nối với dữ liệu của bạn.</p>
      <button className="primary-button" onClick={onDashboard}>
        <LayoutDashboard size={16} />
        Về tổng quan
      </button>
    </div>
  );
}

function AuthPage({ mode, onLogin }) {
  const isRegister = mode === "register";
  const location = useLocation();
  const navigate = useNavigate();
  const rememberedEmail =
    localStorage.getItem("helpdesk-remembered-email") ?? "";
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState(() =>
    isRegister ? "" : (location.state?.email ?? rememberedEmail),
  );
  const [role, setRole] = useState("support");
  const [rememberMe, setRememberMe] = useState(Boolean(rememberedEmail));
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(location.state?.notice ?? "");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();

    if (submitting) return;

    setError("");
    setNotice("");

    if (isRegister) {
      setError("Vui lòng liên hệ quản trị viên để được cấp tài khoản nhân viên.");
      return;
    }

    const formData = new FormData(event.currentTarget);
    const password = String(formData.get("password") ?? "");

    setSubmitting(true);

    try {
      const session = await authService.login({
        email: email.trim(),
        password,
      });

      if (rememberMe) {
        localStorage.setItem("helpdesk-remembered-email", email.trim());
      } else {
        localStorage.removeItem("helpdesk-remembered-email");
      }

      onLogin(session.user);
    } catch (error) {
      const status = error.response?.status;
      const message = error.response?.data?.message;

      if (status === 429) {
        setError("Bạn đăng nhập quá nhiều lần. Vui lòng đợi khoảng một phút.");
      } else if (status === 401) {
        setError("Email hoặc mật khẩu không đúng, hoặc tài khoản không được phép đăng nhập.");
      } else if (!error.response) {
        setError("Không kết nối được máy chủ hoặc phản hồi không hợp lệ. Vui lòng thử lại.");
      } else {
        setError(
          Array.isArray(message)
            ? message.join(". ")
            : message || "Đăng nhập thất bại. Vui lòng thử lại.",
        );
      }
    } finally {
      setSubmitting(false);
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
          <span className="auth-kicker">KHÔNG GIAN HỖ TRỢ</span>
          <h1>Mọi cuộc trò chuyện, trong tầm tay.</h1>
          <p>Hộp thư hợp nhất · Phân tích AI · Phân quyền theo vai trò</p>
          <div className="auth-feature-list">
            <span>
              <Sparkles size={14} /> AI phân tích cảm xúc &amp; tự động nâng ưu tiên
            </span>
            <span>
              <ShieldCheck size={14} /> Phân quyền linh hoạt theo vai trò công việc
            </span>
            <span>
              <Activity size={14} /> Cập nhật hàng đợi trực tuyến
            </span>
          </div>
        </div>
        <div className="auth-brand-footer">
          <span className="auth-status-dot" />
          Hệ thống hỗ trợ đang hoạt động
        </div>
      </aside>

      <main className="auth-main">
        <div className="auth-form-wrap">
          <div className="auth-main-brand">
            <span className="auth-brand-mark">
              <Headset size={20} />
            </span>
            <strong>HelpDesk+</strong>
          </div>
          <header className="auth-form-header">
            <span className="auth-kicker">
              {isRegister ? "BẮT ĐẦU CÙNG HELPDESK" : "CHÀO MỪNG TRỞ LẠI"}
            </span>
            <h2>{isRegister ? "Tạo tài khoản" : "Đăng nhập"}</h2>
            <p>
              {isRegister
                ? "Điền thông tin để tạo tài khoản làm việc."
                : "Đăng nhập để tiếp tục đến không gian làm việc."}
            </p>
          </header>

          {notice && (
            <p className="auth-notice" role="status">
              {notice}
            </p>
          )}
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}

          <form className="auth-form" onSubmit={handleSubmit}>
            {isRegister && (
              <label className="auth-field" htmlFor="fullName">
                <span>Họ và tên</span>
                <span className="auth-input-wrap">
                  <input
                    id="fullName"
                    name="fullName"
                    type="text"
                    placeholder="Nhập họ và tên"
                    autoComplete="name"
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    required
                  />
                </span>
              </label>
            )}

            <label className="auth-field" htmlFor="authEmail">
              <span>Email</span>
              <span className="auth-input-wrap">
                <Mail size={17} />
                <input
                  id="authEmail"
                  name="email"
                  type="email"
                  placeholder="name@company.com"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </span>
            </label>

            {isRegister && (
              <label className="auth-field" htmlFor="authRole">
                <span>Vai trò</span>
                <span className="auth-input-wrap auth-select-wrap">
                  <ShieldCheck size={17} />
                  <select
                    id="authRole"
                    name="role"
                    value={role}
                    onChange={(event) => setRole(event.target.value)}
                  >
                    <option value="agent">Nhân viên CSKH (Agent)</option>
                    <option value="manager">Quản lý CSKH (Manager)</option>
                    <option value="admin">Quản trị viên (Admin)</option>
                  </select>
                  <ChevronDown size={15} />
                </span>
              </label>
            )}

            <label className="auth-field" htmlFor="authPassword">
              <span>Mật khẩu</span>
              <span className="auth-input-wrap">
                <LockKeyhole size={17} />
                <input
                  id="authPassword"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Nhập mật khẩu"
                  autoComplete={
                    isRegister ? "new-password" : "current-password"
                  }
                  minLength={isRegister ? 8 : undefined}
                  required
                />
                <button
                  className="auth-password-toggle"
                  type="button"
                  aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </label>

            {isRegister && (
              <label className="auth-field" htmlFor="confirmPassword">
                <span>Xác nhận mật khẩu</span>
                <span className="auth-input-wrap">
                  <LockKeyhole size={17} />
                  <input
                    id="confirmPassword"
                    name="confirmPassword"
                    type={showConfirmation ? "text" : "password"}
                    placeholder="Nhập lại mật khẩu"
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                  <button
                    className="auth-password-toggle"
                    type="button"
                    aria-label={
                      showConfirmation ? "Ẩn mật khẩu" : "Hiện mật khẩu"
                    }
                    onClick={() => setShowConfirmation(!showConfirmation)}
                  >
                    {showConfirmation ? (
                      <EyeOff size={17} />
                    ) : (
                      <Eye size={17} />
                    )}
                  </button>
                </span>
              </label>
            )}

            {!isRegister && (
              <label className="remember-row">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(event) => setRememberMe(event.target.checked)}
                />
                <span>Ghi nhớ email</span>
              </label>
            )}

            <button
              className="auth-submit"
              type="submit"
              disabled={submitting}
            >
              {submitting
                ? "Đang đăng nhập..."
                : isRegister
                  ? "Tạo tài khoản"
                  : "Đăng nhập"}
              <ArrowRight size={17} />
            </button>
          </form>

          <p className="auth-switch">
            {isRegister ? "Đã có tài khoản?" : "Chưa có tài khoản?"}{" "}
            <Link to={isRegister ? "/login" : "/register"}>
              {isRegister ? "Đăng nhập" : "Đăng ký ngay"}
            </Link>{" "}
            · <Link to="/">Về trang chủ</Link>
          </p>
        </div>
      </main>
    </div>
  );
}

function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(() =>
    Boolean(localStorage.getItem("token")),
  );
  const [authCheckError, setAuthCheckError] = useState("");
  const location = useLocation();
  const routeNavigate = useNavigate();
  const [active, setActive] = useState("Dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState("profile");
  const [settingsRequest, setSettingsRequest] = useState(0);
  const [focusPassword, setFocusPassword] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [ticketSearch, setTicketSearch] = useState("");
  const [inboxSearch, setInboxSearch] = useState("");
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [darkMode, setDarkMode] = useState(
    () => localStorage.getItem("helpdesk-theme") === "dark",
  );
  const [tenantInfo, setTenantInfo] = useState(null);
  const [inboxDetailOpen, setInboxDetailOpen] = useState(false);
  const [dashboardStats, setDashboardStats] = useState({
    total: 0,
    resolved: 0,
    pending: 0,
    avgResponseMinutes: null,
    slaRatePercent: null,
    recentTickets: [],
  });
  const pathname = location.pathname.replace(/\/+$/, "") || "/";

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const verifySession = async () => {
      const token = localStorage.getItem("token");

      if (!token) {
        setAuthChecking(false);
        return;
      }

      try {
        const response = await api.get("/auth/me", {
          signal: controller.signal,
        });

        if (cancelled) return;

        if (!response.data?.user_id) {
          throw new Error("INVALID_SESSION_RESPONSE");
        }

        const user = authService.saveUser(response.data);
        setCurrentUser(user);
        const role = String(user.role || "").toLowerCase();
        if (role === "platform_admin") {
          setActive("Platform Overview");
          setSettingsTab("workspace");
        } else if (role === "agent") {
          setActive("Unified Inbox");
        }
      } catch (error) {
        if (cancelled) return;

        setCurrentUser(null);

        if (error.response?.status !== 401) {
          setAuthCheckError(
            "Chưa kiểm tra được phiên đăng nhập. Hãy kiểm tra kết nối máy chủ rồi thử lại.",
          );
        }
      } finally {
        if (!cancelled) setAuthChecking(false);
      }
    };

    void verifySession();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const publicPaths = ["/landing", "/login", "/register", "/portal", "/customer-portal"];

    if (
      !currentUser ||
      publicPaths.includes(pathname) ||
      pathname.startsWith("/demo-storefront/")
    ) return;
    let isMounted = true;
    const fetchStats = () => {
      if (typeof ticketService !== "undefined" && ticketService.getTickets) {
        ticketService
          .getTickets({ limit: 100 })
          .then((res) => {
            if (!isMounted) return;
            const items =
              res?.data?.data ||
              res?.data?.items ||
              res?.data ||
              res?.items ||
              [];
            if (Array.isArray(items)) {
              const total = Number(
                res?.total ?? res?.data?.total ?? items.length,
              );
              const resolved = items.filter((t) =>
                ["resolved", "closed"].includes(normalizeTicketStatus(t.status)),
              ).length;
              const pending = Math.max(0, total - resolved);
              const recentTickets = [...items]
                .sort(
                  (a, b) =>
                    new Date(b.updated_at || b.created_at || 0).getTime() -
                    new Date(a.updated_at || a.created_at || 0).getTime(),
                )
                .slice(0, 5);
              setDashboardStats((prev) => ({
                ...prev,
                total,
                resolved,
                pending,
                recentTickets,
              }));
            }
          })
          .catch(() => { });
      }
      api
        .get("/dashboard/summary")
        .then((res) => {
          if (!isMounted) return;
          const summary = res?.data?.sla ? res.data : res;
          if (summary?.sla) {
            setDashboardStats((prev) => ({
              ...prev,
              avgResponseMinutes: summary.sla.avg_first_response_minutes ?? null,
              slaRatePercent: summary.sla.rate_percent ?? null,
            }));
          }
        })
        .catch(() => { });
    };

    fetchStats();
    const timer = setInterval(fetchStats, 3000);
    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, [active, currentUser, pathname]);

  const dynamicMetrics = [
    {
      label: "Tổng số yêu cầu",
      value: String(dashboardStats.total),
      icon: Inbox,
      tone: "green",
      footnote: "Tổng tiếp nhận của doanh nghiệp",
    },
    {
      label: "Đã giải quyết",
      value: String(dashboardStats.resolved),
      icon: Check,
      tone: "blue",
      footnote: "Yêu cầu đã giải quyết hoặc đóng",
    },
    {
      label: "Đang chờ xử lý",
      value: String(dashboardStats.pending),
      icon: Clock3,
      tone: "amber",
      down: dashboardStats.pending > 0,
      footnote: "Yêu cầu chưa hoàn tất",
    },
    {
      label: "Thời gian phản hồi TB",
      value: formatAvgResponseTime(dashboardStats.avgResponseMinutes),
      footnote:
        dashboardStats.slaRatePercent !== null
          ? `Tỷ lệ đúng hạn SLA: ${dashboardStats.slaRatePercent}%`
          : "Tính theo phản hồi đầu tiên (AI & CSKH)",
      icon: Activity,
      tone: "coral",
      neutral: dashboardStats.avgResponseMinutes === null,
    },
  ];

  useEffect(() => {
    localStorage.setItem("helpdesk-theme", darkMode ? "dark" : "light");
    document.documentElement.classList.toggle("app-theme-dark", darkMode);
  }, [darkMode]);

  useEffect(() => {
    const role = String(currentUser?.role || "").toLowerCase();
    if (!currentUser || !["admin", "platform_admin"].includes(role)) {
      setTenantInfo(null);
      return undefined;
    }
    let active = true;
    api
      .get("/tenants")
      .then((res) => {
        if (!active) return;
        const list = res?.data?.data ?? res?.data ?? [];
        const matched = Array.isArray(list)
          ? list.find((t) => t.tenant_id === currentUser.tenant_id) ?? list[0]
          : null;
        if (matched) {
          setTenantInfo({ name: matched.name, slug: matched.slug });
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [currentUser]);

  useEffect(() => {
    const handleGlobalShortcut = (event) => {
      if (
        pathname !== "/login" &&
        pathname !== "/register" &&
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        setGlobalSearchOpen(true);
      }
    };
    window.addEventListener("keydown", handleGlobalShortcut);
    return () => window.removeEventListener("keydown", handleGlobalShortcut);
  }, [pathname]);

  useEffect(() => {
    document.title =
      pathname === "/login"
        ? "Đăng nhập | HelpDesk+"
        : pathname === "/register"
          ? "Đăng ký | HelpDesk+"
          : pathname === "/landing" || (pathname === "/" && !currentUser)
            ? "HelpDesk+ | Nền tảng CSKH Đa kênh Tích hợp AI"
            : pathname.startsWith("/demo-storefront/")
              ? "Cửa hàng mẫu | HelpDesk+"
              : "HelpDesk+ | Tổng quan";
  }, [pathname, currentUser]);

  if (pathname === "/landing") {
    return <LandingPage isAuthenticated={Boolean(currentUser)} />;
  }

  if (pathname === "/login") {
    return (
      <AuthPage
        key="login"
        mode="login"
        onLogin={(user) => {
          setCurrentUser(user);
          setAuthChecking(false);
          setAuthCheckError("");
          const nextRole = String(user?.role || "").toLowerCase();
          if (nextRole === "platform_admin") {
            setActive("Platform Overview");
            setSettingsTab("workspace");
          } else {
            setActive(nextRole === "agent" ? "Unified Inbox" : "Dashboard");
          }
          routeNavigate("/", { replace: true });
        }}
      />
    );
  }

  if (pathname === "/register") {
    return <RegisterWorkspace />;
  }

  if (pathname === "/customer-portal" || pathname === "/portal") {
    const siteKey = new URLSearchParams(window.location.search).get("siteKey");
    const embedded =
      new URLSearchParams(window.location.search).get("embedded") === "1";
    return (
      <CustomerPortal
        embedded={embedded}
        onSubmitTicket={(payload) =>
          ticketService.createTicket(payload, { siteKey })
        }
      />
    );
  }

  if (pathname.startsWith("/demo-storefront/")) {
    const shopSlug = pathname.split("/")[2] ?? "";
    return <DemoStorefront shopSlug={shopSlug} />;
  }

  if (authChecking) {
    return (
      <main className="auth-session-state" role="status">
        Đang kiểm tra phiên đăng nhập...
      </main>
    );
  }

  if (authCheckError) {
    return (
      <main className="auth-session-state">
        <p role="alert">{authCheckError}</p>
        <button
          type="button"
          className="primary-button"
          onClick={() => window.location.reload()}
        >
          Thử lại
        </button>
      </main>
    );
  }

  if (!currentUser) {
    if (pathname === "/") {
      return <LandingPage isAuthenticated={false} />;
    }
    return <Navigate to="/login" replace />;
  }

  const navigate = (section, options = {}) => {
    const roleKey = getUserDisplay(currentUser).roleKey;
    const resolvedSection =
      roleKey === "platform_admin" && section === "Dashboard"
        ? "Platform Overview"
        : roleKey === "agent" && section === "Dashboard"
          ? "Unified Inbox"
          : section;
    setActive(resolvedSection);
    setSidebarOpen(false);
    setTicketSearch(
      resolvedSection === "Ticket List" ? (options.search ?? "") : "",
    );
    setInboxSearch(
      resolvedSection === "Unified Inbox" ? (options.search ?? "") : "",
    );
    if (resolvedSection === "Settings") {
      setSettingsTab(
        options.tab ?? (roleKey === "platform_admin" ? "workspace" : "profile"),
      );
      setSettingsRequest((current) => current + 1);
      setFocusPassword(Boolean(options.focusPassword));
    } else {
      setFocusPassword(false);
    }
  };
  const handleLogout = () => {
    authService.clearSession();
    setCurrentUser(null);
    setAuthCheckError("");
    setGlobalSearchOpen(false);
    setActive("Dashboard");
    setSidebarOpen(false);
    setDashboardStats({
      total: 0,
      resolved: 0,
      pending: 0,
      avgResponseMinutes: null,
      slaRatePercent: null,
      recentTickets: [],
    });
    routeNavigate("/login", { replace: true });
  };
  const selectGlobalSearchResult = (result) => {
    navigate(result.destination, { search: result.search });
    setGlobalSearchOpen(false);
  };
  const userDisplay = getUserDisplay(currentUser);
  const showRoleBanner =
    (active === "Dashboard" &&
      userDisplay.roleKey !== "agent" &&
      userDisplay.roleKey !== "platform_admin") ||
    ((active === "Unified Inbox" || active === "Dashboard") &&
      userDisplay.roleKey === "agent" &&
      !inboxDetailOpen);

  return (
    <div className={`app-shell ${darkMode ? "app-shell-dark" : ""}`}>
      <Sidebar
        active={active}
        currentUser={currentUser}
        tenantInfo={tenantInfo}
        onNavigate={navigate}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        stats={dashboardStats}
      />
      <main className="main-area">
        <Header
          onMenu={() => setSidebarOpen(true)}
          currentUser={currentUser}
          onLogout={handleLogout}
          onNavigate={navigate}
          onOpenSearch={() => setGlobalSearchOpen(true)}
          onToggleTheme={() => setDarkMode((current) => !current)}
          unreadCount={unreadNotificationCount}
          onMarkAllRead={() => setUnreadNotificationCount(0)}
          darkMode={darkMode}
          sectionTitle={
            active === "Platform Overview"
              ? "Tổng quan nền tảng"
              : active === "Settings" &&
                userDisplay.roleKey === "platform_admin"
                ? "Quản lý Doanh nghiệp"
                : (navigation.find((item) => item.label === active)?.title ??
                  "Tổng quan")
          }
        />
        {showRoleBanner && (
          <RoleWorkspaceBanner
            currentUser={currentUser}
            onNavigate={navigate}
          />
        )}
        {(active === "Platform Overview" || active === "Dashboard") &&
          userDisplay.roleKey === "platform_admin" ? (
          <PlatformOverview
            currentUser={currentUser}
            onOpenTenants={() => {
              setSettingsTab("workspace");
              setSettingsRequest((count) => count + 1);
              setActive("Settings");
            }}
          />
        ) : active === "Dashboard" &&
          userDisplay.roleKey !== "agent" &&
          userDisplay.roleKey !== "platform_admin" ? (
          <div className="dashboard-content">
            <div className="welcome-row">
              <div>
                <div className="eyebrow">
                  <span />
                  {userDisplay.roleKey === "admin"
                    ? "TỔNG QUAN VẬN HÀNH"
                    : "GIÁM SÁT SLA & ĐIỀU PHỐI"}
                </div>
                <h1>Chào buổi sáng, {userDisplay.name}</h1>
                <p>
                  {userDisplay.roleKey === "admin"
                    ? "Tổng quan toàn bộ hệ thống HelpDesk+, kênh tiếp nhận và trạng thái phân quyền."
                    : "Giám sát tiến độ xử lý SLA, cảm xúc AI và điều phối hàng đợi cho đội ngũ CSKH."}
                </p>
              </div>
              <button
                className="primary-button"
                onClick={() => navigate("Ticket List")}
              >
                <Plus size={17} />
                {userDisplay.roleKey === "manager"
                  ? "Điều phối yêu cầu"
                  : "Tạo yêu cầu mới"}
              </button>
            </div>
            <section className="metrics-grid" aria-label="Chỉ số tổng quan">
              {dynamicMetrics.map((metric) => (
                <MetricCard key={metric.label} metric={metric} />
              ))}
            </section>
            <div className="dashboard-grid">
              <Suspense
                fallback={
                  <div
                    className="panel dashboard-chart-fallback dashboard-chart-state"
                    role="status"
                  >
                    Đang tải biểu đồ...
                  </div>
                }
              >
                <DashboardCharts />
              </Suspense>
              <ActivityPanel
                recentTickets={dashboardStats.recentTickets}
                onOpenTickets={() => navigate("Ticket List")}
              />
            </div>
            <TicketTable onViewAll={() => navigate("Ticket List")} />
            <footer className="dashboard-footer">
              <span>
                <i className="footer-status" />
                Tất cả hệ thống đang hoạt động
              </span>
              <span>Cập nhật lần cuối: vừa xong</span>
            </footer>
          </div>
        ) : active === "Unified Inbox" ||
          (active === "Dashboard" && userDisplay.roleKey === "agent") ? (
          <InboxScreen
            initialQuery={inboxSearch}
            currentUser={currentUser}
            onDetailOpenChange={setInboxDetailOpen}
          />
        ) : active === "Ticket List" ? (
          <TicketManagement initialSearch={ticketSearch} currentUser={currentUser} />
        ) : active === "Settings" ? (
          <SettingsPage
            key={settingsRequest}
            defaultTab={settingsTab}
            focusPassword={focusPassword}
            currentUser={currentUser}
            tenantName={tenantInfo?.name || ""}
            onProfileUpdated={(updated) => setCurrentUser(updated)}
          />
        ) : (
          <div className="dashboard-content section-content">
            <SectionPlaceholder
              section={active}
              onDashboard={() =>
                navigate(
                  userDisplay.roleKey === "platform_admin"
                    ? "Platform Overview"
                    : userDisplay.roleKey === "agent"
                      ? "Unified Inbox"
                      : "Dashboard",
                )
              }
            />
          </div>
        )}
      </main>
      {globalSearchOpen && (
        <GlobalSearchModal
          currentUser={currentUser}
          onClose={() => setGlobalSearchOpen(false)}
          onSelect={selectGlobalSearchResult}
        />
      )}
    </div>
  );
}

export default App;
