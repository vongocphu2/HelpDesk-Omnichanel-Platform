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
  if (key === "admin" || key === "quản trị viên") return "Quản trị viên";
  if (key === "manager" || key === "quản lý" || key === "quản lý cskh") return "Quản lý CSKH";
  return "Nhân viên CSKH";
}

function SettingsPage({ defaultTab = "profile", focusPassword = false, currentUser }) {
  const roleKey = String(currentUser?.role || "admin").toLowerCase();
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
  const [notifications, setNotifications] = useState(initialNotifications);
  const [workspace, setWorkspace] = useState({
    name: "HelpDesk",
    company: "HelpDesk Support",
    timezone: "Asia/Ho_Chi_Minh",
    language: "vi",
  });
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
    if (isAgent && ["team", "channels", "workspace"].includes(defaultTab)) {
      setActiveTab("profile");
    } else if (isManager && ["channels", "workspace"].includes(defaultTab)) {
      setActiveTab("profile");
    } else {
      setActiveTab(defaultTab);
    }
  }, [defaultTab, isAgent, isManager]);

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

  const visibleSettingsTabs = isAgent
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
            <form
              className="settings-card settings-workspace-card"
              onSubmit={(event) => {
                event.preventDefault();
                showSaved("Thông tin workspace đã được lưu.");
              }}
            >
              <div className="settings-card-heading">
                <div>
                  <h3>Thông tin workspace</h3>
                </div>
              </div>
              <div className="settings-workspace-fields">
                <label className="settings-field">
                  <span>Tên workspace</span>
                  <input
                    required
                    value={workspace.name}
                    onChange={(event) =>
                      setWorkspace({ ...workspace, name: event.target.value })
                    }
                  />
                </label>
                <label className="settings-field">
                  <span>Tổ chức</span>
                  <input
                    required
                    value={workspace.company}
                    onChange={(event) =>
                      setWorkspace({
                        ...workspace,
                        company: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="settings-field">
                  <span>Múi giờ</span>
                  <select
                    value={workspace.timezone}
                    onChange={(event) =>
                      setWorkspace({
                        ...workspace,
                        timezone: event.target.value,
                      })
                    }
                  >
                    <option value="Asia/Ho_Chi_Minh">
                      (GMT+07:00) Hồ Chí Minh
                    </option>
                    <option value="Asia/Singapore">
                      (GMT+08:00) Singapore
                    </option>
                    <option value="UTC">(GMT+00:00) UTC</option>
                  </select>
                </label>
                <label className="settings-field">
                  <span>Ngôn ngữ</span>
                  <select
                    value={workspace.language}
                    onChange={(event) =>
                      setWorkspace({
                        ...workspace,
                        language: event.target.value,
                      })
                    }
                  >
                    <option value="vi">Tiếng Việt</option>
                    <option value="en">English</option>
                  </select>
                </label>
              </div>
              <div className="settings-workspace-url">
                <Globe2 size={16} />
                <span>
                  <small>Địa chỉ workspace</small>
                  <strong>
                    helpdesk.com/
                    {workspace.name.toLowerCase().replace(/\s+/g, "-")}
                  </strong>
                </span>
              </div>
              <footer className="settings-card-footer">
                <span>
                  Tên workspace hiển thị trong menu và email thông báo.
                </span>
                <button className="settings-save-button" type="submit">
                  <Check size={15} /> Lưu thay đổi
                </button>
              </footer>
            </form>
          )}
        </main>
      </div>

    </div>
  );
}

export default SettingsPage;
