import api from "./api.js";

const USER_STORAGE_KEY = "user";

function unwrapResponse(response) {
  return response?.data?.data || response?.data || response;
}

function normalizeUser(user) {
  if (!user || typeof user !== "object" || !user.user_id || !user.tenant_id) {
    throw new Error("Phản hồi tài khoản không hợp lệ.");
  }

  return {
    user_id: user.user_id,
    full_name: user.full_name || "",
    email: user.email || "",
    role: user.role || "",
    tenant_id: user.tenant_id || "",
  };
}

export const authService = {
  async login({ email, password }) {
    const response = await api.post("/auth/login", {
      email: String(email || "").trim(),
      password,
    });
    const session = unwrapResponse(response);
    if (!session?.access_token) {
      throw new Error("Phản hồi đăng nhập không có access token.");
    }

    const user = normalizeUser(session.user);
    localStorage.setItem("token", session.access_token);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
    return { access_token: session.access_token, user };
  },

  saveUser(user) {
    const normalized = normalizeUser(user);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(normalized));
    return normalized;
  },

  getStoredUser() {
    try {
      const user = JSON.parse(localStorage.getItem(USER_STORAGE_KEY) || "null");
      return user?.user_id ? normalizeUser(user) : null;
    } catch {
      return null;
    }
  },

  clearSession() {
    localStorage.removeItem("token");
    localStorage.removeItem(USER_STORAGE_KEY);
  },
};

export default authService;
