import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePlatformIncidents1797700000000 implements MigrationInterface {
  name = 'CreatePlatformIncidents1797700000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE IF NOT EXISTS public.platform_incidents (
        incident_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NULL REFERENCES public.tenants(tenant_id) ON DELETE SET NULL,
        source varchar(20) NOT NULL DEFAULT 'system',
        severity varchar(20) NOT NULL DEFAULT 'warning',
        category varchar(50) NOT NULL DEFAULT 'ai_model',
        error_code varchar(80) NULL,
        title varchar(200) NOT NULL,
        details text NOT NULL,
        reporter_user_id uuid NULL,
        reporter_email varchar(255) NULL,
        status varchar(20) NOT NULL DEFAULT 'open',
        resolution_note text NULL,
        resolved_by uuid NULL,
        resolved_at timestamptz NULL,
        occurrences int NOT NULL DEFAULT 1,
        last_occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
        created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_platform_incidents_status_occurred
        ON public.platform_incidents (status, last_occurred_at DESC);

      CREATE INDEX IF NOT EXISTS idx_platform_incidents_tenant_created
        ON public.platform_incidents (tenant_id, created_at DESC);

      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'helpdesk_app') THEN
          GRANT SELECT, INSERT, UPDATE ON public.platform_incidents TO helpdesk_app;
        END IF;
      END
      $$;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE IF EXISTS public.platform_incidents;`);
  }
}
