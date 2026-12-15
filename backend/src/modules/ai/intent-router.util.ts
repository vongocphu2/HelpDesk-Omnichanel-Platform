export type PreRagIntent =
  | 'greeting'
  | 'closing'
  | 'urgent_handoff'
  | 'order_lookup'
  | 'faq_rag';

export interface IntentClassification {
  intent: PreRagIntent;
  reason: string;
}

const PURE_GREETING_RE =
  /^(?:(?:xin\s+)?chào(?:\s+(?:shop|bạn|em|anh|chị|admin|ad|cửa\s+hàng|mọi\s+người))?(?:\s+(?:ơi|ạ|nha|nhé))?|hello(?:\s+\w+){0,2}|hi+(?:\s+\w+){0,2}|hey|alo+|shop\s+ơi|ad\s+ơi|admin\s+ơi|có\s+ai\s+(?:ở\s+đây\s+)?không|cho\s+(?:em|mình|tôi)\s+hỏi(?:\s+chút|\s+xíu|\s+với)?(?:\s+ạ)?)[!.,?\s]*$/i;

const PURE_CLOSING_RE =
  /^(?:(?:cảm|cám)\s+ơn(?:\s+(?:shop|bạn|em|anh|chị|nhiều|rất\s+nhiều|đã\s+hỗ\s+trợ|nhé|nha|ạ)){0,5}|thanks?(?:\s+you)?|ok(?:e|ey|ay)?(?:\s+cảm\s+ơn|\s+mình\s+hiểu\s+rồi|\s+nhé|\s+nha|\s+ạ)?|đã\s+hiểu(?:\s+ạ)?|rõ\s+rồi|không\s+cần\s+nữa|kết\s+thúc(?:\s+hỗ\s+trợ)?|đóng\s+(?:chat|phiên|vé)|tạm\s+biệt|bye)[!.,?\s]*$/i;

const EXPLICIT_HUMAN_OR_URGENT_RE =
  /(?:gặp\s+nhân\s+viên|nói\s+chuyện\s+với\s+(?:người|nhân\s+viên)|chuyển\s+(?:nhân\s+viên|tư\s+vấn\s+viên)|trừ\s+tiền|mất\s+tiền|lỗi\s+thanh\s+toán|thanh\s+toán\s+(?:lỗi|nhầm|2\s+lần)|chuyển\s+khoản\s+(?:nhầm|sai|lỗi)|bị\s+hack|lộ\s+mật\s+khẩu|đăng\s+nhập\s+lạ|khẩn\s+cấp|sự\s+cố\s+nghiêm\s+trọng|hỏng\s+hệ\s+thống|giao\s+(?:nhầm|sai)|nhầm\s+size|sai\s+size|(?:^|\s)gấp(?:\s|[!.,?]|$))/i;

const ORDER_CODE_RE = /\b(?:NH|DH|ORD)-[A-Z0-9]{3,}\b/i;

const ORDER_STATUS_QUERY_RE =
  /(?:đơn(?:\s+hàng)?\s+(?:của\s+(?:tôi|mình|em)\s+)?(?:đâu|ở\s+đâu|tới\s+đâu|đến\s+đâu|khi\s+nào\s+(?:giao|tới|đến)|trạng\s+thái)|kiểm\s+tra\s+đơn(?:\s+hàng)?|tra\s+cứu\s+đơn(?:\s+hàng)?|tình\s+trạng\s+đơn)/i;

/**
 * Phân loại ý định TRƯỚC khi đi qua Vector RAG để tránh Lớp 1 chặn nhầm
 * câu chào hỏi, cảm ơn hoặc câu hỏi tra cứu đơn hàng.
 */
export function classifyPreRagIntent(
  subject: string,
  content: string,
  hasVerifiedOrder = false,
): IntentClassification {
  const cleanContent = (content || '').trim().normalize('NFC');
  const combined = `${subject || ''} ${cleanContent}`.trim().normalize('NFC');

  // 1. Chào hỏi thuần túy (chưa hỏi nội dung chính sách)
  if (cleanContent.length <= 60 && PURE_GREETING_RE.test(cleanContent)) {
    return {
      intent: 'greeting',
      reason: 'Khách hàng gửi lời chào mở đầu — phản hồi mẫu lịch sự (không chuyển nhân viên oan)',
    };
  }

  // 2. Cảm ơn / kết thúc thuần túy
  if (cleanContent.length <= 60 && PURE_CLOSING_RE.test(cleanContent)) {
    return {
      intent: 'closing',
      reason: 'Khách hàng gửi lời cảm ơn / kết thúc hội thoại',
    };
  }

  // 3. Sự cố gấp / thanh toán / bảo mật / yêu cầu gặp nhân viên thật
  if (EXPLICIT_HUMAN_OR_URGENT_RE.test(combined)) {
    return {
      intent: 'urgent_handoff',
      reason: 'Phát hiện yêu cầu khẩn cấp, lỗi thanh toán hoặc yêu cầu gặp nhân viên CSKH',
    };
  }

  // 4. Tra cứu trạng thái đơn hàng cụ thể
  if (hasVerifiedOrder || ORDER_CODE_RE.test(combined) || ORDER_STATUS_QUERY_RE.test(cleanContent)) {
    return {
      intent: 'order_lookup',
      reason: 'Khách hàng hỏi thông tin / trạng thái đơn hàng cụ thể',
    };
  }

  // 5. Câu hỏi FAQ / chính sách / sản phẩm -> đưa vào RAG Vector
  return {
    intent: 'faq_rag',
    reason: 'Câu hỏi nghiệp vụ / chính sách — truy hồi kho tri thức RAG',
  };
}

/**
 * Ghép tối đa 1-2 lượt hội thoại liền trước vào câu hỏi nối tiếp
 * (VD: "còn cái kia thì sao?", "bao lâu nữa?", "áp dụng cho phụ kiện không?")
 * để câu truy vấn vector có đủ ngữ cảnh.
 */
export function buildContextualRagQuery(
  subject: string,
  latestMessage: string,
  priorMessages: Array<{ sender_type: string; content: string }> = [],
): string {
  const cleanLatest = latestMessage.trim().normalize('NFC');
  const recentTurns = priorMessages
    .slice(-2)
    .map((m) => m.content.trim().normalize('NFC'))
    .filter((txt) => txt.length > 0 && txt !== cleanLatest)
    .map((txt) => txt.slice(0, 240));

  const cleanSubject = (subject || '')
    .replace(/^Yêu cầu hỗ trợ(?:\s+(?:Telegram|Email|Web))?\s*[-–:]\s*/i, '')
    .trim()
    .normalize('NFC');

  const isShortFollowUp = cleanLatest.length < 70 && recentTurns.length > 0;
  if (isShortFollowUp) {
    return `${recentTurns.join(' | ')} | Câu hỏi hiện tại: ${cleanLatest}`;
  }

  if (
    cleanSubject.length >= 6 &&
    !cleanLatest.toLowerCase().includes(cleanSubject.toLowerCase()) &&
    !/^(cần hỗ trợ|hỗ trợ|liên hệ|hỏi)$/i.test(cleanSubject)
  ) {
    return `${cleanSubject}. ${cleanLatest}`;
  }

  return cleanLatest;
}

/**
 * Kiểm tra khung giờ làm việc chuẩn (08:00 – 21:00 giờ Việt Nam UTC+7).
 */
export function isOutsideBusinessHours(now: Date = new Date()): boolean {
  const vnHour = (now.getUTCHours() + 7) % 24;
  return vnHour < 8 || vnHour >= 21;
}

export function buildGreetingReply(brandName = 'HelpDesk+'): string {
  return `Chào bạn! Mình là Trợ lý AI của ${brandName}. Bạn đang cần hỗ trợ về chính sách bảo hành, đổi trả, giao hàng hay kiểm tra đơn hàng? Cứ nhắn trực tiếp câu hỏi để mình hỗ trợ ngay nhé!`;
}

export function buildClosingReply(brandName = 'HelpDesk+'): string {
  return `Cảm ơn bạn đã liên hệ với ${brandName}! Nếu mọi vấn đề đã được hỗ trợ xong, bạn có thể bấm kết thúc và để lại đánh giá chất lượng CSKH. Chúc bạn một ngày tốt lành!`;
}
