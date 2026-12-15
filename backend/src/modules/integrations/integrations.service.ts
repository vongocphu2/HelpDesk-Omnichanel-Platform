import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import {
  decryptChannelConfigSecrets,
  encryptChannelConfigSecrets,
} from '../../common/crypto/channel-secrets.util.js';
import { withTenant } from '../../database/with-tenant.js';
import { assertPlanFeature } from '../../common/plans/plan-entitlements.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { TicketsGateway } from '../tickets/tickets.gateway.js';
import type { CreateTicketDto } from '../tickets/dto/create-ticket.dto.js';
import type { SyncOrderDto } from './dto/sync-order.dto.js';
import type { SupportedChannelType, UpsertChannelDto } from './dto/upsert-channel.dto.js';
import { signVisitorToken } from './widget-security.util.js';
import { TELEGRAM_BOT_COMMANDS } from '../telegram/telegram-ui.util.js';

export interface SyncOrderResult {
  external_order_id: string;
  external_customer_id: string;
  order_status: string;
}

interface ChannelRow {
  channel_id: string;
  channel_name: string;
  channel_type: SupportedChannelType;
  config_json: string | null;
}

const SECRET_CONFIG_KEYS = new Set([
  'telegram_bot_token',
  'bot_token',
  'telegram_webhook_secret',
  'webhook_secret',
  'imap_pass',
  'email_password',
  'smtp_pass',
]);

function parseConfigJson(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function readString(cfg: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = cfg[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function sanitizeChannel(row: ChannelRow) {
  const cfg = parseConfigJson(row.config_json);
  const sanitizedConfig: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cfg)) {
    if (!SECRET_CONFIG_KEYS.has(key)) {
      sanitizedConfig[key] = value;
    }
  }

  const hasBotToken = Boolean(readString(cfg, 'telegram_bot_token', 'bot_token'));
  const hasWebhookSecret = Boolean(
    readString(cfg, 'telegram_webhook_secret', 'webhook_secret'),
  );
  const hasImapPass = Boolean(readString(cfg, 'imap_pass', 'email_password'));
  const hasSmtpPass = Boolean(readString(cfg, 'smtp_pass', 'email_password'));

  const address =
    row.channel_type === 'email'
      ? readString(cfg, 'smtp_from', 'imap_user', 'email_user', 'smtp_user')
      : row.channel_type === 'telegram'
        ? readString(cfg, 'bot_username', 'telegram_bot_username')
        : null;

  const isActive =
    typeof cfg.is_active === 'boolean'
      ? cfg.is_active
      : row.channel_type === 'web'
        ? true
        : hasBotToken || hasImapPass || hasSmtpPass;

  return {
    channel_id: row.channel_id,
    channel_name: row.channel_name,
    name: row.channel_name,
    channel_type: row.channel_type,
    address,
    is_active: isActive,
    config: {
      ...sanitizedConfig,
      has_bot_token: hasBotToken,
      has_webhook_secret: hasWebhookSecret,
      has_imap_pass: hasImapPass,
      has_smtp_pass: hasSmtpPass,
    },
  };
}

const ORDER_CODE_PATTERN = /\b((?:NH|ORD)-[A-Z0-9]{4,24})\b/i;

const CLOSING_INTENT_PATTERN =
  /^(ok|oke|okie|okay|ok ạ|oke ạ|ok nhé|oke nhé|ok bạn|oke bạn|ok shop|oke shop|dạ ok|dạ oke|vâng ạ|dạ vâng|dạ thôi|thôi ạ|không|khong|ko|k|không ạ|khong a|ko ạ|không còn gì|khong con gi|không cần nữa|khong can nua|không có gì thêm|hết rồi|het roi|xong rồi|xong roi|đủ rồi|du roi|ok cảm ơn|oke cảm ơn|ok cam on|oke cam on|cảm ơn|cam on|cảm ơn nhiều|cảm ơn bạn|cảm ơn shop|cảm ơn nhé|thanks|thank you|tạm biệt|bye|ok rồi|oke rồi|ổn rồi|on roi|được rồi|duoc roi|kết thúc|ket thuc|đóng chat|dong chat)[\s!.,?~]*$/i;

const CLOSING_PHRASE_PATTERN =
  /(không còn (yêu cầu|vấn đề|thắc mắc|gì)|khong con (yeu cau|van de|thac mac|gi)|không cần (hỗ trợ )?(gì )?(thêm|nữa)|khong can (ho tro )?(gi )?(them|nua)|hết thắc mắc|đã xong rồi|cảm ơn.*(nhiều|nhé|ạ|shop|bạn)|kết thúc (cuộc trò chuyện|phiên|chat|hỗ trợ|giúp)|ket thuc (cuoc tro chuyen|phien|chat|ho tro|giup)|muốn kết thúc|muon ket thuc|đóng (cuộc trò chuyện|phiên|vé|chat)|dong (cuoc tro chuyen|phien|ve|chat))/i;

const NEW_ISSUE_GUARD_PATTERN =
  /(lỗi|loi|hỏng|hong|trừ tiền|tru tien|thanh toán|thanh toan|không vào được|khong vao duoc|không thấy|khong thay|chưa nhận|chua nhan|đổi trả|bảo hành|\?)/i;

function isCustomerClosingIntent(content: string): boolean {
  const clean = content.trim().normalize('NFC');
  if (!clean || clean.length > 140) return false;
  if (NEW_ISSUE_GUARD_PATTERN.test(clean)) return false;
  return CLOSING_INTENT_PATTERN.test(clean) || CLOSING_PHRASE_PATTERN.test(clean);
}

const CLOSING_AI_REMINDER =
  'Cảm ơn bạn đã liên hệ! Nếu mọi vấn đề đã được hỗ trợ xong, bạn có thể bấm nút "Kết thúc cuộc trò chuyện" bên dưới để đóng yêu cầu và để lại đánh giá từ 1 đến 5 sao cho nhân viên CSKH nhé!';

function extractOrderCode(text: string): string | null {
  const match = ORDER_CODE_PATTERN.exec(text);
  return match ? match[1].toUpperCase() : null;
}

@Injectable()
export class IntegrationsService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly ticketsService?: TicketsService,
    @Optional() private readonly ticketsGateway?: TicketsGateway,
  ) {}

  private async tryAutoLinkOrder(
    manager: EntityManager,
    tenantId: string,
    ticketId: string,
    text: string,
  ): Promise<Record<string, unknown> | null> {
    const orderCode = extractOrderCode(text);
    if (!orderCode) return null;

    const rows: Array<{ order_metadata: Record<string, unknown> }> = await manager.query(
      `UPDATE public.tickets t
       SET order_metadata = jsonb_build_object(
         'external_order_id', o.external_order_id,
         'product_name', o.product_name,
         'quantity', o.quantity,
         'total_amount', o.total_amount,
         'currency', o.currency,
         'order_status', o.order_status
       )
       FROM public.shop_orders o
       WHERE t.ticket_id = $1
         AND t.tenant_id = $2
         AND t.order_metadata IS NULL
         AND o.tenant_id = t.tenant_id
         AND UPPER(o.external_order_id) = $3
       RETURNING t.order_metadata`,
      [ticketId, tenantId, orderCode],
    );
    return rows[0]?.order_metadata ?? null;
  }

  async getWidgetConfig(tenantId: string): Promise<{
    brand_name: string;
    primary_color: string;
    welcome_message: string;
  }> {
    const tenantRows: Array<{ name: string }> = await this.dataSource.query(
      `SELECT name FROM public.tenants WHERE tenant_id = $1 AND status = 'active' LIMIT 1`,
      [tenantId],
    );
    const defaultBrand = tenantRows[0]?.name || 'Hỗ trợ khách hàng';

    const channelRows: Array<{ config_json: string | null }> = await withTenant(
      this.dataSource,
      tenantId,
      (manager) =>
        manager.query(
          `SELECT config_json FROM public.channels WHERE tenant_id = $1 AND channel_type = 'web' LIMIT 1`,
          [tenantId],
        ),
    );
    const cfg = parseConfigJson(channelRows[0]?.config_json ?? null);
    const brandName = readString(cfg, 'brand_name') || defaultBrand;
    const rawColor = readString(cfg, 'primary_color') || '#087c53';
    const primaryColor = /^#[0-9a-f]{3,8}$/i.test(rawColor) ? rawColor : '#087c53';
    const welcomeMessage =
      readString(cfg, 'welcome_message') ||
      `Xin chào! Đội ngũ CSKH ${brandName} luôn sẵn sàng hỗ trợ bạn. Hãy nhập câu hỏi bên dưới nhé.`;

    // Chỉ trả về đúng 3 trường giao diện công khai — không lộ tenant_id hay dữ liệu nội bộ
    return {
      brand_name: brandName,
      primary_color: primaryColor,
      welcome_message: welcomeMessage,
    };
  }

  async createWidgetTicket(tenantId: string, dto: CreateTicketDto) {
    if (!this.ticketsService) {
      throw new ServiceUnavailableException('TicketsService chưa sẵn sàng.');
    }
    const outcome = await withTenant(this.dataSource, tenantId, async (manager) => {
      // Omnichannel Single Active Thread: nếu khách hàng (Email/SĐT) đã có ticket ĐANG MỞ,
      // gộp vào chính phiên trò chuyện đang mở đó thay vì tạo thêm phiên mới.
      if (typeof this.ticketsService!.appendActiveMessageByIdentity === 'function') {
        const merged = await this.ticketsService!.appendActiveMessageByIdentity(
          { email: dto.customer_email, phone: dto.customer_phone },
          dto.description,
          'web',
          manager,
          dto.attachment_url ?? null,
        );
        if (merged) {
          await this.tryAutoLinkOrder(
            manager,
            tenantId,
            merged.ticket.ticket_id,
            `${dto.subject ?? ''} ${dto.description ?? ''}`,
          );
          return { kind: 'merged' as const, ticket: merged.ticket, message: merged.message };
        }
      }

      const ticket = await this.ticketsService!.createFromWebForm(
        { ...dto, channel_type: 'web' },
        manager,
      );
      await this.tryAutoLinkOrder(
        manager,
        tenantId,
        ticket.ticket_id,
        `${dto.subject ?? ''} ${dto.description ?? ''}`,
      );
      return { kind: 'created' as const, ticket };
    });

    if (outcome.kind === 'merged') {
      this.ticketsService.publishCustomerReply(outcome.ticket, outcome.message);
    } else {
      this.ticketsService.publishCreatedTicket(outcome.ticket);
    }

    const created = outcome.ticket;
    const visitorToken = await signVisitorToken({
      tenant_id: tenantId,
      ticket_id: created.ticket_id,
      ticket_code: created.ticket_code,
      customer_id: created.customer_id,
    });
    return {
      ticket_id: created.ticket_id,
      ticket_code: created.ticket_code,
      customer_id: created.customer_id,
      visitor_token: visitorToken,
      status: created.status,
      created_at: created.created_at,
      merged: outcome.kind === 'merged',
      ai_auto_reply_paused: Boolean(created.ai_auto_reply_paused),
    };
  }

  async addWidgetMessage(
    tenantId: string,
    ticketId: string,
    dto: { customer_id: string; content?: string; attachment_url?: string },
  ) {
    const attachmentUrl = dto.attachment_url?.trim() || null;
    const rawContent = (dto.content ?? '').trim();
    if (!rawContent && !attachmentUrl) {
      throw new NotFoundException('Nội dung tin nhắn hoặc hình ảnh không được để trống.');
    }
    const content = rawContent || 'Khách hàng đã gửi hình ảnh đính kèm.';

    const result = await withTenant(this.dataSource, tenantId, async (manager) => {
      const ticketRows: Array<{
        ticket_id: string;
        ticket_code: string;
        customer_id: string;
        status: string;
        ai_auto_reply_paused: boolean;
      }> = await manager.query(
        `SELECT ticket_id, ticket_code, customer_id, status, COALESCE(ai_auto_reply_paused, false) AS ai_auto_reply_paused
         FROM public.tickets
         WHERE ticket_id = $1 AND tenant_id = $2 AND customer_id = $3
         LIMIT 1`,
        [ticketId, tenantId, dto.customer_id],
      );
      const ticket = ticketRows[0];
      if (!ticket) {
        throw new NotFoundException('Không tìm thấy yêu cầu hỗ trợ phù hợp.');
      }

      const msgRows: Array<{ message_id: string; created_at: Date }> = await manager.query(
        `INSERT INTO public.ticket_messages (
           tenant_id, ticket_id, sender_id, sender_type, content, attachments, is_ai_draft, source_channel
         )
         VALUES ($1, $2, $3, 'customer', $4, $5, false, 'web')
         RETURNING message_id, created_at`,
        [tenantId, ticketId, dto.customer_id, content, attachmentUrl],
      );

      const isClosing = isCustomerClosingIntent(content);
      let nextStatus = ticket.status;
      if ((ticket.status === 'resolved' || ticket.status === 'closed') && !isClosing) {
        nextStatus = 'open';
        await manager.query(
          `UPDATE public.tickets
           SET status = 'open', closed_at = NULL, last_active_channel = 'web'
           WHERE ticket_id = $1 AND tenant_id = $2`,
          [ticketId, tenantId],
        );
      } else if (!['resolved', 'closed'].includes(ticket.status)) {
        await manager.query(
          `UPDATE public.tickets
           SET last_active_channel = 'web'
           WHERE ticket_id = $1 AND tenant_id = $2`,
          [ticketId, tenantId],
        );
      }

      const linkedOrder = await this.tryAutoLinkOrder(
        manager,
        tenantId,
        ticketId,
        content,
      );

      // Nếu khách yêu cầu gặp nhân viên trực tiếp, lập tức chuyển giao & đẩy ưu tiên
      const wantsHuman =
        /(gặp nhân viên|gap nhan vien|chuyển nhân viên|chuyen nhan vien|nhân viên hỗ trợ|nhan vien ho tro|tư vấn viên|tu van vien)/i.test(
          content,
        );
      if (wantsHuman) {
        await manager.query(
          `UPDATE public.tickets
           SET priority = 'urgent',
               is_urgent_bumped = true,
               is_auto_resolved = false,
               auto_pilot_action = 'escalated_to_agent'
           WHERE ticket_id = $1 AND tenant_id = $2`,
          [ticketId, tenantId],
        );
      }

      // Phát hiện ý định kết thúc cuộc trò chuyện sau khi đã có phản hồi từ AI hoặc CSKH
      let aiClosingMessage: { message_id: string; created_at: Date; content: string } | null = null;
      if (!wantsHuman && isCustomerClosingIntent(content)) {
        const replyCountRows: Array<{ cnt: string }> = await manager.query(
          `SELECT COUNT(*)::text AS cnt
           FROM public.ticket_messages
           WHERE ticket_id = $1 AND tenant_id = $2 AND sender_type IN ('agent', 'ai')`,
          [ticketId, tenantId],
        );
        if (Number(replyCountRows[0]?.cnt ?? 0) > 0) {
          const aiMsgRows: Array<{ message_id: string; created_at: Date }> = await manager.query(
            `INSERT INTO public.ticket_messages (
               tenant_id, ticket_id, sender_id, sender_type, content, is_ai_draft, source_channel
             )
             VALUES ($1, $2, NULL, 'ai', $3, false, 'web')
             RETURNING message_id, created_at`,
            [tenantId, ticketId, CLOSING_AI_REMINDER],
          );
          if (aiMsgRows[0]) {
            aiClosingMessage = {
              message_id: aiMsgRows[0].message_id,
              created_at: aiMsgRows[0].created_at,
              content: CLOSING_AI_REMINDER,
            };
          }
        }
      }

      // Nếu khách nhắn câu hỏi tiếp theo (chưa bị nhân viên tiếp quản & không phải câu kết thúc),
      // tự động kích hoạt lại AI Auto-Pilot để trả lời hoặc chuyển giao theo ngữ cảnh.
      let shouldEnqueueAi = false;
      if (!wantsHuman && !aiClosingMessage && !ticket.ai_auto_reply_paused) {
        await manager.query(
          `UPDATE public.tickets
           SET auto_pilot_action = NULL,
               ai_input_message_id = $3,
               is_auto_resolved = false,
               ai_draft_reply = NULL,
               ai_status = 'pending',
               ai_attempts = 0,
               ai_next_attempt_at = NULL
           WHERE ticket_id = $1 AND tenant_id = $2`,
          [ticketId, tenantId, msgRows[0].message_id],
        );
        shouldEnqueueAi = true;
      }

      return {
        message_id: msgRows[0].message_id,
        ticket_id: ticket.ticket_id,
        ticket_code: ticket.ticket_code,
        sender_type: 'customer',
        content,
        attachments: attachmentUrl,
        created_at: msgRows[0].created_at,
        status: nextStatus,
        status_changed: nextStatus !== ticket.status || wantsHuman,
        escalated_by_customer: wantsHuman,
        suggest_close: Boolean(aiClosingMessage),
        ai_closing_message: aiClosingMessage,
        order_metadata: linkedOrder,
        should_enqueue_ai: shouldEnqueueAi,
      };
    });

    this.ticketsGateway?.emitNewMessage({
      tenant_id: tenantId,
      message_id: result.message_id,
      ticket_id: result.ticket_id,
      ticket_code: result.ticket_code,
      sender_type: 'customer',
      content: result.content,
      ...(result.attachments ? { attachments: result.attachments } : {}),
      created_at: result.created_at,
      is_ai_draft: false,
      source_channel: 'web',
    });

    if (result.ai_closing_message) {
      this.ticketsGateway?.emitNewMessage({
        tenant_id: tenantId,
        message_id: result.ai_closing_message.message_id,
        ticket_id: result.ticket_id,
        ticket_code: result.ticket_code,
        sender_type: 'ai',
        content: result.ai_closing_message.content,
        created_at: result.ai_closing_message.created_at,
        is_ai_draft: false,
        source_channel: 'web',
      });
    }

    if (result.status_changed || result.order_metadata) {
      this.ticketsGateway?.emitTicketUpdated({
        tenant_id: tenantId,
        ticket_id: result.ticket_id,
        ticket_code: result.ticket_code,
        status: result.status,
      });
    }

    if (
      result.should_enqueue_ai &&
      typeof this.ticketsService?.enqueueAiTriage === 'function'
    ) {
      void this.ticketsService.enqueueAiTriage({
        tenant_id: tenantId,
        ticket_id: result.ticket_id,
        ticket_code: result.ticket_code,
        status: result.status,
        ai_status: 'pending',
        ai_input_message_id: result.message_id,
      });
    }

    return result;
  }

  async getWidgetConversation(
    tenantId: string,
    ticketId: string,
    customerId: string,
  ) {
    return withTenant(this.dataSource, tenantId, async (manager) => {
      const ticketRows: Array<{
        ticket_id: string;
        ticket_code: string;
        status: string;
        csat_rating: number | null;
        csat_feedback: string | null;
      }> = await manager.query(
        `SELECT ticket_id, ticket_code, status, csat_rating, csat_feedback
         FROM public.tickets
         WHERE ticket_id = $1 AND tenant_id = $2 AND customer_id = $3
         LIMIT 1`,
        [ticketId, tenantId, customerId],
      );
      const ticket = ticketRows[0];
      if (!ticket) {
        throw new NotFoundException('Không tìm thấy phiên trò chuyện.');
      }

      const messages: Array<{
        message_id: string;
        sender_type: string;
        content: string;
        attachments: string | null;
        created_at: Date;
      }> = await manager.query(
        `SELECT message_id, sender_type, content, attachments, created_at
         FROM public.ticket_messages
         WHERE ticket_id = $1 AND tenant_id = $2 AND is_ai_draft = false
         ORDER BY created_at ASC`,
        [ticketId, tenantId],
      );

      const suggestClose =
        !['resolved', 'closed'].includes(ticket.status) &&
        messages.some(
          (m) => m.sender_type === 'ai' && m.content === CLOSING_AI_REMINDER,
        );

      return {
        ticket_id: ticket.ticket_id,
        ticket_code: ticket.ticket_code,
        status: ticket.status,
        csat_rating: ticket.csat_rating,
        csat_feedback: ticket.csat_feedback,
        suggest_close: suggestClose,
        messages,
      };
    });
  }

  async closeWidgetTicket(
    tenantId: string,
    ticketId: string,
    customerId: string,
  ) {
    const closed = await withTenant(this.dataSource, tenantId, async (manager) => {
      const rows: Array<{
        ticket_id: string;
        ticket_code: string;
        status: string;
      }> = await manager.query(
        `UPDATE public.tickets
         SET status = 'resolved',
             closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP)
         WHERE ticket_id = $1 AND tenant_id = $2 AND customer_id = $3
         RETURNING ticket_id, ticket_code, status`,
        [ticketId, tenantId, customerId],
      );
      if (!rows[0]) {
        throw new NotFoundException('Không tìm thấy yêu cầu hỗ trợ để kết thúc.');
      }
      return rows[0];
    });

    this.ticketsGateway?.emitTicketUpdated({
      tenant_id: tenantId,
      ticket_id: closed.ticket_id,
      ticket_code: closed.ticket_code,
      status: closed.status,
    });

    return closed;
  }

  async rateWidgetTicket(
    tenantId: string,
    ticketId: string,
    customerId: string,
    rating: number,
    feedback?: string,
  ) {
    const cleanFeedback = feedback?.trim().normalize('NFC') || null;
    const rated = await withTenant(this.dataSource, tenantId, async (manager) => {
      const rows: Array<{
        ticket_id: string;
        ticket_code: string;
        status: string;
        csat_rating: number;
        csat_feedback: string | null;
      }> = await manager.query(
        `UPDATE public.tickets
         SET status = 'resolved',
             closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP),
             csat_rating = $4,
             csat_feedback = $5,
             csat_rated_at = CURRENT_TIMESTAMP
         WHERE ticket_id = $1 AND tenant_id = $2 AND customer_id = $3
         RETURNING ticket_id, ticket_code, status, csat_rating, csat_feedback`,
        [ticketId, tenantId, customerId, rating, cleanFeedback],
      );
      if (!rows[0]) {
        throw new NotFoundException('Không tìm thấy yêu cầu hỗ trợ để đánh giá.');
      }
      return rows[0];
    });

    this.ticketsGateway?.emitTicketUpdated({
      tenant_id: tenantId,
      ticket_id: rated.ticket_id,
      ticket_code: rated.ticket_code,
      status: rated.status,
      csat_rating: rated.csat_rating,
    });

    return rated;
  }

  async linkOrder(tenantId: string, ticketId: string, orderId: string) {
    return withTenant(this.dataSource, tenantId, async (manager) => {
      // The customer identity comes from the stored ticket, never the request body.
      const rows = await manager.query(
        `WITH linked AS (
           UPDATE public.tickets t
           SET order_metadata = jsonb_build_object(
             'external_order_id', o.external_order_id, 'product_name', o.product_name,
             'quantity', o.quantity, 'total_amount', o.total_amount,
             'currency', o.currency, 'order_status', o.order_status
           )
           FROM public.users u JOIN public.shop_orders o
             ON o.tenant_id = u.tenant_id AND o.external_customer_id = u.external_customer_id
           WHERE t.ticket_id = $1 AND t.tenant_id = $2
             AND u.user_id = t.customer_id AND u.tenant_id = t.tenant_id
             AND o.external_order_id = $3
           RETURNING t.ticket_id, t.order_metadata
         ) SELECT * FROM linked`,
        [ticketId, tenantId, orderId],
      );
      if (!rows.length) throw new NotFoundException('Không tìm thấy đơn hàng phù hợp với ticket.');
      return rows[0];
    });
  }

  async sync(tenantId: string, dto: SyncOrderDto): Promise<SyncOrderResult> {
    await assertPlanFeature(
      this.dataSource,
      tenantId,
      'allowOrderApiSync',
      'Đồng bộ đơn hàng qua API Key yêu cầu gói Plus hoặc Pro. Vui lòng nâng cấp gói trong Cài đặt Doanh nghiệp.',
    );
    return withTenant(this.dataSource, tenantId, async (manager) => {
      const rows: SyncOrderResult[] = await manager.query(
        `
          INSERT INTO public.shop_orders (
            tenant_id,
            external_order_id,
            external_customer_id,
            customer_name,
            product_name,
            quantity,
            total_amount,
            currency,
            order_status
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          ON CONFLICT (tenant_id, external_order_id) DO UPDATE SET
            customer_name = EXCLUDED.customer_name,
            product_name = EXCLUDED.product_name,
            quantity = EXCLUDED.quantity,
            total_amount = EXCLUDED.total_amount,
            currency = EXCLUDED.currency,
            order_status = EXCLUDED.order_status,
            updated_at = now()
          WHERE shop_orders.external_customer_id = EXCLUDED.external_customer_id
          RETURNING external_order_id, external_customer_id, order_status
        `,
        [
          tenantId,
          dto.external_order_id,
          dto.external_customer_id,
          dto.customer_name,
          dto.product_name,
          dto.quantity,
          dto.total_amount,
          dto.currency,
          dto.order_status,
        ],
      );

      if (rows.length === 0) {
        throw new ConflictException(
          'Mã đơn hàng đã tồn tại nhưng thuộc về một khách hàng khác trong cùng cửa hàng',
        );
      }

      return rows[0];
    });
  }

  async listChannels(tenantId: string) {
    return withTenant(this.dataSource, tenantId, async (manager) => {
      const rows: ChannelRow[] = await manager.query(
        `SELECT channel_id, channel_name, channel_type, config_json
         FROM public.channels
         WHERE tenant_id = $1
         ORDER BY channel_type ASC, channel_name ASC`,
        [tenantId],
      );
      return rows.map(sanitizeChannel);
    });
  }

  async upsertChannel(
    tenantId: string,
    dto: UpsertChannelDto,
    channelId?: string,
  ) {
    if (dto.channel_type === 'email') {
      await assertPlanFeature(
        this.dataSource,
        tenantId,
        'allowEmailChannel',
        'Tích hợp kênh Email IMAP/SMTP thuộc gói Plus trở lên. Vui lòng nâng cấp gói trong Cài đặt Doanh nghiệp.',
      );
    } else if (dto.channel_type === 'telegram') {
      await assertPlanFeature(
        this.dataSource,
        tenantId,
        'allowTelegramChannel',
        'Tích hợp kênh Telegram Bot thuộc gói Plus trở lên. Vui lòng nâng cấp gói trong Cài đặt Doanh nghiệp.',
      );
    }
    return withTenant(this.dataSource, tenantId, async (manager) => {
      let existing: ChannelRow | undefined;

      if (channelId) {
        const rows: ChannelRow[] = await manager.query(
          `SELECT channel_id, channel_name, channel_type, config_json
           FROM public.channels
           WHERE tenant_id = $1 AND channel_id = $2
           LIMIT 1`,
          [tenantId, channelId],
        );
        existing = rows[0];
        if (!existing) {
          throw new NotFoundException(`Không tìm thấy kênh: ${channelId}`);
        }
      } else {
        const rows: ChannelRow[] = await manager.query(
          `SELECT channel_id, channel_name, channel_type, config_json
           FROM public.channels
           WHERE tenant_id = $1 AND channel_type = $2
           ORDER BY channel_name ASC
           LIMIT 1`,
          [tenantId, dto.channel_type],
        );
        existing = rows[0];
      }

      const prevCfg = parseConfigJson(existing?.config_json ?? null);
      const nextCfg: Record<string, unknown> = { ...prevCfg };

      if (dto.config) {
        for (const [key, value] of Object.entries(dto.config)) {
          if (value === undefined) continue;
          if (
            SECRET_CONFIG_KEYS.has(key) &&
            typeof value === 'string' &&
            value.trim().length === 0
          ) {
            continue;
          }
          nextCfg[key] = value;
        }
      }

      if (typeof dto.is_active === 'boolean') {
        nextCfg.is_active = dto.is_active;
      }

      const defaultName =
        dto.channel_type === 'telegram'
          ? 'Telegram Bot'
          : dto.channel_type === 'email'
            ? 'Email Support'
            : 'Web Widget';
      const channelName =
        dto.channel_name?.trim() || existing?.channel_name || defaultName;
      const encryptedCfg = encryptChannelConfigSecrets(nextCfg);
      const serializedConfig = JSON.stringify(encryptedCfg);

      if (existing) {
        const updated: ChannelRow[] = await manager.query(
          `UPDATE public.channels
           SET channel_name = $1,
               channel_type = $2,
               config_json = $3
           WHERE tenant_id = $4 AND channel_id = $5
           RETURNING channel_id, channel_name, channel_type, config_json`,
          [
            channelName,
            dto.channel_type,
            serializedConfig,
            tenantId,
            existing.channel_id,
          ],
        );
        return sanitizeChannel(updated[0]);
      }

      const inserted: ChannelRow[] = await manager.query(
        `INSERT INTO public.channels (
           tenant_id, channel_id, channel_name, channel_type, config_json
         )
         VALUES ($1, gen_random_uuid(), $2, $3, $4)
         RETURNING channel_id, channel_name, channel_type, config_json`,
        [tenantId, channelName, dto.channel_type, serializedConfig],
      );
      return sanitizeChannel(inserted[0]);
    });
  }

  async registerTelegramWebhook(
    tenantId: string,
    publicBaseUrlInput?: string,
  ): Promise<{
    ok: true;
    channel_id: string;
    webhook_url: string;
    telegram_description: string;
  }> {
    const rawBase = (
      publicBaseUrlInput?.trim() ||
      process.env.PUBLIC_API_URL?.trim() ||
      ''
    ).replace(/\/+$/, '');

    if (!rawBase || !rawBase.startsWith('https://')) {
      throw new BadRequestException(
        'Telegram yêu cầu Public HTTPS URL hợp lệ (bắt đầu bằng https://, ví dụ link domain deploy hoặc Cloudflare Tunnel).',
      );
    }

    let normalizedOrigin: string;
    try {
      normalizedOrigin = new URL(rawBase).origin;
    } catch {
      throw new BadRequestException('Public HTTPS URL không đúng định dạng.');
    }

    const channelData = await withTenant(
      this.dataSource,
      tenantId,
      async (manager) => {
        const rows: ChannelRow[] = await manager.query(
          `SELECT channel_id, channel_name, channel_type, config_json
           FROM public.channels
           WHERE tenant_id = $1 AND channel_type = 'telegram'
           ORDER BY channel_name ASC
           LIMIT 1`,
          [tenantId],
        );
        if (!rows[0]) {
          throw new NotFoundException(
            'Doanh nghiệp chưa có kênh Telegram. Hãy lưu Bot Token và Webhook Secret trước.',
          );
        }
        return rows[0];
      },
    );

    const rawCfg = parseConfigJson(channelData.config_json);
    const decrypted = decryptChannelConfigSecrets(rawCfg);
    const botToken = readString(decrypted, 'telegram_bot_token', 'bot_token');
    const webhookSecret = readString(
      decrypted,
      'telegram_webhook_secret',
      'webhook_secret',
    );

    if (!botToken || !webhookSecret) {
      throw new BadRequestException(
        'Vui lòng lưu đầy đủ Telegram Bot Token và Webhook Secret trước khi đăng ký Webhook.',
      );
    }

    const webhookUrl = `${normalizedOrigin}/api/v1/webhooks/telegram/${channelData.channel_id}`;
    const response = await fetch(
      `https://api.telegram.org/bot${botToken}/setWebhook`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          url: webhookUrl,
          secret_token: webhookSecret,
          allowed_updates: ['message', 'callback_query'],
        }),
      },
    );

    const tgPayload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
    } | null;

    if (!response.ok || !tgPayload?.ok) {
      throw new BadRequestException(
        `Telegram từ chối đăng ký Webhook: ${tgPayload?.description || `HTTP ${response.status}`}`,
      );
    }

    // Tự động đăng ký nút Menu lệnh (/) chuẩn của Telegram cho Bot của doanh nghiệp
    await fetch(`https://api.telegram.org/bot${botToken}/setMyCommands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ commands: TELEGRAM_BOT_COMMANDS }),
    }).catch(() => undefined);

    // Lưu lại webhook_url (không chứa secret) vào config_json để hiển thị trong Settings
    await withTenant(this.dataSource, tenantId, async (manager) => {
      const nextCfg = { ...rawCfg, webhook_url: webhookUrl, is_active: true };
      await manager.query(
        `UPDATE public.channels
         SET config_json = $1
         WHERE tenant_id = $2 AND channel_id = $3`,
        [JSON.stringify(nextCfg), tenantId, channelData.channel_id],
      );
    });

    return {
      ok: true,
      channel_id: channelData.channel_id,
      webhook_url: webhookUrl,
      telegram_description: tgPayload.description || 'Webhook was set',
    };
  }
}
