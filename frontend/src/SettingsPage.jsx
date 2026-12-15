import { useEffect, useRef, useState } from "react";
import {
  Bell,
  BookOpen,
  Building2,
  Camera,
  Check,
  ChevronRight,
  Copy,
  Globe2,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  Plus,
  Send,
  ShieldCheck,
  Unlock,
  UserRound,
  Users,
  X,
} from "lucide-react";
import WorkspaceSettings from "./WorkspaceSettings.jsx";
import KnowledgeBaseSettings from "./KnowledgeBaseSettings.jsx";
import api, { resolveApiOrigin } from "./services/api.js";
import { shopChannelsApi } from "./services/shopChannelsApi.js";
import {
  EmptyState,
  FeedbackBanner,
  StatusBadge,
} from "./components/ui/Primitives.jsx";

const settingsTabs = [
  {
    id: "profile",
    label: "Hồ sơ cá nhân",
    description: "Quản lý thông tin tài khoản và bảo mật đăng nhập.",
    icon: UserRound,
  },
  {
    id: "team",
    label: "Thành viên & Quyền",
    description: "Quản lý danh sách nhân sự và vai trò trong doanh nghiệp.",
    icon: Users,
  },
  {
    id: "channels",
    label: "Kênh hỗ trợ",
    description: "Kết nối và cấu hình các kênh Web, Email và Telegram.",
    icon: MessageCircle,
  },
  {
    id: "knowledge",
    label: "Kho tri thức AI",
    description: "Chính sách và dữ liệu để trợ lý AI trích dẫn trả lời.",
    icon: BookOpen,
  },
  {
    id: "notifications",
    label: "Thông báo",
    description: "Tùy chỉnh cách nhận cảnh báo trong quá trình hỗ trợ.",
    icon: Bell,
  },
  {
    id: "workspace",
    label: "Doanh nghiệp",
    description: "Thông tin doanh nghiệp, khóa tích hợp và mã nhúng.",
    icon: Building2,
  },
];

const initialNotifications = [
  {
    id: "new-ticket-email",
    title: "Ticket mới qua email",
    detail: "Nhận email khi khách hàng gửi yêu cầu mới.",
    enabled: true,
  },
  {
    id: "in-app",
    title: "Chuông báo ứng dụng",
    detail: "Hiển thị thông báo trong HelpDesk+.",
    enabled: true,
  },
  {
    id: "assignment",
    title: "Được phân công công việc",
    detail: "Thông báo khi ticket được giao cho bạn.",
    enabled: true,
  },
];

function makeInitials(name) {
  return name
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((part) => part[0])
    .join("")
    .toLocaleUpperCase("vi-VN");
}

function mapRoleLabel(roleInput) {
  const key = String(roleInput || "admin").toLowerCase();
  if (key === "platform_admin") return "Quản trị nền tảng";
  if (key === "admin" || key === "quản trị viên") return "Quản trị viên";
  if (key === "manager" || key === "quản lý" || key === "quản lý cskh") return "Quản lý CSKH";
  return "Nhân viên CSKH";
}

function compressAvatarFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Không đọc được file ảnh."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Tệp không phải ảnh hợp lệ."));
      img.onload = () => {
        const maxSide = 256;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function SettingsPage({ defaultTab = "profile", focusPassword = false, currentUser, tenantName = "", onProfileUpdated }) {
  const roleKey = String(currentUser?.role || "admin").toLowerCase();
  const isPlatformAdmin = roleKey === "platform_admin";
  const isAdmin = roleKey === "admin";
  const isAgent = roleKey === "agent" || roleKey === "nhân viên cskh";
  const isManager = roleKey === "manager" || roleKey === "quản lý cskh";
  const [staffList, setStaffList] = useState([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState("");
  const [staffAdding, setStaffAdding] = useState(false);
  const [staffSaving, setStaffSaving] = useState(false);
  const [staffBusyId, setStaffBusyId] = useState("");
  const [staffForm, setStaffForm] = useState({
    full_name: "",
    email: "",
    password: "",
    role: "agent",
  });
  const [activeTab, setActiveTab] = useState(defaultTab);
  const currentPasswordRef = useRef(null);
  const [profile, setProfile] = useState({
    name: currentUser?.full_name || currentUser?.name || "",
    email: currentUser?.email || "",
    role: currentUser?.roleLabel || mapRoleLabel(currentUser?.role),
  });
  const [avatar, setAvatar] = useState(currentUser?.avatar_url || "");
  const [profileSaving, setProfileSaving] = useState(false);
  const [passwords, setPasswords] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [channels, setChannels] = useState([]);
  const [channelStatus, setChannelStatus] = useState("idle");
  const [channelError, setChannelError] = useState("");
  const [channelSaving, setChannelSaving] = useState(false);
  const [tenantSiteKey, setTenantSiteKey] = useState("");
  const [embedCopied, setEmbedCopied] = useState(false);
  const [telegramPublicUrl, setTelegramPublicUrl] = useState("");
  const [webhookRegistering, setWebhookRegistering] = useState(false);
  const [channelForm, setChannelForm] = useState({
    channel_type: "web",
    channel_name: "",
    is_active: true,
    brand_name: "",
    primary_color: "#087c53",
    welcome_message: "",
    allowed_domains: "",
    bot_username: "",
    telegram_bot_token: "",
    telegram_webhook_secret: "",
    telegram_welcome_message: "",
    telegram_shop_url: "",
    telegram_menu_buttons: [
      {
        label: "🛡️ Bảo hành & Đổi trả",
        prompt: "Cho tôi hỏi chính sách bảo hành và đổi trả sản phẩm của cửa hàng như thế nào?",
      },
      {
        label: "📦 Tra cứu đơn hàng",
        prompt: "__ACTION_ORDER__",
      },
      {
        label: "💬 Thời gian & Kênh hỗ trợ",
        prompt: "Cho tôi biết thời gian làm việc và các kênh hỗ trợ của cửa hàng.",
      },
    ],
    imap_host: "",
    imap_user: "",
    imap_pass: "",
    smtp_host: "",
    smtp_user: "",
    smtp_pass: "",
    smtp_from: "",
  });
  const [notifications, setNotifications] = useState(initialNotifications);
  const [savedMessage, setSavedMessage] = useState("");
  const [feedbackType, setFeedbackType] = useState("success");

  useEffect(() => {
    if (currentUser) {
      setProfile({
        name: currentUser.full_name || currentUser.name || "",
        email: currentUser.email || "",
        role: currentUser.roleLabel || mapRoleLabel(currentUser.role),
      });
      setAvatar(currentUser.avatar_url || "");
    }
  }, [currentUser]);

  useEffect(() => {
    if (
      isPlatformAdmin &&
      !["profile", "workspace"].includes(defaultTab)
    ) {
      setActiveTab("workspace");
    } else if (isAgent && ["team", "channels", "workspace"].includes(defaultTab)) {
      setActiveTab("profile");
    } else if (isManager && ["channels", "workspace"].includes(defaultTab)) {
      setActiveTab("profile");
    } else {
      setActiveTab(defaultTab);
    }
  }, [defaultTab, isAgent, isManager, isPlatformAdmin]);

  useEffect(() => {
    if (!focusPassword || activeTab !== "profile") return undefined;
    const focusTimer = window.setTimeout(
      () => currentPasswordRef.current?.focus(),
      0,
    );
    return () => window.clearTimeout(focusTimer);
  }, [activeTab, focusPassword]);

  const loadStaff = async () => {
    if (isAgent || isPlatformAdmin) return;
    setStaffLoading(true);
    setStaffError("");
    try {
      const res = await api.get("/tenants/staff");
      const rows = res?.data?.data ?? res?.data ?? [];
      setStaffList(Array.isArray(rows) ? rows : []);
    } catch (err) {
      const msg = err?.response?.data?.message ?? err?.message;
      setStaffError(
        Array.isArray(msg) ? msg.join(". ") : msg || "Không tải được danh sách nhân viên.",
      );
    } finally {
      setStaffLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "team" && !isAgent && !isPlatformAdmin) {
      void loadStaff();
    }
  }, [activeTab, isAgent, isPlatformAdmin]);

  const handleCreateStaff = async (event) => {
    event.preventDefault();
    if (!isAdmin || staffSaving) return;
    setStaffSaving(true);
    setStaffError("");
    try {
      const res = await api.post("/tenants/staff", {
        full_name: staffForm.full_name.trim(),
        email: staffForm.email.trim(),
        password: staffForm.password,
        role: staffForm.role,
      });
      const created = res?.data?.data ?? res?.data;
      if (created) {
        setStaffList((prev) => [...prev, created]);
      }
      setStaffForm({ full_name: "", email: "", password: "", role: "agent" });
      setStaffAdding(false);
      setFeedbackType("success");
      setSavedMessage(
        `Đã tạo tài khoản ${mapRoleLabel(staffForm.role)} cho ${staffForm.email.trim()}.`,
      );
    } catch (err) {
      const msg = err?.response?.data?.message ?? err?.message;
      setStaffError(
        Array.isArray(msg) ? msg.join(". ") : msg || "Không thể tạo nhân viên mới.",
      );
    } finally {
      setStaffSaving(false);
    }
  };

  const handleUpdateStaff = async (member, patch) => {
    if (!isAdmin || staffBusyId) return;
    setStaffBusyId(member.user_id);
    setStaffError("");
    try {
      const res = await api.patch(`/tenants/staff/${member.user_id}`, patch);
      const updated = res?.data?.data ?? res?.data;
      if (updated) {
        setStaffList((prev) =>
          prev.map((item) =>
            item.user_id === member.user_id ? { ...item, ...updated } : item,
          ),
        );
      }
      setFeedbackType("success");
      setSavedMessage(`Đã cập nhật nhân viên ${member.full_name}.`);
    } catch (err) {
      const msg = err?.response?.data?.message ?? err?.message;
      setStaffError(
        Array.isArray(msg) ? msg.join(". ") : msg || "Không thể cập nhật nhân viên.",
      );
    } finally {
      setStaffBusyId("");
    }
  };

  useEffect(() => {
    if (roleKey !== "admin") return undefined;
    let active = true;
    setChannelStatus("loading");
    setChannelError("");
    shopChannelsApi
      .getChannels()
      .then((items) => {
        if (!active) return;
        setChannels(items);
        setChannelStatus("ready");
        const webCh = items.find((ch) => ch.channel_type === "web");
        const emailCh = items.find((ch) => ch.channel_type === "email");
        const tgCh = items.find((ch) => ch.channel_type === "telegram");
        const domains = Array.isArray(webCh?.config?.allowed_domains)
          ? webCh.config.allowed_domains.join("\n")
          : String(webCh?.config?.allowed_domains || "");
        setChannelForm((prev) => ({
          ...prev,
          brand_name: webCh?.config?.brand_name || prev.brand_name,
          primary_color: webCh?.config?.primary_color || prev.primary_color || "#087c53",
          welcome_message: webCh?.config?.welcome_message || prev.welcome_message,
          allowed_domains: domains || prev.allowed_domains,
          imap_host: emailCh?.config?.imap_host || prev.imap_host || "imap.gmail.com",
          imap_user: emailCh?.config?.imap_user || prev.imap_user,
          smtp_host: emailCh?.config?.smtp_host || prev.smtp_host || "smtp.gmail.com",
          smtp_user: emailCh?.config?.smtp_user || prev.smtp_user,
          smtp_from: emailCh?.config?.smtp_from || emailCh?.config?.smtp_user || prev.smtp_from,
          bot_username: tgCh?.config?.bot_username || prev.bot_username,
          telegram_welcome_message:
            tgCh?.config?.telegram_welcome_message || prev.telegram_welcome_message,
          telegram_shop_url:
            tgCh?.config?.telegram_shop_url || prev.telegram_shop_url,
          telegram_menu_buttons:
            Array.isArray(tgCh?.config?.telegram_menu_buttons) &&
            tgCh.config.telegram_menu_buttons.length > 0
              ? tgCh.config.telegram_menu_buttons
              : prev.telegram_menu_buttons,
        }));
      })
      .catch((error) => {
        if (!active) return;
        setChannels([]);
        setChannelStatus("unavailable");
        setChannelError(
          error?.response?.status === 404
            ? "API cấu hình kênh chưa được mở trên Backend cho doanh nghiệp đang đăng nhập."
            : error?.response?.data?.message ||
            error?.message ||
            "Không tải được cấu hình kênh của doanh nghiệp hiện tại.",
        );
      });
    api
      .get("/tenants")
      .then((res) => {
        if (!active) return;
        const list = res?.data?.data ?? res?.data ?? [];
        const currentTenant = Array.isArray(list)
          ? list.find((t) => t.tenant_id === currentUser?.tenant_id) ?? list[0]
          : null;
        if (currentTenant?.site_key) {
          setTenantSiteKey(currentTenant.site_key);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [roleKey, currentUser?.tenant_id]);

  const showSaved = (message, type = "success") => {
    setSavedMessage(message);
    setFeedbackType(type);
    window.setTimeout(() => setSavedMessage(""), 3200);
  };

  const saveProfile = async (event) => {
    event.preventDefault();
    if (profileSaving) return;
    const hasPasswordInput = Object.values(passwords).some(Boolean);
    if (
      hasPasswordInput &&
      (!passwords.current || !passwords.next || !passwords.confirm)
    ) {
      showSaved(
        "Vui lòng điền đủ ba trường mật khẩu để đổi mật khẩu.",
        "error",
      );
      return;
    }
    if (hasPasswordInput && passwords.next !== passwords.confirm) {
      showSaved("Mật khẩu mới và xác nhận chưa khớp.", "error");
      return;
    }
    if (hasPasswordInput && passwords.next.length < 8) {
      showSaved("Mật khẩu mới cần tối thiểu 8 ký tự.", "error");
      return;
    }
    setProfileSaving(true);
    try {
      const payload = {
        full_name: profile.name.trim(),
        ...(avatar ? { avatar_url: avatar } : {}),
        ...(hasPasswordInput
          ? {
              current_password: passwords.current,
              new_password: passwords.next,
            }
          : {}),
      };
      const res = await api.patch("/auth/me", payload);
      const updatedUser = res?.data ?? res;
      if (updatedUser?.user_id) {
        onProfileUpdated?.(updatedUser);
      }
      setPasswords({ current: "", next: "", confirm: "" });
      showSaved(
        hasPasswordInput
          ? "Đã lưu hồ sơ và đổi mật khẩu thành công."
          : "Thông tin hồ sơ đã được lưu vào hệ thống.",
      );
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        "Không thể lưu hồ sơ cá nhân.";
      showSaved(Array.isArray(msg) ? msg.join(". ") : msg, "error");
    } finally {
      setProfileSaving(false);
    }
  };

  const updateAvatar = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      showSaved("Ảnh đại diện quá lớn (tối đa 8 MB).", "error");
      return;
    }
    setProfileSaving(true);
    try {
      const compressed = await compressAvatarFile(file);
      setAvatar(compressed);
      const res = await api.patch("/auth/me", { avatar_url: compressed });
      const updatedUser = res?.data ?? res;
      if (updatedUser?.user_id) {
        onProfileUpdated?.(updatedUser);
      }
      showSaved("Đã lưu ảnh đại diện mới.");
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        "Không thể lưu ảnh đại diện.";
      showSaved(Array.isArray(msg) ? msg.join(". ") : msg, "error");
    } finally {
      setProfileSaving(false);
    }
  };

  const toggleNotification = (notificationId) => {
    setNotifications((current) =>
      current.map((notification) =>
        notification.id === notificationId
          ? { ...notification, enabled: !notification.enabled }
          : notification,
      ),
    );
  };

  const visibleSettingsTabs = isPlatformAdmin
    ? settingsTabs.filter((tab) => ["profile", "workspace"].includes(tab.id))
    : isAgent
      ? settingsTabs.filter((tab) => !["team", "channels", "knowledge", "workspace"].includes(tab.id))
      : isManager
        ? settingsTabs.filter((tab) => !["channels", "workspace"].includes(tab.id))
        : settingsTabs;
  const activeTabDetails = visibleSettingsTabs.find((tab) => tab.id === activeTab) ?? visibleSettingsTabs[0];

  return (
    <div className="settings-page">
      <header className="settings-page-heading">
        <div>
          <span className="settings-eyebrow">KHÔNG GIAN LÀM VIỆC</span>
          <h1>Cài đặt</h1>
        </div>
        <span className="settings-workspace-badge">
          <Building2 size={14} /> {tenantName || (isPlatformAdmin ? "Nền tảng HelpDesk+" : "HelpDesk+")}
        </span>
      </header>

      <div className="settings-layout">
        <div className="settings-tabs-wrap">
          <nav
            className="settings-tabs"
            role="tablist"
            aria-label="Danh mục cài đặt"
          >
            {visibleSettingsTabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeTab === id}
                className={
                  activeTab === id
                    ? "settings-tab settings-tab-active"
                    : "settings-tab"
                }
                onClick={() => {
                  setActiveTab(id);
                  setSavedMessage("");
                }}
              >
                <span className="settings-tab-icon">
                  <Icon size={17} />
                </span>
                <span className="settings-tab-copy">
                  <strong>{label}</strong>
                </span>
                <ChevronRight className="settings-tab-arrow" size={15} />
              </button>
            ))}
          </nav>
        </div>

        <main
          className="settings-content"
          role="tabpanel"
          aria-label={activeTabDetails?.label}
        >
          <header className="settings-section-heading">
            <div>
              <h2>{activeTabDetails?.label}</h2>
              {activeTabDetails?.description && (
                <p>{activeTabDetails.description}</p>
              )}
            </div>
            {savedMessage && (
              <span
                className={`settings-saved-message ${feedbackType === "error" ? "settings-saved-error" : ""}`}
                role={feedbackType === "error" ? "alert" : "status"}
              >
                {feedbackType === "error" ? (
                  <X size={14} />
                ) : (
                  <Check size={14} />
                )}
                {savedMessage}
              </span>
            )}
          </header>

          {activeTab === "profile" && (
            <div className="settings-section-stack">
              <form
                className="settings-card settings-profile-card"
                onSubmit={saveProfile}
              >
                <div className="settings-card-heading">
                  <div>
                    <h3>Ảnh đại diện &amp; Liên hệ</h3>
                  </div>
                </div>
                <div className="settings-profile-main">
                  <div className="settings-avatar-column">
                    <span className="settings-avatar-preview">
                      {avatar ? (
                        <img src={avatar} alt="Avatar hồ sơ" />
                      ) : profile.name === "Võ Ngọc Phú" ? (
                        "NP"
                      ) : profile.name === "Võ Hồng Phúc" ? (
                        "HP"
                      ) : (
                        makeInitials(profile.name)
                      )}
                    </span>
                    <label className="settings-avatar-upload">
                      <Camera size={14} /> Đổi avatar
                      <input
                        type="file"
                        accept="image/*"
                        onChange={updateAvatar}
                      />
                    </label>
                  </div>
                  <div className="settings-profile-fields">
                    <label className="settings-field">
                      <span>Họ và tên</span>
                      <input
                        required
                        value={profile.name}
                        onChange={(event) =>
                          setProfile({ ...profile, name: event.target.value })
                        }
                      />
                    </label>
                    <label className="settings-field">
                      <span>Email đăng nhập</span>
                      <input
                        type="email"
                        value={profile.email}
                        readOnly
                        title="Email đăng nhập do Quản trị viên cấp"
                      />
                    </label>
                    <label className="settings-field">
                      <span>Vai trò</span>
                      <span className="settings-role-field">
                        <ShieldCheck size={15} />
                        <input value={profile.role} readOnly />
                      </span>
                    </label>
                  </div>
                </div>

                <div className="settings-card-divider" />
                <div className="settings-card-heading settings-password-heading">
                  <div>
                    <h3>Mật khẩu</h3>
                  </div>
                  <KeyRound size={17} />
                </div>
                <div className="settings-password-grid">
                  <label className="settings-field">
                    <span>Mật khẩu hiện tại</span>
                    <input
                      ref={currentPasswordRef}
                      type="password"
                      autoComplete="current-password"
                      value={passwords.current}
                      onChange={(event) =>
                        setPasswords({
                          ...passwords,
                          current: event.target.value,
                        })
                      }
                      placeholder="Nhập mật khẩu hiện tại"
                    />
                  </label>
                  <label className="settings-field">
                    <span>Mật khẩu mới</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      value={passwords.next}
                      onChange={(event) =>
                        setPasswords({ ...passwords, next: event.target.value })
                      }
                      placeholder="Tối thiểu 8 ký tự"
                    />
                  </label>
                  <label className="settings-field">
                    <span>Xác nhận mật khẩu mới</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      value={passwords.confirm}
                      onChange={(event) =>
                        setPasswords({
                          ...passwords,
                          confirm: event.target.value,
                        })
                      }
                      placeholder="Nhập lại mật khẩu mới"
                    />
                  </label>
                </div>
                <footer className="settings-card-footer">
                  <span />
                  <button className="settings-save-button" type="submit">
                    <Check size={15} /> Lưu thay đổi
                  </button>
                </footer>
              </form>
            </div>
          )}

          {activeTab === "team" && (
            <section className="settings-card settings-team-card">
              <div className="settings-card-heading settings-team-heading">
                <div>
                  <h3>Danh sách nhân sự ({staffList.length})</h3>
                  <p className="hd-section-caption">
                    {isAdmin
                      ? "Quản trị viên có thể tạo tài khoản Quản lý, Nhân viên CSKH hoặc Quản trị phụ trong doanh nghiệp này."
                      : "Danh sách nhân sự thuộc doanh nghiệp hiện tại (chỉ Quản trị viên mới có quyền thêm hoặc sửa)."}
                  </p>
                </div>
                {isAdmin && !staffAdding && (
                  <button
                    type="button"
                    className="settings-primary-button"
                    onClick={() => {
                      setStaffError("");
                      setStaffAdding(true);
                    }}
                  >
                    <Plus size={15} aria-hidden="true" /> Thêm nhân viên
                  </button>
                )}
              </div>

              <FeedbackBanner tone="danger">{staffError}</FeedbackBanner>

              {isAdmin && staffAdding && (
                <form
                  className="workspace-shop-form hd-inline-form-card"
                  onSubmit={handleCreateStaff}
                >
                  <label className="settings-field">
                    <span>Họ và tên nhân viên</span>
                    <input
                      required
                      minLength={2}
                      maxLength={150}
                      placeholder="VD: Nguyễn Văn A"
                      value={staffForm.full_name}
                      onChange={(e) =>
                        setStaffForm({ ...staffForm, full_name: e.target.value })
                      }
                    />
                  </label>
                  <label className="settings-field">
                    <span>Email đăng nhập</span>
                    <input
                      required
                      type="email"
                      placeholder="VD: agent1@tgdd.vn"
                      value={staffForm.email}
                      onChange={(e) =>
                        setStaffForm({ ...staffForm, email: e.target.value })
                      }
                    />
                  </label>
                  <label className="settings-field">
                    <span>Mật khẩu ban đầu</span>
                    <input
                      required
                      type="password"
                      minLength={8}
                      maxLength={72}
                      placeholder="Tối thiểu 8 ký tự (vd: Password123456!)"
                      value={staffForm.password}
                      onChange={(e) =>
                        setStaffForm({ ...staffForm, password: e.target.value })
                      }
                    />
                  </label>
                  <label className="settings-field">
                    <span>Vai trò trong doanh nghiệp</span>
                    <select
                      value={staffForm.role}
                      onChange={(e) =>
                        setStaffForm({ ...staffForm, role: e.target.value })
                      }
                    >
                      <option value="agent">Nhân viên CSKH (Agent)</option>
                      <option value="manager">Quản lý CSKH (Manager)</option>
                      <option value="admin">Quản trị viên doanh nghiệp (Admin)</option>
                    </select>
                  </label>
                  <footer className="workspace-shop-actions">
                    <button
                      type="button"
                      className="workspace-secondary-button"
                      onClick={() => setStaffAdding(false)}
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="settings-save-button"
                      disabled={staffSaving}
                    >
                      <Check size={15} />{" "}
                      {staffSaving ? "Đang tạo..." : "Tạo nhân viên"}
                    </button>
                  </footer>
                </form>
              )}

              <div className="settings-team-table-wrap hd-table-scroll">
                {staffLoading && staffList.length === 0 ? (
                  <EmptyState live>Đang tải danh sách nhân viên...</EmptyState>
                ) : (
                  <table className="settings-team-table">
                    <thead>
                      <tr>
                        <th scope="col">THÀNH VIÊN</th>
                        <th scope="col">VAI TRÒ</th>
                        <th scope="col">TRẠNG THÁI</th>
                        <th scope="col">
                          <span className="settings-actions-heading">
                            THAO TÁC
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {staffList.map((member) => {
                        const isSelf = member.user_id === currentUser?.user_id;
                        const isActive = member.status === "active";
                        const initials = (member.full_name || "NV")
                          .trim()
                          .split(/\s+/)
                          .map((w) => w[0])
                          .slice(-2)
                          .join("")
                          .toUpperCase();
                        return (
                          <tr key={member.user_id}>
                            <td>
                              <div className="settings-member-cell">
                                <span className="avatar avatar-teal">
                                  {initials}
                                </span>
                                <span>
                                  <strong>
                                    {member.full_name}
                                    {isSelf ? " (Bạn)" : ""}
                                  </strong>
                                  <small>{member.email}</small>
                                </span>
                              </div>
                            </td>
                            <td>
                              {isAdmin && !isSelf ? (
                                <select
                                  className="hd-role-select"
                                  aria-label={`Vai trò của ${member.full_name}`}
                                  value={member.role}
                                  disabled={staffBusyId === member.user_id}
                                  onChange={(e) =>
                                    void handleUpdateStaff(member, {
                                      role: e.target.value,
                                    })
                                  }
                                >
                                  <option value="agent">Nhân viên CSKH (Agent)</option>
                                  <option value="manager">Quản lý CSKH (Manager)</option>
                                  <option value="admin">Quản trị viên (Admin)</option>
                                </select>
                              ) : (
                                <span>{mapRoleLabel(member.role)}</span>
                              )}
                            </td>
                            <td>
                              <StatusBadge
                                tone={isActive ? "success" : "danger"}
                                dot
                              >
                                {isActive ? "Đang hoạt động" : "Tạm khóa"}
                              </StatusBadge>
                            </td>
                            <td>
                              {isAdmin && !isSelf ? (
                                <button
                                  type="button"
                                  className="workspace-secondary-button"
                                  disabled={staffBusyId === member.user_id}
                                  onClick={() =>
                                    void handleUpdateStaff(member, {
                                      status: isActive ? "inactive" : "active",
                                    })
                                  }
                                >
                                  {isActive ? (
                                    <>
                                      <Lock size={13} aria-hidden="true" /> Khóa
                                    </>
                                  ) : (
                                    <>
                                      <Unlock size={13} aria-hidden="true" /> Mở khóa
                                    </>
                                  )}
                                </button>
                              ) : (
                                <span className="hd-muted-note">
                                  {isSelf ? "Đang đăng nhập" : "Chỉ xem"}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          )}

          {activeTab === "channels" && (
            <div className="settings-section-stack">
              <section className="settings-card settings-list-card">
                <div className="settings-card-heading">
                  <div>
                    <h3>Trạng thái kết nối kênh</h3>
                    <p>
                      Cấu hình áp dụng riêng cho doanh nghiệp hiện tại trong phiên đăng nhập.
                    </p>
                  </div>
                </div>
                {channelStatus === "loading" && (
                  <p className="settings-channel-status" role="status">
                    Đang tải cấu hình kênh của doanh nghiệp hiện tại…
                  </p>
                )}
                {channelStatus === "unavailable" && (
                  <p className="settings-channel-status" role="status">
                    {channelError}
                  </p>
                )}
                {channelStatus === "ready" && channels.length === 0 && (
                  <p className="settings-channel-status" role="status">
                    Doanh nghiệp hiện tại chưa cấu hình kênh tiếp nhận.
                  </p>
                )}
                {channelStatus === "ready" && channels.length > 0 && (
                  <div className="settings-option-list">
                    {channels.map((channel, index) => {
                      const id = channel.channel_id || channel.id || `channel-${index}`;
                      const name = channel.name || channel.channel_type || "Kênh hỗ trợ";
                      const Icon =
                        channel.channel_type === "email"
                          ? Mail
                          : channel.channel_type === "telegram"
                            ? Send
                            : channel.channel_type === "web"
                              ? Globe2
                              : MessageCircle;
                      return (
                        <div className="settings-channel-row" key={id}>
                          <span className="settings-channel-icon">
                            <Icon size={18} />
                          </span>
                          <span className="settings-option-copy">
                            <strong>{name}</strong>
                            {channel.address && <small>{channel.address}</small>}
                          </span>
                          <span className={`settings-connection-status ${channel.is_active ? "is-active" : "is-inactive"}`}>
                            <i />
                            {channel.is_active ? "Đang bật" : "Đang tắt"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {!isAgent && tenantSiteKey && (
                <section className="settings-card">
                  <div className="settings-card-heading">
                    <div>
                      <h3>Mã nhúng Chatbox Website</h3>
                      <p>
                        Sao chép đoạn mã bên dưới và dán trước thẻ đóng <code>&lt;/body&gt;</code> trên website doanh nghiệp.
                      </p>
                    </div>
                  </div>
                  <pre className="hd-code-snippet">
                    {`<script src="${window.location.origin}/widget.js" data-helpdesk-site-key="${tenantSiteKey}" data-api-url="${resolveApiOrigin()}"></script>`}
                  </pre>
                  <div className="settings-snippet-actions">
                    <button
                      type="button"
                      className="workspace-secondary-button"
                      onClick={async () => {
                        const snippet = `<script src="${window.location.origin}/widget.js" data-helpdesk-site-key="${tenantSiteKey}" data-api-url="${resolveApiOrigin()}"></script>`;
                        try {
                          await navigator.clipboard.writeText(snippet);
                          setEmbedCopied(true);
                          window.setTimeout(() => setEmbedCopied(false), 2000);
                        } catch {
                          // ignore
                        }
                      }}
                    >
                      {embedCopied ? <Check size={14} /> : <Copy size={14} />}
                      {embedCopied ? "Đã sao chép mã nhúng" : "Sao chép mã nhúng"}
                    </button>
                  </div>
                </section>
              )}

              {!isAgent && (
                <form
                  className="settings-card"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (channelSaving) return;
                    setChannelSaving(true);
                    try {
                      const isWeb = channelForm.channel_type === "web";
                      const isTg = channelForm.channel_type === "telegram";
                      const allowedDomainsList = channelForm.allowed_domains
                        .split(/[\n,]+/)
                        .map((item) => item.trim())
                        .filter(Boolean);
                      const config = isWeb
                        ? {
                          brand_name: channelForm.brand_name.trim() || undefined,
                          primary_color: channelForm.primary_color.trim() || "#087c53",
                          welcome_message: channelForm.welcome_message.trim() || undefined,
                          allowed_domains: allowedDomainsList,
                        }
                        : isTg
                          ? {
                            bot_username: channelForm.bot_username.trim() || undefined,
                            telegram_bot_token: channelForm.telegram_bot_token.trim(),
                            telegram_webhook_secret: channelForm.telegram_webhook_secret.trim(),
                            telegram_welcome_message:
                              channelForm.telegram_welcome_message.trim() || undefined,
                            telegram_shop_url:
                              channelForm.telegram_shop_url.trim() || undefined,
                            telegram_menu_buttons: (channelForm.telegram_menu_buttons || [])
                              .map((b) => ({
                                label: String(b.label || "").trim(),
                                prompt: String(b.prompt || "").trim(),
                              }))
                              .filter((b) => b.label && b.prompt)
                              .slice(0, 6),
                          }
                          : {
                            imap_host: channelForm.imap_host.trim() || undefined,
                            imap_user: channelForm.imap_user.trim() || undefined,
                            imap_pass: channelForm.imap_pass.trim(),
                            smtp_host: channelForm.smtp_host.trim() || undefined,
                            smtp_user: channelForm.smtp_user.trim() || undefined,
                            smtp_pass: channelForm.smtp_pass.trim(),
                            smtp_from: channelForm.smtp_from.trim() || undefined,
                          };
                      await shopChannelsApi.upsertChannel({
                        channel_type: channelForm.channel_type,
                        channel_name:
                          channelForm.channel_name.trim() ||
                          (isWeb ? "Web Widget" : isTg ? "Telegram Bot" : "Email Support"),
                        is_active: channelForm.is_active,
                        config,
                      });
                      const refreshed = await shopChannelsApi.getChannels();
                      setChannels(refreshed);
                      setChannelStatus("ready");
                      setChannelForm((prev) => ({
                        ...prev,
                        telegram_bot_token: "",
                        telegram_webhook_secret: "",
                        imap_pass: "",
                        smtp_pass: "",
                      }));
                      showSaved("Đã lưu cấu hình kênh cho doanh nghiệp hiện tại.");
                    } catch (err) {
                      showSaved(
                        err?.response?.data?.message ||
                        err?.message ||
                        "Không lưu được cấu hình kênh.",
                        "error",
                      );
                    } finally {
                      setChannelSaving(false);
                    }
                  }}
                >
                  <div className="settings-card-heading">
                    <div>
                      <h3>Cấu hình chi tiết Web / Telegram / Email</h3>
                      <p>Mọi thông tin nhạy cảm (Token, mật khẩu) được mã hóa AES-256-GCM khi lưu và không hiển thị lại bản rõ.</p>
                    </div>
                  </div>
                  {savedMessage && (
                    <FeedbackBanner tone={feedbackType === "error" ? "danger" : "success"}>
                      {savedMessage}
                    </FeedbackBanner>
                  )}
                  <div className="settings-profile-fields">
                    <label className="settings-field">
                      <span>Loại kênh</span>
                      <select
                        value={channelForm.channel_type}
                        onChange={(e) =>
                          setChannelForm((p) => ({ ...p, channel_type: e.target.value }))
                        }
                      >
                        <option value="web">Web Chatbox Widget</option>
                        <option value="telegram">Telegram Bot</option>
                        <option value="email">Email (IMAP/SMTP)</option>
                      </select>
                    </label>
                    <label className="settings-field">
                      <span>Tên hiển thị kênh</span>
                      <input
                        value={channelForm.channel_name}
                        onChange={(e) =>
                          setChannelForm((p) => ({ ...p, channel_name: e.target.value }))
                        }
                        placeholder={
                          channelForm.channel_type === "web"
                            ? "Web Widget"
                            : channelForm.channel_type === "telegram"
                              ? "Telegram Bot"
                              : "Email hỗ trợ"
                        }
                      />
                    </label>
                    {channelForm.channel_type === "web" ? (
                      <>
                        <label className="settings-field">
                          <span>Tên thương hiệu trên Chatbox</span>
                          <input
                            value={channelForm.brand_name}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, brand_name: e.target.value }))
                            }
                            placeholder="Ví dụ: NovaTech Store"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Màu chủ đạo (Hex)</span>
                          <input
                            value={channelForm.primary_color}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, primary_color: e.target.value }))
                            }
                            placeholder="#087c53"
                          />
                        </label>
                        <label className="settings-field settings-field-full">
                          <span>Lời chào tự động trên Chatbox</span>
                          <input
                            value={channelForm.welcome_message}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, welcome_message: e.target.value }))
                            }
                            placeholder="Xin chào! Chúng tôi có thể giúp gì cho bạn?"
                          />
                        </label>
                        <label className="settings-field settings-field-full">
                          <span>Tên miền được phép nhúng</span>
                          <textarea
                            rows={3}
                            value={channelForm.allowed_domains}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, allowed_domains: e.target.value }))
                            }
                            placeholder={"http://localhost:4001\nhttps://shop.example.com"}
                          />
                          <small className="settings-field-hint">
                            Nhập mỗi dòng một địa chỉ nguồn (origin) được phép hiển thị Chatbox.
                          </small>
                        </label>
                      </>
                    ) : channelForm.channel_type === "telegram" ? (
                      <>
                        <label className="settings-field">
                          <span>Tên tài khoản Bot</span>
                          <input
                            value={channelForm.bot_username}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, bot_username: e.target.value }))
                            }
                            placeholder="@shop_support_bot"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Mã Token Telegram Bot</span>
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={channelForm.telegram_bot_token}
                            onChange={(e) =>
                              setChannelForm((p) => ({
                                ...p,
                                telegram_bot_token: e.target.value,
                              }))
                            }
                            placeholder="Nhập token mới (để trống nếu giữ nguyên)"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Khóa bí mật Webhook</span>
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={channelForm.telegram_webhook_secret}
                            onChange={(e) =>
                              setChannelForm((p) => ({
                                ...p,
                                telegram_webhook_secret: e.target.value,
                              }))
                            }
                            placeholder="Chuỗi bí mật xác thực webhook"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Liên kết Website cửa hàng</span>
                          <input
                            value={channelForm.telegram_shop_url}
                            onChange={(e) =>
                              setChannelForm((p) => ({
                                ...p,
                                telegram_shop_url: e.target.value,
                              }))
                            }
                            placeholder="https://noahretail.vn (tùy chọn)"
                          />
                          <small className="settings-field-hint">
                            Hiển thị nút mở nhanh website ngay trong menu Telegram.
                          </small>
                        </label>
                        <label className="settings-field settings-field-full">
                          <span>Lời chào Khung Menu Telegram (/start &amp; /menu)</span>
                          <textarea
                            rows={2}
                            value={channelForm.telegram_welcome_message}
                            onChange={(e) =>
                              setChannelForm((p) => ({
                                ...p,
                                telegram_welcome_message: e.target.value,
                              }))
                            }
                            placeholder="Để trống sẽ dùng lời chào chuẩn theo tên thương hiệu doanh nghiệp..."
                          />
                        </label>
                        <div className="settings-subpanel">
                          <div className="settings-subpanel-head">
                            <span className="settings-subpanel-title">
                              Tùy biến các nút Menu nhanh trên Telegram (tối đa 6 nút)
                            </span>
                            {(channelForm.telegram_menu_buttons || []).length < 6 && (
                              <button
                                type="button"
                                className="secondary-button settings-compact-btn"
                                onClick={() =>
                                  setChannelForm((p) => ({
                                    ...p,
                                    telegram_menu_buttons: [
                                      ...(p.telegram_menu_buttons || []),
                                      { label: "✨ Chủ đề mới", prompt: "Cho tôi hỏi về..." },
                                    ],
                                  }))
                                }
                              >
                                + Thêm nút menu
                              </button>
                            )}
                          </div>
                          <small className="settings-subpanel-hint">
                            Khách chạm nút trên Telegram sẽ tự động gửi câu hỏi cho AI trả lời từ Kho tri thức (dùng <code>__ACTION_ORDER__</code> cho nút Tra cứu đơn hàng).
                          </small>
                          {(channelForm.telegram_menu_buttons || []).map((btn, idx) => (
                            <div key={idx} className="settings-tg-menu-row">
                              <input
                                value={btn.label}
                                placeholder="Tên nút (VD: 🛡️ Bảo hành)"
                                onChange={(e) =>
                                  setChannelForm((p) => ({
                                    ...p,
                                    telegram_menu_buttons: p.telegram_menu_buttons.map((item, i) =>
                                      i === idx ? { ...item, label: e.target.value } : item,
                                    ),
                                  }))
                                }
                              />
                              <input
                                value={btn.prompt}
                                placeholder="Câu hỏi gửi AI hoặc __ACTION_ORDER__"
                                onChange={(e) =>
                                  setChannelForm((p) => ({
                                    ...p,
                                    telegram_menu_buttons: p.telegram_menu_buttons.map((item, i) =>
                                      i === idx ? { ...item, prompt: e.target.value } : item,
                                    ),
                                  }))
                                }
                              />
                              <button
                                type="button"
                                className="secondary-button settings-compact-btn"
                                onClick={() =>
                                  setChannelForm((p) => ({
                                    ...p,
                                    telegram_menu_buttons: p.telegram_menu_buttons.filter(
                                      (_, i) => i !== idx,
                                    ),
                                  }))
                                }
                              >
                                Xóa
                              </button>
                            </div>
                          ))}
                        </div>
                        {(() => {
                          const tgChannel = channels.find((c) => c.channel_type === "telegram");
                          return (
                            <div className="settings-subpanel">
                              <span className="settings-subpanel-title">
                                Đăng ký Telegram Webhook (HTTPS)
                              </span>
                              {tgChannel?.config?.webhook_url && (
                                <small className="settings-subpanel-status">
                                  Webhook đang hoạt động: <code>{tgChannel.config.webhook_url}</code>
                                </small>
                              )}
                              {tgChannel?.channel_id && (
                                <small className="settings-subpanel-hint">
                                  Đường dẫn webhook doanh nghiệp này:{" "}
                                  <code>/api/v1/webhooks/telegram/{tgChannel.channel_id}</code>
                                </small>
                              )}
                              <div className="settings-webhook-row">
                                <input
                                  type="url"
                                  value={telegramPublicUrl}
                                  onChange={(e) => setTelegramPublicUrl(e.target.value)}
                                  placeholder="https://xxxx.trycloudflare.com (bỏ trống nếu đã cấu hình PUBLIC_API_URL)"
                                />
                                <button
                                  type="button"
                                  className="workspace-secondary-button"
                                  disabled={webhookRegistering}
                                  onClick={async () => {
                                    if (webhookRegistering) return;
                                    setWebhookRegistering(true);
                                    try {
                                      const res = await api.post(
                                        "/integrations/channels/telegram/register-webhook",
                                        {
                                          public_base_url: telegramPublicUrl.trim() || undefined,
                                        },
                                      );
                                      const data = res?.data ?? res;
                                      const refreshed = await shopChannelsApi.getChannels();
                                      setChannels(refreshed);
                                      showSaved(
                                        `Đã đăng ký Telegram Webhook thành công: ${data.webhook_url}`,
                                      );
                                    } catch (err) {
                                      const msg =
                                        err?.response?.data?.message ||
                                        err?.message ||
                                        "Không đăng ký được Telegram Webhook.";
                                      showSaved(
                                        Array.isArray(msg) ? msg.join(". ") : msg,
                                        "error",
                                      );
                                    } finally {
                                      setWebhookRegistering(false);
                                    }
                                  }}
                                >
                                  <Send size={14} />{" "}
                                  {webhookRegistering
                                    ? "Đang đăng ký..."
                                    : "Đăng ký Webhook Telegram"}
                                </button>
                              </div>
                            </div>
                          );
                        })()}
                      </>
                    ) : (
                      <>
                        <label className="settings-field">
                          <span>Máy chủ IMAP</span>
                          <input
                            value={channelForm.imap_host}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, imap_host: e.target.value }))
                            }
                            placeholder="imap.gmail.com"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Tài khoản Email (IMAP)</span>
                          <input
                            value={channelForm.imap_user}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, imap_user: e.target.value }))
                            }
                            placeholder="support@shop.vn"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Mật khẩu ứng dụng IMAP</span>
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={channelForm.imap_pass}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, imap_pass: e.target.value }))
                            }
                            placeholder="Để trống nếu giữ nguyên"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Máy chủ SMTP</span>
                          <input
                            value={channelForm.smtp_host}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, smtp_host: e.target.value }))
                            }
                            placeholder="smtp.gmail.com"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Email gửi đi (SMTP)</span>
                          <input
                            value={channelForm.smtp_from}
                            onChange={(e) =>
                              setChannelForm((p) => ({
                                ...p,
                                smtp_from: e.target.value,
                                smtp_user: e.target.value,
                              }))
                            }
                            placeholder="support@shop.vn"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Mật khẩu SMTP</span>
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={channelForm.smtp_pass}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, smtp_pass: e.target.value }))
                            }
                            placeholder="Để trống nếu giữ nguyên"
                          />
                        </label>
                      </>
                    )}
                  </div>
                  <footer className="settings-card-footer">
                    <label className="hd-checkbox-row">
                      <input
                        type="checkbox"
                        checked={channelForm.is_active}
                        onChange={(e) =>
                          setChannelForm((p) => ({ ...p, is_active: e.target.checked }))
                        }
                      />
                      <span>Kích hoạt kênh này</span>
                    </label>
                    <button
                      className="settings-save-button"
                      type="submit"
                      disabled={channelSaving}
                    >
                      <Check size={15} /> {channelSaving ? "Đang lưu…" : "Lưu cấu hình kênh"}
                    </button>
                  </footer>
                </form>
              )}
            </div>
          )}

          {activeTab === "knowledge" && (
            <KnowledgeBaseSettings isAdmin={isAdmin} />
          )}

          {activeTab === "notifications" && (
            <section className="settings-card settings-list-card">
              <div className="settings-option-list">
                {notifications.map((notification) => (
                  <div
                    className="settings-notification-row"
                    key={notification.id}
                  >
                    <span className="settings-notification-icon">
                      <Bell size={17} />
                    </span>
                    <span className="settings-option-copy">
                      <strong>{notification.title}</strong>
                      {notification.detail && <small>{notification.detail}</small>}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={notification.enabled}
                      aria-label={`${notification.enabled ? "Tắt" : "Bật"} ${notification.title}`}
                      className={
                        notification.enabled
                          ? "settings-toggle settings-toggle-on"
                          : "settings-toggle"
                      }
                      onClick={() => toggleNotification(notification.id)}
                    >
                      <span />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {activeTab === "workspace" && (
            <WorkspaceSettings currentUser={currentUser} />
          )}
        </main>
      </div>

    </div>
  );
}

export default SettingsPage;
