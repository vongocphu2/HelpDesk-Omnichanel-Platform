// Sprint 5 Live End-to-End & UI Verification (Tasks 5.1 – 5.8)
// Tests PostgreSQL conversation history, WebSocket /ws realtime sync across 2 clients,
// Outbound reply API, and Live AI Smart Reply + 1-Click Apply & Insert.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Window } from "happy-dom";
import { createServer } from "vite";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { io as createSocketClient } from "socket.io-client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const backendDir = path.join(rootDir, "backend");
const port = 3055;
const apiBase = `http://127.0.0.1:${port}/api/v1`;

function parseEnvFile(filePath) {
  const vars = {};
  const raw = readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

const envVars = parseEnvFile(path.join(backendDir, ".env"));
const testPassword = envVars.AUTH_TEST_PASSWORD || "Password123456!";

// Boot temporary backend instance on port 3055 without external polling side effects
const serverProc = spawn(
  process.execPath,
  [path.join(backendDir, "dist/main.js")],
  {
    cwd: backendDir,
    env: {
      ...process.env,
      ...envVars,
      PORT: String(port),
      TELEGRAM_BOT_TOKEN: "",
      EMAIL_IMAP_HOST: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);

let backendLogs = "";
serverProc.stdout.on("data", (chunk) => {
  backendLogs += String(chunk);
});
serverProc.stderr.on("data", (chunk) => {
  backendLogs += String(chunk);
});

async function waitForHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${apiBase}/health`);
      if (res.ok) {
        const body = await res.json();
        if (body?.database?.status === "connected") return;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Backend failed to start on ${port}:\n${backendLogs}`);
}

const domWindow = new Window({ url: "http://127.0.0.1:5173/" });
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "Event",
  "MouseEvent",
  "KeyboardEvent",
  "localStorage",
]) {
  globalThis[key] = key === "window" ? domWindow : domWindow[key];
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
domWindow.HTMLElement.prototype.scrollIntoView = () => {};

const vite = await createServer({ server: { middlewareMode: true } });
const container = document.createElement("div");
document.body.appendChild(container);
const root = createRoot(container);

async function waitForDom(check, label = "DOM condition") {
  for (let i = 0; i < 400; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    if (check()) return;
  }
  throw new Error(
    `Timed out waiting for ${label}. Text: ${container.textContent.slice(-1500)}`,
  );
}

let createdTicketUuid = null;
let secondSocket = null;

try {
  await waitForHealth();
  console.log("PASS [Health]: Backend Sprint 5 & PostgreSQL connected on port", port);

  // Login as Agent & Manager
  const loginAgentRes = await fetch(`${apiBase}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "agent@example.com", password: testPassword }),
  });
  assert.equal(loginAgentRes.status, 200, "Agent login must return 200");
  const agentToken = (await loginAgentRes.json()).data.access_token;

  const loginManagerRes = await fetch(`${apiBase}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "manager@example.com", password: testPassword }),
  });
  assert.equal(loginManagerRes.status, 200, "Manager login must return 200");
  const managerToken = (await loginManagerRes.json()).data.access_token;

  // Create a synthetic Web ticket for Sprint 5 QA
  const createRes = await fetch(`${apiBase}/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      customer_name: "Nguyễn Minh Tuấn (QA Sprint 5)",
      customer_email: "sprint5.live.qa@example.test",
      subject: "Bị trừ tiền hai lần cho đơn hàng #HD-9981",
      description:
        "Xin chào CSKH, tôi vừa thanh toán gói dịch vụ nhưng tài khoản ngân hàng bị trừ tiền 2 lần. Nhờ kiểm tra giúp tôi.",
      channel_type: "web",
    }),
  });
  assert.equal(createRes.status, 201, "Create ticket must return 201");
  const createdTicket = (await createRes.json()).data;
  createdTicketUuid = createdTicket.ticket_id;
  const ticketCode = createdTicket.ticket_code;
  console.log(`PASS [Intake]: Created test ticket ${ticketCode} (${createdTicketUuid})`);

  // Task 5.1 check: invalid pagination returns 400
  const badPageRes = await fetch(
    `${apiBase}/tickets/${ticketCode}/conversation?page=0&limit=101`,
    { headers: { Authorization: `Bearer ${agentToken}` } },
  );
  assert.equal(badPageRes.status, 400, "Invalid pagination must return 400");
  console.log("PASS [5.1]: Conversation invalid pagination rejected with HTTP 400");

  // Task 5.4 check: blank reply returns 400
  const blankReplyRes = await fetch(`${apiBase}/tickets/${ticketCode}/reply`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${agentToken}`,
    },
    body: JSON.stringify({ content: "    " }),
  });
  assert.equal(blankReplyRes.status, 400, "Whitespace-only reply must return 400");
  console.log("PASS [5.4]: Whitespace-only reply rejected with HTTP 400");

  // Connect a second independent Socket.IO client (simulating Manager's browser)
  const receivedRealtimeMessages = [];
  secondSocket = createSocketClient(`http://127.0.0.1:${port}/ws`, {
    auth: { token: managerToken },
    transports: ["websocket"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Second socket connect timeout")), 5000);
    secondSocket.on("connect", () => {
      clearTimeout(timer);
      secondSocket.emit("join:ticket", { ticket_id: createdTicketUuid });
      resolve();
    });
    secondSocket.on("connect_error", reject);
  });
  secondSocket.on("message:new", (payload) => {
    if (payload.ticket_code === ticketCode) {
      receivedRealtimeMessages.push(payload);
    }
  });
  console.log("PASS [5.3]: Second staff browser connected to /ws and joined ticket room");

  // Mount Frontend App as Agent (who lands directly on Unified Inbox!)
  const { default: api } = await vite.ssrLoadModule("/src/services/api.js");
  api.defaults.baseURL = apiBase;
  api.defaults.adapter = "http";
  localStorage.setItem("token", agentToken);

  const { default: App } = await vite.ssrLoadModule("/src/App.jsx");
  await act(async () => {
    root.render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ["/"] },
        React.createElement(App),
      ),
    );
  });

  // Wait for Agent Unified Inbox and our new ticket card
  await waitForDom(
    () =>
      [...container.querySelectorAll(".unified-ticket-card")].some((el) =>
        el.textContent.includes(ticketCode),
      ),
    `ticket card ${ticketCode}`,
  );
  await waitForDom(
    () => container.textContent.includes("Realtime Socket.IO"),
    "Frontend Socket.IO connection indicator",
  );
  console.log("PASS [5.6]: Frontend Inbox connected to Socket.IO /ws (Realtime badge live)");

  // Open the ticket in Agent's Unified Inbox
  const card = [...container.querySelectorAll(".unified-ticket-card")].find((el) =>
    el.textContent.includes(ticketCode),
  );
  await act(async () => {
    card.click();
  });

  // Verify real conversation loaded from GET /tickets/:id/conversation
  await waitForDom(
    () =>
      container.textContent.includes(
        "tài khoản ngân hàng bị trừ tiền 2 lần",
      ),
    "Customer initial message from conversation API",
  );
  // Ensure no hardcoded fake AI draft card is open initially
  assert.equal(
    container.querySelector('[aria-label="AI Auto-Draft Card"]'),
    null,
    "Fake static AI draft must not auto-appear",
  );
  console.log("PASS [5.5 & 5.7]: Real conversation loaded; hardcoded fake AI draft removed");

  // Task 5.2 & 5.7: Click Generate AI Draft Reply (calls live Gemini!)
  const genBtn = [...container.querySelectorAll("button")].find((b) =>
    b.textContent.includes("Generate AI Draft Reply"),
  );
  assert.ok(genBtn, "Generate AI Draft Reply button must exist");
  await act(async () => {
    genBtn.click();
  });

  await waitForDom(() => {
    const cardEl = container.querySelector('[aria-label="AI Auto-Draft Card"]');
    const applyBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent.includes("1-Click Apply"),
    );
    return Boolean(cardEl && applyBtn);
  }, "Live Gemini AI Smart Reply draft generation");

  const aiCardText = container
    .querySelector('[aria-label="AI Auto-Draft Card"]')
    .textContent.trim();
  assert.ok(aiCardText.length > 30, "Generated AI draft should be meaningful");

  // Verify generating draft did NOT auto-send any message!
  const convBeforeInsert = await (
    await fetch(`${apiBase}/tickets/${ticketCode}/conversation`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    })
  ).json();
  assert.equal(
    convBeforeInsert.data.total,
    1,
    "Generating AI draft must NOT send a reply automatically",
  );
  console.log("PASS [5.2 & 5.7]: Live Gemini generated Vietnamese draft without auto-sending");

  // Click 1-Click Apply & Insert
  const applyBtn = [...container.querySelectorAll("button")].find((b) =>
    b.textContent.includes("1-Click Apply"),
  );
  await act(async () => {
    applyBtn.click();
  });

  const textarea = container.querySelector('[aria-label="Soạn phản hồi"]');
  assert.ok(textarea.value.trim().length > 15, "Composer must contain inserted AI draft");

  // Click Send Reply in UI!
  const sendBtn = [...container.querySelectorAll("button")].find((b) =>
    b.textContent.includes("Send Reply"),
  );
  await act(async () => {
    sendBtn.click();
  });

  await waitForDom(
    () => container.textContent.includes("Đã lưu và gửi phản hồi"),
    "Send Reply API confirmation",
  );

  // Check deduplication in UI: agent bubble appears ONCE, not twice!
  await new Promise((r) => setTimeout(r, 300));
  const agentBubbles = container.querySelectorAll(".agent-message");
  assert.equal(
    agentBubbles.length,
    1,
    "Agent message must appear exactly once (deduplicated between HTTP and Socket.IO)",
  );

  // Check second client (Manager browser) received realtime message:new exactly ONCE!
  assert.equal(
    receivedRealtimeMessages.length,
    1,
    "Second browser joined to both inbox and ticket room must receive message:new once",
  );
  assert.equal(receivedRealtimeMessages[0].is_ai_draft, true);
  console.log("PASS [5.3, 5.4, 5.5, 5.6, 5.8]: Reply persisted in PostgreSQL, delivered once via Socket.IO to 2nd client, zero UI duplicates!");

  // Verify persisted conversation via GET /tickets/:id/conversation
  const convAfter = await (
    await fetch(`${apiBase}/tickets/${ticketCode}/conversation`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    })
  ).json();
  assert.equal(convAfter.data.total, 2, "PostgreSQL conversation must now have 2 messages");
  assert.equal(convAfter.data.messages[1].sender_type, "agent");
  assert.equal(convAfter.data.messages[1].is_ai_draft, true);
  console.log("PASS [5.1 & 5.8]: Full E2E Sprint 5 QA checks passed!");
} finally {
  secondSocket?.disconnect();
  await act(async () => root.unmount());
  await vite.close();
  await domWindow.happyDOM.close();
  serverProc.kill();
  if (createdTicketUuid) {
    try {
      const pg = await import(
        pathToFileURL(path.join(backendDir, "node_modules/pg/lib/index.js")).href
      );
      const Client = pg.default?.Client || pg.Client;
      const client = new Client({
        host: envVars.DB_HOST || "localhost",
        port: Number(envVars.DB_PORT || 5432),
        user: envVars.DB_USERNAME || "postgres",
        password: envVars.DB_PASSWORD || "postgres",
        database: envVars.DB_DATABASE || "helpdesk_db",
      });
      await client.connect();
      await client.query("DELETE FROM ticket_messages WHERE ticket_id = $1", [
        createdTicketUuid,
      ]);
      await client.query(
        "DELETE FROM ticket_status_history WHERE ticket_id = $1",
        [createdTicketUuid],
      );
      await client.query("DELETE FROM tickets WHERE ticket_id = $1", [
        createdTicketUuid,
      ]);
      await client.end();
    } catch {}
  }
}
