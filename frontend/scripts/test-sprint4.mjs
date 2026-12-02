// Requires the dedicated backend started by check-sprint4-integrated.mjs --serve.
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { createServer } from "vite";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";

const window = new Window({ url: "http://127.0.0.1:5174/" });
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "HTMLInputElement",
  "Event",
  "MouseEvent",
  "localStorage",
]) {
  globalThis[key] = key === "window" ? window : window[key];
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.HTMLElement.prototype.scrollIntoView = () => {};
const server = await createServer({ server: { middlewareMode: true } });
const container = document.createElement("div");
document.body.appendChild(container);
const root = createRoot(container);
async function waitFor(check) {
  for (let attempt = 0; attempt < 500; attempt++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    if (check()) return;
  }
  throw new Error(`Timed out. DOM: ${container.textContent.slice(-2000)}`);
}
async function click(button) {
  assert.ok(button, "Expected button");
  await act(async () => {
    button.click();
  });
}
const button = (text) =>
  [...container.querySelectorAll("button")].find(
    (item) => item.textContent.trim() === text,
  );

try {
  const { default: api } = await server.ssrLoadModule("/src/services/api.js");
  api.defaults.baseURL = "http://127.0.0.1:3044/api/v1";
  api.defaults.adapter = "http";
  const { ticketService } = await server.ssrLoadModule(
    "/src/services/ticket.service.js",
  );
  const { default: Modal } = await server.ssrLoadModule(
    "/src/AssignTicketModal.jsx",
  );
  const login = await api.post("/auth/login", {
    email: "manager@sprint4.test",
    password: "Sprint4-local-QA-2026!",
  });
  localStorage.setItem("token", login.data.access_token);
  const agents = await ticketService.getActiveAgents();
  const listing = await ticketService.getTickets({
    unassigned: "true",
    limit: 10,
  });
  const selected = listing.data[0];
  assert.ok(selected);
  const ticket = { id: selected.ticket_code };
  let assigned;
  let closed = false;
  const props = {
    ticket,
    onClose: () => {
      closed = true;
    },
    onAssigned: (result) => {
      assigned = result;
    },
  };
  await act(async () => root.render(React.createElement(Modal, props)));
  await waitFor(() => container.querySelectorAll("select option").length > 1);
  const select = container.querySelector("select");
  assert.ok(agents.some((agent) => agent.user_id === select.value));
  await act(async () => {
    select.value = "";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  assert.ok(button("Xác nhận phân công").disabled);
  await act(async () => {
    select.value = agents[0].user_id;
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await click(button("Xác nhận phân công"));
  await waitFor(() => closed);
  assert.equal(assigned.assigned_agent_id, agents[0].user_id);
  assert.equal(
    (await ticketService.getTicketById(ticket.id)).assigned_agent_id,
    agents[0].user_id,
  );
  console.log(
    "PASS modal selects real Agent UUID, submits and persists assignment",
  );

  await act(async () => root.render(null));
  closed = false;
  await act(async () => root.render(React.createElement(Modal, props)));
  await waitFor(() => container.querySelectorAll("select option").length > 1);
  await click(container.querySelector('input[value="auto"]'));
  await click(button("Xác nhận phân công"));
  await waitFor(() => container.querySelector('[role="alert"]'));
  assert.match(
    container.querySelector('[role="alert"]').textContent,
    /đã được phân công/,
  );
  assert.equal(closed, false);
  await click(button("Hủy"));
  assert.equal(closed, true);
  console.log(
    "PASS auto-routing conflict keeps modal open and displays backend error",
  );

  await act(async () => root.render(null));
  const unassigned = (
    await ticketService.getTickets({ unassigned: "true", limit: 1 })
  ).data[0];
  assigned = undefined;
  closed = false;
  await act(async () =>
    root.render(
      React.createElement(Modal, {
        ...props,
        ticket: { id: unassigned.ticket_code },
      }),
    ),
  );
  await waitFor(() => container.querySelectorAll("select option").length > 1);
  await click(container.querySelector('input[value="auto"]'));
  await click(button("Xác nhận phân công"));
  await waitFor(() => closed);
  assert.ok(assigned.assigned_agent_id);
  console.log(
    "PASS modal automatically assigns an unassigned ticket through real Round-robin",
  );

  await act(async () => root.render(null));
  const { default: App } = await server.ssrLoadModule("/src/App.jsx");
  await act(async () =>
    root.render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ["/"] },
        React.createElement(App),
      ),
    ),
  );
  await waitFor(() => container.textContent.includes("QA MANAGER"));
  // Open the normal Inbox navigation, then a ticket to verify the integration.
  const inboxNav = [...container.querySelectorAll("button")].find(
    (item) =>
      item.textContent.includes("Hộp thư") ||
      item.textContent.includes("Unified Inbox"),
  );
  await click(inboxNav);
  await waitFor(() => container.querySelector(".unified-ticket-card"));
  const selectedCode = container
    .querySelector(".unified-ticket-id")
    .textContent.trim();
  await click(container.querySelector(".unified-ticket-card"));
  await waitFor(() => button("Phân công Agent"));
  await click(button("Phân công Agent"));
  await waitFor(() =>
    container.querySelector('[aria-labelledby="assign-ticket-title"]'),
  );
  console.log(
    "PASS Manager opens assignment modal through the normal Inbox entry point",
  );
  await click(button("Hủy"));
  const status = container.querySelector(
    '[aria-label="Đổi trạng thái ticket"]',
  );
  await act(async () => {
    status.value = "pending";
    status.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await waitFor(() => container.textContent.includes("Đã lưu trạng thái"));
  await act(async () => {
    assert.equal(
      (await ticketService.getTicketById(selectedCode)).status,
      "pending",
    );
    await ticketService.assignTicket(selectedCode, agents[1].user_id);
  });
  await waitFor(() =>
    container
      .querySelector(".ticket-detail-assign-select")
      ?.textContent.includes(agents[1].full_name),
  );
  console.log(
    "PASS Inbox status persists and polling reflects assignment changed by another session",
  );

  await act(async () => root.render(null));
  await act(async () =>
    root.render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ["/"] },
        React.createElement(App),
      ),
    ),
  );
  await waitFor(() => container.textContent.includes("QA MANAGER"));
  await click(
    [...container.querySelectorAll("button")].find((item) =>
      item.textContent.includes("Hộp thư"),
    ),
  );
  await waitFor(() => container.querySelector(".unified-ticket-card"));
  await click(container.querySelector(".unified-ticket-card"));
  await waitFor(
    () =>
      container.querySelector('[aria-label="Đổi trạng thái ticket"]')?.value ===
      "pending",
  );
  console.log(
    "PASS remount/reload reads persisted ticket status from PostgreSQL",
  );

  await act(async () => root.render(null));
  const agentLogin = await api.post("/auth/login", {
    email: "a@sprint4.test",
    password: "Sprint4-local-QA-2026!",
  });
  localStorage.setItem("token", agentLogin.data.access_token);
  await act(async () =>
    root.render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ["/"] },
        React.createElement(App),
      ),
    ),
  );
  await waitFor(() => container.textContent.includes("QA A"));
  const agentInbox = [...container.querySelectorAll("button")].find(
    (item) =>
      item.textContent.includes("Hộp thư") ||
      item.textContent.includes("Unified Inbox"),
  );
  await click(agentInbox);
  await waitFor(() => container.querySelector(".unified-ticket-card"));
  await click(container.querySelector(".unified-ticket-card"));
  await waitFor(() =>
    container.querySelector('[aria-label="Đổi trạng thái ticket"]'),
  );
  assert.equal(button("Phân công Agent"), undefined);
  console.log(
    "PASS Agent can view ticket details and has no assignment action",
  );
} finally {
  await act(async () => root.unmount());
  await server.close();
  await window.happyDOM.close();
}
