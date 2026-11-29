// src/modules/message/process-message.ts
import type { Job } from 'bullmq';
import { SentimentService } from '../ai/sentiment.service.js';
import { TicketService } from '../tickets/ticket.service.js';
import { AiDraftService } from '../ai/draft.service.js';

export async function processMessageJob(jobData: any) {
  const { ticketId, tenantId, payload } = jobData;

  // 1️⃣ Phân tích cảm xúc & độ khẩn cấp
  const sentiment = await SentimentService.analyze(payload.message);
  const isUrgent = sentiment.isUrgent; // ví dụ: true nếu có từ “gấp”, “immediate”

  // 2️⃣ Priority bump
  if (isUrgent) {
    await TicketService.updatePriority(ticketId, 'URGENT');
  }

  // 3️⃣ Tạo AI Draft nếu cần
  if (sentiment.needsReply) {
    const draft = await AiDraftService.generateDraft(payload.message, tenantId);
    await TicketService.saveAIDraft(ticketId, draft);
  }

  // 4️⃣ (Optional) Gửi event realtime tới WebSocket
  // await WebSocketGateway.emitTicketUpdate(ticketId);
}