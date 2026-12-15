import { describe, expect, it } from 'vitest';
import {
  decryptChannelConfigSecrets,
  encryptChannelConfigSecrets,
} from '../../common/crypto/channel-secrets.util.js';
import {
  isOriginAllowed,
  signVisitorToken,
  verifyVisitorToken,
} from './widget-security.util.js';

describe('Widget security & channel secrets encryption', () => {
  it('cho phép Origin nằm trong Allowed Domains và chặn domain lạ', () => {
    const allowed = ['http://localhost:4001', '*.novatech.vn'];
    expect(isOriginAllowed('http://localhost:4001', allowed)).toBe(true);
    expect(isOriginAllowed('https://shop.novatech.vn', allowed)).toBe(true);
    expect(isOriginAllowed('http://localhost:4003', allowed)).toBe(false);
    expect(isOriginAllowed('https://evil-novatech.vn', allowed)).toBe(false);
  });

  it('khi requireAllowedDomains=true sẽ chặn domain ngoài chưa khai báo nhưng vẫn cho phép FRONTEND_URL', () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const opts = {
        requireAllowedDomains: true,
        trustedOrigins: ['https://helpdesk.example.com'],
      };
      expect(isOriginAllowed('https://helpdesk.example.com', [], opts)).toBe(true);
      expect(isOriginAllowed('https://spam-site.evil', [], opts)).toBe(false);
      expect(isOriginAllowed(undefined, [], opts)).toBe(false);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('ký và xác thực visitor_token đúng tenant/ticket/customer và từ chối token giả', async () => {
    const secret = 'a'.repeat(64);
    const token = await signVisitorToken(
      {
        tenant_id: '11111111-1111-4111-8111-111111111111',
        ticket_id: '22222222-2222-4222-8222-222222222222',
        ticket_code: 'TK-9001',
        customer_id: '33333333-3333-4333-8333-333333333333',
      },
      secret,
    );

    const verified = await verifyVisitorToken(token, secret);
    expect(verified.ticket_code).toBe('TK-9001');
    expect(verified.tenant_id).toBe('11111111-1111-4111-8111-111111111111');

    await expect(verifyVisitorToken(`${token}tampered`, secret)).rejects.toThrow();
  });

  it('mã hóa AES-256-GCM cho token Telegram và mật khẩu Email khi lưu DB rồi giải mã chính xác', () => {
    const key = 'b'.repeat(64);
    const raw = {
      bot_username: '@novatech_bot',
      telegram_bot_token: '123456:ABC-DEF-SECRET',
      imap_pass: 'my-secret-app-pass',
      smtp_pass: 'my-smtp-secret',
    };

    const encrypted = encryptChannelConfigSecrets(raw, key);
    expect(encrypted.bot_username).toBe('@novatech_bot');
    expect(String(encrypted.telegram_bot_token)).toMatch(/^enc:v1:/);
    expect(String(encrypted.imap_pass)).toMatch(/^enc:v1:/);
    expect(String(encrypted.smtp_pass)).toMatch(/^enc:v1:/);
    expect(encrypted.telegram_bot_token).not.toContain('123456:ABC-DEF-SECRET');

    const decrypted = decryptChannelConfigSecrets(encrypted, key);
    expect(decrypted.telegram_bot_token).toBe('123456:ABC-DEF-SECRET');
    expect(decrypted.imap_pass).toBe('my-secret-app-pass');
    expect(decrypted.smtp_pass).toBe('my-smtp-secret');
  });
});
