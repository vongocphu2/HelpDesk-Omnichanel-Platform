import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Channel, Ticket, TicketMessage, User } from '../../database/entities/index.js';
import { withTenant } from '../../database/with-tenant.js';
import { decryptChannelConfigSecrets } from '../../common/crypto/channel-secrets.util.js';
import { EmailService, type EmailSmtpOverride } from '../email/email.service.js';
import { TelegramService } from '../telegram/telegram.service.js';
import { buildPostAiInlineKeyboard } from '../telegram/telegram-ui.util.js';
import { parseInlineDataUri } from './dto/attachment.validator.js';
import { TicketsGateway } from './tickets.gateway.js';

interface ShopChannelConfig {
  telegram_bot_token?: string;
  bot_token?: string;
  imap_user?: string;
  imap_pass?: string;
  smtp_host?: string;
  smtp_port?: number;
  smtp_secure?: boolean;
  smtp_user?: string;
  smtp_pass?: string;
  smtp_from?: string;
  smtp_from_name?: string;
}

function parseShopChannelConfig(raw?: string | null): ShopChannelConfig {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null
      ? (decryptChannelConfigSecrets(parsed as Record<string, unknown>) as ShopChannelConfig)
      : {};
  } catch {
    return {};
  }
}

export interface RagMessageAudit {
  rag_mode?: 'vector' | 'keyword' | 'none' | null;
  rag_top_score?: number | null;
  rag_threshold_used?: number | null;
  rag_chunk_ids?: string[] | null;
}

export interface SendReplyDto {
  content: string;
  /** Ảnh hoặc tệp đính kèm (Data URI PNG/JPG/WEBP/GIF/PDF hoặc URL công khai). */
  attachment_url?: string;
  /** Nếu true, lưu tin nhắn là AI Draft (đã được agent duyệt và gửi). */
  is_ai_draft?: boolean;
  /** Tùy chọn kênh gửi ra; nếu bỏ trống sẽ tự gửi theo kênh khách vừa nhắn gần nhất. */
  reply_channel?: 'web' | 'email' | 'telegram';
  /** Metadata audit RAG gắn vào tin nhắn AI (nếu là phản hồi AI). */
  rag_audit?: RagMessageAudit;
}

export interface SendReplyResult {
  message_id: string;
  ticket_code: string;
  channel: string;
  delivered: boolean;
  delivery_note?: string;
  attachments?: string | null;
}

@Injectable()
export class OutboundDispatcherService {
  private readonly logger = new Logger(OutboundDispatcherService.name);

  constructor(
    @InjectRepository(Ticket)
    private readonly ticketRepo: Repository<Ticket>,
    @InjectRepository(TicketMessage)
    private readonly messageRepo: Repository<TicketMessage>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly config: ConfigService,
    private readonly gateway: TicketsGateway,
    // Resolve exported singleton channel services at runtime across modules.
    // thay vì inject vào constructor — tránh circular ESM dependency
    private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * Lưu tin nhắn agent vào DB và gửi ra kênh tương ứng.
   */
  async sendReply(
    ticketIdentifier: string,
    agentId: string | null,
    dto: SendReplyDto,
    tenantId?: string,
    actorRole?: string,
  ): Promise<SendReplyResult> {
    const attachmentUrl = dto.attachment_url?.trim() || null;
    const rawContent = (dto.content ?? '').trim();
    if (!rawContent && !attachmentUrl) {
      throw new BadRequestException('Nội dung phản hồi không được để trống');
    }
    const effectiveContent = rawContent || 'Nhân viên CSKH đã gửi hình ảnh đính kèm.';
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        ticketIdentifier,
      );

    const persistReply = async (
      ticketRepo: Repository<Ticket>,
      messageRepo: Repository<TicketMessage>,
    ) => {
      const where = isUuid
        ? { ticket_id: ticketIdentifier, ...(tenantId ? { tenant_id: tenantId } : {}) }
        : { ticket_code: ticketIdentifier, ...(tenantId ? { tenant_id: tenantId } : {}) };

      const ticket = await ticketRepo.findOne({
        where,
        relations: { channel: true, customer: true },
      });

      if (!ticket) {
        throw new NotFoundException(`Không tìm thấy ticket: ${ticketIdentifier}`);
      }

      // Đọc danh sách nhân viên đồng hỗ trợ để kiểm tra quyền Agent và định tuyến WebSocket
      let collaboratorUserIds: string[] = [];
      if (typeof ticketRepo.manager?.query === 'function') {
        try {
          const collabRows: Array<{ user_id: string }> = await ticketRepo.manager.query(
            `SELECT user_id FROM public.ticket_collaborators WHERE ticket_id = $1`,
            [ticket.ticket_id],
          );
          collaboratorUserIds = collabRows.map((r) => r.user_id).filter(Boolean);
        } catch {
          collaboratorUserIds = [];
        }
      }

      if (actorRole?.toLowerCase() === 'agent') {
        const isAllowed =
          Boolean(agentId) &&
          (ticket.assigned_agent_id === agentId || collaboratorUserIds.includes(agentId!));
        if (!isAllowed) {
          throw new ForbiddenException(
            'Bạn chỉ có quyền trả lời các yêu cầu được phân công hoặc đồng hỗ trợ.',
          );
        }
      }

      // Xác định kênh gửi ra: ưu tiên kênh agent chọn -> kênh khách vừa nhắn gần nhất -> kênh gốc ticket
      const targetChannelType =
        dto.reply_channel ||
        ticket.last_active_channel ||
        ticket.channel?.channel_type ||
        'web';

      // Lưu tin nhắn vào database kèm source_channel, attachments và audit RAG (nếu có)
      const saved = messageRepo.create({
        ...(tenantId ? { tenant_id: tenantId } : {}),
        ticket_id: ticket.ticket_id,
        sender_id: agentId,
        sender_type: agentId === null ? 'ai' : 'agent',
        content: effectiveContent,
        ...(attachmentUrl ? { attachments: attachmentUrl } : {}),
        is_ai_draft: dto.is_ai_draft ?? false,
        source_channel: targetChannelType,
        ...(dto.rag_audit
          ? {
              rag_mode: dto.rag_audit.rag_mode ?? null,
              rag_top_score: dto.rag_audit.rag_top_score ?? null,
              rag_threshold_used: dto.rag_audit.rag_threshold_used ?? null,
              rag_chunk_ids: dto.rag_audit.rag_chunk_ids ?? null,
            }
          : {}),
      });
      const message = await messageRepo.save(saved);

      // Khi nhân viên CSKH đã vào gửi tin, tự động tạm dừng AI Auto-Reply để tránh AI nói chen ngang
      if (
        agentId !== null &&
        !ticket.ai_auto_reply_paused &&
        typeof ticketRepo.update === 'function'
      ) {
        await ticketRepo.update(
          { ticket_id: ticket.ticket_id, ...(tenantId ? { tenant_id: tenantId } : {}) },
          { ai_auto_reply_paused: true },
        );
      }

      // Nếu gửi sang kênh khác kênh gốc của ticket (omnichannel), tải config của kênh đích trong cùng tenant
      let targetChannelConfigJson = ticket.channel?.config_json ?? null;
      if (
        targetChannelType !== ticket.channel?.channel_type &&
        (targetChannelType === 'email' || targetChannelType === 'telegram') &&
        tenantId &&
        typeof ticketRepo.manager?.getRepository === 'function'
      ) {
        try {
          const targetChannels = await ticketRepo.manager
            .getRepository(Channel)
            .find({
              where: { tenant_id: tenantId, channel_type: targetChannelType },
            });
          const configuredChannel =
            targetChannels.find((ch) => Boolean(ch.config_json?.trim())) ??
            targetChannels[0];
          if (configuredChannel?.config_json) {
            targetChannelConfigJson = configuredChannel.config_json;
          }
        } catch {
          // Fallback về ticket.channel?.config_json nếu mock test không có Channel repo
        }
      }

      return {
        ticket,
        message,
        targetChannelType,
        targetChannelConfigJson,
        collaboratorUserIds,
      };
    };

    const {
      ticket,
      message,
      targetChannelType,
      targetChannelConfigJson,
      collaboratorUserIds,
    } =
      tenantId && this.ticketRepo.manager?.dataSource
        ? await withTenant(this.ticketRepo.manager.dataSource, tenantId, (manager) =>
            persistReply(
              manager.getRepository(Ticket),
              manager.getRepository(TicketMessage),
            ),
          )
        : await persistReply(this.ticketRepo, this.messageRepo);

    const participantUserIds = Array.from(
      new Set([
        ...(ticket.assigned_agent_id ? [ticket.assigned_agent_id] : []),
        ...collaboratorUserIds,
      ]),
    );

    // Phát realtime tới clients đang xem ticket này (Task 5.3 & 6.5 tenant-scoped)
    this.gateway.emitNewMessage({
      ...(ticket.tenant_id ? { tenant_id: ticket.tenant_id } : {}),
      message_id: message.message_id,
      ticket_id: ticket.ticket_id,
      ticket_code: ticket.ticket_code,
      sender_type: agentId === null ? 'ai' : 'agent',
      content: effectiveContent,
      ...(attachmentUrl ? { attachments: attachmentUrl } : {}),
      created_at: message.created_at,
      is_ai_draft: message.is_ai_draft,
      source_channel: targetChannelType,
      ...(participantUserIds.length > 0 ? { participant_user_ids: participantUserIds } : {}),
    });

    const channelType = targetChannelType;
    let delivered = false;
    let delivery_note: string | undefined;

    try {
      if (channelType === 'email') {
        delivered = await this.dispatchEmail(
          ticket,
          effectiveContent,
          targetChannelConfigJson,
          attachmentUrl,
        );
      } else if (channelType === 'telegram') {
        delivered = await this.dispatchTelegram(
          ticket,
          effectiveContent,
          targetChannelConfigJson,
          agentId === null,
          attachmentUrl,
        );
      } else {
        // Web widget / web form — tin nhắn đã lưu DB, client nhận realtime qua WebSocket
        delivered = true;
        delivery_note = 'Tin nhắn lưu DB; client nhận qua WebSocket.';
      }
    } catch (err) {
      delivery_note = `Lưu DB thành công nhưng gửi kênh ${channelType} thất bại: ${
        err instanceof Error ? err.message : String(err)
      }`;
      this.logger.warn(
        `[OUTBOUND] ticket=${ticket.ticket_code} channel=${channelType} error=${delivery_note}`,
      );
    }

    this.logger.log(
      `[OUTBOUND] ticket=${ticket.ticket_code} channel=${channelType} delivered=${delivered} msg=${message.message_id}`,
    );

    return {
      message_id: message.message_id,
      ticket_code: ticket.ticket_code,
      channel: channelType,
      delivered,
      delivery_note,
      ...(attachmentUrl ? { attachments: attachmentUrl } : {}),
    };
  }

  private async dispatchEmail(
    ticket: Ticket,
    content: string,
    channelConfigJson?: string | null,
    attachmentUrl?: string | null,
  ): Promise<boolean> {
    // Channel providers belong to their own modules, not TicketsModule.
    const emailService = this.moduleRef.get(EmailService, { strict: false });

    const customer = ticket.customer as User | null;
    const rawPrimary = customer?.email?.trim() || null;
    const rawTgEmail =
      (customer as User & { telegram_contact_email?: string | null })
        ?.telegram_contact_email?.trim() || null;
    const isPlaceholderEmail = (val?: string | null) =>
      !val || /@telegram\.(org|local)$/i.test(val);
    const toEmail = !isPlaceholderEmail(rawPrimary)
      ? rawPrimary
      : !isPlaceholderEmail(rawTgEmail)
        ? rawTgEmail
        : null;

    if (!toEmail) {
      this.logger.warn(
        `[OUTBOUND EMAIL] ticket=${ticket.ticket_code}: không có địa chỉ email thực của khách`,
      );
      return false;
    }

    const shopConfig = parseShopChannelConfig(
      channelConfigJson ?? ticket.channel?.config_json,
    );
    const hasCustomSmtp = Boolean(
      shopConfig.smtp_host ||
        shopConfig.smtp_port ||
        shopConfig.smtp_user ||
        shopConfig.smtp_pass ||
        shopConfig.smtp_from ||
        shopConfig.imap_user ||
        shopConfig.imap_pass,
    );

    const parsedAttachment = parseInlineDataUri(attachmentUrl);
    const emailAttachments = parsedAttachment
      ? [
          {
            filename: `${ticket.ticket_code.toLowerCase()}-attachment.${parsedAttachment.ext}`,
            content: parsedAttachment.buffer,
            contentType: parsedAttachment.mime,
          },
        ]
      : undefined;

    if (hasCustomSmtp) {
      const smtpOverride: EmailSmtpOverride = {
        host: shopConfig.smtp_host,
        port: shopConfig.smtp_port,
        secure: shopConfig.smtp_secure,
        user: shopConfig.smtp_user || shopConfig.imap_user,
        pass: shopConfig.smtp_pass || shopConfig.imap_pass,
        from: shopConfig.smtp_from || shopConfig.smtp_user || shopConfig.imap_user,
        fromName: shopConfig.smtp_from_name,
      };
      if (emailAttachments) {
        await emailService.sendEmail(
          toEmail,
          `Re: [${ticket.ticket_code}] ${ticket.subject}`,
          content,
          undefined,
          smtpOverride,
          emailAttachments,
        );
      } else {
        await emailService.sendEmail(
          toEmail,
          `Re: [${ticket.ticket_code}] ${ticket.subject}`,
          content,
          undefined,
          smtpOverride,
        );
      }
    } else if (emailAttachments) {
      await emailService.sendEmail(
        toEmail,
        `Re: [${ticket.ticket_code}] ${ticket.subject}`,
        content,
        undefined,
        undefined,
        emailAttachments,
      );
    } else {
      await emailService.sendEmail(
        toEmail,
        `Re: [${ticket.ticket_code}] ${ticket.subject}`,
        content,
      );
    }
    return true;
  }

  private async dispatchTelegram(
    ticket: Ticket,
    content: string,
    channelConfigJson?: string | null,
    isAiReply = false,
    attachmentUrl?: string | null,
  ): Promise<boolean> {
    const shopConfig = parseShopChannelConfig(
      channelConfigJson ?? ticket.channel?.config_json,
    );
    const token =
      shopConfig.telegram_bot_token?.trim() ||
      shopConfig.bot_token?.trim() ||
      this.config.get<string>('TELEGRAM_BOT_TOKEN')?.trim();
    if (!token) return false;

    // Channel providers belong to their own modules, not TicketsModule.
    const telegramService = this.moduleRef.get(TelegramService, { strict: false });

    const customer = ticket.customer as User | null;
    const chatId =
      (customer as User & { telegram_chat_id?: string | null })
        ?.telegram_chat_id;

    if (!chatId || !/^\d+$/.test(chatId)) {
      this.logger.warn(
        `[OUTBOUND TELEGRAM] ticket=${ticket.ticket_code}: không có telegram_chat_id`,
      );
      return false;
    }

    const formatted = `[${ticket.ticket_code}] ${content}`;
    const replyMarkup = isAiReply
      ? buildPostAiInlineKeyboard(ticket.ticket_id)
      : undefined;

    if (
      attachmentUrl &&
      typeof telegramService.sendTelegramPhoto === 'function'
    ) {
      await telegramService.sendTelegramPhoto(
        token,
        parseInt(chatId, 10),
        attachmentUrl,
        formatted,
        replyMarkup,
      );
    } else if (replyMarkup) {
      await telegramService.sendTelegramMessage(
        token,
        parseInt(chatId, 10),
        formatted,
        replyMarkup,
      );
    } else {
      await telegramService.sendTelegramMessage(
        token,
        parseInt(chatId, 10),
        formatted,
      );
    }
    return true;
  }
}
