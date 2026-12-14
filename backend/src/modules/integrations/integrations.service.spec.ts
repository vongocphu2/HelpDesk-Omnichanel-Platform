import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { IntegrationsService } from './integrations.service.js';

describe('IntegrationsService', () => {
  it('rejects an unmatched ticket/customer/order within the tenant transaction', async () => {
    const query = vi.fn().mockResolvedValue([]);
    const service = new IntegrationsService({
      transaction: (work: (manager: { query: typeof query }) => Promise<unknown>) => work({ query }),
    } as never);
    await expect(service.linkOrder('shop-a', 'ticket-a', 'order-b')).rejects.toBeInstanceOf(NotFoundException);
    expect(query.mock.calls[1][1]).toEqual(['ticket-a', 'shop-a', 'order-b']);
  });

  const sampleDto = {
    external_customer_id: 'CUST-001',
    external_order_id: 'DH-901',
    customer_name: 'Khách demo',
    product_name: 'Áo Blazer đen XL',
    quantity: 1,
    total_amount: 450000,
    currency: 'VND',
    order_status: 'PENDING',
  };

  it('sets tenant context via withTenant and returns upserted order summary', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          external_order_id: 'DH-901',
          external_customer_id: 'CUST-001',
          order_status: 'PENDING',
        },
      ]);

    const dataSource = {
      transaction: vi.fn(async (cb: (m: { query: typeof query }) => Promise<unknown>) =>
        cb({ query }),
      ),
    };

    const service = new IntegrationsService(dataSource as never);
    const result = await service.sync('tenant-a-id', sampleDto);

    expect(result).toEqual({
      external_order_id: 'DH-901',
      external_customer_id: 'CUST-001',
      order_status: 'PENDING',
    });
    expect(query).toHaveBeenNthCalledWith(
      1,
      "SELECT set_config('app.current_tenant_id', $1, true)",
      ['tenant-a-id'],
    );
    expect(query.mock.calls[1][1]).toEqual([
      'tenant-a-id',
      'DH-901',
      'CUST-001',
      'Khách demo',
      'Áo Blazer đen XL',
      1,
      450000,
      'VND',
      'PENDING',
    ]);
  });

  it('throws 409 Conflict when same order ID belongs to a different customer in the same shop', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const dataSource = {
      transaction: vi.fn(async (cb: (m: { query: typeof query }) => Promise<unknown>) =>
        cb({ query }),
      ),
    };

    const service = new IntegrationsService(dataSource as never);
    await expect(service.sync('tenant-a-id', sampleDto)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('lists channels within tenant context and masks secret tokens/passwords', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          channel_id: 'ch-tg-1',
          channel_name: 'Telegram Shop A',
          channel_type: 'telegram',
          config_json: JSON.stringify({
            telegram_bot_token: 'secret-token-123',
            telegram_webhook_secret: 'secret-hook-456',
            bot_username: '@shop_a_bot',
            is_active: true,
          }),
        },
        {
          channel_id: 'ch-mail-1',
          channel_name: 'Email Shop A',
          channel_type: 'email',
          config_json: JSON.stringify({
            imap_host: 'imap.gmail.com',
            imap_user: 'shopa@example.com',
            imap_pass: 'app-pass',
            smtp_from: 'shopa@example.com',
          }),
        },
      ]);

    const dataSource = {
      transaction: vi.fn(async (cb: (m: { query: typeof query }) => Promise<unknown>) =>
        cb({ query }),
      ),
    };

    const service = new IntegrationsService(dataSource as never);
    const channels = await service.listChannels('tenant-a-id');

    expect(channels).toHaveLength(2);
    expect(channels[0]).toMatchObject({
      channel_id: 'ch-tg-1',
      name: 'Telegram Shop A',
      channel_type: 'telegram',
      address: '@shop_a_bot',
      is_active: true,
      config: {
        bot_username: '@shop_a_bot',
        has_bot_token: true,
        has_webhook_secret: true,
      },
    });
    expect(JSON.stringify(channels)).not.toContain('secret-token-123');
    expect(JSON.stringify(channels)).not.toContain('secret-hook-456');
    expect(JSON.stringify(channels)).not.toContain('app-pass');
  });

  it('upserts channel config and preserves existing secret when omitted on update', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          channel_id: 'ch-tg-1',
          channel_name: 'Telegram Old',
          channel_type: 'telegram',
          config_json: JSON.stringify({
            telegram_bot_token: 'kept-secret-token',
            bot_username: '@old_bot',
          }),
        },
      ])
      .mockResolvedValueOnce([
        {
          channel_id: 'ch-tg-1',
          channel_name: 'Telegram Shop A',
          channel_type: 'telegram',
          config_json: JSON.stringify({
            telegram_bot_token: 'kept-secret-token',
            bot_username: '@new_bot',
            is_active: true,
          }),
        },
      ]);

    const dataSource = {
      transaction: vi.fn(async (cb: (m: { query: typeof query }) => Promise<unknown>) =>
        cb({ query }),
      ),
    };

    const service = new IntegrationsService(dataSource as never);
    const updated = await service.upsertChannel('tenant-a-id', {
      channel_type: 'telegram',
      channel_name: 'Telegram Shop A',
      is_active: true,
      config: {
        bot_username: '@new_bot',
        telegram_bot_token: '',
      },
    });

    const updateArgs = query.mock.calls[2][1];
    const savedCfg = JSON.parse(updateArgs[2]);
    expect(savedCfg).toMatchObject({
      bot_username: '@new_bot',
      is_active: true,
    });
    expect(String(savedCfg.telegram_bot_token)).toMatch(/^enc:v1:/);
    expect(updated.address).toBe('@new_bot');
    expect(updated.config.has_bot_token).toBe(true);
  });

  it('throws NotFoundException when updating a channelId belonging to another tenant', async () => {
    const query = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const dataSource = {
      transaction: vi.fn(async (cb: (m: { query: typeof query }) => Promise<unknown>) =>
        cb({ query }),
      ),
    };

    const service = new IntegrationsService(dataSource as never);
    await expect(
      service.upsertChannel(
        'tenant-a-id',
        { channel_type: 'telegram', is_active: true },
        'other-tenant-channel-id',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates a widget ticket inside withTenant and publishes after commit', async () => {
    const events: string[] = [];
    const query = vi.fn(async () => {
      events.push('set-tenant');
      return [];
    });
    const manager = { query };
    const dataSource = {
      transaction: vi.fn(async (cb: (m: typeof manager) => Promise<unknown>) => {
        const res = await cb(manager);
        events.push('commit');
        return res;
      }),
    };
    const createdAt = new Date('2026-12-06T09:00:00Z');
    const ticketsService = {
      createFromWebForm: vi.fn(async (dto: Record<string, unknown>, m: unknown) => {
        events.push('create-ticket');
        expect(dto.channel_type).toBe('web');
        expect(m).toBe(manager);
        return {
          ticket_id: 'ticket-uuid-1',
          ticket_code: 'TK-9001',
          customer_id: 'customer-uuid-1',
          status: 'new',
          created_at: createdAt,
        };
      }),
      publishCreatedTicket: vi.fn(() => {
        events.push('publish');
      }),
    };

    const service = new IntegrationsService(dataSource as never, ticketsService as never);
    const result = await service.createWidgetTicket('tenant-a-id', {
      customer_name: 'Nguyen Van A',
      customer_email: 'a@example.com',
      subject: 'Hoi don hang NH-001',
      description: 'Don giao nham size, can ho tro gap.',
    } as never);

    expect(result).toEqual({
      ticket_id: 'ticket-uuid-1',
      ticket_code: 'TK-9001',
      customer_id: 'customer-uuid-1',
      visitor_token: expect.any(String),
      status: 'new',
      created_at: createdAt,
      merged: false,
      ai_auto_reply_paused: false,
    });
    expect(events).toEqual(['set-tenant', 'create-ticket', 'commit', 'publish']);
  });

  it('merges a widget message into an existing open cross-channel ticket for the same customer email', async () => {
    const events: string[] = [];
    const manager = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('set_config')) events.push('set-tenant');
        return [];
      }),
    };
    const dataSource = {
      transaction: vi.fn(async (cb: (m: typeof manager) => Promise<unknown>) => {
        const res = await cb(manager);
        events.push('commit');
        return res;
      }),
    };
    const createdAt = new Date('2026-12-06T09:00:00Z');
    const existingTicket = {
      ticket_id: 'ticket-email-1',
      ticket_code: 'TK-8888',
      customer_id: 'customer-uuid-1',
      status: 'open',
      created_at: createdAt,
    };
    const appendedMsg = {
      message_id: 'msg-web-2',
      sender_type: 'customer',
      content: 'Mình vừa nhắn thêm qua Web',
      source_channel: 'web',
    };
    const ticketsService = {
      appendActiveMessageByIdentity: vi.fn(async () => {
        events.push('merge-active-ticket');
        return { ticket: existingTicket, message: appendedMsg };
      }),
      createFromWebForm: vi.fn(),
      publishCustomerReply: vi.fn(() => {
        events.push('publish-reply');
      }),
      publishCreatedTicket: vi.fn(),
    };

    const service = new IntegrationsService(dataSource as never, ticketsService as never);
    const result = await service.createWidgetTicket('tenant-a-id', {
      customer_name: 'Nguyen Van A',
      customer_email: 'a@example.com',
      subject: 'Hoi tiep tren Web',
      description: 'Mình vừa nhắn thêm qua Web',
    } as never);

    expect(result).toEqual({
      ticket_id: 'ticket-email-1',
      ticket_code: 'TK-8888',
      customer_id: 'customer-uuid-1',
      visitor_token: expect.any(String),
      status: 'open',
      created_at: createdAt,
      merged: true,
      ai_auto_reply_paused: false,
    });
    expect(ticketsService.createFromWebForm).not.toHaveBeenCalled();
    expect(ticketsService.publishCreatedTicket).not.toHaveBeenCalled();
    expect(events).toEqual(['set-tenant', 'merge-active-ticket', 'commit', 'publish-reply']);
  });
});
