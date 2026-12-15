import { describe, it, expect, vi } from 'vitest';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { TelegramWebhookController } from './telegram-webhook.controller.js';

function setup(options?: {
  tenants?: Array<{ tenant_id: string }>;
  channelByTenant?: Record<string, Record<string, unknown> | null>;
}) {
  const tenants = options?.tenants ?? [{ tenant_id: 'tenant-shop-a' }];
  const channelByTenant = options?.channelByTenant ?? {
    'tenant-shop-a': {
      channel_id: '11111111-1111-4111-8111-111111111111',
      channel_type: 'telegram',
      tenant_id: 'tenant-shop-a',
      config_json: JSON.stringify({
        telegram_bot_token: 'bot-token-shop-a',
        telegram_webhook_secret: 'secret-shop-a',
      }),
    },
  };

  const dataSource = {
    query: vi.fn().mockResolvedValue(tenants),
    transaction: vi.fn(async (cb: (manager: unknown) => Promise<unknown>) => {
      let currentTenant = '';
      const manager = {
        query: vi.fn(async (_sql: string, params?: string[]) => {
          currentTenant = params?.[0] ?? '';
          return [];
        }),
        getRepository: vi.fn().mockReturnValue({
          findOne: vi.fn().mockImplementation(async () => {
            return channelByTenant[currentTenant] ?? null;
          }),
        }),
      };
      return cb(manager);
    }),
  };

  const configService = {
    get: vi.fn().mockReturnValue(undefined),
  };

  const telegramService = {
    handleUpdate: vi.fn().mockResolvedValue(undefined),
  };

  const controller = new TelegramWebhookController(
    dataSource as never,
    configService as never,
    telegramService as never,
  );

  return { controller, dataSource, telegramService };
}

describe('TelegramWebhookController (withTenant + RLS)', () => {
  const validUpdate = {
    update_id: 999001,
    message: {
      message_id: 1,
      text: 'Kiem tra don hang giup minh voi',
      chat: { id: 123456, type: 'private' },
      from: { id: 123456, first_name: 'LocTest' },
    },
  };

  it('tra cứu kênh trong withTenant và gọi handleUpdate với botToken + tenantId của Shop', async () => {
    const { controller, dataSource, telegramService } = setup({
      tenants: [{ tenant_id: 'tenant-shop-a' }, { tenant_id: 'tenant-shop-b' }],
      channelByTenant: {
        'tenant-shop-a': null,
        'tenant-shop-b': {
          channel_id: '22222222-2222-4222-8222-222222222222',
          channel_type: 'telegram',
          tenant_id: 'tenant-shop-b',
          config_json: JSON.stringify({
            telegram_bot_token: 'bot-token-shop-b',
            telegram_webhook_secret: 'secret-shop-b',
          }),
        },
      },
    });

    const result = await controller.handleDynamicWebhook(
      '22222222-2222-4222-8222-222222222222',
      'secret-shop-b',
      validUpdate,
    );

    expect(dataSource.transaction).toHaveBeenCalledTimes(2);
    expect(telegramService.handleUpdate).toHaveBeenCalledWith(validUpdate, {
      botToken: 'bot-token-shop-b',
      tenantId: 'tenant-shop-b',
      channelId: '22222222-2222-4222-8222-222222222222',
    });
    expect(result).toEqual({
      ok: true,
      channelId: '22222222-2222-4222-8222-222222222222',
      tenantId: 'tenant-shop-b',
    });
  });

  it('trả về 401 khi thiếu hoặc sai secret token của Shop', async () => {
    const { controller } = setup();

    await expect(
      controller.handleDynamicWebhook(
        '11111111-1111-4111-8111-111111111111',
        'wrong-secret',
        validUpdate,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('trả về 404 khi channelId không hợp lệ hoặc không tồn tại', async () => {
    const { controller } = setup();

    await expect(
      controller.handleDynamicWebhook('not-a-uuid', 'secret-shop-a', validUpdate),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('từ chối 401 khi channel chưa cấu hình webhook secret', async () => {
    const { controller, telegramService } = setup({
      tenants: [{ tenant_id: 'tenant-shop-a' }],
      channelByTenant: {
        'tenant-shop-a': {
          channel_id: '11111111-1111-4111-8111-111111111111',
          channel_type: 'telegram',
          tenant_id: 'tenant-shop-a',
          config_json: JSON.stringify({
            telegram_bot_token: 'bot-token-shop-a',
          }),
        },
      },
    });

    await expect(
      controller.handleDynamicWebhook(
        '11111111-1111-4111-8111-111111111111',
        'any-secret',
        validUpdate,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(telegramService.handleUpdate).not.toHaveBeenCalled();
  });
});
