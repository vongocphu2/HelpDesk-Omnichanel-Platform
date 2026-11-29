import { describe, it, expect, vi } from 'vitest';
import { TicketsGateway } from '../modules/tickets/tickets.gateway.js';
import { OutboundDispatcherService } from '../modules/tickets/outbound-dispatcher.service.js';
import { TelegramService } from '../modules/telegram/telegram.service.js';

describe('Multi-Tenant Isolation (Shop A vs Shop B)', () => {
  it('cô lập sự kiện WebSocket /ws giữa Shop A và Shop B', () => {
    const authService = { authenticate: vi.fn() };
    const gateway = new TicketsGateway(authService as never);

    const emitMock = vi.fn();
    const toMock = vi.fn().mockReturnValue({ emit: emitMock });
    gateway.server = { to: toMock } as never;

    gateway.emitNewMessage({
      message_id: 'msg-a',
      ticket_id: 'ticket-a',
      ticket_code: 'TK-1001',
      sender_type: 'customer',
      content: 'Tin nhắn Shop A',
      created_at: new Date(),
      is_ai_draft: false,
      tenant_id: 'shop-a',
    });

    expect(toMock).toHaveBeenCalledWith('ticket:ticket-a');
    expect(toMock).toHaveBeenCalledWith('inbox:shop-a');
    expect(toMock).not.toHaveBeenCalledWith('inbox:shop-b');
    expect(toMock).not.toHaveBeenCalledWith('inbox');
  });

  it('cô lập Bot Token Telegram khi OutboundDispatcher gửi phản hồi cho từng Shop', async () => {
    const ticketShopB = {
      ticket_id: 'ticket-b',
      ticket_code: 'TK-2002',
      subject: 'Hỏi đơn hàng Shop B',
      tenant_id: 'shop-b',
      channel: {
        channel_type: 'telegram',
        config_json: JSON.stringify({
          tenant_id: 'shop-b',
          telegram_bot_token: 'bot-token-shop-b',
        }),
      },
      customer: { telegram_chat_id: '555666' },
    };

    const telegramService = {
      sendTelegramMessage: vi.fn().mockResolvedValue(undefined),
    };
    const gateway = { emitNewMessage: vi.fn() };
    const messageRepo = {
      create: vi.fn().mockReturnValue({
        message_id: 'msg-b',
        created_at: new Date(),
        is_ai_draft: false,
      }),
      save: vi.fn().mockResolvedValue({
        message_id: 'msg-b',
        created_at: new Date(),
        is_ai_draft: false,
      }),
    };

    const dispatcher = new OutboundDispatcherService(
      { findOne: vi.fn().mockResolvedValue(ticketShopB) } as never,
      messageRepo as never,
      { findOne: vi.fn() } as never,
      { get: vi.fn().mockReturnValue('default-env-token') } as never,
      gateway as never,
      {
        get: vi.fn((token: unknown) =>
          token === TelegramService ? telegramService : null,
        ),
      } as never,
    );

    const result = await dispatcher.sendReply('TK-2002', 'agent-b', {
      content: 'Chào bạn từ Shop B',
    });

    expect(result.delivered).toBe(true);
    expect(telegramService.sendTelegramMessage).toHaveBeenCalledWith(
      'bot-token-shop-b',
      555666,
      '[TK-2002] Chào bạn từ Shop B',
    );
    expect(gateway.emitNewMessage).toHaveBeenCalledWith(
      expect.objectContaining({ tenant_id: 'shop-b' }),
    );
  });
});
