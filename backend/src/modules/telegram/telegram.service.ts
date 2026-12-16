import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isEmail } from 'class-validator';
import { DataSource } from 'typeorm';

import { Channel, Role, Ticket, User } from '../../database/entities/index.js';
import { withTenant } from '../../database/with-tenant.js';
import { decryptChannelConfigSecrets } from '../../common/crypto/channel-secrets.util.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { parseInlineDataUri } from '../tickets/dto/attachment.validator.js';
import { TelegramProcessedUpdate } from './telegram-processed-update.entity.js';
import {
  buildCsatRatingKeyboard,
  buildMainInlineMenu,
  buildMainReplyKeyboard,
  formatTelegramHtml,
  isTelegramClosingIntent,
  parseTelegramMenuConfig,
  REPLY_BTN_CLOSE,
  REPLY_BTN_HUMAN,
  REPLY_BTN_ORDER,
  REPLY_BTN_STATUS,
  TELEGRAM_BOT_COMMANDS,
} from './telegram-ui.util.js';

export interface TelegramUpdateContext {
  botToken?: string;
  tenantId?: string;
  channelId?: string;
  channelConfig?: Record<string, unknown>;
}

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    text?: string;
    caption?: string;
    chat: {
      id: number;
      type: string;
    };
    from?: {
      id: number;
      first_name: string;
      last_name?: string;
      username?: string;
    };
    contact?: {
      phone_number: string;
      first_name?: string;
      last_name?: string;
      user_id?: number;
    };
    photo?: Array<{
      file_id: string;
      width?: number;
      height?: number;
      file_size?: number;
    }>;
    document?: {
      file_id: string;
      file_name?: string;
      mime_type?: string;
      file_size?: number;
    };
  };
  callback_query?: {
    id: string;
    data?: string;
    from: {
      id: number;
      first_name: string;
      last_name?: string;
      username?: string;
    };
    message?: {
      message_id: number;
      chat: {
        id: number;
        type: string;
      };
    };
  };
}

@Injectable()
export class TelegramService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramService.name);
  private isPolling = false;
  private pollingAbortController: AbortController | null = null;
  private readonly lastTypingSentAt = new Map<string, number>();

  constructor(
    private readonly ticketsService: TicketsService,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    const token = this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    const mode = this.configService.get<string>('TELEGRAM_MODE') || 'polling';

    if (!token) {
      this.logger.warn(
        'TELEGRAM_BOT_TOKEN chưa được cấu hình, bỏ qua Telegram Bot.',
      );
      return;
    }

    if (mode === 'polling') {
      this.logger.log(
        'Khởi chạy Telegram Bot ở chế độ Long Polling (kết nối trực tiếp, bền bỉ)...',
      );
      void this.startPolling(token);
    } else {
      this.logger.log(
        `Telegram Bot được cấu hình ở chế độ Webhook (mode=${mode}).`,
      );
    }
  }

  onModuleDestroy(): void {
    this.stopPolling();
  }

  private stopPolling(): void {
    if (this.isPolling) {
      this.isPolling = false;
      if (this.pollingAbortController) {
        this.pollingAbortController.abort();
        this.pollingAbortController = null;
      }
      this.logger.log('Đã dừng Telegram Long Polling.');
    }
  }

  private async startPolling(token: string): Promise<void> {
    this.isPolling = true;
    this.pollingAbortController = new AbortController();

    // 1. Gỡ bỏ Webhook cũ trên Telegram để Telegram cho phép nhận tin qua getUpdates
    try {
      const deleteWebhookUrl = `https://api.telegram.org/bot${token}/deleteWebhook?drop_pending_updates=false`;
      const delRes = await fetch(deleteWebhookUrl);
      const delJson = (await delRes.json()) as {
        ok: boolean;
        description?: string;
      };
      if (delJson.ok) {
        this.logger.log(
          'Đã gỡ Webhook cũ trên Telegram thành công, chuyển sang nhận tin qua Long Polling.',
        );
      } else {
        this.logger.warn(`Không thể gỡ Webhook cũ: ${delJson.description}`);
      }
    } catch (err) {
      this.logger.warn(
        `Lỗi khi gọi deleteWebhook Telegram: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    // 2. Vòng lặp Long Polling kéo tin nhắn
    let offset = 0;
    const pollLoop = async () => {
      while (this.isPolling) {
        try {
          const url = `https://api.telegram.org/bot${token}/getUpdates?offset=${offset}&timeout=20`;
          const response = await fetch(url, {
            signal: this.pollingAbortController?.signal,
          });

          if (!response.ok) {
            this.logger.warn(
              `Telegram getUpdates HTTP status ${response.status}`,
            );
            await new Promise((resolve) => setTimeout(resolve, 3000));
            continue;
          }

          const data = (await response.json()) as {
            ok: boolean;
            result?: TelegramUpdate[];
            description?: string;
          };

          if (data.ok && Array.isArray(data.result)) {
            const pollingTenantId =
              this.configService.get<string>('TELEGRAM_TENANT_ID')?.trim() ||
              undefined;
            const pollingChannelId =
              this.configService.get<string>('TELEGRAM_CHANNEL_ID')?.trim() ||
              undefined;
            const pollingContext: TelegramUpdateContext | undefined =
              pollingTenantId
                ? {
                    botToken: token,
                    tenantId: pollingTenantId,
                    channelId: pollingChannelId,
                  }
                : undefined;
            for (const update of data.result) {
              if (!this.isPolling) break;
              offset = Math.max(offset, update.update_id + 1);
              try {
                await this.handleUpdate(update, pollingContext);
              } catch (handleErr) {
                this.logger.error(
                  `Lỗi xử lý Telegram update ${update.update_id}: ${handleErr instanceof Error ? handleErr.message : String(handleErr)}`,
                );
              }
            }
          } else {
            this.logger.warn(
              `Telegram getUpdates không thành công: ${data.description}`,
            );
            await new Promise((resolve) => setTimeout(resolve, 3000));
          }
        } catch (err: unknown) {
          if (!this.isPolling) break;
          if (err instanceof Error && err.name === 'AbortError') break;

          this.logger.debug(
            `Telegram polling gián đoạn: ${err instanceof Error ? err.message : String(err)}. Thử lại sau 3s...`,
          );
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      }
    };

    void pollLoop();
  }

  async sendTelegramMessage(
    token: string,
    chatId: number,
    text: string,
    replyMarkup?: Record<string, unknown>,
  ): Promise<void> {
    const htmlText = formatTelegramHtml(text);
    const maxAttempts = 3;
    let lastReason = 'UNKNOWN';

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          signal: AbortSignal.timeout(15000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: htmlText,
            parse_mode: 'HTML',
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          }),
        });
        const payload = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          description?: string;
        };
        if (response.ok && payload.ok === true) {
          return;
        }
        lastReason = `HTTP_${response.status}:${payload.description || 'no_desc'}`;

        // Fallback sang plain text nếu Telegram từ chối định dạng HTML (400)
        if (response.status === 400) {
          const fallbackRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            signal: AbortSignal.timeout(15000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text,
              ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
            }),
          });
          const fallbackPayload = (await fallbackRes.json().catch(() => ({}))) as {
            ok?: boolean;
            description?: string;
          };
          if (fallbackRes.ok && fallbackPayload.ok === true) {
            return;
          }
          lastReason = `FALLBACK_HTTP_${fallbackRes.status}:${fallbackPayload.description || 'no_desc'}`;
          // Nếu lỗi 400 do payload (VD URL button không hợp lệ) thì không retry vô ích
          break;
        }
      } catch (err) {
        const code =
          (err as { cause?: { code?: string }; code?: string })?.cause?.code ||
          (err as { code?: string })?.code ||
          (err instanceof Error ? err.name : 'NETWORK_ERR');
        lastReason = `NET_${code}`;
      }

      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 450 * attempt));
      }
    }

    // Never expose the bot token in logs
    this.logger.warn(
      `[TELEGRAM SEND FAILED] chat_id=${chatId}; reason=${lastReason}`,
    );
    throw new Error('TELEGRAM_DELIVERY_FAILED');
  }

  async sendTelegramPhoto(
    token: string,
    chatId: number,
    photo: string,
    caption?: string,
    replyMarkup?: Record<string, unknown>,
  ): Promise<void> {
    const cleanCaption = (caption ?? '').trim();
    const captionFits = cleanCaption.length <= 950;
    const inlineCaption = captionFits ? cleanCaption : '';
    const parsed = parseInlineDataUri(photo);

    if (!parsed && !/^https?:\/\//i.test(photo)) {
      if (cleanCaption) {
        await this.sendTelegramMessage(token, chatId, cleanCaption, replyMarkup);
      }
      return;
    }

    void this.sendChatAction(token, chatId, 'upload_photo');

    try {
      if (parsed) {
        const endpoint = parsed.isImage ? 'sendPhoto' : 'sendDocument';
        const fieldName = parsed.isImage ? 'photo' : 'document';
        const buildForm = (useHtml: boolean) => {
          const form = new FormData();
          form.append('chat_id', String(chatId));
          form.append(
            fieldName,
            new Blob([new Uint8Array(parsed.buffer)], { type: parsed.mime }),
            `attachment.${parsed.ext}`,
          );
          if (inlineCaption) {
            form.append(
              'caption',
              useHtml ? formatTelegramHtml(inlineCaption) : inlineCaption,
            );
            if (useHtml) form.append('parse_mode', 'HTML');
          }
          if (captionFits && replyMarkup) {
            form.append('reply_markup', JSON.stringify(replyMarkup));
          }
          return form;
        };

        const response = await fetch(
          `https://api.telegram.org/bot${token}/${endpoint}`,
          {
            method: 'POST',
            signal: AbortSignal.timeout(25000),
            body: buildForm(true),
          },
        );
        const payload = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
        };
        if (!response.ok || payload.ok !== true) {
          const fallbackRes = await fetch(
            `https://api.telegram.org/bot${token}/${endpoint}`,
            {
              method: 'POST',
              signal: AbortSignal.timeout(25000),
              body: buildForm(false),
            },
          );
          const fallbackPayload = (await fallbackRes
            .json()
            .catch(() => ({}))) as { ok?: boolean };
          if (!fallbackRes.ok || fallbackPayload.ok !== true) {
            throw new Error('TELEGRAM_DELIVERY_FAILED');
          }
        }
      } else {
        const isPdf = /\.pdf(\?.*)?$/i.test(photo);
        const endpoint = isPdf ? 'sendDocument' : 'sendPhoto';
        const fieldName = isPdf ? 'document' : 'photo';
        const buildJson = (useHtml: boolean) =>
          JSON.stringify({
            chat_id: chatId,
            [fieldName]: photo,
            ...(inlineCaption
              ? {
                  caption: useHtml
                    ? formatTelegramHtml(inlineCaption)
                    : inlineCaption,
                  ...(useHtml ? { parse_mode: 'HTML' } : {}),
                }
              : {}),
            ...(captionFits && replyMarkup ? { reply_markup: replyMarkup } : {}),
          });

        const response = await fetch(
          `https://api.telegram.org/bot${token}/${endpoint}`,
          {
            method: 'POST',
            signal: AbortSignal.timeout(20000),
            headers: { 'Content-Type': 'application/json' },
            body: buildJson(true),
          },
        );
        const payload = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
        };
        if (!response.ok || payload.ok !== true) {
          const fallbackRes = await fetch(
            `https://api.telegram.org/bot${token}/${endpoint}`,
            {
              method: 'POST',
              signal: AbortSignal.timeout(20000),
              headers: { 'Content-Type': 'application/json' },
              body: buildJson(false),
            },
          );
          const fallbackPayload = (await fallbackRes
            .json()
            .catch(() => ({}))) as { ok?: boolean };
          if (!fallbackRes.ok || fallbackPayload.ok !== true) {
            throw new Error('TELEGRAM_DELIVERY_FAILED');
          }
        }
      }

      if (!captionFits && cleanCaption) {
        await this.sendTelegramMessage(token, chatId, cleanCaption, replyMarkup);
      }
    } catch {
      // Never expose a fetch error containing the bot token in its URL.
      throw new Error('TELEGRAM_DELIVERY_FAILED');
    }
  }

  async sendChatAction(
    token: string,
    chatId: number,
    action: 'typing' | 'upload_photo' = 'typing',
  ): Promise<void> {
    try {
      await fetch(`https://api.telegram.org/bot${token}/sendChatAction`, {
        method: 'POST',
        signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, action }),
      });
    } catch {
      // Bỏ qua lỗi trạng thái đang nhập (non-critical)
    }
  }

  async answerCallbackQuery(
    token: string,
    callbackQueryId: string,
    text?: string,
  ): Promise<void> {
    try {
      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callback_query_id: callbackQueryId,
          ...(text ? { text } : {}),
        }),
      });
    } catch {
      // Bỏ qua lỗi answerCallbackQuery
    }
  }

  async editMessageText(
    token: string,
    chatId: number,
    messageId: number,
    text: string,
    replyMarkup?: Record<string, unknown>,
  ): Promise<void> {
    try {
      await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          message_id: messageId,
          text: formatTelegramHtml(text),
          parse_mode: 'HTML',
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
      });
    } catch {
      // Fallback không làm gián đoạn luồng
    }
  }

  async setMyCommands(token: string): Promise<boolean> {
    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commands: TELEGRAM_BOT_COMMANDS }),
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean } | null;
      return Boolean(response.ok && payload?.ok);
    } catch {
      return false;
    }
  }

  private async resolveBrandAndMenu(context?: TelegramUpdateContext): Promise<{
    brandName: string;
    menu: ReturnType<typeof parseTelegramMenuConfig>;
  }> {
    let brandName = 'HelpDesk+';
    let channelCfg: Record<string, unknown> | null = context?.channelConfig ?? null;

    if (context?.tenantId && typeof this.dataSource?.query === 'function') {
      try {
        const tenantRows: Array<{ name: string | null }> = await this.dataSource.query(
          `SELECT name FROM public.tenants WHERE tenant_id = $1 LIMIT 1`,
          [context.tenantId],
        );
        if (tenantRows[0]?.name?.trim()) {
          brandName = tenantRows[0].name.trim();
        }
        if (!channelCfg) {
          const chRows = await withTenant(this.dataSource, context.tenantId, (manager) =>
            manager.getRepository(Channel).find({
              where: { tenant_id: context.tenantId, channel_type: 'telegram' },
            }),
          );
          const ch = chRows.find((c) => Boolean(c.config_json)) ?? chRows[0];
          if (ch?.config_json) {
            channelCfg = decryptChannelConfigSecrets(
              JSON.parse(ch.config_json) as Record<string, unknown>,
            );
          }
        }
      } catch {
        // Fallback mặc định an toàn trong unit test
      }
    }

    return {
      brandName,
      menu: parseTelegramMenuConfig(channelCfg),
    };
  }

  private async resolveTelegramDeliveryForTicket(
    tenantId: string,
    ticketId: string,
  ): Promise<{
    botToken: string;
    chatId: number;
    ticketCode: string;
    brandName: string;
    alreadyRated: boolean;
  } | null> {
    if (typeof this.dataSource?.query !== 'function') return null;
    try {
      const tenantRows: Array<{ name: string | null }> = await this.dataSource.query(
        `SELECT name FROM public.tenants WHERE tenant_id = $1 LIMIT 1`,
        [tenantId],
      );
      const brandName = tenantRows[0]?.name?.trim() || 'HelpDesk+';

      const data = await withTenant(this.dataSource, tenantId, async (manager) => {
        const rows: Array<{
          ticket_code: string;
          csat_rating: number | null;
          telegram_chat_id: string | null;
          last_active_channel: string | null;
          origin_channel: string | null;
        }> = await manager.query(
          `SELECT t.ticket_code, t.csat_rating, u.telegram_chat_id,
                  t.last_active_channel, c.channel_type AS origin_channel
           FROM public.tickets t
           JOIN public.users u ON u.user_id = t.customer_id
           LEFT JOIN public.channels c ON c.channel_id = t.channel_id
           WHERE t.ticket_id = $1 AND t.tenant_id = $2
           LIMIT 1`,
          [ticketId, tenantId],
        );
        const row = rows[0];
        if (!row?.telegram_chat_id || !/^\d+$/.test(row.telegram_chat_id)) {
          return null;
        }
        const tgChannels = await manager.getRepository(Channel).find({
          where: { tenant_id: tenantId, channel_type: 'telegram' },
        });
        const configured = tgChannels.find((c) => Boolean(c.config_json)) ?? tgChannels[0];
        let botToken = this.configService.get<string>('TELEGRAM_BOT_TOKEN')?.trim() || '';
        if (configured?.config_json) {
          try {
            const dec = decryptChannelConfigSecrets(
              JSON.parse(configured.config_json) as Record<string, unknown>,
            );
            const t =
              (typeof dec.telegram_bot_token === 'string' && dec.telegram_bot_token.trim()) ||
              (typeof dec.bot_token === 'string' && dec.bot_token.trim()) ||
              '';
            if (t) botToken = t;
          } catch {
            // giữ fallback
          }
        }
        if (!botToken) return null;
        return {
          botToken,
          chatId: parseInt(row.telegram_chat_id, 10),
          ticketCode: row.ticket_code,
          alreadyRated: Boolean(row.csat_rating),
          isTelegramActive:
            row.last_active_channel === 'telegram' || row.origin_channel === 'telegram',
        };
      });

      if (!data || !data.isTelegramActive) return null;
      return {
        botToken: data.botToken,
        chatId: data.chatId,
        ticketCode: data.ticketCode,
        brandName,
        alreadyRated: data.alreadyRated,
      };
    } catch {
      return null;
    }
  }

  /** Gửi hiệu ứng "đang nhập..." sang Telegram (rate-limit 4 giây/ticket để không spam API) */
  async sendTypingForTicket(tenantId: string, ticketId: string): Promise<void> {
    const now = Date.now();
    const last = this.lastTypingSentAt.get(ticketId) ?? 0;
    if (now - last < 4000) return;
    this.lastTypingSentAt.set(ticketId, now);

    const target = await this.resolveTelegramDeliveryForTicket(tenantId, ticketId);
    if (!target) return;
    await this.sendChatAction(target.botToken, target.chatId, 'typing');
  }

  /** Khi nhân viên bấm Đóng vé trên HelpDesk+, tự báo trên Telegram kèm 5 nút đánh giá sao */
  async notifyTicketClosedWithCsat(tenantId: string, ticketId: string): Promise<void> {
    const target = await this.resolveTelegramDeliveryForTicket(tenantId, ticketId);
    if (!target || target.alreadyRated) return;
    await this.sendTelegramMessage(
      target.botToken,
      target.chatId,
      `✅ Phiên hỗ trợ **${target.ticketCode}** đã được **${target.brandName}** hoàn tất.\n\nCảm ơn bạn đã tin tưởng! Bạn vui lòng chấm điểm mức độ hài lòng bên dưới để chúng tôi phục vụ tốt hơn nhé:`,
      buildCsatRatingKeyboard(ticketId),
    ).catch(() => undefined);
  }

  /** Tải ảnh từ Telegram về dạng Data URI (giới hạn 3MB) để không bao giờ lộ Bot Token ra Frontend */
  private async downloadTelegramImageAsDataUri(
    token: string,
    fileId: string,
    fallbackMime = 'image/jpeg',
  ): Promise<string | null> {
    try {
      const infoRes = await fetch(
        `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
        { signal: AbortSignal.timeout(8000) },
      );
      const info = (await infoRes.json()) as {
        ok?: boolean;
        result?: { file_path?: string; file_size?: number };
      };
      const filePath = info.result?.file_path;
      const fileSize = info.result?.file_size ?? 0;
      if (!info.ok || !filePath || fileSize > 3_000_000) {
        return null;
      }

      const fileRes = await fetch(
        `https://api.telegram.org/file/bot${token}/${filePath}`,
        { signal: AbortSignal.timeout(15000) },
      );
      if (!fileRes.ok) return null;
      const buf = Buffer.from(await fileRes.arrayBuffer());
      if (buf.byteLength > 3_000_000) return null;

      const ext = filePath.split('.').pop()?.toLowerCase();
      const mime =
        ext === 'png'
          ? 'image/png'
          : ext === 'webp'
            ? 'image/webp'
            : ext === 'gif'
              ? 'image/gif'
              : fallbackMime;
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  private normalizePhone(raw?: string | null): string | null {
    if (!raw) return null;
    const digits = raw.replace(/[^\d+]/g, '');
    if (!digits) return null;
    if (digits.startsWith('+84') && digits.length >= 11) {
      return `0${digits.slice(3)}`;
    }
    if (digits.startsWith('84') && digits.length >= 10 && digits.length <= 12) {
      return `0${digits.slice(2)}`;
    }
    return digits;
  }

  private buildLinkKeyboard() {
    return {
      keyboard: [[{ text: '📱 Chia sẻ SĐT liên kết tài khoản', request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    };
  }

  private extractInlineEmail(text: string): string | null {
    const match = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (!match) return null;
    const candidate = match[0].trim().toLowerCase();
    if (!isEmail(candidate) || /@telegram\.(org|local)$/i.test(candidate)) {
      return null;
    }
    return candidate;
  }

  private isIdentityOnlyMessage(text: string, extractedEmail: string | null): boolean {
    const trimmed = text.trim();
    if (extractedEmail) {
      // Nếu có dấu hỏi hoặc từ khóa hỏi/báo sự cố thực sự -> coi là vừa cung cấp email vừa hỏi
      const hasSupportQuestion =
        /[?？]/.test(trimmed) ||
        /(bảo hành|bao hanh|đổi trả|doi tra|đơn hàng|don hang|thanh toán|thanh toan|trừ tiền|tru tien|bị lỗi|bi loi|hỏng|hong|rè|giao hàng|giao hang|hỗ trợ|ho tro|kiểm tra|kiem tra|tại sao|tai sao|bao lâu|bao lau|như thế nào|nhu the nao|giúp tôi|giup toi|giúp mình|giup minh)/i.test(
          trimmed,
        );
      if (hasSupportQuestion) return false;

      const escaped = extractedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const remainder = trimmed
        .replace(new RegExp(escaped, 'ig'), ' ')
        .replace(
          /\b(email|e-mail|mail|gmail|của|cua|tôi|toi|mình|minh|em|anh|chị|chi|là|la|đây|day|nhé|nhe|ạ|a|nha|vâng|vang|dạ|da|ok|oke|gửi|gui|shop|liên|lien|kết|ket|tài|tai|khoản|khoan|thôi|thoi|dùng|dung|xài|xai|này|nay|nè|ne|nhá|nha|đi|di|đổi|doi|sang|qua|chuyển|chuyen|nhập|nhap|cập|cap|nhật|nhat|nhận|nhan|lấy|lay|theo|với|voi|như|nhu|nữa|nua|luôn|luon)\b/giu,
          ' ',
        )
        .replace(/[:;,.\-!?()[\]"']/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return remainder.length < 15;
    }
    return /^\+?\d[\d\s.-]{7,15}$/.test(trimmed);
  }

  private async linkTelegramIdentity(
    update: TelegramUpdate,
    identity: { email?: string | null; phone?: string | null },
    context?: TelegramUpdateContext,
    silentConfirm = false,
  ): Promise<void> {
    const message = update.message;
    const telegramUserId = message?.from?.id;
    if (!message || !telegramUserId) return;

    const telegramUserIdText = String(telegramUserId);
    const chatIdText = message.chat.type === 'private' ? String(message.chat.id) : null;
    const senderName =
      [message.from?.first_name, message.from?.last_name]
        .filter(Boolean)
        .join(' ')
        .trim() || 'Telegram Customer';
    const cleanEmail = identity.email?.trim().toLowerCase() || null;
    const cleanPhone = this.normalizePhone(identity.phone);

    const run = async (manager: import('typeorm').EntityManager) => {
      const userRepo = manager.getRepository(User);
      const currentTgUser = await userRepo.findOne({
        where: {
          telegram_user_id: telegramUserIdText,
          ...(context?.tenantId ? { tenant_id: context.tenantId } : {}),
        },
      });

      const matchQb = userRepo
        .createQueryBuilder('u')
        .innerJoin('u.role', 'role')
        .where("LOWER(role.role_name) = 'customer'");
      if (cleanEmail && cleanPhone) {
        matchQb.andWhere('(LOWER(u.email) = :email OR u.phone = :phone)', {
          email: cleanEmail,
          phone: cleanPhone,
        });
      } else if (cleanEmail) {
        matchQb.andWhere('LOWER(u.email) = :email', { email: cleanEmail });
      } else if (cleanPhone) {
        matchQb.andWhere('u.phone = :phone', { phone: cleanPhone });
      } else {
        return null;
      }
      if (context?.tenantId) {
        matchQb.andWhere('u.tenant_id = :tenantId', { tenantId: context.tenantId });
      }
      const existingOwner = await matchQb.getOne();

      const tenantClause = context?.tenantId ? 'AND tenant_id = $2' : '';

      if (existingOwner && (!currentTgUser || existingOwner.user_id !== currentTgUser.user_id)) {
        // Kiểm tra xem tài khoản đích (Web/Email) đã có ticket đang mở chưa
        const ownerOpenRows: Array<{ ticket_id: string; ticket_code: string }> =
          await manager.query(
            `SELECT ticket_id, ticket_code
             FROM public.tickets
             WHERE customer_id = $1 ${tenantClause}
               AND status IN ('new', 'open', 'pending')
             ORDER BY created_at DESC
             LIMIT 1`,
            context?.tenantId
              ? [existingOwner.user_id, context.tenantId]
              : [existingOwner.user_id],
          );
        const ownerOpenTicket = ownerOpenRows[0] ?? null;

        // Hợp nhất hồ sơ Telegram vào đúng khách hàng Web/Email hiện có
        if (currentTgUser) {
          if (ownerOpenTicket) {
            const tgOpenRows: Array<{ ticket_id: string }> = await manager.query(
              `SELECT ticket_id
               FROM public.tickets
               WHERE customer_id = $1 ${tenantClause}
                 AND status IN ('new', 'open', 'pending')`,
              context?.tenantId
                ? [currentTgUser.user_id, context.tenantId]
                : [currentTgUser.user_id],
            );
            const dupIds = tgOpenRows.map((r) => r.ticket_id);
            if (dupIds.length > 0) {
              await manager.query(
                `UPDATE public.ticket_messages
                 SET ticket_id = $1,
                     sender_id = CASE WHEN sender_id = $2 THEN $3 ELSE sender_id END,
                     source_channel = COALESCE(source_channel, 'telegram')
                 WHERE ticket_id = ANY($4::uuid[])`,
                [ownerOpenTicket.ticket_id, currentTgUser.user_id, existingOwner.user_id, dupIds],
              );
              await manager.query(
                `UPDATE public.telegram_processed_updates
                 SET ticket_id = $1
                 WHERE ticket_id = ANY($2::uuid[])`,
                [ownerOpenTicket.ticket_id, dupIds],
              );
              await manager.query(
                `UPDATE public.email_processed_messages
                 SET ticket_id = $1
                 WHERE ticket_id = ANY($2::uuid[])`,
                [ownerOpenTicket.ticket_id, dupIds],
              );
              await manager.query(
                `DELETE FROM public.tickets
                 WHERE ticket_id = ANY($1::uuid[])`,
                [dupIds],
              );
              await manager.query(
                `UPDATE public.tickets
                 SET last_active_channel = 'telegram'
                 WHERE ticket_id = $1`,
                [ownerOpenTicket.ticket_id],
              );
            }
          }

          await manager.query(
            `UPDATE public.tickets
             SET customer_id = $1
             WHERE customer_id = $2 ${context?.tenantId ? 'AND tenant_id = $3' : ''}`,
            context?.tenantId
              ? [existingOwner.user_id, currentTgUser.user_id, context.tenantId]
              : [existingOwner.user_id, currentTgUser.user_id],
          );
          await manager.query(
            `UPDATE public.ticket_messages
             SET sender_id = $1
             WHERE sender_id = $2 ${context?.tenantId ? 'AND tenant_id = $3' : ''}`,
            context?.tenantId
              ? [existingOwner.user_id, currentTgUser.user_id, context.tenantId]
              : [existingOwner.user_id, currentTgUser.user_id],
          );
          await userRepo.update(
            { user_id: currentTgUser.user_id },
            { telegram_user_id: null, telegram_chat_id: null },
          );
        }

        const phoneToCarry = cleanPhone || currentTgUser?.phone || null;
        await userRepo.update(
          { user_id: existingOwner.user_id },
          {
            telegram_user_id: telegramUserIdText,
            telegram_chat_id: chatIdText,
            ...(phoneToCarry && !existingOwner.phone ? { phone: phoneToCarry } : {}),
            ...(cleanEmail && !existingOwner.email ? { email: cleanEmail } : {}),
          },
        );

        let activeCode = ownerOpenTicket?.ticket_code ?? null;
        if (!activeCode) {
          const latestOpen: Array<{ ticket_code: string }> = await manager.query(
            `SELECT ticket_code
             FROM public.tickets
             WHERE customer_id = $1 ${tenantClause}
               AND status IN ('new', 'open', 'pending')
             ORDER BY created_at DESC
             LIMIT 1`,
            context?.tenantId
              ? [existingOwner.user_id, context.tenantId]
              : [existingOwner.user_id],
          );
          activeCode = latestOpen[0]?.ticket_code ?? null;
        }

        return { merged: true, label: cleanEmail || cleanPhone, activeTicketCode: activeCode };
      }

      if (currentTgUser) {
        await userRepo.update(
          { user_id: currentTgUser.user_id },
          {
            ...(cleanEmail ? { email: cleanEmail, telegram_contact_email: cleanEmail } : {}),
            ...(cleanPhone ? { phone: cleanPhone } : {}),
            ...(chatIdText ? { telegram_chat_id: chatIdText } : {}),
          },
        );
        const latestOpen: Array<{ ticket_code: string }> = await manager.query(
          `SELECT ticket_code
           FROM public.tickets
           WHERE customer_id = $1 ${tenantClause}
             AND status IN ('new', 'open', 'pending')
           ORDER BY created_at DESC
           LIMIT 1`,
          context?.tenantId
            ? [currentTgUser.user_id, context.tenantId]
            : [currentTgUser.user_id],
        );
        return {
          merged: false,
          label: cleanEmail || cleanPhone,
          activeTicketCode: latestOpen[0]?.ticket_code ?? null,
        };
      }

      const customerRole = await manager
        .getRepository(Role)
        .findOne({ where: { role_name: 'customer' } });
      if (!customerRole) return null;

      await userRepo
        .createQueryBuilder()
        .insert()
        .values({
          ...(context?.tenantId ? { tenant_id: context.tenantId } : {}),
          full_name: senderName,
          email: cleanEmail,
          phone: cleanPhone,
          telegram_user_id: telegramUserIdText,
          telegram_contact_email: cleanEmail,
          telegram_chat_id: chatIdText,
          role_id: customerRole.role_id,
          status: 'active',
        })
        .orIgnore()
        .execute();

      return { merged: false, label: cleanEmail || cleanPhone, activeTicketCode: null };
    };

    const result = context?.tenantId
      ? await withTenant(this.dataSource, context.tenantId, run)
      : await this.dataSource.transaction(run);

    if (silentConfirm) return;

    const token =
      context?.botToken?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    if (token && message.chat.id && result) {
      const ticketNote = result.activeTicketCode
        ? `\n🎫 Phiên đang hoạt động: ${result.activeTicketCode}`
        : '';
      const confirmText = result.merged
        ? `✅ Đã xác nhận ${result.label} và hợp nhất toàn bộ hội thoại Web / Email / Telegram vào chung 1 phiên!${ticketNote}\nBạn có thể tiếp tục nhắn yêu cầu hỗ trợ ngay tại đây.`
        : `✅ Đã lưu thông tin liên kết ${result.label} cho tài khoản của bạn!${ticketNote}\nTừ nay khi bạn nhắn trên Web, Email hoặc Telegram bằng đúng thông tin này, hệ thống sẽ tự động gộp chung vào 1 phiên hỗ trợ.`;
      await this.sendTelegramMessage(token, message.chat.id, confirmText, {
        remove_keyboard: true,
      }).catch(() => this.logger.warn('Telegram link confirmation failed'));
    }
  }

  async handleUpdate(
    update: TelegramUpdate,
    context?: TelegramUpdateContext,
  ): Promise<void> {
    if (update.callback_query) {
      await this.handleCallbackQuery(update, context);
      return;
    }

    const message = update.message;
    if (!message) return;

    if (message.contact?.phone_number) {
      if (
        message.contact.user_id &&
        message.from?.id &&
        message.contact.user_id !== message.from.id
      ) {
        const token =
          context?.botToken?.trim() ||
          this.configService.get<string>('TELEGRAM_BOT_TOKEN');
        if (token && message.chat.id) {
          await this.sendTelegramMessage(
            token,
            message.chat.id,
            '⚠️ Vui lòng chia sẻ chính số điện thoại của tài khoản Telegram này (không chuyển tiếp danh bạ người khác).',
          ).catch(() => {});
        }
        return;
      }
      await this.linkTelegramIdentity(
        update,
        { phone: message.contact.phone_number },
        context,
      );
      return;
    }

    const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;
    const hasImageDoc = Boolean(
      message.document?.file_id &&
        message.document.mime_type?.startsWith('image/'),
    );

    if (!message.text && !hasPhoto && !hasImageDoc) {
      this.logger.debug('Bỏ qua Telegram update không có nội dung text hoặc ảnh');
      return;
    }

    this.logger.log(
      `Telegram update_id=${update.update_id}, ` +
        `message_id=${message.message_id}, ` +
        `chat_id=${message.chat.id}` +
        (context?.channelId ? `, channel_id=${context.channelId}` : '') +
        (context?.tenantId ? `, tenant_id=${context.tenantId}` : ''),
    );
    await this.createTicketFromTelegram(update, context);
  }

  private async sendWelcomeMenu(
    chatId: number,
    firstName: string | undefined,
    telegramUserId: number | undefined,
    context?: TelegramUpdateContext,
  ): Promise<void> {
    const token =
      context?.botToken?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    if (!token || !chatId) return;

    const { brandName, menu } = await this.resolveBrandAndMenu(context);
    let hasLinkedIdentity = false;
    if (telegramUserId && typeof this.dataSource?.query === 'function') {
      try {
        const findUser = async (manager: import('typeorm').EntityManager) =>
          manager.getRepository(User).findOne({
            where: {
              telegram_user_id: String(telegramUserId),
              ...(context?.tenantId ? { tenant_id: context.tenantId } : {}),
            },
          });
        const existing = context?.tenantId
          ? await withTenant(this.dataSource, context.tenantId, findUser)
          : await this.dataSource.transaction(findUser);
        hasLinkedIdentity = Boolean(
          existing &&
            ((existing.email && !/@telegram\.(org|local)$/i.test(existing.email)) ||
              existing.phone),
        );
      } catch {
        hasLinkedIdentity = false;
      }
    }

    const intro =
      menu.welcome_message ||
      `👋 Xin chào **${firstName || 'quý khách'}**!\n\nChào mừng bạn đến với kênh hỗ trợ đa kênh của **${brandName}**.`;
    const linkHint = hasLinkedIdentity
      ? `\n\nChọn nhanh một mục bên dưới hoặc nhắn trực tiếp câu hỏi/gửi ảnh sản phẩm để được hỗ trợ ngay nhé!`
      : `\n\n📧 Để gộp chung lịch sử hỗ trợ với Web & Email, bạn có thể nhắn trực tiếp **địa chỉ Email** (vd: \`tenban@gmail.com\`) hoặc bấm nút **📱 Chia sẻ SĐT liên kết** bên dưới.\n\n📌 Chọn nhanh một mục bên dưới hoặc nhắn trực tiếp câu hỏi ngay bây giờ:`;

    // 1. Gửi thẻ Menu tương tác Inline Keyboard
    await this.sendTelegramMessage(
      token,
      chatId,
      `${intro}${linkHint}`,
      buildMainInlineMenu(menu.menu_buttons, menu.shop_url, brandName),
    ).catch(() => this.logger.warn('Telegram inline menu delivery failed'));

    // 2. Bật khung bàn phím nhanh cố định phía dưới ô chat
    await this.sendTelegramMessage(
      token,
      chatId,
      `🧭 Bạn cũng có thể bấm nhanh các nút tiện ích ở bàn phím bên dưới hoặc gõ \`/menu\` bất cứ lúc nào.`,
      buildMainReplyKeyboard(menu.menu_buttons, !hasLinkedIdentity),
    ).catch(() => undefined);
  }

  private async findCustomerActiveTicket(
    telegramUserId: number,
    context?: TelegramUpdateContext,
  ): Promise<{
    customer: User;
    ticket: Ticket | null;
  } | null> {
    if (typeof this.dataSource?.query !== 'function') return null;
    const run = async (manager: import('typeorm').EntityManager) => {
      const customer = await manager.getRepository(User).findOne({
        where: {
          telegram_user_id: String(telegramUserId),
          ...(context?.tenantId ? { tenant_id: context.tenantId } : {}),
        },
      });
      if (!customer) return null;

      const ticket = await manager
        .getRepository(Ticket)
        .createQueryBuilder('t')
        .leftJoinAndSelect('t.assigned_agent', 'agent')
        .where('t.customer_id = :customerId', { customerId: customer.user_id })
        .andWhere(
          context?.tenantId ? 't.tenant_id = :tenantId' : '1=1',
          context?.tenantId ? { tenantId: context.tenantId } : {},
        )
        .andWhere("t.status IN ('new', 'open', 'pending')")
        .orderBy('t.created_at', 'DESC')
        .getOne();

      return { customer, ticket };
    };
    return context?.tenantId
      ? withTenant(this.dataSource, context.tenantId, run)
      : this.dataSource.transaction(run);
  }

  private async handleStatusAction(
    chatId: number,
    telegramUserId: number,
    context?: TelegramUpdateContext,
  ): Promise<void> {
    const token =
      context?.botToken?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    if (!token) return;

    const found = await this.findCustomerActiveTicket(telegramUserId, context);
    if (!found?.ticket) {
      await this.sendTelegramMessage(
        token,
        chatId,
        '📋 Hiện tại bạn chưa có phiếu hỗ trợ nào đang mở.\nBạn cứ nhắn câu hỏi hoặc chọn mục trong `/menu` để bắt đầu phiên hỗ trợ mới nhé!',
      ).catch(() => undefined);
      return;
    }

    const t = found.ticket;
    const statusMap: Record<string, string> = {
      new: 'Mới tiếp nhận',
      open: 'Đang xử lý',
      pending: 'Chờ phản hồi',
      resolved: 'Đã giải quyết',
      closed: 'Đã đóng',
    };
    const priorityMap: Record<string, string> = {
      urgent: '🔥 Khẩn cấp (URGENT)',
      high: 'Cao',
      medium: 'Trung bình',
      low: 'Thấp',
    };
    const assignee = t.assigned_agent?.full_name || 'Đang điều phối nhân viên CSKH';
    const linkedEmail =
      found.customer.email && !/@telegram\.(org|local)$/i.test(found.customer.email)
        ? found.customer.email
        : 'Chưa liên kết (nhắn email để đồng bộ Web/Email)';

    await this.sendTelegramMessage(
      token,
      chatId,
      `📋 **Trạng thái phiếu hỗ trợ hiện tại**\n• Mã vé: **${t.ticket_code}**\n• Trạng thái: **${statusMap[t.status] || t.status}**\n• Mức ưu tiên: **${priorityMap[t.priority] || t.priority}**\n• Phụ trách: ${assignee}\n• Email đồng bộ: \`${linkedEmail}\``,
      {
        inline_keyboard: [
          [
            { text: '👨‍💻 Yêu cầu gặp nhân viên', callback_data: `hd:human:${t.ticket_id}` },
            { text: '✅ Kết thúc & Đánh giá', callback_data: `hd:close:${t.ticket_id}` },
          ],
        ],
      },
    ).catch(() => undefined);
  }

  private async handleOrderAction(
    chatId: number,
    telegramUserId: number,
    context?: TelegramUpdateContext,
  ): Promise<void> {
    const token =
      context?.botToken?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    if (!token) return;

    let ordersText = '';
    if (context?.tenantId && typeof this.dataSource?.query === 'function') {
      try {
        const rows = await withTenant(this.dataSource, context.tenantId, async (manager) => {
          const user = await manager.getRepository(User).findOne({
            where: { telegram_user_id: String(telegramUserId), tenant_id: context.tenantId },
            select: { external_customer_id: true },
          });
          if (!user?.external_customer_id) return [];
          return manager.query(
            `SELECT external_order_id, product_name, order_status, total_amount, currency
             FROM public.shop_orders
             WHERE tenant_id = $1 AND external_customer_id = $2
             ORDER BY updated_at DESC
             LIMIT 3`,
            [context.tenantId, user.external_customer_id],
          ) as Promise<
            Array<{
              external_order_id: string;
              product_name: string;
              order_status: string;
              total_amount: string;
              currency: string;
            }>
          >;
        });
        if (rows.length > 0) {
          ordersText =
            '\n\n🛍️ **Đơn hàng gần nhất của bạn:**\n' +
            rows
              .map(
                (o) =>
                  `• \`${o.external_order_id}\` — ${o.product_name} (${o.order_status})`,
              )
              .join('\n');
        }
      } catch {
        // Bỏ qua nếu không có đơn
      }
    }

    await this.sendTelegramMessage(
      token,
      chatId,
      `📦 **Tra cứu & Hỗ trợ đơn hàng**\nBạn vui lòng nhắn trực tiếp **mã đơn hàng** (ví dụ: \`NH-001\`) kèm vấn đề cần hỗ trợ (giao trễ, lỗi sản phẩm, đổi trả...) để hệ thống tự động tra cứu và hỗ trợ ngay nhé!${ordersText}`,
    ).catch(() => undefined);
  }

  private async handleHumanEscalation(
    chatId: number,
    telegramUserId: number,
    senderName: string,
    explicitTicketId: string | undefined,
    context?: TelegramUpdateContext,
  ): Promise<void> {
    const token =
      context?.botToken?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    const { brandName } = await this.resolveBrandAndMenu(context);

    const found = await this.findCustomerActiveTicket(telegramUserId, context);
    const targetTicketId = explicitTicketId || found?.ticket?.ticket_id;

    if (targetTicketId && found?.ticket && typeof this.dataSource?.query === 'function') {
      const updated = await (context?.tenantId
        ? withTenant(this.dataSource, context.tenantId, async (manager) => {
            const ticketRepo = manager.getRepository(Ticket);
            await ticketRepo.update(
              { ticket_id: targetTicketId, tenant_id: context.tenantId },
              {
                priority: 'urgent',
                is_urgent_bumped: true,
                ai_auto_reply_paused: true,
                auto_pilot_action: 'escalated_to_agent',
                last_active_channel: 'telegram',
              },
            );
            return this.ticketsService.findById(targetTicketId, manager, context.tenantId);
          })
        : Promise.resolve(null));

      if (updated) {
        this.ticketsService.publishTicketUpdated(updated);
        if (token) {
          await this.sendTelegramMessage(
            token,
            chatId,
            `🔥 Đã chuyển phiên **${updated.ticket_code}** lên mức ưu tiên **KHẨN CẤP (URGENT)** và tạm dừng Trợ lý AI.\n👨‍💻 Nhân viên CSKH của **${brandName}** đã nhận thông báo và sẽ phản hồi bạn ngay tại đây trong ít phút!`,
          ).catch(() => undefined);
        }
        return;
      }
    }

    // Nếu chưa có phiếu mở -> nhắc khách mô tả ngắn để tạo phiếu khẩn cấp
    if (token) {
      await this.sendTelegramMessage(
        token,
        chatId,
        `👨‍💻 Chào **${senderName}**, bạn vui lòng nhắn ngắn gọn vấn đề cần gặp nhân viên CSKH của **${brandName}** (kèm ảnh/mã đơn nếu có) — hệ thống sẽ mở phiếu ưu tiên và kết nối nhân viên trực tiếp ngay!`,
      ).catch(() => undefined);
    }
  }

  private async handleCloseAction(
    chatId: number,
    telegramUserId: number,
    explicitTicketId: string | undefined,
    context?: TelegramUpdateContext,
    editMessageId?: number,
  ): Promise<void> {
    const token =
      context?.botToken?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    if (!token) return;

    const found = await this.findCustomerActiveTicket(telegramUserId, context);
    const ticket = found?.ticket;
    const targetTicketId = explicitTicketId || ticket?.ticket_id;
    const ticketCode = ticket?.ticket_code || 'phiếu hỗ trợ';

    if (!targetTicketId) {
      await this.sendTelegramMessage(
        token,
        chatId,
        '✅ Hiện bạn không có phiên hỗ trợ nào đang mở. Khi cần giúp đỡ, bạn chỉ cần nhắn tin mới hoặc gõ `/menu` nhé!',
      ).catch(() => undefined);
      return;
    }

    const promptText = `⭐ Bạn muốn kết thúc phiên **${ticketCode}**?\nHãy chọn số sao đánh giá chất lượng phục vụ bên dưới để hoàn tất phiên hỗ trợ nhé:`;
    const kb = buildCsatRatingKeyboard(targetTicketId);

    if (editMessageId) {
      await this.editMessageText(token, chatId, editMessageId, promptText, kb);
    } else {
      await this.sendTelegramMessage(token, chatId, promptText, kb).catch(() => undefined);
    }
  }

  private async handleCsatRating(
    chatId: number,
    messageId: number | undefined,
    telegramUserId: number,
    ticketId: string,
    rating: number,
    context?: TelegramUpdateContext,
  ): Promise<void> {
    const token =
      context?.botToken?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    const { brandName } = await this.resolveBrandAndMenu(context);

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return;

    let ratedCode: string | null = null;
    if (context?.tenantId && typeof this.dataSource?.query === 'function') {
      const updated = await withTenant(this.dataSource, context.tenantId, async (manager) => {
        const user = await manager.getRepository(User).findOne({
          where: { telegram_user_id: String(telegramUserId), tenant_id: context.tenantId },
          select: { user_id: true },
        });
        if (!user) return null;
        const rows: Array<{ ticket_id: string; ticket_code: string }> = await manager.query(
          `UPDATE public.tickets
           SET status = 'resolved',
               closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP),
               csat_rating = $4,
               csat_rated_at = CURRENT_TIMESTAMP
           WHERE ticket_id = $1 AND tenant_id = $2 AND customer_id = $3
           RETURNING ticket_id, ticket_code`,
          [ticketId, context.tenantId, user.user_id, rating],
        );
        if (!rows[0]) return null;
        return this.ticketsService.findById(ticketId, manager, context.tenantId);
      });

      if (updated) {
        ratedCode = updated.ticket_code;
        this.ticketsService.publishTicketUpdated(updated);
      }
    }

    const stars = '⭐'.repeat(rating);
    const thanksText = ratedCode
      ? `✅ Cảm ơn bạn đã đánh giá **${rating}/5** ${stars} cho **${brandName}**!\nPhiên hỗ trợ **${ratedCode}** đã được đóng hoàn tất.\n\nNếu cần hỗ trợ thêm vấn đề mới, bạn chỉ cần nhắn tin hoặc bấm \`/menu\` nhé!`
      : `✅ Cảm ơn bạn đã đánh giá **${rating}/5** ${stars} cho **${brandName}**!`;

    if (token && messageId) {
      await this.editMessageText(token, chatId, messageId, thanksText);
    } else if (token) {
      await this.sendTelegramMessage(token, chatId, thanksText).catch(() => undefined);
    }
  }

  private async handleCallbackQuery(
    update: TelegramUpdate,
    context?: TelegramUpdateContext,
  ): Promise<void> {
    const cq = update.callback_query;
    if (!cq) return;

    const token =
      context?.botToken?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    const chatId = cq.message?.chat.id ?? cq.from.id;
    const messageId = cq.message?.message_id;
    const data = (cq.data || '').trim();
    const senderName =
      [cq.from.first_name, cq.from.last_name].filter(Boolean).join(' ').trim() ||
      'Telegram Customer';

    if (token) {
      void this.answerCallbackQuery(token, cq.id);
    }

    if (data === 'hd:status') {
      await this.handleStatusAction(chatId, cq.from.id, context);
      return;
    }

    if (data === 'hd:order') {
      await this.handleOrderAction(chatId, cq.from.id, context);
      return;
    }

    if (data === 'hd:human' || data.startsWith('hd:human:')) {
      const explicitTicketId = data.startsWith('hd:human:')
        ? data.slice('hd:human:'.length)
        : undefined;
      await this.handleHumanEscalation(
        chatId,
        cq.from.id,
        senderName,
        explicitTicketId,
        context,
      );
      return;
    }

    if (data === 'hd:close' || data.startsWith('hd:close:')) {
      const explicitTicketId = data.startsWith('hd:close:')
        ? data.slice('hd:close:'.length)
        : undefined;
      await this.handleCloseAction(
        chatId,
        cq.from.id,
        explicitTicketId,
        context,
        messageId,
      );
      return;
    }

    if (data.startsWith('hd:rate:')) {
      const parts = data.split(':');
      const ticketId = parts[2];
      const rating = Number(parts[3]);
      if (ticketId && Number.isInteger(rating)) {
        await this.handleCsatRating(
          chatId,
          messageId,
          cq.from.id,
          ticketId,
          rating,
          context,
        );
      }
      return;
    }

    if (data.startsWith('hd:menu:')) {
      const idx = Number(data.slice('hd:menu:'.length));
      const { menu } = await this.resolveBrandAndMenu(context);
      const item = Number.isInteger(idx) ? menu.menu_buttons[idx] : undefined;
      if (!item) return;

      if (item.prompt === '__ACTION_ORDER__') {
        await this.handleOrderAction(chatId, cq.from.id, context);
        return;
      }

      if (token) {
        void this.sendChatAction(token, chatId, 'typing');
      }

      // Chuyển nút bấm nhanh thành tin nhắn khách thật để AI trả lời từ Kho tri thức
      await this.createTicketFromTelegram(
        {
          update_id: update.update_id,
          message: {
            message_id: messageId ?? update.update_id,
            text: item.prompt,
            chat: cq.message?.chat ?? { id: chatId, type: 'private' },
            from: cq.from,
          },
        },
        context,
      );
    }
  }

  private async createTicketFromTelegram(
    update: TelegramUpdate,
    context?: TelegramUpdateContext,
  ): Promise<void> {
    const message = update.message;
    if (!message) return;

    const botToken =
      context?.botToken?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN');

    const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;
    const hasImageDoc = Boolean(
      message.document?.file_id &&
        message.document.mime_type?.startsWith('image/'),
    );

    let text = (message.text || message.caption || '').trim();
    if (!text && !hasPhoto && !hasImageDoc) return;

    const senderNameForCmd =
      [message.from?.first_name, message.from?.last_name]
        .filter(Boolean)
        .join(' ')
        .trim() || 'Telegram Customer';

    // 1. Lệnh /start hoặc /menu -> Mở khung Menu đa tầng (Inline + Reply Keyboard) theo thương hiệu Shop
    if (/^\/(start|menu)\b/i.test(text)) {
      await this.sendWelcomeMenu(
        message.chat.id,
        message.from?.first_name,
        message.from?.id,
        context,
      );
      return;
    }

    // 2. Các lệnh chuẩn & nút Reply Keyboard nhanh
    if (/^\/status\b/i.test(text) || text === REPLY_BTN_STATUS) {
      if (message.from?.id) {
        await this.handleStatusAction(message.chat.id, message.from.id, context);
      }
      return;
    }

    if (/^\/order\b/i.test(text) || text === REPLY_BTN_ORDER) {
      if (message.from?.id) {
        await this.handleOrderAction(message.chat.id, message.from.id, context);
      }
      return;
    }

    if (/^\/human\b/i.test(text) || text === REPLY_BTN_HUMAN) {
      if (message.from?.id) {
        await this.handleHumanEscalation(
          message.chat.id,
          message.from.id,
          senderNameForCmd,
          undefined,
          context,
        );
      }
      return;
    }

    if (/^\/close\b/i.test(text) || text === REPLY_BTN_CLOSE) {
      if (message.from?.id) {
        await this.handleCloseAction(
          message.chat.id,
          message.from.id,
          undefined,
          context,
        );
      }
      return;
    }

    // 3. Lệnh /link email hoặc SĐT
    if (/^\/link\b/i.test(text)) {
      const arg = text.replace(/^\/link\s*/i, '').trim();
      if (isEmail(arg)) {
        await this.linkTelegramIdentity(update, { email: arg }, context);
      } else if (/^\+?\d[\d\s.-]{7,15}$/.test(arg)) {
        await this.linkTelegramIdentity(update, { phone: arg }, context);
      } else if (botToken && message.chat.id) {
        await this.sendTelegramMessage(
          botToken,
          message.chat.id,
          '⚠️ Vui lòng nhắn trực tiếp địa chỉ Email của bạn (ví dụ: `tenban@gmail.com`), số điện thoại (ví dụ: `0901234567`) hoặc bấm nút **📱 Chia sẻ SĐT liên kết** bên dưới.',
          this.buildLinkKeyboard(),
        ).catch(() => undefined);
      }
      return;
    }

    // Không tạo Ticket từ các lệnh bot không xác định khác
    if (text.startsWith('/')) return;

    // 4. Khớp nút bấm tùy biến trên Reply Keyboard -> chuyển sang prompt đã cấu hình của Shop
    if (text && !hasPhoto && !hasImageDoc) {
      const { menu } = await this.resolveBrandAndMenu(context);
      const matchedBtn = menu.menu_buttons.find((b) => b.label === text);
      if (matchedBtn) {
        if (matchedBtn.prompt === '__ACTION_ORDER__' && message.from?.id) {
          await this.handleOrderAction(message.chat.id, message.from.id, context);
          return;
        }
        text = matchedBtn.prompt;
      }
    }

    // 5. Tự động nhận diện Email / SĐT khi khách trả lời trực tiếp (không cần nhớ lệnh /link)
    const inlineEmail = text ? this.extractInlineEmail(text) : null;
    if (!hasPhoto && !hasImageDoc && text && this.isIdentityOnlyMessage(text, inlineEmail)) {
      if (inlineEmail) {
        await this.linkTelegramIdentity(update, { email: inlineEmail }, context);
      } else {
        await this.linkTelegramIdentity(update, { phone: text }, context);
      }
      return;
    }
    if (inlineEmail) {
      await this.linkTelegramIdentity(update, { email: inlineEmail }, context, false);
    }

    // Bắn ngay hiệu ứng "đang nhập..." trong khi tải ảnh & gọi AI xử lý
    if (botToken && message.chat.id) {
      void this.sendChatAction(botToken, message.chat.id, 'typing');
    }

    // 6. Tải ảnh đính kèm (nếu khách chụp ảnh sản phẩm lỗi / hóa đơn chuyển khoản)
    let attachmentUrl: string | null = null;
    if (botToken && hasPhoto && message.photo) {
      // Chọn ảnh có độ phân giải đẹp nhất trong giới hạn <= 2.8MB
      const sorted = [...message.photo].sort(
        (a, b) => (b.file_size ?? b.width ?? 0) - (a.file_size ?? a.width ?? 0),
      );
      const picked =
        sorted.find((p) => !p.file_size || p.file_size <= 2_800_000) ??
        sorted[sorted.length - 1];
      if (picked?.file_id) {
        attachmentUrl = await this.downloadTelegramImageAsDataUri(
          botToken,
          picked.file_id,
        );
      }
    } else if (botToken && hasImageDoc && message.document?.file_id) {
      attachmentUrl = await this.downloadTelegramImageAsDataUri(
        botToken,
        message.document.file_id,
        message.document.mime_type || 'image/jpeg',
      );
    }

    if (!text && attachmentUrl) {
      text = 'Khách hàng đã gửi hình ảnh đính kèm qua Telegram.';
    } else if (!text && (hasPhoto || hasImageDoc)) {
      if (botToken && message.chat.id) {
        void this.sendTelegramMessage(
          botToken,
          message.chat.id,
          '⚠️ Ảnh bạn vừa gửi có dung lượng quá lớn (vượt quá 3 MB) hoặc không thể tải xuống. Vui lòng gửi lại ảnh dạng nén (Photo) nhỏ hơn 3 MB để nhân viên CSKH kiểm tra nhé!',
        ).catch(() => undefined);
      }
      return;
    } else if (!text) {
      return;
    }

    // Cho phép khách hàng gửi tin nhắn tự nhiên hoặc theo định dạng có Email
    let customerEmail = '';
    let description = text;

    const match = text.match(
      /^Email:\s*([^\s@]+@[^\s@]+\.[^\s@]+)\s*\nNội dung:\s*([\s\S]+)$/i,
    );

    if (match) {
      customerEmail = match[1].trim().toLowerCase();
      description = match[2].trim();
    } else {
      // Tự động gán email định danh từ Telegram user
      const username =
        message.from?.username ||
        `user_${message.from?.id || 'guest'}`;
      customerEmail = `${username}@telegram.org`;
      description = text;
    }

    if (customerEmail.length > 255 || !isEmail(customerEmail)) {
      customerEmail = `tg_${message.from?.id || 'guest'}@telegram.org`;
    }

    if (description.length < 5) {
      if (attachmentUrl) {
        description = `Khách hàng gửi hình ảnh đính kèm: ${description}`;
      } else {
        this.logger.warn('Nội dung yêu cầu phải có ít nhất 5 ký tự');
        return;
      }
    }

    const senderName =
      [
        message.from?.first_name,
        message.from?.last_name,
      ]
        .filter(Boolean)
        .join(' ')
        .trim() || 'Telegram Customer';

    if (senderName.length > 255) {
      this.logger.warn(
        `Telegram update_id=${update.update_id}: tên người gửi quá dài`,
      );
      return;
    }

    const telegramUserId = message.from?.id;

    if (
      typeof telegramUserId !== 'number' ||
      !Number.isSafeInteger(telegramUserId) ||
      telegramUserId <= 0
    ) {
      this.logger.warn(
        `Telegram update_id=${update.update_id}: thiếu người gửi hợp lệ`,
      );
      return;
    }

    const telegramUserIdText = String(telegramUserId);

    const runInTransaction = async (manager: import('typeorm').EntityManager) => {
      const repo = manager.getRepository(TelegramProcessedUpdate);

      // Chỉ một transaction được quyền xử lý một update_id theo từng tenant + channel (Deduplication).
      const inserted = await repo
        .createQueryBuilder()
        .insert()
        .values({
          ...(context?.tenantId ? { tenant_id: context.tenantId } : {}),
          channelId: context?.channelId ?? null,
          updateId: String(update.update_id),
          chatId: String(message.chat.id),
          messageId: String(message.message_id),
          ticketId: null,
          status: 'processing',
        })
        .orIgnore()
        .returning(['id'])
        .execute();

      if (inserted.raw.length === 0) {
        this.logger.log(
          `[TELEGRAM SKIPPED - DUPLICATE] update_id=${update.update_id}`,
        );
        return;
      }

      const userRepo = manager.getRepository(User);

      let customer = await userRepo.findOne({
        where: {
          telegram_user_id: telegramUserIdText,
          ...(context?.tenantId ? { tenant_id: context.tenantId } : {}),
        },
      });

      if (!customer) {
        const customerRole = await manager
          .getRepository(Role)
          .findOne({
            where: { role_name: 'customer' },
          });

        if (!customerRole) {
          throw new Error(
            'Chưa cấu hình vai trò customer trong database',
          );
        }

        await userRepo
          .createQueryBuilder()
          .insert()
          .values({
            ...(context?.tenantId ? { tenant_id: context.tenantId } : {}),
            full_name: senderName,
            email: null,
            telegram_user_id: telegramUserIdText,
            telegram_contact_email: customerEmail,
            telegram_chat_id:
              message.chat.type === 'private'
                ? String(message.chat.id)
                : null,
            role_id: customerRole.role_id,
            status: 'active',
          })
          .orIgnore()
          .execute();

        customer = await userRepo.findOne({
          where: {
            telegram_user_id: telegramUserIdText,
            ...(context?.tenantId ? { tenant_id: context.tenantId } : {}),
          },
        });
      }

      if (!customer || customer.status !== 'active') {
        throw new Error(
          'Khách hàng Telegram không tồn tại hoặc không hoạt động',
        );
      }

      const hasRealEmail = Boolean(
        customer.email && !/@telegram\.(org|local)$/i.test(customer.email),
      );
      const needsEmailPrompt = !hasRealEmail && !customer.phone;

      if (typeof this.ticketsService.appendCustomerTelegramReply === 'function') {
        const threaded = await this.ticketsService.appendCustomerTelegramReply(
          customer.user_id,
          description,
          manager,
          context?.channelId,
          attachmentUrl,
        );
        if (threaded) {
          await repo.update(
            { id: inserted.raw[0].id as string },
            {
              ticketId: threaded.ticket.ticket_id,
              status: 'completed',
            },
          );
          this.logger.log(
            `[TELEGRAM REPLY THREADED] update_id=${update.update_id}, ticket=${threaded.ticket.ticket_code}`,
          );
          return { kind: 'reply' as const, ...threaded, needsEmailPrompt };
        }
      }

      const ticket = await this.ticketsService.createFromWebForm(
        {
          customer_name: senderName,
          customer_email: customerEmail,
          subject: `Yêu cầu hỗ trợ Telegram - ${description.slice(0, 60)}`,
          description,
          channel_type: 'telegram',
          priority: 'medium',
          ...(attachmentUrl ? { attachment_url: attachmentUrl } : {}),
        },
        manager,
        customer.user_id,
        context?.channelId,
      );

      await repo.update(
        { id: inserted.raw[0].id as string },
        {
          ticketId: ticket.ticket_id,
          status: 'completed',
        },
      );

      this.logger.log(
        `[TELEGRAM TICKET CREATED] update_id=${update.update_id}, ` +
          `ticket=${ticket.ticket_code}`,
      );

      return { kind: 'created' as const, ticket, needsEmailPrompt };
    };

    const created = context?.tenantId
      ? await withTenant(this.dataSource, context.tenantId, runInTransaction)
      : await this.dataSource.transaction(runInTransaction);

    const { brandName } = await this.resolveBrandAndMenu(context);

    if (created?.kind === 'reply') {
      this.ticketsService.publishCustomerReply(created.ticket, created.message);
      if (botToken && message.chat.id) {
        if (isTelegramClosingIntent(description)) {
          void this.sendTelegramMessage(
            botToken,
            message.chat.id,
            `Cảm ơn bạn đã liên hệ **${brandName}**! Nếu yêu cầu **${created.ticket.ticket_code}** đã được giải quyết, bạn có thể bấm nút bên dưới để kết thúc và đánh giá chất lượng CSKH nhé:`,
            {
              inline_keyboard: [
                [
                  {
                    text: '✅ Kết thúc & Đánh giá 1-5 sao',
                    callback_data: `hd:close:${created.ticket.ticket_id}`,
                  },
                ],
              ],
            },
          ).catch(() => undefined);
        } else if (created.needsEmailPrompt) {
          void this.sendTelegramMessage(
            botToken,
            message.chat.id,
            `${attachmentUrl ? '🖼️ Đã tiếp nhận hình ảnh đính kèm của bạn!\n\n' : ''}📧 Để đồng bộ phiên **${created.ticket.ticket_code}** với tài khoản Web & Email của bạn, bạn vui lòng nhắn địa chỉ Email của bạn (ví dụ: \`tenban@gmail.com\`) hoặc bấm nút **📱 Chia sẻ SĐT liên kết** bên dưới nhé!`,
            this.buildLinkKeyboard(),
          ).catch(() => this.logger.warn('Telegram email prompt delivery failed'));
        } else if (attachmentUrl && created.ticket.ai_auto_reply_paused) {
          void this.sendTelegramMessage(
            botToken,
            message.chat.id,
            `🖼️ **${brandName}** đã nhận hình ảnh đính kèm trong phiên **${created.ticket.ticket_code}**. Nhân viên CSKH đang kiểm tra giúp bạn!`,
          ).catch(() => undefined);
        }
      }
    } else if (created?.kind === 'created') {
      this.ticketsService.publishCreatedTicket(created.ticket);
      // Acknowledge only after the intake transaction commits.
      if (botToken && message.chat.id) {
        const emailPromptSuffix = created.needsEmailPrompt
          ? `\n\n📧 Bạn vui lòng nhắn thêm địa chỉ Email của bạn (ví dụ: \`tenban@gmail.com\`) hoặc bấm nút **📱 Chia sẻ SĐT liên kết** bên dưới để hệ thống nhận diện và gộp chung lịch sử với Web & Email nhé!`
          : '';
        const imageNote = attachmentUrl ? '\n🖼️ Đính kèm: Đã nhận hình ảnh thành công' : '';
        void this.sendTelegramMessage(
          botToken,
          message.chat.id,
          `✅ **${brandName}** đã tiếp nhận yêu cầu hỗ trợ của bạn!\n🎫 Mã phiếu: **${created.ticket.ticket_code}**\n📌 Nội dung: ${created.ticket.subject}${imageNote}\n\nTrợ lý AI đang kiểm tra và phản hồi bạn ngay.${emailPromptSuffix}`,
          created.needsEmailPrompt ? this.buildLinkKeyboard() : undefined,
        ).catch(() => this.logger.warn('Telegram acknowledgment delivery failed'));
      }
    }
  }
}
