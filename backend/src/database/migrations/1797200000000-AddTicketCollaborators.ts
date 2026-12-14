import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTicketCollaborators1797200000000 implements MigrationInterface {
  name = 'AddTicketCollaborators1797200000000';

  async up(runner: QueryRunner): Promise<void> {
    const currentTenant =
      "NULLIF(current_setting('app.current_tenant_id', true), '')::uuid";

    await runner.query(`
      CREATE TABLE IF NOT EXISTS public.ticket_collaborators (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL DEFAULT (${currentTenant}) REFERENCES public.tenants(tenant_id) ON DELETE CASCADE,
        ticket_id uuid NOT NULL,
        user_id uuid NOT NULL,
        added_by uuid NULL,
        created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT uq_ticket_collaborators_ticket_user UNIQUE (ticket_id, user_id),
        CONSTRAINT fk_ticket_collaborators_ticket_shop
          FOREIGN KEY (tenant_id, ticket_id)
          REFERENCES public.tickets (tenant_id, ticket_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_ticket_collaborators_user_shop
          FOREIGN KEY (tenant_id, user_id)
          REFERENCES public.users (tenant_id, user_id)
          ON DELETE CASCADE,
        CONSTRAINT fk_ticket_collaborators_added_by_shop
          FOREIGN KEY (tenant_id, added_by)
          REFERENCES public.users (tenant_id, user_id)
          ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ticket_collaborators_tenant_user
        ON public.ticket_collaborators (tenant_id, user_id);

      CREATE INDEX IF NOT EXISTS idx_ticket_collaborators_tenant_ticket
        ON public.ticket_collaborators (tenant_id, ticket_id);

      DROP POLICY IF EXISTS tenant_isolation ON public.ticket_collaborators;
      CREATE POLICY tenant_isolation ON public.ticket_collaborators
        USING (tenant_id = ${currentTenant})
        WITH CHECK (tenant_id = ${currentTenant});

      ALTER TABLE public.ticket_collaborators ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.ticket_collaborators FORCE ROW LEVEL SECURITY;

      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'helpdesk_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON public.ticket_collaborators TO helpdesk_app;
        END IF;
      END
      $$;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DROP TABLE IF EXISTS public.ticket_collaborators;
    `);
  }
}
