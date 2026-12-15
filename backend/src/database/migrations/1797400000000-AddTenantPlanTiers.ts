import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTenantPlanTiers1797400000000 implements MigrationInterface {
  name = 'AddTenantPlanTiers1797400000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE public.tenants
        ADD COLUMN IF NOT EXISTS plan_tier varchar(20) NOT NULL DEFAULT 'free',
        ADD COLUMN IF NOT EXISTS plan_billing_cycle varchar(20) NOT NULL DEFAULT 'monthly',
        ADD COLUMN IF NOT EXISTS requested_plan_tier varchar(20),
        ADD COLUMN IF NOT EXISTS requested_billing_cycle varchar(20),
        ADD COLUMN IF NOT EXISTS upgrade_requested_at timestamp
    `);

    // Backfill existing pre-migration demo tenants (e.g., NOAH Retail) to 'pro' so existing flows stay unlocked.
    await runner.query(`
      UPDATE public.tenants
      SET plan_tier = 'pro'
      WHERE plan_tier = 'free'
    `);

    await runner.query(`DROP FUNCTION IF EXISTS public.get_platform_tenant_stats()`);
    await runner.query(`
      CREATE FUNCTION public.get_platform_tenant_stats()
      RETURNS TABLE (
        tenant_id uuid,
        name varchar,
        slug varchar,
        site_key varchar,
        status varchar,
        plan_tier varchar,
        plan_billing_cycle varchar,
        requested_plan_tier varchar,
        requested_billing_cycle varchar,
        upgrade_requested_at timestamp,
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
          t.plan_tier,
          t.plan_billing_cycle,
          t.requested_plan_tier,
          t.requested_billing_cycle,
          t.upgrade_requested_at,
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
        ORDER BY
          (t.requested_plan_tier IS NOT NULL) DESC,
          t.name ASC;
      $$;

      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'helpdesk_app') THEN
          GRANT EXECUTE ON FUNCTION public.get_platform_tenant_stats() TO helpdesk_app;
        END IF;
      END
      $$;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP FUNCTION IF EXISTS public.get_platform_tenant_stats()`);
    await runner.query(`
      ALTER TABLE public.tenants
        DROP COLUMN IF EXISTS upgrade_requested_at,
        DROP COLUMN IF EXISTS requested_billing_cycle,
        DROP COLUMN IF EXISTS requested_plan_tier,
        DROP COLUMN IF EXISTS plan_billing_cycle,
        DROP COLUMN IF EXISTS plan_tier
    `);
  }
}
