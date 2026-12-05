/**
 * Task 6.11 · Channel Config API — Kiểm tra cô lập cấu hình kênh theo Shop
 *
 * Tiêu chí nghiệm thu:
 *   - Admin Shop A và Shop B xem/sửa/lưu cấu hình độc lập.
 *   - Reload lại vẫn giữ đúng cấu hình từng shop.
 *   - Không lộ bot_token / imap_pass khi GET.
 *   - Shop A không thể đọc/ghi kênh của Shop B.
 *
 * Contract API (để Phúc nối frontend):
 *   GET  /api/v1/integrations/channels
 *     Header: Authorization: Bearer <jwt>
 *     Response: { channels: ChannelSummary[] }
 *
 *   POST /api/v1/integrations/channels
 *     Header: Authorization: Bearer <jwt>
 *     Body:   UpsertChannelDto
 *     Response: { channel: ChannelSummary }
 *
 *   PUT /api/v1/integrations/channels/:channelId
 *     Header: Authorization: Bearer <jwt>
 *     Body:   UpsertChannelDto
 *     Response: { channel: ChannelSummary }
 *
 * ChannelSummary (không lộ secret):
 *   {
 *     channel_id: string,       // UUID
 *     channel_name: string,
 *     name: string,             // alias channel_name
 *     channel_type: 'telegram' | 'email' | 'web',
 *     address: string | null,   // bot_username hoặc smtp_from/imap_user
 *     is_active: boolean,
 *     config: {
 *       // public fields (e.g. bot_username, imap_host, smtp_from)
 *       has_bot_token: boolean,       // thay cho telegram_bot_token
 *       has_webhook_secret: boolean,  // thay cho telegram_webhook_secret
 *       has_imap_pass: boolean,       // thay cho imap_pass / email_password
 *       has_smtp_pass: boolean,       // thay cho smtp_pass
 *     }
 *   }
 *
 * UpsertChannelDto:
 *   {
 *     channel_type: 'telegram' | 'email' | 'web',
 *     channel_name?: string,     // max 50 chars
 *     is_active?: boolean,
 *     config?: {
 *       // Telegram: telegram_bot_token, bot_username, telegram_webhook_secret
 *       // Email:    imap_host, imap_port, imap_user, imap_pass, imap_secure,
 *       //           smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass,
 *       //           smtp_from, smtp_from_name
 *       // Gửi secret rỗng ("") => giữ nguyên secret cũ
 *     }
 *   }
 */

import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { IntegrationsService } from './integrations.service.js';

const SHOP_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SHOP_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function buildDataSource(queryResponses: unknown[][]) {
  let callIndex = 0;
  return {
    transaction: vi.fn(async (cb: (m: { query: (sql: string, params?: unknown[]) => Promise<unknown[]> }) => Promise<unknown>) => {
      const manager = {
        query: vi.fn(async () => {
          const response = queryResponses[callIndex] ?? [];
          callIndex++;
          return response;
        }),
      };
      return cb(manager);
    }),
  };
}

describe('Task 6.11 · GET /api/v1/integrations/channels — cô lập theo shop', () => {
  it('Shop A nhận đúng danh sách kênh của mình (không lộ secret)', async () => {
    const ds = buildDataSource([
      [], // set_config
      [
        {
          channel_id: 'ch-tg-a',
          channel_name: 'Telegram Shop A',
          channel_type: 'telegram',
          config_json: JSON.stringify({
            telegram_bot_token: 'secret-token-shop-a',
            telegram_webhook_secret: 'secret-hook-shop-a',
            bot_username: '@shop_a_bot',
            is_active: true,
          }),
        },
      ],
    ]);
    const service = new IntegrationsService(ds as never);
    const channels = await service.listChannels(SHOP_A);

    expect(channels).toHaveLength(1);
    expect(channels[0].channel_id).toBe('ch-tg-a');
    expect(channels[0].channel_type).toBe('telegram');
    expect(channels[0].address).toBe('@shop_a_bot');
    expect(channels[0].is_active).toBe(true);

    // Secret phải bị ẩn
    const json = JSON.stringify(channels);
    expect(json).not.toContain('secret-token-shop-a');
    expect(json).not.toContain('secret-hook-shop-a');

    // Flag thay thế phải có
    expect(channels[0].config.has_bot_token).toBe(true);
    expect(channels[0].config.has_webhook_secret).toBe(true);
  });

  it('Shop B nhận đúng danh sách kênh của mình — không lẫn với Shop A', async () => {
    const ds = buildDataSource([
      [], // set_config
      [
        {
          channel_id: 'ch-email-b',
          channel_name: 'Email Shop B',
          channel_type: 'email',
          config_json: JSON.stringify({
            imap_host: 'imap.shopb.vn',
            imap_user: 'support@shopb.vn',
            imap_pass: 'secret-pass-shop-b',
            smtp_from: 'support@shopb.vn',
          }),
        },
      ],
    ]);
    const service = new IntegrationsService(ds as never);
    const channels = await service.listChannels(SHOP_B);

    expect(channels).toHaveLength(1);
    expect(channels[0].channel_id).toBe('ch-email-b');
    expect(channels[0].channel_type).toBe('email');
    expect(channels[0].address).toBe('support@shopb.vn');

    // Password bị ẩn
    const json = JSON.stringify(channels);
    expect(json).not.toContain('secret-pass-shop-b');
    expect(channels[0].config.has_imap_pass).toBe(true);
  });

  it('Shop A không thấy kênh nào khi DB trả rỗng (RLS đã lọc)', async () => {
    const ds = buildDataSource([[], []]);
    const service = new IntegrationsService(ds as never);
    const channels = await service.listChannels(SHOP_A);
    expect(channels).toHaveLength(0);
  });
});

describe('Task 6.11 · POST /api/v1/integrations/channels — tạo cấu hình', () => {
  it('Shop A tạo kênh Telegram mới: trả về channel đã sanitize', async () => {
    const ds = buildDataSource([
      [], // set_config
      [], // lookup existing (không có)
      [
        {
          channel_id: 'new-ch-tg',
          channel_name: 'Telegram Shop A',
          channel_type: 'telegram',
          config_json: JSON.stringify({
            telegram_bot_token: 'new-token',
            bot_username: '@new_bot',
            is_active: true,
          }),
        },
      ],
    ]);
    const service = new IntegrationsService(ds as never);
    const result = await service.upsertChannel(SHOP_A, {
      channel_type: 'telegram',
      channel_name: 'Telegram Shop A',
      is_active: true,
      config: {
        telegram_bot_token: 'new-token',
        bot_username: '@new_bot',
      },
    });

    expect(result.channel_id).toBe('new-ch-tg');
    expect(result.address).toBe('@new_bot');
    expect(result.config.has_bot_token).toBe(true);
    expect(JSON.stringify(result)).not.toContain('new-token');
  });

  it('Cập nhật kênh — secret rỗng => giữ nguyên secret cũ (không ghi đè)', async () => {
    const ds = buildDataSource([
      [], // set_config
      [
        {
          channel_id: 'ch-tg-a',
          channel_name: 'Telegram Old',
          channel_type: 'telegram',
          config_json: JSON.stringify({
            telegram_bot_token: 'kept-secret',
            bot_username: '@old_bot',
          }),
        },
      ],
      [
        {
          channel_id: 'ch-tg-a',
          channel_name: 'Telegram Shop A',
          channel_type: 'telegram',
          config_json: JSON.stringify({
            telegram_bot_token: 'kept-secret',
            bot_username: '@updated_bot',
            is_active: true,
          }),
        },
      ],
    ]);
    const service = new IntegrationsService(ds as never);
    const result = await service.upsertChannel(SHOP_A, {
      channel_type: 'telegram',
      channel_name: 'Telegram Shop A',
      is_active: true,
      config: {
        bot_username: '@updated_bot',
        telegram_bot_token: '', // rỗng => phải giữ nguyên
      },
    });

    expect(result.address).toBe('@updated_bot');
    expect(result.config.has_bot_token).toBe(true);
    expect(JSON.stringify(result)).not.toContain('kept-secret');
  });
});

describe('Task 6.11 · PUT /api/v1/integrations/channels/:channelId — cô lập channelId', () => {
  it('Shop A không thể cập nhật channelId thuộc Shop B (NotFoundException)', async () => {
    // withTenant đặt tenant_id = SHOP_A, query trả [] vì channel thuộc SHOP_B bị RLS lọc
    const ds = buildDataSource([[], []]);
    const service = new IntegrationsService(ds as never);

    await expect(
      service.upsertChannel(
        SHOP_A,
        { channel_type: 'telegram' },
        'ch-belongs-to-shop-b',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('Shop A cập nhật đúng channelId của mình: thành công', async () => {
    const ds = buildDataSource([
      [], // set_config
      [
        {
          channel_id: 'ch-tg-a',
          channel_name: 'Telegram Shop A',
          channel_type: 'telegram',
          config_json: JSON.stringify({ bot_username: '@shop_a_bot', is_active: true }),
        },
      ],
      [
        {
          channel_id: 'ch-tg-a',
          channel_name: 'Telegram Shop A Updated',
          channel_type: 'telegram',
          config_json: JSON.stringify({ bot_username: '@shop_a_bot', is_active: false }),
        },
      ],
    ]);
    const service = new IntegrationsService(ds as never);
    const result = await service.upsertChannel(
      SHOP_A,
      { channel_type: 'telegram', channel_name: 'Telegram Shop A Updated', is_active: false },
      'ch-tg-a',
    );
    expect(result.channel_id).toBe('ch-tg-a');
    expect(result.is_active).toBe(false);
  });
});

describe('Task 6.11 · Reload lại vẫn giữ đúng cấu hình từng shop', () => {
  it('Shop A reload: nhận đúng cấu hình với address và flags đã lưu', async () => {
    const savedConfig = JSON.stringify({
      telegram_bot_token: 'persistent-token',
      bot_username: '@persistent_bot',
      telegram_webhook_secret: 'persistent-hook',
      is_active: true,
    });
    const ds = buildDataSource([
      [],
      [{ channel_id: 'ch-reload', channel_name: 'TG', channel_type: 'telegram', config_json: savedConfig }],
    ]);
    const service = new IntegrationsService(ds as never);
    const channels = await service.listChannels(SHOP_A);

    expect(channels[0].address).toBe('@persistent_bot');
    expect(channels[0].is_active).toBe(true);
    expect(channels[0].config.has_bot_token).toBe(true);
    expect(channels[0].config.has_webhook_secret).toBe(true);
    expect(JSON.stringify(channels)).not.toContain('persistent-token');
    expect(JSON.stringify(channels)).not.toContain('persistent-hook');
  });
});
