import { BadRequestException } from '@nestjs/common';
import type { TelegramUpdate } from './telegram.service.js';

/**
 * Kiểm tra cấu trúc payload Telegram Update nhận từ Webhook.
 * Dùng chung cho cả webhook tĩnh (/telegram/webhook) và động (/webhooks/telegram/:channelId).
 */
export function assertValidTelegramUpdate(
  value: unknown,
): asserts value is TelegramUpdate {
  const isObject = (input: unknown): input is Record<string, unknown> =>
    typeof input === 'object' && input !== null && !Array.isArray(input);

  const isInteger = (input: unknown): input is number =>
    typeof input === 'number' && Number.isSafeInteger(input);

  if (
    !isObject(value) ||
    !isInteger(value.update_id) ||
    value.update_id < 0
  ) {
    throw new BadRequestException('Telegram update_id không hợp lệ');
  }

  // Update hợp lệ thuộc loại khác sẽ được service bỏ qua.
  if (value.message === undefined) {
    return;
  }

  const message = value.message;

  if (
    !isObject(message) ||
    !isInteger(message.message_id) ||
    message.message_id < 0
  ) {
    throw new BadRequestException('Telegram message không hợp lệ');
  }

  const chat = message.chat;

  if (
    !isObject(chat) ||
    !isInteger(chat.id) ||
    typeof chat.type !== 'string' ||
    chat.type.length === 0
  ) {
    throw new BadRequestException('Telegram chat không hợp lệ');
  }

  if (message.text !== undefined && typeof message.text !== 'string') {
    throw new BadRequestException('Telegram text phải là chuỗi');
  }

  if (message.from !== undefined) {
    const sender = message.from;

    if (
      !isObject(sender) ||
      !isInteger(sender.id) ||
      typeof sender.first_name !== 'string' ||
      (sender.last_name !== undefined &&
        typeof sender.last_name !== 'string') ||
      (sender.username !== undefined && typeof sender.username !== 'string')
    ) {
      throw new BadRequestException('Người gửi Telegram không hợp lệ');
    }
  }
}
