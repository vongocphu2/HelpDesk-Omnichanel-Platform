import { BadRequestException } from '@nestjs/common';

export interface ValidatedTelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    text?: string;
    caption?: string;
    contact?: {
      phone_number: string;
      first_name?: string;
      last_name?: string;
      user_id?: number;
    };
    photo?: Array<{
      file_id: string;
      width?: number;
      height?: number;
      file_size?: number;
    }>;
    document?: {
      file_id: string;
      file_name?: string;
      mime_type?: string;
      file_size?: number;
    };
    chat: {
      id: number;
      type: string;
    };
    from?: {
      id: number;
      first_name: string;
      last_name?: string;
      username?: string;
    };
  };
  callback_query?: {
    id: string;
    data?: string;
    from: {
      id: number;
      first_name: string;
      last_name?: string;
      username?: string;
    };
    message?: {
      message_id: number;
      chat: {
        id: number;
        type: string;
      };
    };
  };
}

export function assertValidTelegramUpdate(
  value: unknown,
): asserts value is ValidatedTelegramUpdate {
  const isObject = (input: unknown): input is Record<string, unknown> =>
    typeof input === 'object' && input !== null && !Array.isArray(input);

  const isInteger = (input: unknown): input is number =>
    typeof input === 'number' && Number.isSafeInteger(input);

  if (!isObject(value) || !isInteger(value.update_id) || value.update_id < 0) {
    throw new BadRequestException('Telegram update_id không hợp lệ');
  }

  if (value.callback_query !== undefined) {
    const cq = value.callback_query;
    if (
      !isObject(cq) ||
      typeof cq.id !== 'string' ||
      cq.id.length === 0 ||
      !isObject(cq.from) ||
      !isInteger(cq.from.id) ||
      cq.from.id <= 0
    ) {
      throw new BadRequestException('Telegram callback_query không hợp lệ');
    }
  }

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
      sender.id <= 0 ||
      typeof sender.first_name !== 'string' ||
      sender.first_name.length === 0
    ) {
      throw new BadRequestException('Telegram sender không hợp lệ');
    }

    if (sender.last_name !== undefined && typeof sender.last_name !== 'string') {
      throw new BadRequestException('Telegram last_name phải là chuỗi');
    }

    if (sender.username !== undefined && typeof sender.username !== 'string') {
      throw new BadRequestException('Telegram username phải là chuỗi');
    }
  }
}
