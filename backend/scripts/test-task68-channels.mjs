/**
 * Task 6.8 — Hướng dẫn tái lập kiểm thử Multi-Shop Telegram & Email (2 chiều)
 *
 * Script này in hướng dẫn tái lập và (nếu có biến môi trường) gửi một lượt
 * kiểm thử HTTP thực tế tới webhook endpoint của hai shop.
 *
 * Cách chạy (dry-run, không cần biến môi trường):
 *   node scripts/test-task68-channels.mjs
 *
 * Cách chạy với kiểm thử thực tế (cần backend đang chạy + env):
 *   BASE_URL=http://localhost:3000 \
 *   SHOP_A_CHANNEL_ID=<uuid> SHOP_A_SECRET=<webhook-secret> \
 *   SHOP_B_CHANNEL_ID=<uuid> SHOP_B_SECRET=<webhook-secret> \
 *   node scripts/test-task68-channels.mjs
 */

import { performance } from 'node:perf_hooks';

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const SHOP_A_CHANNEL_ID = process.env.SHOP_A_CHANNEL_ID || '';
const SHOP_A_SECRET = process.env.SHOP_A_SECRET || '';
const SHOP_B_CHANNEL_ID = process.env.SHOP_B_CHANNEL_ID || '';
const SHOP_B_SECRET = process.env.SHOP_B_SECRET || '';

console.log('=== Task 6.8 · Multi-Shop Telegram & Email Channel Test ===\n');

console.log('── HƯỚNG DẪN TÁI LẬP DEMO 2 SHOP ──────────────────────────────────────────\n');

console.log('1. CẤU HÌNH KÊNH TRONG DATABASE (qua API hoặc seed trực tiếp):');
console.log(`
   # POST /api/v1/integrations/channels  (chạy 2 lần với token admin của từng shop)

   # Shop A — Telegram
   curl -X POST "${BASE_URL}/api/v1/integrations/channels" \\
     -H "Authorization: Bearer <ADMIN_TOKEN_SHOP_A>" \\
     -H "Content-Type: application/json" \\
     -d '{
       "channel_type": "telegram",
       "channel_name": "Telegram Shop A",
       "is_active": true,
       "config": {
         "telegram_bot_token": "<BOT_TOKEN_SHOP_A>",
         "telegram_webhook_secret": "<WEBHOOK_SECRET_SHOP_A>",
         "bot_username": "@shop_a_bot"
       }
     }'

   # Shop B — Telegram
   curl -X POST "${BASE_URL}/api/v1/integrations/channels" \\
     -H "Authorization: Bearer <ADMIN_TOKEN_SHOP_B>" \\
     -H "Content-Type: application/json" \\
     -d '{
       "channel_type": "telegram",
       "channel_name": "Telegram Shop B",
       "is_active": true,
       "config": {
         "telegram_bot_token": "<BOT_TOKEN_SHOP_B>",
         "telegram_webhook_secret": "<WEBHOOK_SECRET_SHOP_B>",
         "bot_username": "@shop_b_bot"
       }
     }'
`);

console.log('2. ĐĂNG KÝ WEBHOOK TRÊN TELEGRAM (thay <CHANNEL_ID> bằng UUID từ bước 1):');
console.log(`
   curl -X POST "https://api.telegram.org/bot<BOT_TOKEN_SHOP_A>/setWebhook" \\
     -d "url=https://<PUBLIC_DOMAIN>/api/v1/webhooks/telegram/<CHANNEL_ID_SHOP_A>" \\
     -d "secret_token=<WEBHOOK_SECRET_SHOP_A>"

   curl -X POST "https://api.telegram.org/bot<BOT_TOKEN_SHOP_B>/setWebhook" \\
     -d "url=https://<PUBLIC_DOMAIN>/api/v1/webhooks/telegram/<CHANNEL_ID_SHOP_B>" \\
     -d "secret_token=<WEBHOOK_SECRET_SHOP_B>"
`);

console.log('3. CẤU HÌNH EMAIL CHO 2 SHOP (config_json trong bảng channels):');
console.log(`
   # Shop A — Email
   curl -X POST "${BASE_URL}/api/v1/integrations/channels" \\
     -H "Authorization: Bearer <ADMIN_TOKEN_SHOP_A>" \\
     -H "Content-Type: application/json" \\
     -d '{
       "channel_type": "email",
       "channel_name": "Email Shop A",
       "is_active": true,
       "config": {
         "imap_host": "imap.gmail.com", "imap_port": 993, "imap_secure": true,
         "imap_user": "shopA@gmail.com", "imap_pass": "<APP_PASS_A>",
         "smtp_host": "smtp.gmail.com", "smtp_port": 465, "smtp_secure": true,
         "smtp_user": "shopA@gmail.com", "smtp_pass": "<APP_PASS_A>",
         "smtp_from": "shopA@gmail.com",
         "smtp_from_name": "HelpDesk+ Shop A"
       }
     }'

   # Shop B — Email (tương tự với thông tin shopB)
`);

console.log('4. KIỂM TRA CÁCH LY (đọc danh sách kênh, Shop A không thấy kênh của Shop B):');
console.log(`
   curl "${BASE_URL}/api/v1/integrations/channels" \\
     -H "Authorization: Bearer <ADMIN_TOKEN_SHOP_A>"
   # Kết quả: chỉ trả về kênh của Shop A

   curl "${BASE_URL}/api/v1/integrations/channels" \\
     -H "Authorization: Bearer <ADMIN_TOKEN_SHOP_B>"
   # Kết quả: chỉ trả về kênh của Shop B
`);

// ── Kiểm thử HTTP thực tế nếu có env ─────────────────────────────────────────

if (!SHOP_A_CHANNEL_ID || !SHOP_A_SECRET || !SHOP_B_CHANNEL_ID || !SHOP_B_SECRET) {
  console.log('── CHƯA CÓ BIẾN MÔI TRƯỜNG → Bỏ qua kiểm thử HTTP thực tế ────────────────');
  console.log('   Đặt SHOP_A_CHANNEL_ID, SHOP_A_SECRET, SHOP_B_CHANNEL_ID, SHOP_B_SECRET để chạy.\n');
  process.exit(0);
}

console.log('── BẮT ĐẦU KIỂM THỬ HTTP THỰC TẾ ─────────────────────────────────────────\n');

async function testWebhook(label, channelId, secret, updateId, userId, text) {
  const url = `${BASE_URL}/api/v1/webhooks/telegram/${channelId}`;
  const payload = {
    update_id: updateId,
    message: {
      message_id: updateId,
      text,
      chat: { id: userId, type: 'private' },
      from: { id: userId, first_name: `TestUser${userId}` },
    },
  };
  const start = performance.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-telegram-bot-api-secret-token': secret,
      },
      body: JSON.stringify(payload),
    });
    const durationMs = (performance.now() - start).toFixed(0);
    const body = await res.text();
    console.log(`[${label}] status=${res.status} ${res.ok ? '✅' : '❌'} ${durationMs}ms`);
    if (!res.ok) console.log(`  body: ${body.slice(0, 200)}`);
    return res.ok;
  } catch (err) {
    console.log(`[${label}] ❌ ERROR: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

async function testCrossShop(label, channelId, wrongSecret) {
  const url = `${BASE_URL}/api/v1/webhooks/telegram/${channelId}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-telegram-bot-api-secret-token': wrongSecret,
    },
    body: JSON.stringify({
      update_id: 99999,
      message: {
        message_id: 99999,
        text: 'cross-shop attack',
        chat: { id: 999, type: 'private' },
        from: { id: 999, first_name: 'Attacker' },
      },
    }),
  });
  const ok = res.status === 401;
  console.log(`[${label}] status=${res.status} ${ok ? '✅ 401 như kỳ vọng' : '❌ Phải là 401!'}`);
  return ok;
}

const results = await Promise.all([
  testWebhook('INBOUND Shop A', SHOP_A_CHANNEL_ID, SHOP_A_SECRET, 7001001, 7001, 'Tôi cần hỗ trợ đơn hàng Shop A — test Task 6.8'),
  testWebhook('INBOUND Shop B', SHOP_B_CHANNEL_ID, SHOP_B_SECRET, 7002001, 7002, 'Hỗ trợ Shop B — test Task 6.8'),
  testCrossShop('CROSS-SHOP A→B (phải 401)', SHOP_A_CHANNEL_ID, SHOP_B_SECRET),
  testCrossShop('CROSS-SHOP B→A (phải 401)', SHOP_B_CHANNEL_ID, SHOP_A_SECRET),
]);

const passed = results.every(Boolean);
console.log(`\n${ passed ? '✅ TẤT CẢ PASS' : '❌ CÓ TEST THẤT BẠI'} — Task 6.8 Multi-Shop Telegram`);

if (!passed) process.exitCode = 1;
