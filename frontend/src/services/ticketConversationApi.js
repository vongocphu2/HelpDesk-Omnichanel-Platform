const SENDER_TYPES = new Set(["agent", "customer", "ai", "system"]);

export function normalizeMessage(message = {}) {
  if (!message || typeof message !== "object") return null;
  const senderType = message.sender_type ?? message.senderType ?? "customer";

  return {
    ...message,
    message_id: message.message_id ?? message.messageId ?? message.id ?? null,
    ticket_id: message.ticket_id ?? message.ticketId ?? null,
    ticket_code: message.ticket_code ?? message.ticketCode ?? null,
    sender_type: SENDER_TYPES.has(senderType) ? senderType : "customer",
    content: String(message.content ?? message.message ?? ""),
    attachments: message.attachments ?? message.attachment_url ?? null,
    is_ai_draft: Boolean(message.is_ai_draft ?? message.isAiDraft),
    source_channel: message.source_channel ?? message.sourceChannel ?? null,
    created_at: message.created_at ?? message.createdAt ?? null,
  };
}

export function normalizeMessages(messages = []) {
  return Array.isArray(messages)
    ? messages.map(normalizeMessage).filter(Boolean)
    : [];
}
