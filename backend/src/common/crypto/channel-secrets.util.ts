import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ENC_PREFIX = 'enc:v1:';

export const SECRET_CHANNEL_CONFIG_KEYS = new Set([
  'telegram_bot_token',
  'bot_token',
  'telegram_webhook_secret',
  'webhook_secret',
  'imap_pass',
  'email_password',
  'smtp_pass',
]);

function deriveKey(rawSecret?: string): Buffer {
  const source =
    rawSecret?.trim() ||
    process.env.CHANNEL_SECRETS_KEY?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    'helpdesk-dev-fallback-channel-secret-key';
  return createHash('sha256').update(source, 'utf8').digest();
}

export function encryptChannelSecret(plaintext: string, rawSecret?: string): string {
  if (!plaintext) return plaintext;
  if (plaintext.startsWith(ENC_PREFIX)) return plaintext;
  const key = deriveKey(rawSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptChannelSecret(value: string, rawSecret?: string): string {
  if (!value || !value.startsWith(ENC_PREFIX)) return value;
  const parts = value.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) return value;
  try {
    const key = deriveKey(rawSecret);
    const iv = Buffer.from(parts[0], 'base64');
    const authTag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return value;
  }
}

export function encryptChannelConfigSecrets(
  config: Record<string, unknown>,
  rawSecret?: string,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...config };
  for (const key of SECRET_CHANNEL_CONFIG_KEYS) {
    const val = result[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      result[key] = encryptChannelSecret(val.trim(), rawSecret);
    }
  }
  return result;
}

export function decryptChannelConfigSecrets(
  config: Record<string, unknown>,
  rawSecret?: string,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...config };
  for (const key of SECRET_CHANNEL_CONFIG_KEYS) {
    const val = result[key];
    if (typeof val === 'string' && val.startsWith(ENC_PREFIX)) {
      result[key] = decryptChannelSecret(val, rawSecret);
    }
  }
  return result;
}
