import { describe, it, expect, vi } from 'vitest';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { TelegramWebhookController } from './telegram-webhook.controller.js';

const TEST_CHANNEL_ID = '11111111-1111-4111-8111-111111111111';

function setup(options: {
  channel?: {
    channel_id: string;
    channel_type: string;
    config_json: string | null;
  } | null;
  envSecret?: string;
  envToken?: string;
} = {}) {
  const channel =
    options.channel === undefined
      ? {
          channel_id: TEST_CHANNEL_ID,
          channel_type: 'telegram',
          config_json: JSON.stringify({
            tenant_id: 'shop-a',
            telegram_bot_token: 'shop-a-bot-token',
            telegram_webhook_secret: 'shop-a-secret',
          }),
        }
      : options.channel;

  const channelRepo = {
    findOne: vi.fn().mockResolvedValue(channel),
  };

  const dataSource = {
    getRepository: vi.fn().mockReturnValue(channelRepo),
  };

  const configService = {
    get: vi.fn((key: string) => {
      if (key === 'TELEGRAM_WEBHOOK_SECRET') return options.envSecret;
      if (key === 'TELEGRAM_BOT_TOKEN') return options.envToken;
      return undefined;
    }),
  };

  const telegramService = {
    handleUpdate: vi.fn().mockResolvedValue(undefined),
  };

  const controller = new TelegramWebhookController(
    dataSource as never,
    configService as never,
    telegramService as never,
  );

  return { controller, channelRepo, telegramService };
}

describe('TelegramWebhookController - Task 6.8', () => {
  const validUpdate = {
    update_id: 1001,
    message: {
      message_id: 1,
      text: 'Xin chào shop A',
      chat: { id: 999, type: 'private' },
      from: { id: 888, first_name: 'Khach' },
    },
  };

  it('đọc bot_token & tenant_id riêng của Shop và gọi TelegramService.handleUpdate', async () => {
    const { controller, telegramService } = setup();

    const result = await controller.handleDynamicWebhook(
      TEST_CHANNEL_ID,
      'shop-a-secret',
      validUpdate,
    );

    expect(result).toEqual({ ok: true, channelId: TEST_CHANNEL_ID });
    expect(telegramService.handleUpdate).toHaveBeenCalledWith(validUpdate, {
      botToken: 'shop-a-bot-token',
      tenantId: 'shop-a',
      channelId: TEST_CHANNEL_ID,
    });
  });

  it('ném NotFoundException khi channelId không tồn tại hoặc không phải kênh telegram', async () => {
    const { controller } = setup({ channel: null });

    await expect(
      controller.handleDynamicWebhook('missing', 'secret', validUpdate),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('ném UnauthorizedException khi secret header sai', async () => {
    const { controller } = setup();

    await expect(
      controller.handleDynamicWebhook(
        TEST_CHANNEL_ID,
        'wrong-secret',
        validUpdate,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
