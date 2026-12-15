import { io } from "socket.io-client";

const API_PATH = "/api/v1";
const WIDGET_STYLE = `
  :host { all: initial; font-family: Arial, sans-serif; color: #17251d; --hd-accent: #087c53; }
  * { box-sizing: border-box; }
  .launcher { position: fixed; right: 24px; bottom: 24px; z-index: 2147483000; border: 0; border-radius: 999px; padding: 14px 18px; background: var(--hd-accent); color: white; font: 600 14px Arial, sans-serif; cursor: pointer; box-shadow: 0 8px 24px #0003; }
  .panel { position: fixed; right: 24px; bottom: 82px; z-index: 2147483000; display: flex; width: min(370px, calc(100vw - 32px)); height: min(540px, calc(100vh - 120px)); flex-direction: column; overflow: hidden; border: 1px solid #dfe8e1; border-radius: 14px; background: #fff; box-shadow: 0 16px 48px #0003; }
  .panel[hidden], [hidden] { display: none !important; }
  header { padding: 14px 16px; background: var(--hd-accent); color: white; }
  header strong { display: block; font-size: 15px; }
  header small { display: block; margin-top: 4px; opacity: .88; font-size: 12px; }
  .status { min-height: 32px; padding: 8px 14px; background: #f1f7f3; color: #43564a; font-size: 12px; }
  .messages { display: flex; flex: 1; flex-direction: column; gap: 9px; overflow: auto; padding: 14px; }
  .message { max-width: 86%; align-self: flex-end; padding: 9px 11px; border-radius: 11px 11px 3px 11px; background: var(--hd-accent); color: #fff; font-size: 13px; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; }
  .message.agent { align-self: flex-start; border-radius: 11px 11px 11px 3px; background: #eff4f0; color: #17251d; }
  .message.ai { align-self: flex-start; border-radius: 11px 11px 11px 3px; background: #eef4ff; color: #172554; border: 1px solid #dbeafe; }
  .msg-img { display: block; margin-top: 7px; max-width: 100%; max-height: 200px; border-radius: 8px; object-fit: cover; cursor: zoom-in; border: 1px solid rgba(15, 23, 42, .12); background: #fff; }
  .msg-file-pill { display: inline-flex; align-items: center; gap: 5px; margin-top: 6px; padding: 4px 8px; border-radius: 6px; background: rgba(255, 255, 255, .18); font-size: 11.5px; }
  .message.agent .msg-file-pill, .message.ai .msg-file-pill { background: rgba(15, 23, 42, .06); color: #334155; }
  .lightbox { position: fixed; inset: 0; z-index: 2147483600; background: rgba(15, 23, 42, .82); display: flex; align-items: center; justify-content: center; padding: 20px; cursor: zoom-out; }
  .lightbox img { max-width: min(92vw, 960px); max-height: 88vh; border-radius: 10px; box-shadow: 0 20px 60px rgba(0, 0, 0, .5); background: #fff; }
  .lightbox-close { position: fixed; top: 18px; right: 20px; border: 0; border-radius: 999px; width: 36px; height: 36px; background: rgba(255, 255, 255, .92); color: #0f172a; font-size: 18px; font-weight: 700; cursor: pointer; }
  .typing-bubble { align-self: flex-start; display: inline-flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 11px 11px 11px 3px; background: #f1f5f9; color: #475569; font-size: 12px; font-style: italic; }
  .typing-dots { display: inline-flex; gap: 3px; align-items: center; }
  .typing-dots i { width: 5px; height: 5px; border-radius: 999px; background: var(--hd-accent); opacity: .35; animation: hdTypingDot 1.2s infinite ease-in-out; }
  .typing-dots i:nth-child(2) { animation-delay: .2s; }
  .typing-dots i:nth-child(3) { animation-delay: .4s; }
  @keyframes hdTypingDot { 0%, 80%, 100% { transform: scale(.75); opacity: .3; } 40% { transform: scale(1.15); opacity: 1; } }
  .sender-tag { display: block; font-size: 10px; font-weight: 700; opacity: .78; margin-bottom: 4px; text-transform: uppercase; letter-spacing: .03em; }
  .close-bar { padding: 8px 12px; background: #fffbeb; border-top: 1px solid #fde68a; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .close-bar span { font-size: 12px; color: #92400e; }
  .close-btn { border: 0; border-radius: 8px; padding: 7px 11px; background: #d97706; color: #fff; font: 600 12px Arial, sans-serif; cursor: pointer; white-space: nowrap; }
  .close-btn:disabled { opacity: .6; cursor: wait; }
  .rating-box { padding: 14px; border-top: 1px solid #e8eee9; background: #f8fafc; display: grid; gap: 10px; }
  .rating-box strong { font-size: 13px; color: #0f172a; }
  .stars { display: flex; gap: 6px; }
  .star-btn { border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; color: #94a3b8; font-size: 20px; width: 42px; height: 38px; cursor: pointer; line-height: 1; }
  .star-btn.active { color: #f59e0b; border-color: #f59e0b; background: #fffbeb; }
  .rating-done { padding: 14px; border-top: 1px solid #e8eee9; background: #ecfdf5; color: #065f46; display: grid; gap: 8px; font-size: 13px; }
  .new-chat-btn { border: 1px solid #087c53; border-radius: 8px; padding: 9px 12px; background: #fff; color: #087c53; font: 600 13px Arial, sans-serif; cursor: pointer; }
  form { display: grid; gap: 9px; padding: 12px; border-top: 1px solid #e8eee9; }
  .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  input, textarea { width: 100%; min-width: 0; padding: 10px; border: 1px solid #d9e3dc; border-radius: 8px; color: #17251d; font: 13px Arial, sans-serif; }
  textarea { min-height: 68px; resize: vertical; }
  .attach-preview { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid #d9e3dc; border-radius: 8px; background: #f8faf9; }
  .attach-preview img { width: 42px; height: 42px; border-radius: 6px; object-fit: cover; border: 1px solid #cbd5e1; flex-shrink: 0; }
  .attach-preview-name { flex: 1; min-width: 0; font-size: 11.5px; color: #334155; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .attach-remove-btn { border: 0; border-radius: 6px; width: 24px; height: 24px; background: #fee2e2; color: #b91c1c; font-weight: 700; cursor: pointer; flex-shrink: 0; padding: 0; }
  .composer-bar { display: flex; align-items: center; gap: 8px; }
  .attach-btn { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 5px; padding: 9px 11px; border: 1px solid #d9e3dc; border-radius: 8px; background: #f8faf9; color: #17251d; font: 600 12.5px Arial, sans-serif; cursor: pointer; white-space: nowrap; }
  .attach-btn:hover:not(:disabled) { background: #eef5f0; border-color: var(--hd-accent); color: var(--hd-accent); }
  .attach-btn:disabled { opacity: .5; cursor: wait; }
  .submit-btn, .rate-submit-btn { flex: 1; padding: 10px; border: 0; border-radius: 8px; background: var(--hd-accent); color: white; font-weight: 600; cursor: pointer; font-size: 13px; }
  .submit-btn:disabled, .rate-submit-btn:disabled { opacity: .55; cursor: wait; }
`;

const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const MAX_UPLOAD_INPUT_BYTES = 12 * 1024 * 1024;
const MAX_INLINE_IMAGE_BYTES = 1_500_000;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Không đọc được tệp ảnh."));
    reader.readAsDataURL(file);
  });
}

async function prepareImageAttachment(file) {
  if (!file) throw new Error("Chưa chọn ảnh.");
  const mime = (file.type || "").toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(mime)) {
    throw new Error("Chỉ hỗ trợ ảnh định dạng PNG, JPG, WEBP hoặc GIF.");
  }
  if (file.size > MAX_UPLOAD_INPUT_BYTES) {
    throw new Error("Ảnh quá lớn (tối đa 12 MB). Vui lòng chọn ảnh nhẹ hơn.");
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  // Giữ nguyên GIF hoặc ảnh nhỏ dưới 1.2MB
  if (mime === "image/gif" || file.size <= 1_200_000) {
    if (file.size > 4_500_000) {
      throw new Error("Ảnh GIF vượt quá 4.5 MB, vui lòng chọn ảnh nhẹ hơn.");
    }
    return rawDataUrl;
  }

  // Nén & resize nhẹ bằng Canvas (max 1280px) để gửi siêu nhanh qua Web & Telegram
  return new Promise((resolve) => {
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
        if (compressed.length > MAX_INLINE_IMAGE_BYTES * 1.4 && outMime === "image/png") {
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

function isRenderableImageUrl(url) {
  if (typeof url !== "string" || !url.trim()) return false;
  return (
    url.startsWith("data:image/") ||
    /\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(url) ||
    (url.startsWith("http") && !url.toLowerCase().endsWith(".pdf"))
  );
}

function getApiBase(apiUrl) {
  const rawUrl = apiUrl || import.meta.env.VITE_API_URL || "http://localhost:3000";
  const origin = new URL(rawUrl, window.location.origin).origin;
  return `${origin}${API_PATH}`;
}

function unwrapPayload(payload) {
  return payload?.data?.data || payload?.data || payload;
}

function ticketMatches(payload, ticket) {
  return (
    payload?.ticket_id === ticket.ticket_id ||
    payload?.ticket_code === ticket.ticket_code
  );
}

function normalizeEmail(raw) {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

function getStorageKey(siteKey, email) {
  const scope = normalizeEmail(email) || "guest";
  return `helpdesk_widget_session:${String(siteKey).trim()}:${scope}`;
}

function readSavedSession(siteKey, email) {
  try {
    const raw = window.localStorage.getItem(getStorageKey(siteKey, email));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.ticket_id && parsed?.ticket_code && parsed?.visitor_token) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeSavedSession(siteKey, email, session) {
  try {
    const key = getStorageKey(siteKey, email);
    if (!session) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

export function mountHelpDeskWidget({ siteKey, apiUrl, container, customer } = {}) {
  if (!siteKey || !String(siteKey).trim()) {
    throw new Error("Vui lòng cung cấp site_key để khởi tạo Widget.");
  }

  const cleanSiteKey = String(siteKey).trim();
  const host = container || document.createElement("div");
  const ownsContainer = !container;
  if (!container) document.body.appendChild(host);
  if (!host.shadowRoot) host.attachShadow({ mode: "open" });
  const root = host.shadowRoot;

  let welcomeText =
    "Xin chào! Đội ngũ CSKH luôn sẵn sàng hỗ trợ bạn. Hãy điền thông tin bên dưới (kèm mã đơn hàng nếu có) để bắt đầu trò chuyện nhé.";

  root.innerHTML = `
    <style>${WIDGET_STYLE}</style>
    <section class="panel" hidden aria-label="Trò chuyện với bộ phận hỗ trợ">
      <header><strong class="brand-title">Trợ giúp khách hàng</strong><small>Chúng tôi sẽ phản hồi sớm nhất có thể.</small></header>
      <div class="status" role="status">Đang kết nối bộ phận hỗ trợ…</div>
      <div class="messages"></div>
      <div class="close-bar" hidden>
        <span>Đã được hỗ trợ xong?</span>
        <button type="button" class="close-btn">Kết thúc cuộc trò chuyện</button>
      </div>
      <div class="rating-box" hidden>
        <strong>Đánh giá chất lượng hỗ trợ (1 – 5 sao):</strong>
        <div class="stars" role="radiogroup" aria-label="Chọn số sao">
          <button type="button" class="star-btn" data-star="1" aria-label="1 sao">★</button>
          <button type="button" class="star-btn" data-star="2" aria-label="2 sao">★</button>
          <button type="button" class="star-btn" data-star="3" aria-label="3 sao">★</button>
          <button type="button" class="star-btn" data-star="4" aria-label="4 sao">★</button>
          <button type="button" class="star-btn" data-star="5" aria-label="5 sao">★</button>
        </div>
        <textarea class="rate-feedback" rows="2" placeholder="Góp ý thêm cho nhân viên CSKH (không bắt buộc)…"></textarea>
        <button type="button" class="rate-submit-btn" disabled>Gửi đánh giá</button>
      </div>
      <div class="rating-done" hidden>
        <strong class="rating-done-text">Cảm ơn bạn đã đánh giá!</strong>
        <button type="button" class="new-chat-btn">Bắt đầu cuộc trò chuyện mới</button>
      </div>
      <form>
        <div class="fields">
          <input name="customer_name" placeholder="Tên của bạn" autocomplete="name" required />
          <input name="customer_email" type="email" placeholder="Email" autocomplete="email" required />
        </div>
        <input name="subject" placeholder="Tiêu đề yêu cầu" required />
        <input name="order_code" placeholder="Mã đơn hàng (không bắt buộc, vd: NH-...)" autocomplete="off" />
        <textarea name="description" placeholder="Bạn cần chúng tôi hỗ trợ điều gì?" required></textarea>
        <div class="attach-preview" hidden>
          <img class="attach-preview-img" alt="Ảnh sắp gửi" />
          <span class="attach-preview-name"></span>
          <button type="button" class="attach-remove-btn" aria-label="Xóa ảnh đính kèm">×</button>
        </div>
        <div class="composer-bar">
          <input type="file" class="attach-input" accept="image/png,image/jpeg,image/webp,image/gif" hidden />
          <button type="button" class="attach-btn" title="Đính kèm hình ảnh (hoặc Ctrl+V để dán ảnh)">🖼️ Ảnh</button>
          <button type="submit" class="submit-btn" disabled>Gửi yêu cầu</button>
        </div>
      </form>
    </section>
    <div class="lightbox" hidden role="dialog" aria-label="Xem ảnh phóng to">
      <button type="button" class="lightbox-close" aria-label="Đóng xem ảnh">×</button>
      <img class="lightbox-img" alt="Ảnh đính kèm phóng to" />
    </div>
    <button class="launcher" type="button" aria-expanded="false">Chat với chúng tôi</button>
  `;

  const panel = root.querySelector(".panel");
  const launcher = root.querySelector(".launcher");
  const brandTitle = root.querySelector(".brand-title");
  const status = root.querySelector(".status");
  const messages = root.querySelector(".messages");
  const closeBar = root.querySelector(".close-bar");
  const closeBtn = root.querySelector(".close-btn");
  const ratingBox = root.querySelector(".rating-box");
  const starButtons = Array.from(root.querySelectorAll(".star-btn"));
  const rateFeedbackInput = root.querySelector(".rate-feedback");
  const rateSubmitBtn = root.querySelector(".rate-submit-btn");
  const ratingDoneBox = root.querySelector(".rating-done");
  const ratingDoneText = root.querySelector(".rating-done-text");
  const newChatBtn = root.querySelector(".new-chat-btn");
  const form = root.querySelector("form");
  const fieldsRow = root.querySelector(".fields");
  const nameInput = root.querySelector('input[name="customer_name"]');
  const emailInput = root.querySelector('input[name="customer_email"]');
  const subjectInput = root.querySelector('input[name="subject"]');
  const orderCodeInput = root.querySelector('input[name="order_code"]');
  const descriptionInput = root.querySelector('textarea[name="description"]');
  const attachInput = root.querySelector(".attach-input");
  const attachBtn = root.querySelector(".attach-btn");
  const attachPreview = root.querySelector(".attach-preview");
  const attachPreviewImg = root.querySelector(".attach-preview-img");
  const attachPreviewName = root.querySelector(".attach-preview-name");
  const attachRemoveBtn = root.querySelector(".attach-remove-btn");
  const submitButton = root.querySelector(".submit-btn");
  const lightbox = root.querySelector(".lightbox");
  const lightboxImg = root.querySelector(".lightbox-img");
  const lightboxClose = root.querySelector(".lightbox-close");

  const abortController = new AbortController();
  const apiBase = getApiBase(apiUrl);
  const seenMessageIds = new Set();

  let socket = null;
  let ticket = null;
  let selectedRating = 0;
  let pendingAttachment = null;
  let pendingAttachmentName = "";
  let configReady = false;
  let destroyed = false;
  let activeCustomer = {
    name: customer?.name || window.HelpDeskCustomer?.name || "",
    email: normalizeEmail(customer?.email || window.HelpDeskCustomer?.email || ""),
  };

  const setStatus = (message) => {
    status.textContent = message;
  };

  const clearPendingAttachment = () => {
    pendingAttachment = null;
    pendingAttachmentName = "";
    if (attachInput) attachInput.value = "";
    if (attachPreview) attachPreview.hidden = true;
    if (attachPreviewImg) attachPreviewImg.removeAttribute("src");
    if (attachPreviewName) attachPreviewName.textContent = "";
  };

  const openLightbox = (src) => {
    if (!lightbox || !lightboxImg || !src) return;
    lightboxImg.src = src;
    lightbox.hidden = false;
  };

  const closeLightbox = () => {
    if (!lightbox || !lightboxImg) return;
    lightbox.hidden = true;
    lightboxImg.removeAttribute("src");
  };

  const handleSelectedImageFile = async (file) => {
    if (!file) return;
    try {
      setStatus("Đang chuẩn bị hình ảnh…");
      const dataUri = await prepareImageAttachment(file);
      if (destroyed) return;
      pendingAttachment = dataUri;
      pendingAttachmentName = file.name || "hinh-anh.png";
      attachPreviewImg.src = dataUri;
      attachPreviewName.textContent = pendingAttachmentName;
      attachPreview.hidden = false;
      setStatus(`Đã chọn ảnh: ${pendingAttachmentName}. Bấm gửi để đính kèm.`);
    } catch (err) {
      if (!destroyed) {
        clearPendingAttachment();
        setStatus(err?.message || "Không thể đính kèm ảnh này.");
      }
    }
  };

  const clearMessages = () => {
    seenMessageIds.clear();
    messages.innerHTML = "";
    const welcomeEl = document.createElement("div");
    welcomeEl.className = "message agent welcome-msg";
    welcomeEl.textContent = welcomeText;
    messages.appendChild(welcomeEl);
  };

  const appendMessage = (
    content,
    senderType = "customer",
    messageId = null,
    attachmentUrl = null,
  ) => {
    if (messageId) {
      if (seenMessageIds.has(messageId)) return;
      seenMessageIds.add(messageId);
    }
    const message = document.createElement("div");
    const cls =
      senderType === "ai"
        ? "message ai"
        : senderType === "agent"
          ? "message agent"
          : "message";
    message.className = cls;

    if (senderType === "ai" || senderType === "agent") {
      const tag = document.createElement("span");
      tag.className = "sender-tag";
      tag.textContent = senderType === "ai" ? "Trợ lý AI" : "Nhân viên CSKH";
      message.appendChild(tag);
    }

    const textStr = String(content || "").trim();
    if (textStr) {
      const body = document.createElement("span");
      body.textContent = textStr;
      message.appendChild(body);
    }

    if (attachmentUrl) {
      if (isRenderableImageUrl(attachmentUrl)) {
        const img = document.createElement("img");
        img.className = "msg-img";
        img.src = attachmentUrl;
        img.alt = "Ảnh đính kèm";
        img.title = "Bấm để xem ảnh lớn";
        img.addEventListener("click", () => openLightbox(attachmentUrl));
        message.appendChild(img);
      } else {
        const pill = document.createElement("div");
        pill.className = "msg-file-pill";
        pill.textContent = "📎 Tệp đính kèm";
        message.appendChild(pill);
      }
    }

    messages.appendChild(message);
    messages.scrollTop = messages.scrollHeight;
  };

  const matchesTicket = (payload) => ticket && ticketMatches(payload, ticket);

  const disconnectSocket = () => {
    socket?.removeAllListeners();
    socket?.disconnect();
    socket = null;
  };

  const setFormModeCreate = () => {
    form.hidden = false;
    closeBar.hidden = true;
    ratingBox.hidden = true;
    ratingDoneBox.hidden = true;
    if (fieldsRow) fieldsRow.hidden = false;
    if (subjectInput) subjectInput.hidden = false;
    if (orderCodeInput) orderCodeInput.hidden = false;
    form.querySelectorAll('input:not([type="file"])').forEach((input) => {
      input.disabled = false;
      if (input.name !== "order_code") input.required = true;
    });
    if (activeCustomer.name) nameInput.value = activeCustomer.name;
    if (activeCustomer.email) emailInput.value = activeCustomer.email;
    descriptionInput.placeholder = "Bạn cần chúng tôi hỗ trợ điều gì? (có thể đính kèm hoặc Ctrl+V ảnh)";
    descriptionInput.required = true;
    descriptionInput.style.minHeight = "68px";
    descriptionInput.disabled = false;
    if (attachBtn) attachBtn.disabled = false;
    submitButton.textContent = "Gửi yêu cầu";
    submitButton.disabled = !configReady;
  };

  const setFormModeChat = (suggestClose = false) => {
    form.hidden = false;
    ratingBox.hidden = true;
    ratingDoneBox.hidden = true;
    closeBar.hidden = !suggestClose;
    if (fieldsRow) fieldsRow.hidden = true;
    if (subjectInput) subjectInput.hidden = true;
    if (orderCodeInput) orderCodeInput.hidden = true;
    form.querySelectorAll('input:not([type="file"])').forEach((input) => {
      input.required = false;
      input.disabled = true;
    });
    descriptionInput.placeholder = "Nhập tin nhắn hoặc dán ảnh (Ctrl+V · Enter để gửi)…";
    descriptionInput.required = false;
    descriptionInput.style.minHeight = "44px";
    descriptionInput.disabled = false;
    if (attachBtn) attachBtn.disabled = false;
    submitButton.textContent = "Gửi tin nhắn";
    submitButton.disabled = false;
  };

  const setModeRating = () => {
    form.hidden = true;
    closeBar.hidden = true;
    ratingDoneBox.hidden = true;
    ratingBox.hidden = false;
    selectedRating = 0;
    starButtons.forEach((btn) => btn.classList.remove("active"));
    rateFeedbackInput.value = "";
    rateSubmitBtn.disabled = true;
  };

  const setModeRated = (stars) => {
    form.hidden = true;
    closeBar.hidden = true;
    ratingBox.hidden = true;
    ratingDoneBox.hidden = false;
    ratingDoneText.textContent = `Cảm ơn bạn đã đánh giá ${"★".repeat(stars)} (${stars}/5 sao) cho nhân viên CSKH!`;
  };

  let typingEl = null;
  let typingHideTimer = null;
  let lastCustomerTypingEmit = 0;

  const hideTyping = () => {
    if (typingHideTimer) {
      clearTimeout(typingHideTimer);
      typingHideTimer = null;
    }
    if (typingEl) {
      typingEl.remove();
      typingEl = null;
    }
  };

  const showTyping = (label = "Đang nhập") => {
    if (!typingEl) {
      typingEl = document.createElement("div");
      typingEl.className = "typing-bubble";
      typingEl.setAttribute("role", "status");
      typingEl.innerHTML = `<span class="typing-label"></span><span class="typing-dots"><i></i><i></i><i></i></span>`;
      messages.appendChild(typingEl);
    } else if (typingEl.parentNode === messages) {
      messages.appendChild(typingEl);
    }
    const labelEl = typingEl.querySelector(".typing-label");
    if (labelEl) labelEl.textContent = label;
    messages.scrollTop = messages.scrollHeight;
    if (typingHideTimer) clearTimeout(typingHideTimer);
    typingHideTimer = setTimeout(hideTyping, 12000);
  };

  const connectTicketSocket = () => {
    disconnectSocket();
    if (!ticket) return;
    const wsOrigin = new URL(apiBase).origin;
    socket = io(`${wsOrigin}/ws`, {
      auth: {
        siteKey: cleanSiteKey,
        visitorToken: ticket.visitor_token,
      },
      transports: ["websocket", "polling"],
      reconnection: true,
    });
    socket.on("typing", (payload) => {
      if (!matchesTicket(payload)) return;
      if (payload.is_typing) {
        const who =
          payload.sender_type === "ai"
            ? "Trợ lý AI đang nhập"
            : `${payload.sender_name || "Nhân viên CSKH"} đang nhập`;
        showTyping(who);
      } else {
        hideTyping();
      }
    });
    socket.on("message:new", (message) => {
      if (!matchesTicket(message)) return;
      if (["agent", "ai"].includes(message.sender_type)) {
        hideTyping();
        appendMessage(
          message.content,
          message.sender_type,
          message.message_id,
          message.attachments || null,
        );
        if (message.sender_type === "agent") {
          setStatus(`Yêu cầu ${ticket.ticket_code} · Nhân viên CSKH đang hỗ trợ bạn`);
        } else if (message.sender_type === "ai") {
          setStatus(`Yêu cầu ${ticket.ticket_code} · Trợ lý AI vừa phản hồi`);
        }
      } else if (
        message.sender_type === "customer" &&
        message.source_channel &&
        message.source_channel !== "web"
      ) {
        // Đồng bộ realtime tin nhắn / ảnh khách gửi từ Telegram hoặc Email vào khung Web
        appendMessage(
          message.content,
          "customer",
          message.message_id,
          message.attachments || null,
        );
      }
    });
    socket.on("ticket:updated", (updated) => {
      if (!matchesTicket(updated) || !updated.status) return;
      if (["resolved", "closed"].includes(updated.status)) {
        hideTyping();
        if (updated.csat_rating) {
          setModeRated(Number(updated.csat_rating));
          setStatus(`Yêu cầu ${ticket.ticket_code} · Đã kết thúc & đánh giá`);
        } else {
          setModeRating();
          setStatus(`Yêu cầu ${ticket.ticket_code} · Đã kết thúc — mời bạn đánh giá`);
        }
        return;
      }
      setStatus(`Yêu cầu ${ticket.ticket_code} · ${updated.status}`);
    });
    socket.on("connect_error", () => {
      if (ticket) {
        setStatus(`Yêu cầu ${ticket.ticket_code} · Đang thử kết nối trực tiếp…`);
      }
    });
  };

  const restoreSessionForCurrentCustomer = async () => {
    disconnectSocket();
    ticket = null;
    clearMessages();

    const saved = readSavedSession(cleanSiteKey, activeCustomer.email);
    if (!saved) {
      setFormModeCreate();
      if (configReady) {
        setStatus(
          activeCustomer.email
            ? `● Trực tuyến · Xin chào ${activeCustomer.name || activeCustomer.email}`
            : "● Trực tuyến · Sẵn sàng hỗ trợ bạn",
        );
      }
      return;
    }

    setStatus(`Đang khôi phục lịch sử yêu cầu ${saved.ticket_code}…`);
    try {
      const response = await fetch(
        `${apiBase}/integrations/widget/tickets/${saved.ticket_id}/messages`,
        {
          headers: {
            "X-Site-Key": cleanSiteKey,
            "X-Visitor-Token": saved.visitor_token,
          },
          signal: abortController.signal,
        },
      );
      if (!response.ok) {
        writeSavedSession(cleanSiteKey, activeCustomer.email, null);
        setFormModeCreate();
        setStatus("● Trực tuyến · Sẵn sàng hỗ trợ bạn");
        return;
      }
      const data = unwrapPayload(await response.json());
      if (destroyed) return;

      ticket = saved;
      for (const msg of data?.messages ?? []) {
        appendMessage(
          msg.content,
          msg.sender_type,
          msg.message_id,
          msg.attachments || null,
        );
      }

      if (data?.csat_rating) {
        setModeRated(Number(data.csat_rating));
        setStatus(`Yêu cầu ${ticket.ticket_code} · Đã kết thúc & đánh giá`);
      } else if (["resolved", "closed"].includes(data?.status)) {
        setModeRating();
        setStatus(`Yêu cầu ${ticket.ticket_code} · Đã kết thúc — mời bạn đánh giá`);
      } else {
        setFormModeChat(Boolean(data?.suggest_close));
        setStatus(`Đã khôi phục lịch sử yêu cầu ${ticket.ticket_code}.`);
        connectTicketSocket();
      }
    } catch {
      if (!destroyed) {
        setFormModeCreate();
        setStatus("● Trực tuyến · Sẵn sàng hỗ trợ bạn");
      }
    }
  };

  launcher.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    launcher.setAttribute("aria-expanded", String(!panel.hidden));
  });

  attachBtn?.addEventListener("click", () => {
    if (!attachBtn.disabled) attachInput?.click();
  });

  attachInput?.addEventListener("change", () => {
    const file = attachInput.files?.[0];
    if (file) void handleSelectedImageFile(file);
  });

  attachRemoveBtn?.addEventListener("click", () => {
    clearPendingAttachment();
    setStatus(
      ticket
        ? `Yêu cầu ${ticket.ticket_code} · Đã gỡ ảnh đính kèm.`
        : "● Trực tuyến · Sẵn sàng hỗ trợ bạn",
    );
  });

  lightbox?.addEventListener("click", (event) => {
    if (event.target === lightbox || event.target === lightboxClose) {
      closeLightbox();
    }
  });

  descriptionInput.addEventListener("paste", (event) => {
    const items = Array.from(event.clipboardData?.items || []);
    const imgItem = items.find((item) => item.type?.startsWith("image/"));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file) {
        event.preventDefault();
        void handleSelectedImageFile(file);
      }
    }
  });

  // Lắng nghe sự kiện đổi tài khoản khách trên website đối tác (ví dụ NOAH Retail)
  const onCustomerChanged = (event) => {
    const detail = event?.detail || window.HelpDeskCustomer || {};
    activeCustomer = {
      name: detail.name || "",
      email: normalizeEmail(detail.email || ""),
    };
    if (configReady) {
      void restoreSessionForCurrentCustomer();
    }
  };
  window.addEventListener("helpdesk:customer-changed", onCustomerChanged);

  // Chọn số sao 1..5
  starButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedRating = Number(btn.dataset.star || 0);
      starButtons.forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.star || 0) <= selectedRating);
      });
      rateSubmitBtn.disabled = selectedRating < 1;
    });
  });

  // Khách bấm "Kết thúc cuộc trò chuyện" (chỉ hiện sau khi khách thể hiện ý kết thúc)
  closeBtn.addEventListener("click", async () => {
    if (!ticket || closeBtn.disabled) return;
    closeBtn.disabled = true;
    setStatus(`Đang kết thúc yêu cầu ${ticket.ticket_code}…`);
    try {
      const response = await fetch(
        `${apiBase}/integrations/widget/tickets/${ticket.ticket_id}/close`,
        {
          method: "POST",
          headers: {
            "X-Site-Key": cleanSiteKey,
            "X-Visitor-Token": ticket.visitor_token,
          },
          signal: abortController.signal,
        },
      );
      if (!response.ok) {
        throw new Error("Không thể kết thúc cuộc trò chuyện lúc này.");
      }
      disconnectSocket();
      setModeRating();
      setStatus(`Yêu cầu ${ticket.ticket_code} đã kết thúc · Mời bạn đánh giá CSKH.`);
    } catch (err) {
      if (!destroyed) {
        setStatus(err?.message || "Không thể kết thúc cuộc trò chuyện.");
      }
    } finally {
      closeBtn.disabled = false;
    }
  });

  // Gửi đánh giá 1..5 sao
  rateSubmitBtn.addEventListener("click", async () => {
    if (!ticket || selectedRating < 1 || rateSubmitBtn.disabled) return;
    rateSubmitBtn.disabled = true;
    setStatus("Đang gửi đánh giá của bạn…");
    try {
      const response = await fetch(
        `${apiBase}/integrations/widget/tickets/${ticket.ticket_id}/rating`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Site-Key": cleanSiteKey,
            "X-Visitor-Token": ticket.visitor_token,
          },
          signal: abortController.signal,
          body: JSON.stringify({
            rating: selectedRating,
            feedback: rateFeedbackInput.value.trim() || undefined,
          }),
        },
      );
      if (!response.ok) {
        throw new Error("Không gửi được đánh giá, vui lòng thử lại.");
      }
      setModeRated(selectedRating);
      setStatus(`Đã ghi nhận đánh giá ${selectedRating}/5 sao cho ${ticket.ticket_code}.`);
    } catch (err) {
      if (!destroyed) {
        setStatus(err?.message || "Không gửi được đánh giá.");
        rateSubmitBtn.disabled = false;
      }
    }
  });

  // Bắt đầu cuộc trò chuyện mới sau khi đánh giá
  newChatBtn.addEventListener("click", () => {
    writeSavedSession(cleanSiteKey, activeCustomer.email, null);
    ticket = null;
    clearPendingAttachment();
    disconnectSocket();
    clearMessages();
    setFormModeCreate();
    setStatus("● Trực tuyến · Sẵn sàng cho yêu cầu mới");
  });

  // Tải cấu hình động công khai (chỉ tên thương hiệu, màu chủ đạo, lời chào)
  fetch(`${apiBase}/integrations/widget/config`, {
    headers: { "X-Site-Key": cleanSiteKey },
    signal: abortController.signal,
  })
    .then(async (response) => {
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          payload?.message || `Không xác thực được site_key (${response.status}).`,
        );
      }
      const config = unwrapPayload(payload);
      if (!destroyed) {
        if (config?.brand_name && brandTitle) {
          brandTitle.textContent = config.brand_name;
        }
        if (config?.primary_color && /^#[0-9a-f]{3,8}$/i.test(config.primary_color)) {
          host.style.setProperty("--hd-accent", config.primary_color);
        }
        if (config?.welcome_message) {
          welcomeText = config.welcome_message;
        }
        configReady = true;
        await restoreSessionForCurrentCustomer();
      }
    })
    .catch((error) => {
      if (error?.name !== "AbortError" && !destroyed) {
        setStatus(error?.message || "Không xác thực được site_key hoặc domain chưa được cấp phép.");
      }
    });

  descriptionInput.addEventListener("keydown", (event) => {
    if (ticket && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  descriptionInput.addEventListener("input", () => {
    if (!ticket || !socket || !socket.connected) return;
    const now = Date.now();
    if (now - lastCustomerTypingEmit > 2500 && descriptionInput.value.trim()) {
      lastCustomerTypingEmit = now;
      socket.emit("typing", { is_typing: true });
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitButton.disabled) return;

    if (ticket) {
      const content = descriptionInput.value.trim();
      const attachmentToSend = pendingAttachment;
      if (!content && !attachmentToSend) return;
      submitButton.disabled = true;
      if (attachBtn) attachBtn.disabled = true;
      setStatus(
        attachmentToSend
          ? `Đang gửi hình ảnh cho ${ticket.ticket_code}…`
          : `Đang gửi tin nhắn cho ${ticket.ticket_code}…`,
      );
      try {
        const response = await fetch(
          `${apiBase}/integrations/widget/tickets/${ticket.ticket_id}/messages`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Site-Key": cleanSiteKey,
              "X-Visitor-Token": ticket.visitor_token,
            },
            signal: abortController.signal,
            body: JSON.stringify({
              ...(content ? { content } : {}),
              ...(attachmentToSend ? { attachment_url: attachmentToSend } : {}),
            }),
          },
        );
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(payload?.message || `Không gửi được tin nhắn (${response.status}).`);
        }
        const sent = unwrapPayload(payload);
        appendMessage(
          sent?.content || content || "Đã gửi hình ảnh đính kèm.",
          "customer",
          sent?.message_id,
          sent?.attachments || attachmentToSend,
        );
        descriptionInput.value = "";
        clearPendingAttachment();
        if (sent?.suggest_close) {
          closeBar.hidden = false;
          if (sent?.ai_closing_message) {
            appendMessage(
              sent.ai_closing_message.content,
              "ai",
              sent.ai_closing_message.message_id,
            );
          }
          setStatus(`Yêu cầu ${ticket.ticket_code} · Bạn có thể bấm "Kết thúc cuộc trò chuyện" để đánh giá.`);
        } else if (sent?.escalated_by_customer) {
          setStatus(`Yêu cầu ${ticket.ticket_code} · Đã chuyển ưu tiên cho nhân viên CSKH.`);
        } else if (sent?.order_metadata?.external_order_id) {
          setStatus(
            `Yêu cầu ${ticket.ticket_code} · Đã liên kết đơn ${sent.order_metadata.external_order_id}.`,
          );
        } else if (sent?.should_enqueue_ai) {
          setStatus(`Đã gửi tin nhắn vào yêu cầu ${ticket.ticket_code}. Trợ lý AI đang kiểm tra…`);
          showTyping("Trợ lý AI đang nhập");
        } else {
          setStatus(`Đã gửi tin nhắn vào yêu cầu ${ticket.ticket_code}.`);
        }
      } catch (error) {
        if (error?.name === "AbortError" || destroyed) return;
        setStatus(error?.message || "Không gửi được tin nhắn. Vui lòng thử lại.");
      } finally {
        if (!destroyed) {
          submitButton.disabled = false;
          if (attachBtn) attachBtn.disabled = false;
          descriptionInput.focus();
        }
      }
      return;
    }

    submitButton.disabled = true;
    if (attachBtn) attachBtn.disabled = true;
    const attachmentToSend = pendingAttachment;
    setStatus(attachmentToSend ? "Đang gửi yêu cầu kèm ảnh…" : "Đang tạo yêu cầu hỗ trợ…");
    const formData = new FormData(form);
    const values = Object.fromEntries(formData.entries());
    const customerName = String(values.customer_name || activeCustomer.name || "").trim();
    const customerEmail = normalizeEmail(values.customer_email || activeCustomer.email || "");
    const orderCode = String(values.order_code || "").trim().toUpperCase();
    const rawDescription = String(values.description || "").trim();
    let fullDescription =
      orderCode && !rawDescription.toUpperCase().includes(orderCode)
        ? `Mã đơn hàng: ${orderCode}\n${rawDescription}`
        : rawDescription;
    if (attachmentToSend && fullDescription.length < 10) {
      fullDescription = fullDescription
        ? `${fullDescription} (kèm hình ảnh đính kèm)`
        : "Khách hàng gửi yêu cầu hỗ trợ kèm hình ảnh đính kèm.";
    }

    try {
      const response = await fetch(`${apiBase}/integrations/widget/tickets`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Site-Key": cleanSiteKey,
        },
        signal: abortController.signal,
        body: JSON.stringify({
          customer_name: customerName,
          customer_email: customerEmail,
          subject: String(values.subject).trim(),
          description: fullDescription,
          channel_type: "web",
          ...(attachmentToSend ? { attachment_url: attachmentToSend } : {}),
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.message || `Không tạo được ticket (${response.status}).`);
      }
      const created = unwrapPayload(payload);
      if (!created?.ticket_id || !created?.ticket_code || !created?.visitor_token) {
        throw new Error("Backend chưa trả đủ thông tin phiên trò chuyện.");
      }

      ticket = {
        ticket_id: created.ticket_id,
        ticket_code: created.ticket_code,
        customer_id: created.customer_id,
        visitor_token: created.visitor_token,
      };
      // Lưu phiên vào localStorage theo email khách (hoặc guest) để F5 không mất lịch sử
      writeSavedSession(cleanSiteKey, activeCustomer.email || customerEmail, ticket);
      if (!activeCustomer.email && customerEmail) {
        writeSavedSession(cleanSiteKey, "", ticket);
      }

      form.reset();
      clearPendingAttachment();
      if (created.merged) {
        await restoreSessionForCurrentCustomer();
        setStatus(
          created.ai_auto_reply_paused
            ? `Đã nối vào phiên ${ticket.ticket_code} · Nhân viên CSKH đang tiếp nhận hỗ trợ.`
            : `Đã nối vào phiên đang mở ${ticket.ticket_code}. Trợ lý AI đang kiểm tra…`,
        );
        if (!created.ai_auto_reply_paused) {
          showTyping("Trợ lý AI đang nhập");
        }
      } else {
        appendMessage(fullDescription, "customer", null, attachmentToSend);
        setFormModeChat(false);
        setStatus(`Đã tạo yêu cầu ${ticket.ticket_code}. Trợ lý AI đang kiểm tra…`);
        connectTicketSocket();
        showTyping("Trợ lý AI đang nhập");
      }
    } catch (error) {
      if (error?.name === "AbortError" || destroyed) return;
      setStatus(error?.message || "Không gửi được yêu cầu. Vui lòng thử lại.");
      submitButton.disabled = false;
      if (attachBtn) attachBtn.disabled = false;
    }
  });

  return {
    destroy() {
      destroyed = true;
      window.removeEventListener("helpdesk:customer-changed", onCustomerChanged);
      abortController.abort();
      disconnectSocket();
      if (ownsContainer) {
        host.remove();
      } else {
        root.innerHTML = "";
      }
    },
  };
}

if (typeof document !== "undefined") {
  const script = document.currentScript;
  const siteKey = script?.dataset.helpdeskSiteKey;
  if (siteKey) {
    mountHelpDeskWidget({
      siteKey,
      apiUrl: script.dataset.apiUrl,
    });
  }
}
