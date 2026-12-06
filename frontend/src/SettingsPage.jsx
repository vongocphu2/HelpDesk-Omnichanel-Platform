import { useEffect, useRef, useState } from "react";
import {
  Bell,
  Building2,
  Camera,
  Check,
  ChevronRight,
  Globe2,
  KeyRound,
  Mail,
  MessageCircle,
  Send,
  ShieldCheck,
  UserRound,
  Users,
  X,
} from "lucide-react";
import WorkspaceSettings from "./WorkspaceSettings.jsx";
import { shopChannelsApi } from "./services/shopChannelsApi.js";

const settingsTabs = [
  {
    id: "profile",
    label: "Hồ sơ cá nhân",
    description: "Tài khoản và bảo mật",
    icon: UserRound,
  },
  {
    id: "team",
    label: "Thành viên & Phân quyền",
    description: "Quản lý nhóm hỗ trợ",
    icon: Users,
  },
  {
    id: "channels",
    label: "Kênh hỗ trợ",
    description: "Kết nối các kênh tiếp nhận",
    icon: MessageCircle,
  },
  {
    id: "notifications",
    label: "Thông báo",
    description: "Tùy chỉnh cách nhận tin",
    icon: Bell,
  },
  {
    id: "workspace",
    label: "Tổ chức / Workspace",
    description: "Thông tin không gian làm việc",
    icon: Building2,
  },
];

const initialMembers = [
  {
    id: "np",
    name: "Võ Ngọc Phú",
    email: "vongocphu136@gmail.com",
    initials: "NP",
    role: "Quản trị viên",
    status: "Đang hoạt động",
    color: "mint",
  },
  {
    id: "hp",
    name: "Võ Hồng Phúc",
    email: "hongphuc@helpdesk.com",
    initials: "HP",
    role: "Nhân viên CSKH",
    status: "Đang hoạt động",
    color: "lilac",
  },
  {
    id: "tl",
    name: "Võ Thị Thu Lộc",
    email: "votthuloc@dtu.edu.vn",
    initials: "TL",
    role: "Quản lý CSKH",
    status: "Đang hoạt động",
    color: "peach",
  },
  {
    id: "td",
    name: "Trương Đình Thảo Đoan",
    email: "thaodoan29082005@gmail.com",
    initials: "TĐ",
    role: "Nhân viên CSKH",
    status: "Đang hoạt động",
    color: "blue",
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
    detail: "Hiển thị thông báo trong HelpDesk.",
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

function SettingsPage({ defaultTab = "profile", focusPassword = false, currentUser }) {
  const roleKey = String(currentUser?.role || "admin").toLowerCase();
  const isPlatformAdmin = roleKey === "platform_admin";
  const isAgent = roleKey === "agent" || roleKey === "nhân viên cskh";
  const isManager = roleKey === "manager" || roleKey === "quản lý cskh";
  const [activeTab, setActiveTab] = useState(defaultTab);
  const currentPasswordRef = useRef(null);
  const [profile, setProfile] = useState({
    name: currentUser?.full_name || currentUser?.name || "Võ Ngọc Phú",
    email: currentUser?.email || "vongocphu136@gmail.com",
    role: currentUser?.roleLabel || mapRoleLabel(currentUser?.role),
  });
  const [avatar, setAvatar] = useState("");
  const [passwords, setPasswords] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [channels, setChannels] = useState([]);
  const [channelStatus, setChannelStatus] = useState("idle");
  const [channelError, setChannelError] = useState("");
  const [channelSaving, setChannelSaving] = useState(false);
  const [channelForm, setChannelForm] = useState({
    channel_type: "telegram",
    channel_name: "",
    is_active: true,
    bot_username: "",
    telegram_bot_token: "",
    telegram_webhook_secret: "",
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
        name: currentUser.full_name || currentUser.name || "Võ Ngọc Phú",
        email: currentUser.email || "vongocphu136@gmail.com",
        role: currentUser.roleLabel || mapRoleLabel(currentUser.role),
      });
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
      })
      .catch((error) => {
        if (!active) return;
        setChannels([]);
        setChannelStatus("unavailable");
        setChannelError(
          error?.response?.status === 404
            ? "API cấu hình kênh chưa được mở trên Backend cho Shop đang đăng nhập."
            : error?.response?.data?.message ||
                error?.message ||
                "Không tải được cấu hình kênh của Shop hiện tại.",
        );
      });
    return () => {
      active = false;
    };
  }, [roleKey, currentUser?.tenant_id]);

  const showSaved = (message, type = "success") => {
    setSavedMessage(message);
    setFeedbackType(type);
    window.setTimeout(() => setSavedMessage(""), 3200);
  };

  const saveProfile = (event) => {
    event.preventDefault();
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
    setPasswords({ current: "", next: "", confirm: "" });
    showSaved("Thông tin hồ sơ đã được lưu.");
  };

  const updateAvatar = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setAvatar(String(reader.result));
    reader.readAsDataURL(file);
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
      ? settingsTabs.filter((tab) => !["team", "channels", "workspace"].includes(tab.id))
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
          <Building2 size={14} /> HelpDesk
        </span>
      </header>

      <div className="settings-layout">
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

        <main
          className="settings-content"
          role="tabpanel"
          aria-label={activeTabDetails?.label}
        >
          <header className="settings-section-heading">
            <div>
              <h2>{activeTabDetails?.label}</h2>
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
                    <h3>Thông tin cá nhân</h3>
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
                      <span>Email</span>
                      <input
                        required
                        type="email"
                        value={profile.email}
                        onChange={(event) =>
                          setProfile({ ...profile, email: event.target.value })
                        }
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
                  <h3>Thành viên workspace</h3>
                  {isManager && (
                    <p style={{ fontSize: "12px", color: "#6b7280", marginTop: "4px" }}>
                      Danh sách thành viên chỉ đọc; thay đổi cần API quản trị tenant.
                    </p>
                  )}
                </div>
              </div>
              <div className="settings-team-table-wrap">
                <table className="settings-team-table">
                  <thead>
                    <tr>
                      <th>THÀNH VIÊN</th>
                      <th>VAI TRÒ</th>
                      <th>TRẠNG THÁI</th>
                      <th>
                        <span className="settings-actions-heading">
                          THAO TÁC
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {initialMembers.map((member) => (
                      <tr key={member.id}>
                        <td>
                          <div className="settings-member-cell">
                            <span className={`avatar avatar-${member.color}`}>
                              {member.initials}
                            </span>
                            <span>
                              <strong>{member.name}</strong>
                              <small>{member.email}</small>
                            </span>
                          </div>
                        </td>
                        <td>
                          <span>{member.role}</span>
                        </td>
                        <td>
                          <span
                            className={
                              member.status === "Đang hoạt động"
                                ? "settings-member-status settings-member-online"
                                : "settings-member-status settings-member-offline"
                            }
                          >
                            <i />
                            {member.status}
                          </span>
                        </td>
                        <td>
                          <span style={{ fontSize: "11px", color: "#9ca3af" }}>
                            Chỉ xem
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === "channels" && (
            <div className="settings-section-stack">
              <section className="settings-card settings-list-card">
                <div className="settings-card-heading">
                  <div>
                    <h3>Kênh tiếp nhận</h3>
                    <p>
                      Cấu hình áp dụng cho Shop hiện tại theo tenant trong phiên đăng nhập.
                    </p>
                  </div>
                </div>
                {channelStatus === "loading" && (
                  <p className="settings-channel-status" role="status">
                    Đang tải cấu hình kênh của Shop hiện tại…
                  </p>
                )}
                {channelStatus === "unavailable" && (
                  <p className="settings-channel-status" role="status">
                    {channelError}
                  </p>
                )}
                {channelStatus === "ready" && channels.length === 0 && (
                  <p className="settings-channel-status" role="status">
                    Shop hiện tại chưa cấu hình kênh tiếp nhận.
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
                          <span className="settings-connection-status">
                            <i />
                            {channel.is_active ? "Đang bật" : "Đang tắt"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {!isAgent && (
                <form
                  className="settings-card"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (channelSaving) return;
                    setChannelSaving(true);
                    try {
                      const isTg = channelForm.channel_type === "telegram";
                      const config = isTg
                        ? {
                            bot_username: channelForm.bot_username.trim() || undefined,
                            telegram_bot_token: channelForm.telegram_bot_token.trim(),
                            telegram_webhook_secret: channelForm.telegram_webhook_secret.trim(),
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
                          (isTg ? "Telegram Bot" : "Email Support"),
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
                      showSaved("Đã lưu cấu hình kênh cho Shop hiện tại.");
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
                      <h3>Cập nhật cấu hình Telegram / Email theo Shop</h3>
                      <p>Để trống mật khẩu/token nếu muốn giữ nguyên bí mật đã lưu trên máy chủ.</p>
                    </div>
                  </div>
                  <div className="settings-profile-fields">
                    <label className="settings-field">
                      <span>Loại kênh</span>
                      <select
                        value={channelForm.channel_type}
                        onChange={(e) =>
                          setChannelForm((p) => ({ ...p, channel_type: e.target.value }))
                        }
                      >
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
                          channelForm.channel_type === "telegram"
                            ? "Telegram Shop"
                            : "Email Support Shop"
                        }
                      />
                    </label>
                    {channelForm.channel_type === "telegram" ? (
                      <>
                        <label className="settings-field">
                          <span>Bot Username</span>
                          <input
                            value={channelForm.bot_username}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, bot_username: e.target.value }))
                            }
                            placeholder="@shop_support_bot"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Telegram Bot Token</span>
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
                          <span>Webhook Secret</span>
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
                            placeholder="Secret bảo vệ webhook"
                          />
                        </label>
                      </>
                    ) : (
                      <>
                        <label className="settings-field">
                          <span>IMAP Host</span>
                          <input
                            value={channelForm.imap_host}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, imap_host: e.target.value }))
                            }
                            placeholder="imap.gmail.com"
                          />
                        </label>
                        <label className="settings-field">
                          <span>Email / IMAP User</span>
                          <input
                            value={channelForm.imap_user}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, imap_user: e.target.value }))
                            }
                            placeholder="support@shop.vn"
                          />
                        </label>
                        <label className="settings-field">
                          <span>IMAP App Password</span>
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
                          <span>SMTP Host</span>
                          <input
                            value={channelForm.smtp_host}
                            onChange={(e) =>
                              setChannelForm((p) => ({ ...p, smtp_host: e.target.value }))
                            }
                            placeholder="smtp.gmail.com"
                          />
                        </label>
                        <label className="settings-field">
                          <span>SMTP User / From</span>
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
                          <span>SMTP Password</span>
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
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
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

          {activeTab === "notifications" && (
            <section className="settings-card settings-list-card">
              <div className="settings-card-heading">
                <div>
                  <h3>Tùy chọn thông báo</h3>
                </div>
              </div>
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
