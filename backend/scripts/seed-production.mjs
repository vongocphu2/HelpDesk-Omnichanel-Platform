/**
 * Khởi tạo an toàn cho môi trường Production (idempotent, KHÔNG xóa dữ liệu cũ):
 * 1. Đồng bộ mật khẩu role runtime (helpdesk_app / DB_USERNAME) theo DB_PASSWORD.
 * 2. Đảm bảo đủ 5 vai trò hệ thống (platform_admin, admin, manager, agent, customer).
 * 3. Khởi tạo không gian gốc helpdesk-platform và tài khoản Chủ nền tảng từ biến môi trường:
 *    PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD, PLATFORM_ADMIN_NAME (tùy chọn).
 *
 * Chạy sau khi migration:run hoàn tất:
 *   docker compose -f docker-compose.prod.yml exec backend npm run seed:prod
 */
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';

const {
  NODE_ENV = 'development',
  DB_HOST = 'localhost',
  DB_PORT = '5432',
  DB_USERNAME = 'helpdesk_app',
  DB_PASSWORD = '',
  DB_MIGRATION_USERNAME = 'postgres',
  DB_MIGRATION_PASSWORD = '',
  DB_DATABASE = 'helpdesk_db',
  DB_SSL = 'false',
  DB_SSL_REJECT_UNAUTHORIZED = 'false',
  PLATFORM_ADMIN_EMAIL = '',
  PLATFORM_ADMIN_PASSWORD = '',
  PLATFORM_ADMIN_NAME = 'Chủ nền tảng HelpDesk+',
} = process.env;

const isProduction = NODE_ENV === 'production';
const appPassword = DB_PASSWORD.trim();
const migrationPassword = (DB_MIGRATION_PASSWORD || DB_PASSWORD).trim();
const adminEmail = PLATFORM_ADMIN_EMAIL.trim().toLowerCase();
const adminPassword = PLATFORM_ADMIN_PASSWORD;

if (!migrationPassword) {
  console.error('Thiếu DB_MIGRATION_PASSWORD (hoặc DB_PASSWORD) để kết nối PostgreSQL.');
  process.exit(1);
}

if (
  isProduction &&
  (!appPassword || appPassword === 'postgres' || appPassword === 'helpdesk_app_pass')
) {
  console.error(
    'Production yêu cầu DB_PASSWORD mạnh (không được dùng "postgres" hoặc "helpdesk_app_pass").',
  );
  process.exit(1);
}

if (!adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
  console.error('Thiếu hoặc sai định dạng PLATFORM_ADMIN_EMAIL.');
  process.exit(1);
}

if (!adminPassword || adminPassword.length < 8) {
  console.error('Thiếu PLATFORM_ADMIN_PASSWORD (tối thiểu 8 ký tự).');
  process.exit(1);
}

const client = new pg.Client({
  host: DB_HOST,
  port: Number(DB_PORT),
  user: DB_MIGRATION_USERNAME,
  password: migrationPassword,
  database: DB_DATABASE,
  ...(DB_SSL === 'true'
    ? { ssl: { rejectUnauthorized: DB_SSL_REJECT_UNAUTHORIZED === 'true' } }
    : {}),
});

function quoteIdent(ident) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(ident)) {
    throw new Error(`Tên PostgreSQL role không hợp lệ: ${ident}`);
  }
  return `"${ident}"`;
}

function quoteLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function main() {
  await client.connect();
  try {
    await client.query('BEGIN');

    // 1. Đồng bộ mật khẩu runtime role (helpdesk_app) theo DB_PASSWORD trong env
    if (appPassword && DB_USERNAME && DB_USERNAME !== DB_MIGRATION_USERNAME) {
      const roleCheck = await client.query(
        `SELECT 1 FROM pg_roles WHERE rolname = $1 LIMIT 1`,
        [DB_USERNAME],
      );
      if (roleCheck.rows.length > 0) {
        await client.query(
          `ALTER ROLE ${quoteIdent(DB_USERNAME)} WITH PASSWORD ${quoteLiteral(appPassword)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
        );
        console.log(`[seed:prod] Đã đồng bộ mật khẩu cho PostgreSQL role "${DB_USERNAME}".`);
      } else {
        console.warn(
          `[seed:prod] Không tìm thấy role "${DB_USERNAME}" (bỏ qua bước đồng bộ mật khẩu).`,
        );
      }
    }

    // 2. Đảm bảo đủ 5 vai trò hệ thống
    await client.query(`
      INSERT INTO public.roles (role_id, role_name)
      VALUES
        (gen_random_uuid(), 'platform_admin'),
        (gen_random_uuid(), 'admin'),
        (gen_random_uuid(), 'manager'),
        (gen_random_uuid(), 'agent'),
        (gen_random_uuid(), 'customer')
      ON CONFLICT (role_name) DO NOTHING
    `);

    const roleRes = await client.query(
      `SELECT role_id FROM public.roles WHERE role_name = 'platform_admin' LIMIT 1`,
    );
    const platformRoleId = roleRes.rows[0]?.role_id;
    if (!platformRoleId) {
      throw new Error('Không tìm thấy role platform_admin sau khi khởi tạo.');
    }

    // 3. Tạo hoặc giữ nguyên không gian gốc helpdesk-platform
    let platformTenantId;
    const existingTenant = await client.query(
      `SELECT tenant_id FROM public.tenants WHERE slug = 'helpdesk-platform' LIMIT 1`,
    );
    if (existingTenant.rows[0]) {
      platformTenantId = existingTenant.rows[0].tenant_id;
    } else {
      const siteKey = `pk_platform_${randomBytes(16).toString('base64url')}`;
      const apiKeyHash = createHash('sha256')
        .update(randomBytes(32).toString('hex'), 'utf8')
        .digest('hex');
      const insertedTenant = await client.query(
        `INSERT INTO public.tenants (name, slug, site_key, api_key_hash, status, plan_tier)
         VALUES ('HelpDesk+ Platform', 'helpdesk-platform', $1, $2, 'active', 'pro')
         RETURNING tenant_id`,
        [siteKey, apiKeyHash],
      );
      platformTenantId = insertedTenant.rows[0].tenant_id;
      console.log('[seed:prod] Đã khởi tạo không gian gốc "helpdesk-platform".');
    }

    // 4. Tạo tài khoản Platform Admin nếu chưa tồn tại
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [
      platformTenantId,
    ]);
    const existingAdmin = await client.query(
      `SELECT user_id, email FROM public.users
       WHERE tenant_id = $1 AND LOWER(email) = LOWER($2)
       LIMIT 1`,
      [platformTenantId, adminEmail],
    );

    if (existingAdmin.rows[0]) {
      console.log(
        `[seed:prod] Tài khoản Platform Admin "${adminEmail}" đã tồn tại (giữ nguyên, không ghi đè).`,
      );
    } else {
      const passwordHash = await bcrypt.hash(adminPassword, 10);
      await client.query(
        `INSERT INTO public.users (tenant_id, full_name, email, password_hash, role_id, status)
         VALUES ($1, $2, $3, $4, $5, 'active')`,
        [platformTenantId, PLATFORM_ADMIN_NAME.trim() || 'Chủ nền tảng HelpDesk+', adminEmail, passwordHash, platformRoleId],
      );
      console.log(`[seed:prod] Đã tạo tài khoản Platform Admin "${adminEmail}".`);
    }

    await client.query('COMMIT');
    console.log('[seed:prod] Khởi tạo Production hoàn tất an toàn.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('[seed:prod] Lỗi:', err?.message || err);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

void main();
