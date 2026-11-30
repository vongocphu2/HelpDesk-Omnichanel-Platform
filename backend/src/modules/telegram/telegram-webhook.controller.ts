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
import { TelegramService } from './telegram.service.js';
import { assertValidTelegramUpdate } from './telegram-update.validator.js';

export interface TelegramChannelConfig {
  tenant_id?: string;
  telegram_bot_token?: string;
  bot_token?: string;
  telegram_webhook_secret?: string;
  webhook_secret?: string;
}

export function parseChannelJsonConfig(
  raw?: string | null,
): TelegramChannelConfig {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as TelegramChannelConfig)
      : {};
  } catch {
    return {};
  }
}

/**
 * Task 6.8 — Webhook Telegram động theo từng Shop/Channel:
 * POST /webhooks/telegram/:channelId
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

    const channel = await this.dataSource
      .getRepository(Channel)
      .findOne({ where: { channel_id: channelId } });

    if (!channel || channel.channel_type !== 'telegram') {
      throw new NotFoundException(
        `Không tìm thấy kênh Telegram: ${channelId}`,
      );
    }

    const cfg = parseChannelJsonConfig(channel.config_json);
    const expectedSecret =
      cfg.telegram_webhook_secret?.trim() ||
      cfg.webhook_secret?.trim() ||
      this.configService.get<string>('TELEGRAM_WEBHOOK_SECRET')?.trim();

    if (expectedSecret) {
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
    }

    assertValidTelegramUpdate(update);

    const botToken =
      cfg.telegram_bot_token?.trim() ||
      cfg.bot_token?.trim() ||
      this.configService.get<string>('TELEGRAM_BOT_TOKEN')?.trim();

    await this.telegramService.handleUpdate(update, {
      botToken,
      tenantId: cfg.tenant_id,
      channelId: channel.channel_id,
    });

    return { ok: true, channelId: channel.channel_id };
  }
}
