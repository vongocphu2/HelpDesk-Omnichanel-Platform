import { describe, it, expect, vi } from 'vitest';
import { ChannelConfigService } from './channel-config.service.js';

describe('ChannelConfigService', () => {
  it('upsertConfig tạo mới cấu hình kênh cho Shop và lấy lại bot token', async () => {
    const stored: Array<{
      tenant_id: string;
      channel_type: string;
      is_active: boolean;
      config_json: Record<string, unknown>;
    }> = [];

    const repo = {
      findOne: vi.fn(async ({ where }: { where: { tenant_id: string; channel_type: string } }) =>
        stored.find(
          (item) =>
            item.tenant_id === where.tenant_id &&
            item.channel_type === where.channel_type,
        ) ?? null,
      ),
      create: vi.fn((val) => val),
      save: vi.fn(async (val) => {
        stored.push(val);
        return val;
      }),
      find: vi.fn(async () => stored),
    };

    const service = new ChannelConfigService(repo as never);

    await service.upsertConfig('tenant-1', 'telegram', {
      telegram_bot_token: 'bot-token-shop-1',
    });

    const token = await service.getTelegramBotToken('tenant-1');
    expect(token).toBe('bot-token-shop-1');
  });

  it('trả về null khi Shop chưa cấu hình Telegram', async () => {
    const repo = {
      findOne: vi.fn().mockResolvedValue(null),
    };
    const service = new ChannelConfigService(repo as never);

    expect(await service.getTelegramBotToken('missing-tenant')).toBeNull();
  });
});
