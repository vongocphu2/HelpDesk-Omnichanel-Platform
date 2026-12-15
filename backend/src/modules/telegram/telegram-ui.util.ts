export interface TelegramMenuButtonConfig {
  label: string;
  prompt: string;
}

export interface TelegramBotMenuConfig {
  welcome_message: string | null;
  shop_url: string | null;
  menu_buttons: TelegramMenuButtonConfig[];
}

export const DEFAULT_TELEGRAM_MENU_BUTTONS: TelegramMenuButtonConfig[] = [
  {
    label: '🛡️ Bảo hành & Đổi trả',
    prompt: 'Cho tôi hỏi chính sách bảo hành và đổi trả sản phẩm của cửa hàng như thế nào?',
  },
  {
    label: '📦 Tra cứu đơn hàng',
    prompt: '__ACTION_ORDER__',
  },
  {
    label: '💬 Thời gian & Kênh hỗ trợ',
    prompt: 'Cho tôi biết thời gian làm việc và các kênh hỗ trợ của cửa hàng.',
  },
];

export const TELEGRAM_BOT_COMMANDS = [
  { command: 'menu', description: 'Mở khung menu hỗ trợ nhanh' },
  { command: 'order', description: 'Tra cứu trạng thái đơn hàng' },
  { command: 'status', description: 'Xem trạng thái phiếu hỗ trợ đang mở' },
  { command: 'human', description: 'Gặp nhân viên CSKH ngay (Ưu tiên)' },
  { command: 'close', description: 'Kết thúc phiên & đánh giá 1-5 sao' },
  { command: 'link', description: 'Liên kết Email / SĐT đồng bộ đa kênh' },
];

export const REPLY_BTN_ORDER = '📦 Tra cứu đơn hàng';
export const REPLY_BTN_HUMAN = '👨‍💻 Gặp nhân viên CSKH';
export const REPLY_BTN_STATUS = '📋 Trạng thái vé';
export const REPLY_BTN_CLOSE = '✅ Kết thúc & Đánh giá';
export const REPLY_BTN_SHARE_PHONE = '📱 Chia sẻ SĐT liên kết';

export function parseTelegramMenuConfig(
  cfg?: Record<string, unknown> | null,
): TelegramBotMenuConfig {
  const welcomeRaw =
    typeof cfg?.telegram_welcome_message === 'string'
      ? cfg.telegram_welcome_message.trim()
      : '';
  const shopUrlRaw =
    typeof cfg?.telegram_shop_url === 'string'
      ? cfg.telegram_shop_url.trim()
      : '';
  const shopUrl = /^https?:\/\//i.test(shopUrlRaw) ? shopUrlRaw : null;

  let parsedButtons: TelegramMenuButtonConfig[] = [];
  if (Array.isArray(cfg?.telegram_menu_buttons)) {
    parsedButtons = cfg.telegram_menu_buttons
      .filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' && item !== null,
      )
      .map((item) => ({
        label: String(item.label ?? '').trim().slice(0, 48),
        prompt: String(item.prompt ?? '').trim().slice(0, 300),
      }))
      .filter((item) => item.label.length > 0 && item.prompt.length > 0)
      .slice(0, 6);
  }

  return {
    welcome_message: welcomeRaw || null,
    shop_url: shopUrl,
    menu_buttons:
      parsedButtons.length > 0 ? parsedButtons : DEFAULT_TELEGRAM_MENU_BUTTONS,
  };
}

/**
 * Định dạng tin nhắn an toàn cho Telegram `parse_mode: 'HTML'`:
 * - Escape toàn bộ &, <, > trước để chống lỗi cú pháp HTML
 * - Chuyển **đậm** -> <b>đậm</b> và `code` -> <code>code</code>
 */
export function formatTelegramHtml(raw: string): string {
  const escaped = raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return escaped
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>');
}

export function buildMainReplyKeyboard(
  menuButtons: TelegramMenuButtonConfig[],
  includeSharePhone: boolean,
): Record<string, unknown> {
  const customLabels = menuButtons
    .map((b) => b.label)
    .filter(
      (l) =>
        l !== REPLY_BTN_HUMAN &&
        l !== REPLY_BTN_STATUS &&
        l !== REPLY_BTN_CLOSE &&
        l !== REPLY_BTN_SHARE_PHONE,
    )
    .slice(0, 2);

  const rows: Array<Array<Record<string, unknown>>> = [];
  if (customLabels.length > 0) {
    rows.push(customLabels.map((text) => ({ text })));
  }
  rows.push([{ text: REPLY_BTN_HUMAN }, { text: REPLY_BTN_STATUS }]);
  if (includeSharePhone) {
    rows.push([
      { text: REPLY_BTN_SHARE_PHONE, request_contact: true },
      { text: REPLY_BTN_CLOSE },
    ]);
  } else {
    rows.push([{ text: REPLY_BTN_CLOSE }]);
  }

  return {
    keyboard: rows,
    resize_keyboard: true,
    is_persistent: true,
  };
}

export function buildMainInlineMenu(
  menuButtons: TelegramMenuButtonConfig[],
  shopUrl: string | null,
  brandName: string,
): Record<string, unknown> {
  const inline_keyboard: Array<Array<Record<string, unknown>>> = [];

  for (let i = 0; i < menuButtons.length; i += 2) {
    const row: Array<Record<string, unknown>> = [];
    const first = menuButtons[i];
    row.push({
      text: first.label,
      callback_data: first.prompt === '__ACTION_ORDER__' ? 'hd:order' : `hd:menu:${i}`,
    });
    const second = menuButtons[i + 1];
    if (second) {
      row.push({
        text: second.label,
        callback_data: second.prompt === '__ACTION_ORDER__' ? 'hd:order' : `hd:menu:${i + 1}`,
      });
    }
    inline_keyboard.push(row);
  }

  inline_keyboard.push([
    { text: '👨‍💻 Gặp nhân viên CSKH', callback_data: 'hd:human' },
    { text: '📋 Trạng thái phiếu', callback_data: 'hd:status' },
  ]);

  if (shopUrl && /^https:\/\//i.test(shopUrl)) {
    inline_keyboard.push([{ text: `🛒 Mở cửa hàng ${brandName}`, url: shopUrl }]);
  }

  return { inline_keyboard };
}

export function buildPostAiInlineKeyboard(
  ticketId: string,
): Record<string, unknown> {
  return {
    inline_keyboard: [
      [
        { text: '👍 Đã giải quyết · Đánh giá', callback_data: `hd:close:${ticketId}` },
        { text: '👨‍💻 Gặp nhân viên', callback_data: `hd:human:${ticketId}` },
      ],
    ],
  };
}

export function buildCsatRatingKeyboard(
  ticketId: string,
): Record<string, unknown> {
  return {
    inline_keyboard: [
      [
        { text: '⭐ 1', callback_data: `hd:rate:${ticketId}:1` },
        { text: '⭐ 2', callback_data: `hd:rate:${ticketId}:2` },
        { text: '⭐ 3', callback_data: `hd:rate:${ticketId}:3` },
        { text: '⭐ 4', callback_data: `hd:rate:${ticketId}:4` },
        { text: '⭐ 5', callback_data: `hd:rate:${ticketId}:5` },
      ],
    ],
  };
}

export function isTelegramClosingIntent(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized || normalized.length > 100) return false;
  return /^(cảm ơn|cam on|thanks|thank you|ok|oke|okie|được rồi|duoc roi|xong rồi|xong roi|không cần nữa|khong can nua|ko cần nữa|ko can nua|hết rồi|het roi|không còn gì|khong con gi|tạm biệt|tam biet|bye)\b/i.test(
    normalized,
  ) || /(không cần nữa|khong can nua|ko cần nữa|không còn yêu cầu|khong con yeu cau|kết thúc cuộc trò chuyện|ket thuc cuoc tro chuyen)/i.test(normalized);
}
