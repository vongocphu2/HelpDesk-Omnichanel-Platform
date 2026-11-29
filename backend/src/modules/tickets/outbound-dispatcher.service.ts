import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Ticket, TicketMessage, User } from '../../database/entities/index.js';
import { EmailService, type EmailSmtpOverride } from '../email/email.service.js';
import { TelegramService } from '../telegram/telegram.service.js';
import { TicketsGateway } from './tickets.gateway.js';

interface ShopChannelConfig {
  tenant_id?: string;
  telegram_bot_token?: string;
  bot_token?: string;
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
      ? (parsed as ShopChannelConfig)
      : {};
  } catch {
    return {};
  }
}

export interface SendReplyDto {
  content: string;
  /** Nếu true, lưu tin nhắn là AI Draft (đã được agent duyệt và gửi). */
  is_ai_draft?: boolean;
}

export interface SendReplyResult {
  message_id: string;
  ticket_code: string;
  channel: string;
  delivered: boolean;
  delivery_note?: string;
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
    // ModuleRef cho phép lấy EmailService/TelegramService lúc runtime
    // thay vì inject vào constructor — tránh circular ESM dependency
    private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * Lưu tin nhắn agent vào DB và gửi ra kênh tương ứng.
   */
  async sendReply(
    ticketIdentifier: string,
    agentId: string,
    dto: SendReplyDto,
  ): Promise<SendReplyResult> {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        ticketIdentifier,
      );

    const ticket = await this.ticketRepo.findOne({
      where: isUuid
        ? { ticket_id: ticketIdentifier }
        : { ticket_code: ticketIdentifier },
      relations: { channel: true, customer: true },
    });

    if (!ticket) {
      throw new NotFoundException(`Không tìm thấy ticket: ${ticketIdentifier}`);
    }

    // Lưu tin nhắn vào database
    const saved = this.messageRepo.create({
      ticket_id: ticket.ticket_id,
      sender_id: agentId,
      sender_type: 'agent',
      content: dto.content,
      is_ai_draft: dto.is_ai_draft ?? false,
    });
    const message = await this.messageRepo.save(saved);

    const shopConfig = parseShopChannelConfig(ticket.channel?.config_json);
    const tenantId =
      (ticket as Ticket & { tenant_id?: string | null }).tenant_id ??
      shopConfig.tenant_id ??
      null;

    // Phát realtime tới clients đang xem ticket này (Task 5.3 + Task 6.2 theo tenant_id)
    this.gateway.emitNewMessage({
      message_id: message.message_id,
      ticket_id: ticket.ticket_id,
      ticket_code: ticket.ticket_code,
      sender_type: 'agent',
      content: dto.content,
      created_at: message.created_at,
      is_ai_draft: message.is_ai_draft,
      tenant_id: tenantId,
    });

    const channelType = ticket.channel?.channel_type ?? 'web';
    let delivered = false;
    let delivery_note: string | undefined;

    try {
      if (channelType === 'email' || channelType === 'web') {
        // Vé từ Email hoặc Web Form đều tự động gửi email phản hồi về cho khách
        delivered = await this.dispatchEmail(ticket, dto.content);
        delivery_note = delivered
          ? 'Đã gửi email phản hồi về hòm thư của khách hàng.'
          : 'Không có địa chỉ email hợp lệ của khách hàng.';
      } else if (channelType === 'telegram') {
        delivered = await this.dispatchTelegram(ticket, dto.content);
        delivery_note = delivered
          ? 'Đã gửi phản hồi qua Telegram bot.'
          : 'Không có telegram_chat_id của khách.';
      } else {
        // Kênh khác — tin nhắn đã lưu DB, client nhận qua WebSocket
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
    };
  }

  private async dispatchEmail(ticket: Ticket, content: string): Promise<boolean> {
    const customer = ticket.customer as User | null;
    const toEmail =
      (customer as User & { telegram_contact_email?: string | null })
        ?.telegram_contact_email ?? customer?.email;

    if (!toEmail) {
      this.logger.warn(
        `[OUTBOUND EMAIL] ticket=${ticket.ticket_code}: không có địa chỉ email khách`,
      );
      return false;
    }

    let emailService: EmailService | null = null;
    try {
      emailService = this.moduleRef.get(EmailService, { strict: false });
    } catch {
      emailService = null;
    }

    if (!emailService) {
      this.logger.warn(
        `[OUTBOUND EMAIL] ticket=${ticket.ticket_code}: không tìm thấy EmailService`,
      );
      return false;
    }

    const shopConfig = parseShopChannelConfig(ticket.channel?.config_json);
    const hasCustomSmtp = Boolean(
      shopConfig.smtp_host ||
        shopConfig.smtp_port ||
        shopConfig.smtp_user ||
        shopConfig.smtp_pass ||
        shopConfig.smtp_from,
    );

    const smtpOverride: EmailSmtpOverride | undefined = hasCustomSmtp
      ? {
          host: shopConfig.smtp_host,
          port: shopConfig.smtp_port,
          secure: shopConfig.smtp_secure,
          user: shopConfig.smtp_user,
          pass: shopConfig.smtp_pass,
          from: shopConfig.smtp_from,
          fromName: shopConfig.smtp_from_name,
        }
      : undefined;

    if (smtpOverride) {
      await emailService.sendEmail(
        toEmail,
        `Re: [${ticket.ticket_code}] ${ticket.subject}`,
        content,
        undefined,
        smtpOverride,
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

  private async dispatchTelegram(ticket: Ticket, content: string): Promise<boolean> {
    const shopConfig = parseShopChannelConfig(ticket.channel?.config_json);
    const token =
      shopConfig.telegram_bot_token?.trim() ||
      shopConfig.bot_token?.trim() ||
      this.config.get<string>('TELEGRAM_BOT_TOKEN')?.trim();
    if (!token) return false;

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

    let telegramService: TelegramService | null = null;
    try {
      telegramService = this.moduleRef.get(TelegramService, { strict: false });
    } catch {
      telegramService = null;
    }

    if (telegramService) {
      await telegramService.sendTelegramMessage(
        token,
        parseInt(chatId, 10),
        `[${ticket.ticket_code}] ${content}`,
      );
    } else {
      // Fallback trực tiếp gọi Telegram API nếu moduleRef chưa tìm thấy
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: parseInt(chatId, 10),
          text: `[${ticket.ticket_code}] ${content}`,
        }),
      });
    }

    return true;
  }
}
