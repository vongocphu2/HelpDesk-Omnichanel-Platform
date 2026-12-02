import type { MigrationInterface, QueryRunner } from 'typeorm';

const tenantTables = [
  'teams',
  'users',
  'channels',
  'sla_policies',
  'tickets',
  'ticket_messages',
  'ticket_status_history',
  'audit_logs',
  'knowledge_base',
  'email_processed_messages',
  'telegram_processed_updates',
  'round_robin_state',
] as const;

// Bảng cha cần khóa duy nhất dạng (tenant_id, id)
// để các bảng con có thể tham chiếu đúng Shop.
const parentKeys = [
  ['teams', 'team_id'],
  ['users', 'user_id'],
  ['channels', 'channel_id'],
  ['sla_policies', 'sla_id'],
  ['tickets', 'ticket_id'],
] as const;

// [bảng con, cột tham chiếu, bảng cha, khóa chính của bảng cha]
const relations = [
  ['teams', 'manager_id', 'users', 'user_id'],
  ['users', 'team_id', 'teams', 'team_id'],
  ['tickets', 'customer_id', 'users', 'user_id'],
  ['tickets', 'assigned_agent_id', 'users', 'user_id'],
  ['tickets', 'team_id', 'teams', 'team_id'],
  ['tickets', 'channel_id', 'channels', 'channel_id'],
  ['tickets', 'sla_id', 'sla_policies', 'sla_id'],
  ['ticket_messages', 'ticket_id', 'tickets', 'ticket_id'],
  ['ticket_messages', 'sender_id', 'users', 'user_id'],
  ['ticket_status_history', 'ticket_id', 'tickets', 'ticket_id'],
  ['ticket_status_history', 'changed_by', 'users', 'user_id'],
  ['audit_logs', 'user_id', 'users', 'user_id'],
  ['email_processed_messages', 'ticket_id', 'tickets', 'ticket_id'],
  ['telegram_processed_updates', 'ticket_id', 'tickets', 'ticket_id'],
  ['round_robin_state', 'last_agent_id', 'users', 'user_id'],
] as const;

export class AddMultiTenantRls1796000000000 implements MigrationInterface {
  name = 'AddMultiTenantRls1796000000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE public.tenants (
        tenant_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(150) NOT NULL,
        slug varchar(80) NOT NULL UNIQUE,
        site_key varchar(100) NOT NULL UNIQUE,
        api_key_hash text,
        status varchar(20) NOT NULL DEFAULT 'active'
      )
    `);

    const [shopA]: Array<{ tenant_id: string }> = await runner.query(`
      INSERT INTO public.tenants (name, slug, site_key)
      VALUES ('Shop A', 'shop-a', 'pk_' || gen_random_uuid()::text)
      RETURNING tenant_id
    `);

    // Chỉ chuyển dữ liệu Sprint 5 hiện có sang Shop A.
    // Dữ liệu tạo sau migration phải có ngữ cảnh Shop.
    for (const table of tenantTables) {
      await runner.query(`
        ALTER TABLE public.${table}
        ADD COLUMN tenant_id uuid REFERENCES public.tenants(tenant_id)
      `);
      await runner.query(
        `UPDATE public.${table} SET tenant_id = $1 WHERE tenant_id IS NULL`,
        [shopA.tenant_id],
      );
      await runner.query(`
        ALTER TABLE public.${table}
        ALTER COLUMN tenant_id SET NOT NULL
      `);
    }

    await runner.query(`
      ALTER TABLE public.users
        ADD COLUMN external_customer_id varchar(150);

      CREATE UNIQUE INDEX uq_users_tenant_external_customer
        ON public.users (tenant_id, external_customer_id)
        WHERE external_customer_id IS NOT NULL;

      ALTER TABLE public.tickets
        ADD COLUMN order_metadata jsonb;
    `);

    for (const [table, id] of parentKeys) {
      await runner.query(`
        ALTER TABLE public.${table}
        ADD CONSTRAINT uq_${table}_tenant_id_pair UNIQUE (tenant_id, ${id})
      `);
    }

    // Dữ liệu Sprint 5 có thể giữ lịch sử xử lý email sau khi ticket đã bị xóa.
    // Giữ bản ghi email và chỉ gỡ liên kết khi ticket gốc không còn tồn tại.
    await runner.query(`
      UPDATE public.email_processed_messages AS e
      SET ticket_id = NULL
      WHERE e.ticket_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM public.tickets AS t
          WHERE t.ticket_id = e.ticket_id
        )
    `);

    for (const [child, column, parent, id] of relations) {
      await runner.query(`
        ALTER TABLE public.${child}
        ADD CONSTRAINT fk_${child}_${column}_shop
        FOREIGN KEY (tenant_id, ${column})
        REFERENCES public.${parent} (tenant_id, ${id})
      `);
    }

    const currentTenant =
      "NULLIF(current_setting('app.current_tenant_id', true), '')::uuid";

    for (const table of tenantTables) {
      await runner.query(`
        ALTER TABLE public.${table}
          ALTER COLUMN tenant_id SET DEFAULT (${currentTenant});

        CREATE POLICY tenant_isolation ON public.${table}
          USING (tenant_id = ${currentTenant})
          WITH CHECK (tenant_id = ${currentTenant});

        ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY;
      `);
    }
  }

  async down(): Promise<void> {
    throw new Error(
      'Khôi phục từ bản sao lưu để giữ dữ liệu và quyền sở hữu theo Shop.',
    );
  }
}
