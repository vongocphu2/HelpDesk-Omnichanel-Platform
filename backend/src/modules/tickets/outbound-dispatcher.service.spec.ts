import { describe, it, expect, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { OutboundDispatcherService } from './outbound-dispatcher.service.js';
import { EmailService } from '../email/email.service.js';
import { TelegramService } from '../telegram/telegram.service.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Ticket giả với channel và customer đầy đủ */
function makeTicket(channelType = 'web', overrides = {}) {
  return {
    ticket_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    ticket_code: 'TK-0002',
    subject: 'Hỗ trợ kỹ thuật',
    channel: { channel_type: channelType },
    customer: {
      email: 'khach@example.com',
      telegram_chat_id: '123456789',
    },
    ...overrides,
  };
}

/** Message giả được trả về sau khi lưu DB */
function makeSavedMessage() {
  return {
    message_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    ticket_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    created_at: new Date(),
    is_ai_draft: false,
  };
}

// ─── Setup ────────────────────────────────────────────────────────────────────

function setup(channelType = 'web') {
  const ticket = makeTicket(channelType);

  // ticketRepo.findOne trả ticket giả
  const ticketRepo = {
    findOne: vi.fn().mockResolvedValue(ticket),
  };

  // messageRepo.create + save mô phỏng lưu tin nhắn vào DB
  const messageRepo = {
    create: vi.fn().mockReturnValue(makeSavedMessage()),
    save: vi.fn().mockResolvedValue(makeSavedMessage()),
  };

  const userRepo = { findOne: vi.fn() };

  // EmailService.sendEmail — mock để không gửi email thật
  const emailService = {
    sendEmail: vi.fn().mockResolvedValue(undefined),
  };

  // TelegramService.sendTelegramMessage — mock để không gọi Telegram API thật
  const telegramService = {
    sendTelegramMessage: vi.fn().mockResolvedValue(undefined),
  };

  const config = {
    get: vi.fn().mockReturnValue('fake-token'),
  };

  // TicketsGateway.emitNewMessage — mock để không cần Socket.IO thật
  const gateway = {
    emitNewMessage: vi.fn(),
  };

// Constructor mới: ticketRepo, messageRepo, userRepo, config, gateway, moduleRef
// EmailService và TelegramService không còn trong constructor — moduleRef.get() trả đúng service theo class
const moduleRef = {
    get: vi.fn().mockImplementation((token: unknown) => {
        if (token === EmailService) return emailService;
        if (token === TelegramService) return telegramService;
        return null;
    }),
    resolve: vi.fn().mockImplementation((token: unknown) => {
        // token là class constructor — so sánh trực tiếp
        if (token === EmailService) return Promise.resolve(emailService);
        if (token === TelegramService) return Promise.resolve(telegramService);
        return Promise.resolve(null);
    }),
};

const service = new OutboundDispatcherService(
    ticketRepo as never,
    messageRepo as never,
    userRepo as never,
    config as never,
    gateway as never,
    moduleRef as never,
);

  return { service, ticket, ticketRepo, messageRepo, emailService, telegramService, gateway };
}

// ─── Test cases ───────────────────────────────────────────────────────────────

describe('OutboundDispatcherService.sendReply', () => {

  it('ném NotFoundException khi ticket không tồn tại', async () => {
    // ticketRepo.findOne trả null → ticket không có trong DB → 404
    const { service, ticketRepo } = setup();
    ticketRepo.findOne.mockResolvedValue(null);

    await expect(
      service.sendReply('TK-9999', 'agent-id', { content: 'Xin chào' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lưu tin nhắn vào DB, emit Socket.IO và gửi email khi kênh là web', async () => {
    // Kênh web: lưu DB, emit realtime và gửi email phản hồi về Gmail khách đã điền trên Web Form
    const { service, messageRepo, emailService, telegramService, gateway } = setup('web');

    const result = await service.sendReply(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'agent-uuid',
      { content: 'Chúng tôi đã ghi nhận yêu cầu của bạn.' },
    );

    // Phải lưu message vào DB
    expect(messageRepo.save).toHaveBeenCalledOnce();
    // Phải emit realtime tới client qua Socket.IO
    expect(gateway.emitNewMessage).toHaveBeenCalledOnce();
    // Gửi email phản hồi về cho khách, không gọi telegram
    expect(emailService.sendEmail).toHaveBeenCalledOnce();
    expect(telegramService.sendTelegramMessage).not.toHaveBeenCalled();
    // Kết quả trả về delivered = true
    expect(result.delivered).toBe(true);
    expect(result.channel).toBe('web');
  });

  it('gửi email khi kênh là email', async () => {
    // Kênh email: sau khi lưu DB phải gọi emailService.sendEmail
    const { service, emailService } = setup('email');

    const result = await service.sendReply(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'agent-uuid',
      { content: 'Phản hồi qua email.' },
    );

    expect(emailService.sendEmail).toHaveBeenCalledOnce();
    expect(result.delivered).toBe(true);
    expect(result.channel).toBe('email');
  });

  it('gửi telegram khi kênh là telegram', async () => {
    // Kênh telegram: sau khi lưu DB phải gọi telegramService.sendTelegramMessage
    const { service, telegramService } = setup('telegram');

    const result = await service.sendReply(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'agent-uuid',
      { content: 'Phản hồi qua Telegram.' },
    );

    expect(telegramService.sendTelegramMessage).toHaveBeenCalledOnce();
    expect(result.delivered).toBe(true);
    expect(result.channel).toBe('telegram');
  });

  it('đánh dấu is_ai_draft = true khi agent gửi draft AI', async () => {
    // Agent xem draft AI, bấm gửi → is_ai_draft = true được lưu vào DB
    const { service, messageRepo } = setup('web');

    await service.sendReply(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'agent-uuid',
      { content: 'Draft từ AI.', is_ai_draft: true },
    );

    // messageRepo.create phải nhận is_ai_draft = true
    expect(messageRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ is_ai_draft: true }),
    );
  });

  it('Task 6.8 - gửi Telegram bằng bot_token riêng trong channel.config_json', async () => {
    const { service, ticket, telegramService, gateway } = setup('telegram');
    ticket.channel = {
      channel_type: 'telegram',
      config_json: JSON.stringify({
        tenant_id: 'shop-1',
        telegram_bot_token: 'custom-shop-1-token',
      }),
    } as never;

    const result = await service.sendReply(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'agent-uuid',
      { content: 'Chào từ Shop 1' },
    );

    expect(result.delivered).toBe(true);
    expect(telegramService.sendTelegramMessage).toHaveBeenCalledWith(
      'custom-shop-1-token',
      123456789,
      '[TK-0002] Chào từ Shop 1',
    );
    expect(gateway.emitNewMessage).toHaveBeenCalledWith(
      expect.objectContaining({ tenant_id: 'shop-1' }),
    );
  });

  it('Task 6.8 - gửi Email bằng cấu hình SMTP riêng trong channel.config_json', async () => {
    const { service, ticket, emailService } = setup('email');
    ticket.channel = {
      channel_type: 'email',
      config_json: JSON.stringify({
        tenant_id: 'shop-2',
        smtp_host: 'smtp.shop2.com',
        smtp_port: 465,
        smtp_secure: true,
        smtp_user: 'support@shop2.com',
        smtp_pass: 'secret',
      }),
    } as never;

    const result = await service.sendReply(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'agent-uuid',
      { content: 'Phản hồi từ Shop 2' },
    );

    expect(result.delivered).toBe(true);
    expect(emailService.sendEmail).toHaveBeenCalledWith(
      'khach@example.com',
      'Re: [TK-0002] Hỗ trợ kỹ thuật',
      'Phản hồi từ Shop 2',
      undefined,
      expect.objectContaining({
        host: 'smtp.shop2.com',
        port: 465,
        secure: true,
        user: 'support@shop2.com',
        pass: 'secret',
      }),
    );
  });

});
