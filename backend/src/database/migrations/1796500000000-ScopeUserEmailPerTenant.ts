import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ScopeUserEmailPerTenant1796500000000 implements MigrationInterface {
  name = 'ScopeUserEmailPerTenant1796500000000';

  async up(runner: QueryRunner): Promise<void> {
    // 1. Gỡ mọi ràng buộc UNIQUE toàn cục chỉ trên cột email của public.users
    //    để cùng một khách hàng (ví dụ: vongocphu136@gmail.com) có thể mua hàng
    //    và chat hỗ trợ ở nhiều doanh nghiệp khác nhau (NovaTech, VelaHome, ...).
    await runner.query(`
      DO $$
      DECLARE
        r RECORD;
      BEGIN
        FOR r IN
          SELECT conname
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
          WHERE n.nspname = 'public'
            AND t.relname = 'users'
            AND c.contype = 'u'
            AND array_length(c.conkey, 1) = 1
            AND EXISTS (
              SELECT 1
              FROM pg_attribute a
              WHERE a.attrelid = t.oid
                AND a.attnum = c.conkey[1]
                AND a.attname = 'email'
            )
        LOOP
          EXECUTE format('ALTER TABLE public.users DROP CONSTRAINT IF EXISTS %I', r.conname);
        END LOOP;

        FOR r IN
          SELECT indexname
          FROM pg_indexes
          WHERE schemaname = 'public'
            AND tablename = 'users'
            AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
            AND indexdef ~* '\\(email\\)'
            AND indexdef NOT ILIKE '%tenant_id%'
        LOOP
          EXECUTE format('DROP INDEX IF EXISTS public.%I', r.indexname);
        END LOOP;
      END
      $$;
    `);

    // 2. Thay bằng unique index theo từng doanh nghiệp: (tenant_id, LOWER(email))
    await runner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_users_tenant_email
        ON public.users (tenant_id, LOWER(email))
        WHERE email IS NOT NULL;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP INDEX IF EXISTS public.uq_users_tenant_email`);
  }
}
