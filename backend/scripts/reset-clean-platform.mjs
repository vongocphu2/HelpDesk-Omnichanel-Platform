/**
 * Reset HelpDesk+ về trạng thái mặc định sạch hoàn toàn:
 * - Xóa toàn bộ doanh nghiệp B2B đã seed/test trước đó (NovaTech, VelaHome, KidoMart, NOAH, Shop A...)
 *   cùng toàn bộ tickets, messages, users, channels, KB, shop_orders liên quan.
 * - Chỉ giữ lại duy nhất tài khoản Chủ nền tảng (Platform Admin: platform@helpdesk.local / Password123!).
 *
 * Chạy: cd d:\HELPDESK\backend; node --env-file=.env scripts/reset-clean-platform.mjs
 */
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';

const {
  DB_HOST = 'localhost',
  DB_PORT = '5432',
  DB_USERNAME = 'postgres',
  DB_PASSWORD = 'postgres',
  DB_DATABASE = 'helpdesk_db',
} = process.env;

const client = new pg.Client({
  host: DB_HOST,
  port: Number(DB_PORT),
  user: DB_USERNAME,
  password: DB_PASSWORD,
  database: DB_DATABASE,
});

const TENANT_TABLES_DELETE_ORDER = [
  'ticket_status_history',
  'ticket_messages',
  'email_processed_messages',
  'telegram_processed_updates',
  'audit_logs',
  'tickets',
  'round_robin_state',
  'knowledge_base',
  'shop_orders',
  'sla_policies',
  'channels',
  'users',
  'teams',
];

async function ensureRole(roleName) {
  const existing = await client.query(
    `SELECT role_id FROM public.roles WHERE LOWER(role_name) = LOWER($1) LIMIT 1`,
    [roleName],
  );
  if (existing.rows[0]) return existing.rows[0].role_id;
  const inserted = await client.query(
    `INSERT INTO public.roles (role_name) VALUES ($1) RETURNING role_id`,
    [roleName],
  );
  return inserted.rows[0].role_id;
}

async function main() {
  await client.connect();
  try {
    await client.query('BEGIN');

    // 1. Đảm bảo đủ 5 vai trò hệ thống
    const platformRoleId = await ensureRole('platform_admin');
    await ensureRole('admin');
    await ensureRole('manager');
    await ensureRole('agent');
    await ensureRole('customer');

    // 2. Xóa sạch dữ liệu mọi bảng tenant
    for (const table of TENANT_TABLES_DELETE_ORDER) {
      const reg = await client.query(`SELECT to_regclass($1) AS tbl`, [`public.${table}`]);
      if (reg.rows[0]?.tbl) {
        await client.query(`DELETE FROM public.${table}`);
      }
    }

    // 3. Xóa toàn bộ doanh nghiệp B2B (chỉ giữ/tạo lại duy nhất HelpDesk+ Platform)
    await client.query(`DELETE FROM public.tenants WHERE slug <> 'helpdesk-platform'`);

    const existingPlatform = await client.query(
      `SELECT tenant_id FROM public.tenants WHERE slug = 'helpdesk-platform' LIMIT 1`,
    );

    let platformTenantId;
    if (existingPlatform.rows[0]) {
      platformTenantId = existingPlatform.rows[0].tenant_id;
      await client.query(
        `UPDATE public.tenants SET name = 'HelpDesk+ Platform', status = 'active' WHERE tenant_id = $1`,
        [platformTenantId],
      );
    } else {
      const apiKeyHash = createHash('sha256')
        .update('sk_platform_internal_only', 'utf8')
        .digest('hex');
      const inserted = await client.query(
        `INSERT INTO public.tenants (name, slug, site_key, api_key_hash, status)
         VALUES ('HelpDesk+ Platform', 'helpdesk-platform', $1, $2, 'active')
         RETURNING tenant_id`,
        ['pk_platform_internal_' + randomBytes(4).toString('hex'), apiKeyHash],
      );
      platformTenantId = inserted.rows[0].tenant_id;
    }

    // 4. Tạo lại duy nhất tài khoản Chủ nền tảng
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [platformTenantId]);
    const passwordHash = await bcrypt.hash('Password123!', 10);
    await client.query(
      `INSERT INTO public.users (tenant_id, full_name, email, password_hash, role_id, status)
       VALUES ($1, 'Chủ nền tảng HelpDesk+', 'platform@helpdesk.local', $2, $3, 'active')`,
      [platformTenantId, passwordHash, platformRoleId],
    );

    await client.query('COMMIT');

    const checkTenants = await client.query(`SELECT name, slug, status FROM public.tenants`);
    const checkTickets = await client.query(`SELECT COUNT(*)::int AS total FROM public.tickets`);
    console.log('\n=== RESET HỆ THỐNG VỀ MẶC ĐỊNH THÀNH CÔNG ===');
    console.log('Doanh nghiệp hiện có trong DB:', checkTenants.rows);
    console.log('Tổng số ticket hiện có:', checkTickets.rows[0].total);
    console.log('\nTài khoản Chủ nền tảng duy nhất:');
    console.log('  - Email   : platform@helpdesk.local');
    console.log('  - Mật khẩu: Password123!');
    console.log('  - Slug    : helpdesk-platform\n');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Reset thất bại:', err);
    process.exit(1);
  } finally {
    await client.end();
  }
}

main();
