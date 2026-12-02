import { io } from "socket.io-client";

const API_PATH = "/api/v1";
const WIDGET_STYLE = `
  :host { all: initial; font-family: Arial, sans-serif; color: #17251d; }
  * { box-sizing: border-box; }
  .launcher { position: fixed; right: 24px; bottom: 24px; z-index: 2147483000; border: 0; border-radius: 999px; padding: 14px 18px; background: #087c53; color: white; font: 600 14px Arial, sans-serif; cursor: pointer; box-shadow: 0 8px 24px #0003; }
  .panel { position: fixed; right: 24px; bottom: 82px; z-index: 2147483000; display: flex; width: min(360px, calc(100vw - 32px)); height: min(500px, calc(100vh - 120px)); flex-direction: column; overflow: hidden; border: 1px solid #dfe8e1; border-radius: 14px; background: #fff; box-shadow: 0 16px 48px #0003; }
  .panel[hidden] { display: none; }
  header { padding: 16px; background: #087c53; color: white; }
  header strong { display: block; font-size: 15px; }
  header small { display: block; margin-top: 5px; opacity: .84; font-size: 12px; }
  .status { min-height: 34px; padding: 9px 14px; background: #f1f7f3; color: #43564a; font-size: 12px; }
  .messages { display: flex; flex: 1; flex-direction: column; gap: 9px; overflow: auto; padding: 14px; }
  .message { max-width: 86%; align-self: flex-start; padding: 9px 11px; border-radius: 11px 11px 11px 3px; background: #eff4f0; font-size: 13px; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; }
  .message.agent { align-self: flex-end; border-radius: 11px 11px 3px 11px; background: #e2f5ea; }
  form { display: grid; gap: 9px; padding: 12px; border-top: 1px solid #e8eee9; }
  .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  input, textarea { width: 100%; min-width: 0; padding: 10px; border: 1px solid #d9e3dc; border-radius: 8px; color: #17251d; font: 13px Arial, sans-serif; }
  textarea { min-height: 76px; resize: vertical; }
  form button { padding: 11px; border: 0; border-radius: 8px; background: #087c53; color: white; font-weight: 600; cursor: pointer; }
  form button:disabled { opacity: .55; cursor: wait; }
  .empty { margin: auto; color: #748278; font-size: 13px; text-align: center; }
`;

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

export function mountHelpDeskWidget({ siteKey, apiUrl, container } = {}) {
  if (!siteKey || !String(siteKey).trim()) {
    throw new Error("Vui lòng cung cấp site_key để khởi tạo Widget.");
  }

  const host = container || document.createElement("div");
  const ownsContainer = !container;
  if (!container) document.body.appendChild(host);
  if (!host.shadowRoot) host.attachShadow({ mode: "open" });
  const root = host.shadowRoot;
  root.innerHTML = `
    <style>${WIDGET_STYLE}</style>
    <section class="panel" hidden aria-label="Trò chuyện với bộ phận hỗ trợ">
      <header><strong>Trợ giúp khách hàng</strong><small>Chúng tôi sẽ phản hồi sớm nhất có thể.</small></header>
      <div class="status" role="status">Đang xác thực site_key…</div>
      <div class="messages"><p class="empty">Gửi tin nhắn để tạo yêu cầu hỗ trợ.</p></div>
      <form>
        <div class="fields">
          <input name="customer_name" placeholder="Tên của bạn" autocomplete="name" required />
          <input name="customer_email" type="email" placeholder="Email" autocomplete="email" required />
        </div>
        <input name="subject" placeholder="Tiêu đề yêu cầu" required />
        <textarea name="description" placeholder="Bạn cần chúng tôi hỗ trợ điều gì?" required></textarea>
        <button type="submit" disabled>Gửi yêu cầu</button>
      </form>
    </section>
    <button class="launcher" type="button" aria-expanded="false">Chat với chúng tôi</button>
  `;

  const panel = root.querySelector(".panel");
  const launcher = root.querySelector(".launcher");
  const status = root.querySelector(".status");
  const messages = root.querySelector(".messages");
  const form = root.querySelector("form");
  const submitButton = root.querySelector("form button");
  const abortController = new AbortController();
  const apiBase = getApiBase(apiUrl);
  let socket = null;
  let ticket = null;
  let destroyed = false;

  const setStatus = (message) => {
    status.textContent = message;
  };
  const appendMessage = (content, isAgent = false) => {
    const emptyMessage = messages.querySelector(".empty");
    if (emptyMessage) emptyMessage.remove();
    const message = document.createElement("div");
    message.className = `message${isAgent ? " agent" : ""}`;
    message.textContent = String(content || "");
    messages.appendChild(message);
    messages.scrollTop = messages.scrollHeight;
  };
  const matchesTicket = (payload) => ticket && ticketMatches(payload, ticket);

  launcher.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    launcher.setAttribute("aria-expanded", String(!panel.hidden));
  });

  fetch(`${apiBase}/integrations/widget/bootstrap`, {
    headers: { "X-Site-Key": String(siteKey).trim() },
    signal: abortController.signal,
  })
    .then(async (response) => {
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.message || `Không xác thực được site_key (${response.status}).`);
      }
      const bootstrap = unwrapPayload(payload);
      if (!bootstrap?.tenant_id) {
        throw new Error("Backend không trả về thông tin Shop cho site_key này.");
      }
      if (!destroyed) {
        setStatus("Đã xác thực Shop. Bạn có thể gửi yêu cầu hỗ trợ.");
        submitButton.disabled = false;
      }
    })
    .catch((error) => {
      if (error?.name !== "AbortError" && !destroyed) {
        setStatus(error?.message || "Không xác thực được site_key.");
      }
    });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (ticket || submitButton.disabled) return;
    submitButton.disabled = true;
    setStatus("Đang tạo yêu cầu hỗ trợ…");
    const formData = new FormData(form);
    const values = Object.fromEntries(formData.entries());

    try {
      const response = await fetch(`${apiBase}/integrations/widget/tickets`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Site-Key": String(siteKey).trim(),
        },
        signal: abortController.signal,
        body: JSON.stringify({
          customer_name: String(values.customer_name).trim(),
          customer_email: String(values.customer_email).trim(),
          subject: String(values.subject).trim(),
          description: String(values.description).trim(),
          channel_type: "web",
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.message || `Không tạo được ticket (${response.status}).`);
      }
      const created = unwrapPayload(payload);
      if (!created?.ticket_id || !created?.ticket_code || !created?.customer_id) {
        throw new Error("Backend chưa trả đủ ticket_id, ticket_code và customer_id.");
      }

      ticket = {
        ticket_id: created.ticket_id,
        ticket_code: created.ticket_code,
        customer_id: created.customer_id,
      };
      appendMessage(String(values.description).trim());
      form.reset();
      form.querySelectorAll("input, textarea, button").forEach((input) => {
        input.disabled = true;
      });
      setStatus(`Đã tạo yêu cầu ${ticket.ticket_code}. Đang chờ nhân viên phản hồi.`);
      const wsOrigin = new URL(apiBase).origin;
      socket = io(`${wsOrigin}/ws`, {
        auth: {
          siteKey: String(siteKey).trim(),
          ticketCode: ticket.ticket_code,
          customerId: ticket.customer_id,
        },
        transports: ["websocket", "polling"],
        reconnection: true,
      });
      socket.on("message:new", (message) => {
        if (matchesTicket(message) && ["agent", "ai"].includes(message.sender_type)) {
          appendMessage(message.content, true);
        }
      });
      socket.on("ticket:updated", (updated) => {
        if (matchesTicket(updated) && updated.status) {
          setStatus(`Yêu cầu ${ticket.ticket_code} · ${updated.status}`);
        }
      });
      socket.on("connect_error", () => {
        setStatus(`Đã tạo ${ticket.ticket_code}; đang thử kết nối cập nhật trực tiếp.`);
      });
    } catch (error) {
      if (error?.name === "AbortError" || destroyed) return;
      setStatus(error?.message || "Không gửi được yêu cầu. Vui lòng thử lại.");
      submitButton.disabled = false;
    }
  });

  return {
    destroy() {
      destroyed = true;
      abortController.abort();
      socket?.removeAllListeners();
      socket?.disconnect();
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
