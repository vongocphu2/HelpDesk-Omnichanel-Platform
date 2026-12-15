import {
  Body,
  Controller,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import { Channel } from '../../database/entities/index.js';
import { withTenant } from '../../database/with-tenant.js';
import { decryptChannelConfigSecrets } from '../../common/crypto/channel-secrets.util.js';
import { TelegramService } from './telegram.service.js';
import { assertValidTelegramUpdate } from './telegram-update.validator.js';

export interface TelegramChannelConfig {
  tenant_id?: string;
  telegram_bot_token?: string;
  bot_token?: string;
  telegram_webhook_secret?: string;
  webhook_secret?: string;
  telegram_welcome_message?: string;
  telegram_shop_url?: string;
  telegram_menu_buttons?: Array<{ label: string; prompt: string }>;
  [key: string]: unknown;
}

export function parseChannelJsonConfig(
  raw?: string | null,
): TelegramChannelConfig {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null
      ? (decryptChannelConfigSecrets(parsed as Record<string, unknown>) as TelegramChannelConfig)
      : {};
  } catch {
    return {};
  }
}

/**
 * Task 6.8 — Webhook Telegram động theo từng Shop/Channel (tuân thủ PostgreSQL RLS):
 * POST /api/v1/webhooks/telegram/:channelId
 */
@Controller('webhooks/telegram')
export class TelegramWebhookController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly telegramService: TelegramService,
  ) {}

  @Post(':channelId')
  @HttpCode(200)
  async handleDynamicWebhook(
    @Param('channelId') channelId: string,
    @Headers('x-telegram-bot-api-secret-token')
    receivedToken: string | undefined,
    @Body() update: unknown,
  ) {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        channelId,
      );
    if (!isUuid) {
      throw new NotFoundException(
        `Không tìm thấy kênh Telegram: ${channelId}`,
      );
    }

    // public.tenants không bật RLS — lấy danh sách tenant đang active để tìm channel trong withTenant
    const tenants: Array<{ tenant_id: string }> = await this.dataSource.query(
      `SELECT tenant_id FROM public.tenants WHERE status = 'active'`,
    );

    let matchedChannel: Channel | null = null;
    let matchedTenantId: string | undefined;

    for (const row of tenants) {
      const found = await withTenant(
        this.dataSource,
        row.tenant_id,
        (manager) =>
          manager.getRepository(Channel).findOne({
            where: { channel_id: channelId, channel_type: 'telegram' },
          }),
      );
      if (found) {
        matchedChannel = found;
        matchedTenantId = found.tenant_id ?? row.tenant_id;
        break;
      }
    }

    if (!matchedChannel || !matchedTenantId) {
      throw new NotFoundException(
        `Không tìm thấy kênh Telegram: ${channelId}`,
      );
    }

    const cfg = parseChannelJsonConfig(matchedChannel.config_json);
    const expectedSecret =
      cfg.telegram_webhook_secret?.trim() ||
      cfg.webhook_secret?.trim() ||
      this.configService.get<string>('TELEGRAM_WEBHOOK_SECRET')?.trim();

    if (!expectedSecret) {
      throw new UnauthorizedException(
        'Kênh Telegram chưa cấu hình webhook secret',
      );
    }

    if (typeof receivedToken !== 'string' || receivedToken.length === 0) {
      throw new UnauthorizedException('Thiếu Telegram webhook secret');
    }

    const expectedBuf = Buffer.from(expectedSecret);
    const receivedBuf = Buffer.from(receivedToken);

    if (
      expectedBuf.length !== receivedBuf.length ||
      !timingSafeEqual(expectedBuf, receivedBuf)
    ) {
      throw new UnauthorizedException(
        'Telegram webhook secret không hợp lệ',
      );
    }

    assertValidTelegramUpdate(update);

    const botToken =
      cfg.telegram_bot_token?.trim() ||
      cfg.bot_token?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN')?.trim();

    const safeMenuConfig: Record<string, unknown> = {
      ...(cfg.telegram_welcome_message
        ? { telegram_welcome_message: cfg.telegram_welcome_message }
        : {}),
      ...(cfg.telegram_shop_url ? { telegram_shop_url: cfg.telegram_shop_url } : {}),
      ...(Array.isArray(cfg.telegram_menu_buttons)
        ? { telegram_menu_buttons: cfg.telegram_menu_buttons }
        : {}),
    };

    await this.telegramService.handleUpdate(update, {
      botToken,
      tenantId: matchedTenantId,
      channelId: matchedChannel.channel_id,
      ...(Object.keys(safeMenuConfig).length > 0
        ? { channelConfig: safeMenuConfig }
        : {}),
    });

    return { ok: true, channelId: matchedChannel.channel_id, tenantId: matchedTenantId };
  }
}
