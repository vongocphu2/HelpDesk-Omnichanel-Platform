import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOmnichannelMessageSource1796800000000 implements MigrationInterface {
  name = 'AddOmnichannelMessageSource1796800000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE public.ticket_messages
        ADD COLUMN IF NOT EXISTS source_channel varchar(20);

      ALTER TABLE public.tickets
        ADD COLUMN IF NOT EXISTS last_active_channel varchar(20);

      CREATE INDEX IF NOT EXISTS idx_users_tenant_phone
        ON public.users (tenant_id, phone)
        WHERE phone IS NOT NULL;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DROP INDEX IF EXISTS public.idx_users_tenant_phone;
      ALTER TABLE public.tickets
        DROP COLUMN IF EXISTS last_active_channel;
      ALTER TABLE public.ticket_messages
        DROP COLUMN IF EXISTS source_channel;
    `);
  }
}
