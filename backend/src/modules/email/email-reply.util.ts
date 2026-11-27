/**
 * Tiện ích xử lý email trả lời (reply) của khách hàng.
 * Task 2.4 nâng cấp — gộp email "Re: [TK-xxxx]" vào ticket gốc.
 */

const TICKET_CODE_IN_SUBJECT = /\[\s*(TK-\d{4,})\s*\]/i;

/** Lấy mã ticket dạng [TK-1234] trong tiêu đề email, trả về null nếu không có. */
export function extractTicketCode(subject: string | null | undefined): string | null {
  const match = TICKET_CODE_IN_SUBJECT.exec(subject ?? '');
  return match ? match[1].toUpperCase() : null;
}

// Dòng mở đầu phần trích dẫn của Gmail/Outlook (tiếng Việt và tiếng Anh).
const QUOTE_HEADER_START = /^(vào|on)\s.+/i;
const QUOTE_HEADER_END = /(đã viết|wrote)\s*:\s*$/i;
const OUTLOOK_SEPARATORS = [
  /^-{2,}\s*original message\s*-{2,}$/i,
  /^-{2,}\s*thư gốc\s*-{2,}$/i,
  /^_{5,}$/,
  /^(from|từ)\s*:\s.+/i,
];

/**
 * Cắt bỏ phần trích dẫn thư cũ (dòng "Vào ... đã viết:", "On ... wrote:",
 * các dòng bắt đầu bằng ">") để chỉ giữ nội dung khách vừa viết.
 * Nếu cắt xong không còn gì, trả về nội dung gốc đã trim.
 */
export function stripQuotedReply(text: string | null | undefined): string {
  const original = (text ?? '').replace(/\r\n/g, '\n');
  const lines = original.split('\n');
  let cutAt = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('>')) {
      cutAt = i;
      break;
    }
    if (QUOTE_HEADER_START.test(line)) {
      // Gmail hay ngắt header trích dẫn thành 2-3 dòng.
      const joined = [line, lines[i + 1]?.trim() ?? '', lines[i + 2]?.trim() ?? '']
        .join(' ');
      if (QUOTE_HEADER_END.test(line) || /(đã viết|wrote)\s*:/i.test(joined)) {
        cutAt = i;
        break;
      }
    }
    if (OUTLOOK_SEPARATORS.some((re) => re.test(line)) && i > 0) {
      cutAt = i;
      break;
    }
  }

  const stripped = lines.slice(0, cutAt).join('\n').trim();
  return stripped || original.trim();
}
