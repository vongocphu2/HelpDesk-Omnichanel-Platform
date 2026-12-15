/**
 * Seed 2 doanh nghiệp B2B độc lập (NovaTech Store & VelaHome Living) + Platform Admin
 * Chạy: node --env-file=.env scripts/seed-b2b-demo.mjs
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

const DEMO_TENANTS = [
  {
    name: 'NovaTech Store',
    slug: 'nova-tech',
    site_key: 'pk_novatech_demo_2026',
    api_key_plain: 'sk_novatech_demo_2026',
    widget_config: {
      brand_name: 'NovaTech Store',
      primary_color: '#087c53',
      welcome_message:
        'Xin chào! Trợ lý NovaTech Store luôn sẵn sàng hỗ trợ về đơn hàng, bảo hành và kỹ thuật.',
      allowed_domains: [
        'http://localhost:4001',
        'http://127.0.0.1:4001',
        'http://localhost:5173',
      ],
      is_active: true,
    },
    admin: {
      full_name: 'Nguyễn Minh Quân (Admin NovaTech)',
      email: 'admin@novatech.vn',
      password: 'Password123!',
    },
    agent: {
      full_name: 'Trần Thu Hà (CSKH NovaTech)',
      email: 'agent@novatech.vn',
      password: 'Password123!',
    },
    kb: [
      {
        title: 'Chính sách bảo hành laptop và phụ kiện NovaTech',
        category: 'warranty',
        keywords: ['bảo hành', 'bao hanh', 'laptop', 'đổi mới', 'sửa chữa'],
        content:
          'NovaTech Store áp dụng bảo hành chính hãng 12 tháng và 1 đổi 1 trong 30 ngày đầu nếu có lỗi phần cứng từ nhà sản xuất. Quý khách chỉ cần mang máy kèm hóa đơn điện tử đến trung tâm bảo hành NovaTech gần nhất.',
      },
      {
        title: 'Thời gian giao hàng tiêu chuẩn NovaTech',
        category: 'shipping',
        keywords: ['giao hàng', 'ship', 'vận chuyển', 'bao lâu', 'nhận hàng'],
        content:
          'Đơn hàng nội thành được giao trong 2-4 giờ làm việc; đơn hàng liên tỉnh giao trong 2-3 ngày qua đối tác vận chuyển nhanh. Miễn phí vận chuyển cho đơn từ 500.000đ.',
      },
    ],
    sample_order: {
      external_order_id: 'NH-NVT001',
      external_customer_id: 'cust-nvt-001',
      customer_name: 'Trần Bình',
      product_name: 'Laptop NovaBook Pro 14 (16GB/512GB)',
      quantity: 1,
      total_amount: 21990000,
      currency: 'VND',
      order_status: 'paid',
    },
  },
  {
    name: 'VelaHome Living',
    slug: 'vela-home',
    site_key: 'pk_velahome_demo_2026',
    api_key_plain: 'sk_velahome_demo_2026',
    widget_config: {
      brand_name: 'VelaHome Living',
      primary_color: '#2563eb',
      welcome_message:
        'Chào bạn đến với VelaHome Living! Bạn cần tư vấn lắp đặt hay hỗ trợ đơn hàng gia dụng?',
      allowed_domains: [
        'http://localhost:4002',
        'http://127.0.0.1:4002',
        'http://localhost:5173',
      ],
      is_active: true,
    },
    admin: {
      full_name: 'Lê Hoàng Nam (Admin VelaHome)',
      email: 'admin@velahome.vn',
      password: 'Password123!',
    },
    agent: {
      full_name: 'Phạm Bảo Ngọc (CSKH VelaHome)',
      email: 'agent@velahome.vn',
      password: 'Password123!',
    },
    kb: [
      {
        title: 'Hướng dẫn đổi trả đồ gia dụng VelaHome',
        category: 'return',
        keywords: ['đổi trả', 'doi tra', 'hoàn hàng', 'gia dụng', 'lỗi'],
        content:
          'VelaHome Living hỗ trợ đổi trả miễn phí trong 15 ngày kể từ ngày nhận hàng đối với sản phẩm còn nguyên tem và phụ kiện đi kèm.',
      },
      {
        title: 'Dịch vụ lắp đặt tận nhà VelaHome',
        category: 'installation',
        keywords: ['lắp đặt', 'lap dat', 'kỹ thuật', 'tận nhà'],
        content:
          'VelaHome Living hỗ trợ lắp đặt miễn phí tại nhà trong bán kính 20km cho các đơn hàng máy lọc không khí, robot hút bụi và thiết bị bếp.',
      },
    ],
    sample_order: {
      external_order_id: 'NH-VLH001',
      external_customer_id: 'cust-vlh-001',
      customer_name: 'Nguyễn Lan',
      product_name: 'Robot Hút Bụi VelaClean X2',
      quantity: 1,
      total_amount: 8490000,
      currency: 'VND',
      order_status: 'shipping',
    },
  },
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

async function upsertTenant({ name, slug, site_key, api_key_plain }) {
  const apiKeyHash = createHash('sha256').update(api_key_plain, 'utf8').digest('hex');
  const existing = await client.query(
    `SELECT tenant_id FROM public.tenants WHERE slug = $1 LIMIT 1`,
    [slug],
  );
  if (existing.rows[0]) {
    await client.query(
      `UPDATE public.tenants
       SET name = $2, site_key = $3, api_key_hash = $4, status = 'active'
       WHERE tenant_id = $1`,
      [existing.rows[0].tenant_id, name, site_key, apiKeyHash],
    );
    return existing.rows[0].tenant_id;
  }
  const inserted = await client.query(
    `INSERT INTO public.tenants (name, slug, site_key, api_key_hash, status)
     VALUES ($1, $2, $3, $4, 'active')
     RETURNING tenant_id`,
    [name, slug, site_key, apiKeyHash],
  );
  return inserted.rows[0].tenant_id;
}

async function runInTenant(tenantId, fn) {
  await client.query('BEGIN');
  try {
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
    const result = await fn();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function upsertUser(tenantId, roleId, { full_name, email, password }) {
  const passwordHash = await bcrypt.hash(password, 10);
  const existing = await client.query(
    `SELECT user_id FROM public.users WHERE tenant_id = $1 AND LOWER(email) = LOWER($2) LIMIT 1`,
    [tenantId, email],
  );
  if (existing.rows[0]) {
    await client.query(
      `UPDATE public.users SET full_name = $2, password_hash = $3, role_id = $4, status = 'active'
       WHERE user_id = $1`,
      [existing.rows[0].user_id, full_name, passwordHash, roleId],
    );
    return existing.rows[0].user_id;
  }
  const inserted = await client.query(
    `INSERT INTO public.users (tenant_id, full_name, email, password_hash, role_id, status)
     VALUES ($1, $2, $3, $4, $5, 'active')
     RETURNING user_id`,
    [tenantId, full_name, email, passwordHash, roleId],
  );
  return inserted.rows[0].user_id;
}

async function ensureChannels(tenantId, widgetConfig) {
  const webRow = await client.query(
    `SELECT channel_id FROM public.channels WHERE tenant_id = $1 AND channel_type = 'web' LIMIT 1`,
    [tenantId],
  );
  if (webRow.rows[0]) {
    await client.query(
      `UPDATE public.channels SET channel_name = 'Web Widget', config_json = $2 WHERE channel_id = $1`,
      [webRow.rows[0].channel_id, JSON.stringify(widgetConfig)],
    );
  } else {
    await client.query(
      `INSERT INTO public.channels (tenant_id, channel_name, channel_type, config_json)
       VALUES ($1, 'Web Widget', 'web', $2)`,
      [tenantId, JSON.stringify(widgetConfig)],
    );
  }

  for (const [channelName, channelType] of [
    ['Email Support', 'email'],
    ['Telegram Bot', 'telegram'],
  ]) {
    const exists = await client.query(
      `SELECT channel_id FROM public.channels WHERE tenant_id = $1 AND channel_type = $2 LIMIT 1`,
      [tenantId, channelType],
    );
    if (!exists.rows[0]) {
      await client.query(
        `INSERT INTO public.channels (tenant_id, channel_name, channel_type)
         VALUES ($1, $2, $3)`,
        [tenantId, channelName, channelType],
      );
    }
  }
}

async function ensureKbArticles(tenantId, articles) {
  for (const article of articles) {
    const exists = await client.query(
      `SELECT kb_id FROM public.knowledge_base WHERE tenant_id = $1 AND title = $2 LIMIT 1`,
      [tenantId, article.title],
    );
    if (!exists.rows[0]) {
      await client.query(
        `INSERT INTO public.knowledge_base (tenant_id, title, content, category, keywords, is_active)
         VALUES ($1, $2, $3, $4, $5::jsonb, true)`,
        [tenantId, article.title, article.content, article.category, JSON.stringify(article.keywords)],
      );
    }
  }
}

async function ensureSampleOrder(tenantId, order) {
  const reg = await client.query(`SELECT to_regclass('public.shop_orders') AS tbl`);
  if (!reg.rows[0]?.tbl) return;
  await client.query(
    `INSERT INTO public.shop_orders (
       tenant_id, external_order_id, external_customer_id, customer_name, product_name, quantity, total_amount, currency, order_status
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (tenant_id, external_order_id) DO UPDATE
     SET customer_name = EXCLUDED.customer_name,
         product_name = EXCLUDED.product_name,
         order_status = EXCLUDED.order_status,
         updated_at = CURRENT_TIMESTAMP`,
    [
      tenantId,
      order.external_order_id,
      order.external_customer_id,
      order.customer_name,
      order.product_name,
      order.quantity,
      order.total_amount,
      order.currency,
      order.order_status,
    ],
  );
}

async function main() {
  await client.connect();
  try {
    const platformRoleId = await ensureRole('platform_admin');
    const adminRoleId = await ensureRole('admin');
    const agentRoleId = await ensureRole('agent');
    await ensureRole('manager');
    await ensureRole('customer');

    // 1. Platform Owner tenant + account
    const platformTenantId = await upsertTenant({
      name: 'HelpDesk+ Platform',
      slug: 'helpdesk-platform',
      site_key: 'pk_platform_internal_' + randomBytes(4).toString('hex'),
      api_key_plain: 'sk_platform_internal_only',
    });
    await runInTenant(platformTenantId, async () => {
      await upsertUser(platformTenantId, platformRoleId, {
        full_name: 'Chủ nền tảng HelpDesk+',
        email: 'platform@helpdesk.local',
        password: 'Password123!',
      });
    });

    // 2. Seed 2 B2B tenants
    for (const tenant of DEMO_TENANTS) {
      const tenantId = await upsertTenant(tenant);
      await runInTenant(tenantId, async () => {
        await ensureChannels(tenantId, tenant.widget_config);
        await upsertUser(tenantId, adminRoleId, tenant.admin);
        await upsertUser(tenantId, agentRoleId, tenant.agent);
        await ensureKbArticles(tenantId, tenant.kb);
        await ensureSampleOrder(tenantId, tenant.sample_order);
      });
    }

    console.log('\n=== SEED B2B DEMO HOÀN TẤT ===');
    console.log('1) Chủ nền tảng (Platform Admin):');
    console.log('   - Email: platform@helpdesk.local | Password: Password123! | Slug: helpdesk-platform');
    for (const t of DEMO_TENANTS) {
      console.log(`\n2) Doanh nghiệp: ${t.name} (slug: ${t.slug})`);
      console.log(`   - Site Key : ${t.site_key}`);
      console.log(`   - Domains  : ${t.widget_config.allowed_domains.join(', ')}`);
      console.log(`   - Admin    : ${t.admin.email} / ${t.admin.password}`);
      console.log(`   - Agent    : ${t.agent.email} / ${t.agent.password}`);
      console.log(`   - Đơn mẫu  : ${t.sample_order.external_order_id} (${t.sample_order.product_name})`);
    }
    console.log('\n3) Doanh nghiệp thứ 3 (dùng cho test đăng ký mới B2B):');
    console.log('   - Gợi ý tên: KidoMart Express (slug: kido-mart)\n');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Seed thất bại:', err);
  process.exit(1);
});
