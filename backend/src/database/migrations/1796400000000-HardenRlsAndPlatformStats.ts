import type { MigrationInterface, QueryRunner } from 'typeorm';

export class HardenRlsAndPlatformStats1796400000000 implements MigrationInterface {
  name = 'HardenRlsAndPlatformStats1796400000000';

  async up(runner: QueryRunner): Promise<void> {
    // 1. Cờ tạm dừng AI Auto-Reply khi nhân viên CSKH đã vào tiếp nhận ticket
    await runner.query(`
      ALTER TABLE public.tickets
        ADD COLUMN IF NOT EXISTS ai_auto_reply_paused boolean NOT NULL DEFAULT false
    `);

    // 2. Tạo role ứng dụng KHÔNG phải superuser và KHÔNG có BYPASSRLS
    // để Row Level Security thực sự có hiệu lực khi Backend chạy runtime.
    // (Bọc insufficient_privilege để tương thích cả Managed Postgres không cấp CREATEROLE.)
    await runner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'helpdesk_app') THEN
          CREATE ROLE helpdesk_app LOGIN PASSWORD 'helpdesk_app_pass' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        ELSE
          ALTER ROLE helpdesk_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        END IF;
      EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'Bỏ qua tạo role helpdesk_app do thiếu quyền CREATEROLE trên Managed DB.';
      END
      $$;
    `);

    await runner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'helpdesk_app') THEN
          GRANT USAGE ON SCHEMA public TO helpdesk_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO helpdesk_app;
          GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO helpdesk_app;
          ALTER DEFAULT PRIVILEGES IN SCHEMA public
            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO helpdesk_app;
          ALTER DEFAULT PRIVILEGES IN SCHEMA public
            GRANT USAGE, SELECT ON SEQUENCES TO helpdesk_app;
        END IF;
      EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'Bỏ qua cấp quyền cho helpdesk_app do thiếu quyền.';
      END
      $$;
    `);

    // 3. Hàm SECURITY DEFINER chỉ trả số liệu tổng hợp cho Platform Owner
    // (tuyệt đối không đọc nội dung ticket/tin nhắn)
    await runner.query(`
      CREATE OR REPLACE FUNCTION public.get_platform_tenant_stats()
      RETURNS TABLE (
        tenant_id uuid,
        name varchar,
        slug varchar,
        site_key varchar,
        status varchar,
        api_key_configured boolean,
        staff_count bigint,
        channel_count bigint,
        ticket_count bigint,
        unresolved_count bigint,
        urgent_count bigint
      )
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = public
      AS $$
        SELECT
          t.tenant_id,
          t.name,
          t.slug,
          t.site_key,
          t.status,
          (t.api_key_hash IS NOT NULL) AS api_key_configured,
          (
            SELECT COUNT(*)
            FROM public.users u
            JOIN public.roles r ON r.role_id = u.role_id
            WHERE u.tenant_id = t.tenant_id
              AND r.role_name IN ('admin', 'manager', 'agent')
          ) AS staff_count,
          (
            SELECT COUNT(*)
            FROM public.channels c
            WHERE c.tenant_id = t.tenant_id
          ) AS channel_count,
          (
            SELECT COUNT(*)
            FROM public.tickets tk
            WHERE tk.tenant_id = t.tenant_id
          ) AS ticket_count,
          (
            SELECT COUNT(*)
            FROM public.tickets tk
            WHERE tk.tenant_id = t.tenant_id
              AND tk.status NOT IN ('resolved', 'closed')
          ) AS unresolved_count,
          (
            SELECT COUNT(*)
            FROM public.tickets tk
            WHERE tk.tenant_id = t.tenant_id
              AND tk.status NOT IN ('resolved', 'closed')
              AND (tk.priority = 'urgent' OR tk.is_urgent_bumped = true)
          ) AS urgent_count
        FROM public.tenants t
        ORDER BY t.name ASC;
      $$;

      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'helpdesk_app') THEN
          GRANT EXECUTE ON FUNCTION public.get_platform_tenant_stats() TO helpdesk_app;
        END IF;
      END
      $$;
    `);

    // 4. Hàm SECURITY DEFINER tối thiểu cho luồng đăng nhập không truyền slug
    // và kiểm tra trùng email khi tạo workspace B2B mới
    await runner.query(`
      CREATE OR REPLACE FUNCTION public.find_active_tenant_by_email(p_email text)
      RETURNS uuid
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = public
      AS $$
        SELECT t.tenant_id
        FROM public.users u
        JOIN public.tenants t ON t.tenant_id = u.tenant_id
        WHERE LOWER(u.email) = LOWER(p_email)
          AND t.status = 'active'
        LIMIT 1;
      $$;

      CREATE OR REPLACE FUNCTION public.email_exists_any_tenant(p_email text)
      RETURNS boolean
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = public
      AS $$
        SELECT EXISTS (
          SELECT 1 FROM public.users WHERE LOWER(email) = LOWER(p_email)
        );
      $$;

      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'helpdesk_app') THEN
          GRANT EXECUTE ON FUNCTION public.find_active_tenant_by_email(text) TO helpdesk_app;
          GRANT EXECUTE ON FUNCTION public.email_exists_any_tenant(text) TO helpdesk_app;
        END IF;
      END
      $$;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP FUNCTION IF EXISTS public.email_exists_any_tenant(text)`);
    await runner.query(`DROP FUNCTION IF EXISTS public.find_active_tenant_by_email(text)`);
    await runner.query(`DROP FUNCTION IF EXISTS public.get_platform_tenant_stats()`);
    await runner.query(`ALTER TABLE public.tickets DROP COLUMN IF EXISTS ai_auto_reply_paused`);
  }
}
