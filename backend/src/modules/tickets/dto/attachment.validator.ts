import { ValidatorConstraint } from 'class-validator';
import type { ValidatorConstraintInterface } from 'class-validator';

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export interface ParsedInlineAttachment {
  mime: string;
  ext: string;
  isImage: boolean;
  buffer: Buffer;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
};

export function parseInlineDataUri(
  value?: string | null,
): ParsedInlineAttachment | null {
  if (typeof value !== 'string' || !value.startsWith('data:')) return null;
  const match =
    /^data:(image\/png|image\/jpeg|image\/webp|image\/gif|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      value,
    );
  if (!match || match[2].length > Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4) {
    return null;
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (
    buffer.length === 0 ||
    buffer.length > MAX_ATTACHMENT_BYTES ||
    buffer.toString('base64') !== match[2]
  ) {
    return null;
  }

  const mime = match[1];
  if (mime === 'image/png') {
    if (
      !buffer
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ) {
      return null;
    }
  } else if (mime === 'image/jpeg') {
    if (!buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) {
      return null;
    }
  } else if (mime === 'image/webp') {
    if (
      buffer.length < 12 ||
      buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      return null;
    }
  } else if (mime === 'image/gif') {
    const header = buffer.subarray(0, 6).toString('ascii');
    if (header !== 'GIF87a' && header !== 'GIF89a') {
      return null;
    }
  } else if (mime === 'application/pdf') {
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return null;
    }
  }

  return {
    mime,
    ext: MIME_TO_EXT[mime] ?? 'bin',
    isImage: mime.startsWith('image/'),
    buffer,
  };
}

@ValidatorConstraint({ name: 'ticketAttachment', async: false })
export class AttachmentValidator implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string') return false;
    // Preserve existing tickets/callers that use an uploaded filename or URL.
    if (!value.startsWith('data:')) return value.length <= 2048;
    return parseInlineDataUri(value) !== null;
  }

  defaultMessage(): string {
    return 'Tệp đính kèm phải là PNG, JPG, WEBP, GIF hoặc PDF hợp lệ, tối đa 5 MB.';
  }
}
