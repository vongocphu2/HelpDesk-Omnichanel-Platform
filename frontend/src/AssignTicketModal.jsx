import { useEffect, useRef, useState } from "react";
import { UserPlus, X } from "lucide-react";
import { ticketService } from "./services/ticket.service.js";

function normalizeCollaborators(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((item) => {
      const u = item?.user || item;
      const userId = item?.user_id || u?.user_id || "";
      if (!userId) return null;
      return {
        user_id: userId,
        full_name: u?.full_name || item?.full_name || "Nhân viên",
        email: u?.email || item?.email || "",
      };
    })
    .filter(Boolean);
}

export default function AssignTicketModal({ ticket, onClose, onAssigned }) {
  const [agents, setAgents] = useState([]);
  const [mode, setMode] = useState("manual");
  const [agentId, setAgentId] = useState("");
  const [collaborators, setCollaborators] = useState(() =>
    normalizeCollaborators(ticket?.collaborators),
  );
  const [collabAgentId, setCollabAgentId] = useState("");
  const [collabBusy, setCollabBusy] = useState(false);
  const [collabNotice, setCollabNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef(null);

  const currentAssigneeId = ticket?.assigneeId || "";
  const currentAssigneeName =
    ticket?.assignee && ticket.assignee !== "Chưa phân công"
      ? ticket.assignee
      : "";
  const isAlreadyAssigned = Boolean(currentAssigneeId || currentAssigneeName);

  useEffect(() => {
    setCollaborators(normalizeCollaborators(ticket?.collaborators));
  }, [ticket?.collaborators]);

  useEffect(() => {
    let active = true;
    const previousFocus = document.activeElement;
    dialogRef.current?.focus();
    ticketService
      .getActiveAgents()
      .then((items) => {
        if (!active) return;
        const list = Array.isArray(items) ? items : [];
        setAgents(list);
        const anotherAgent = list.find(
          (a) =>
            a.user_id !== currentAssigneeId &&
            a.full_name !== currentAssigneeName,
        );
        const fallbackAgent = anotherAgent || list[0];
        if (fallbackAgent?.user_id) {
          setAgentId(fallbackAgent.user_id);
        }
      })
      .catch(() => {
        if (active)
          setError(
            "Không thể tải danh sách Agent. Vui lòng mở lại cửa sổ để thử lại.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      previousFocus?.focus();
    };
  }, [currentAssigneeId, currentAssigneeName]);

  const collaboratorIdSet = new Set(collaborators.map((c) => c.user_id));
  const availableForCollab = agents.filter(
    (a) => a.user_id !== currentAssigneeId && !collaboratorIdSet.has(a.user_id),
  );

  useEffect(() => {
    if (!collabAgentId || !availableForCollab.some((a) => a.user_id === collabAgentId)) {
      setCollabAgentId(availableForCollab[0]?.user_id || "");
    }
  }, [agents, collaborators, currentAssigneeId, collabAgentId]);

  const submit = async (event) => {
    event.preventDefault();
    if (saving || loading || collabBusy || (mode === "manual" && !agentId)) return;
    setSaving(true);
    setError("");
    try {
      const updated =
        mode === "auto"
          ? await ticketService.assignTicketAuto(ticket.id, {
              force: isAlreadyAssigned,
            })
          : await ticketService.assignTicket(ticket.id, agentId);
      onAssigned(updated);
      onClose();
    } catch (failure) {
      const message =
        failure.response?.data?.message ||
        "Không thể phân công ticket. Vui lòng thử lại.";
      setError(Array.isArray(message) ? message.join(". ") : message);
    } finally {
      setSaving(false);
    }
  };

  const handleAddCollaborator = async () => {
    if (!collabAgentId || collabBusy || saving) return;
    setCollabBusy(true);
    setError("");
    setCollabNotice("");
    try {
      const updated = await ticketService.addCollaborator(ticket.id, collabAgentId);
      const payload = updated?.data || updated;
      setCollaborators(normalizeCollaborators(payload?.collaborators));
      setCollabNotice("Đã thêm nhân viên đồng hỗ trợ.");
      onAssigned(updated);
    } catch (failure) {
      const message =
        failure.response?.data?.message ||
        "Không thể thêm nhân viên đồng hỗ trợ.";
      setError(Array.isArray(message) ? message.join(". ") : message);
    } finally {
      setCollabBusy(false);
    }
  };

  const handleRemoveCollaborator = async (userId) => {
    if (!userId || collabBusy || saving) return;
    setCollabBusy(true);
    setError("");
    setCollabNotice("");
    try {
      const updated = await ticketService.removeCollaborator(ticket.id, userId);
      const payload = updated?.data || updated;
      setCollaborators(normalizeCollaborators(payload?.collaborators));
      setCollabNotice("Đã gỡ nhân viên đồng hỗ trợ.");
      onAssigned(updated);
    } catch (failure) {
      const message =
        failure.response?.data?.message ||
        "Không thể gỡ nhân viên đồng hỗ trợ.";
      setError(Array.isArray(message) ? message.join(". ") : message);
    } finally {
      setCollabBusy(false);
    }
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape" && !saving && !collabBusy) onClose();
    if (event.key !== "Tab") return;
    const fields = [
      ...dialogRef.current.querySelectorAll(
        "button:not(:disabled), input:not(:disabled), select:not(:disabled)",
      ),
    ];
    const first = fields[0];
    const last = fields.at(-1);
    if (
      event.shiftKey &&
      (document.activeElement === first ||
        document.activeElement === dialogRef.current)
    ) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  return (
    <div
      className="ticket-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving && !collabBusy) {
          onClose();
        }
      }}
    >
      <section
        className="ticket-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assign-ticket-title"
        ref={dialogRef}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header className="ticket-dialog-header">
          <div>
            <span className="ticket-dialog-eyebrow">ĐIỀU PHỐI YÊU CẦU HỖ TRỢ</span>
            <h2 id="assign-ticket-title">Phân công &amp; Đồng hỗ trợ {ticket.id}</h2>
          </div>
          <button
            type="button"
            className="ticket-dialog-close"
            aria-label="Đóng cửa sổ phân công"
            disabled={saving || collabBusy}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <form className="ticket-dialog-form" onSubmit={submit}>
          <div className="assign-current-status">
            <span>Phụ trách chính hiện tại:</span>
            <strong>{currentAssigneeName || "Chưa phân công"}</strong>
          </div>
          <fieldset className="assignment-modes" disabled={loading || saving || collabBusy}>
            <legend>Chế độ phân công chính</legend>
            <label>
              <input
                type="radio"
                name="assignmentMode"
                value="manual"
                checked={mode === "manual"}
                onChange={() => setMode("manual")}
              />{" "}
              Thủ công
            </label>
            <label>
              <input
                type="radio"
                name="assignmentMode"
                value="auto"
                checked={mode === "auto"}
                onChange={() => setMode("auto")}
              />{" "}
              Tự động (Round-robin)
            </label>
          </fieldset>
          {mode === "manual" && (
            <label>
              Agent phụ trách chính
              <select
                aria-label="Chọn Agent phụ trách"
                value={agentId}
                onChange={(event) => setAgentId(event.target.value)}
                disabled={loading || saving || collabBusy}
              >
                <option value="">-- Chọn Agent --</option>
                {agents.map((agent) => {
                  const isCurrent =
                    agent.user_id === currentAssigneeId ||
                    (currentAssigneeName &&
                      agent.full_name === currentAssigneeName);
                  return (
                    <option key={agent.user_id} value={agent.user_id}>
                      {agent.full_name}
                      {agent.email ? ` (${agent.email})` : ""}
                      {isCurrent ? " — Đang phụ trách" : ""}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
          {loading && <p role="status">Đang tải danh sách Agent…</p>}
          {!loading && agents.length === 0 && !error && (
            <p className="assign-hint-box">Không có Agent đang hoạt động.</p>
          )}
          {mode === "auto" && (
            <p className="assign-hint-box">
              {isAlreadyAssigned
                ? "🔄 Hệ thống sẽ tự động luân chuyển sang Agent tiếp theo theo vòng tròn Round-robin."
                : "🔄 Hệ thống sẽ tự động chọn Agent tiếp theo cho ticket chưa phân công."}
            </p>
          )}

          {/* Mục thêm / gỡ nhân viên đồng hỗ trợ */}
          <div
            style={{
              borderTop: "1px solid var(--border, #e2e8f0)",
              paddingTop: "12px",
              marginTop: "4px",
              display: "grid",
              gap: "10px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: "13px" }}>
                Nhân viên đồng hỗ trợ ({collaborators.length})
              </strong>
              <span style={{ fontSize: "12px", color: "var(--muted, #64748b)" }}>
                Cùng xem &amp; phản hồi khách hàng này
              </span>
            </div>

            {collaborators.length > 0 ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                {collaborators.map((collab) => (
                  <span
                    key={collab.user_id}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      padding: "4px 10px",
                      borderRadius: "999px",
                      fontSize: "12.5px",
                      fontWeight: 600,
                      background: "#ecfdf5",
                      color: "#065f46",
                      border: "1px solid #a7f3d0",
                    }}
                  >
                    <span>{collab.full_name}</span>
                    <button
                      type="button"
                      aria-label={`Gỡ đồng hỗ trợ ${collab.full_name}`}
                      disabled={collabBusy || saving}
                      onClick={() => handleRemoveCollaborator(collab.user_id)}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "#047857",
                        cursor: "pointer",
                        padding: 0,
                        display: "inline-flex",
                        alignItems: "center",
                      }}
                    >
                      <X size={13} />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p style={{ fontSize: "12.5px", color: "var(--muted, #64748b)", margin: 0 }}>
                Chưa có nhân viên đồng hỗ trợ. Chỉ người phụ trách chính và Quản lý/Admin xem được yêu cầu này.
              </p>
            )}

            {!loading && availableForCollab.length > 0 && (
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <select
                  aria-label="Chọn nhân viên đồng hỗ trợ"
                  value={collabAgentId}
                  onChange={(e) => setCollabAgentId(e.target.value)}
                  disabled={collabBusy || saving}
                  style={{ flex: 1 }}
                >
                  {availableForCollab.map((agent) => (
                    <option key={agent.user_id} value={agent.user_id}>
                      {agent.full_name}
                      {agent.email ? ` (${agent.email})` : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={!collabAgentId || collabBusy || saving}
                  onClick={handleAddCollaborator}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                    whiteSpace: "nowrap",
                  }}
                >
                  <UserPlus size={14} />
                  {collabBusy ? "Đang lưu…" : "Thêm hỗ trợ"}
                </button>
              </div>
            )}

            {collabNotice && (
              <p
                role="status"
                style={{
                  margin: 0,
                  fontSize: "12.5px",
                  color: "#047857",
                  fontWeight: 600,
                }}
              >
                {collabNotice}
              </p>
            )}
          </div>

          {error && (
            <p className="assign-error-box" role="alert">
              {error}
            </p>
          )}
          <footer className="ticket-dialog-footer ticket-dialog-actions">
            <button
              type="button"
              className="secondary-button ticket-secondary-button"
              disabled={saving || collabBusy}
              onClick={onClose}
            >
              Đóng
            </button>
            <button
              type="submit"
              className="primary-button"
              disabled={loading || saving || collabBusy || (mode === "manual" && !agentId)}
            >
              {saving ? "Đang phân công…" : "Lưu phân công chính"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
