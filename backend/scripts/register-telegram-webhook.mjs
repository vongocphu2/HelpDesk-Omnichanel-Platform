/**
 * Đăng ký Telegram Webhook tự động cho một doanh nghiệp dựa trên Token & Secret đã lưu (đã mã hóa) trong DB.
 * Dùng: cd d:\HELPDESK\backend; node --env-file=.env scripts/register-telegram-webhook.mjs <shop-slug> <https-public-url>
 * Ví dụ: node --env-file=.env scripts/register-telegram-webhook.mjs noah-retail https://abc.trycloudflare.com
 */
import pg from 'pg';
import { decryptChannelConfigSecrets } from '../dist/common/crypto/channel-secrets.util.js';

const [slug, publicOrigin] = process.argv.slice(2);
if (!slug || !publicOrigin || !publicOrigin.startsWith('https://')) {
  console.error(
    'Cách dùng: node --env-file=.env scripts/register-telegram-webhook.mjs <shop-slug> <https://public-url>',
  );
  process.exit(1);
}

const client = new pg.Client({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
});

await client.connect();
try {
  const res = await client.query(
    `SELECT t.name, ch.channel_id, ch.config_json
     FROM public.channels ch
     JOIN public.tenants t ON t.tenant_id = ch.tenant_id
     WHERE t.slug = $1 AND ch.channel_type = 'telegram'
     LIMIT 1`,
    [slug],
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error(`Không tìm thấy kênh Telegram cho doanh nghiệp slug="${slug}"`);
  }

  const cfg = decryptChannelConfigSecrets(JSON.parse(row.config_json || '{}'));
  const token = String(cfg.telegram_bot_token || cfg.bot_token || '').trim();
  const secret = String(cfg.telegram_webhook_secret || cfg.webhook_secret || '').trim();
  if (!token || !secret) {
    throw new Error('Kênh Telegram thiếu Bot Token hoặc Webhook Secret trong Cài đặt.');
  }

  const webhookUrl = `${publicOrigin.replace(/\/+$/, '')}/api/v1/webhooks/telegram/${row.channel_id}`;
  const tgRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: webhookUrl,
      secret_token: secret,
      allowed_updates: ['message'],
    }),
  });
  const body = await tgRes.json();
  console.log('Doanh nghiệp:', row.name);
  console.log('Webhook URL :', webhookUrl);
  console.log('Kết quả Telegram API:', body);
} finally {
  await client.end();
}
