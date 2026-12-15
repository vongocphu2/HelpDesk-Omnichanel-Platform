import type { MigrationInterface, QueryRunner } from 'typeorm';

export class SeedDefaultSlaPolicies1797600000000 implements MigrationInterface {
  name = 'SeedDefaultSlaPolicies1797600000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Lưu mốc thời điểm quá hạn SLA thực tế trên từng ticket
    await queryRunner.query(`
      ALTER TABLE public.tickets
        ADD COLUMN IF NOT EXISTS sla_breached_at timestamp NULL
    `);

    // 2. Tạo 4 chính sách SLA mặc định theo mức ưu tiên cho mọi doanh nghiệp hiện có
    await queryRunner.query(`
      WITH defaults(priority, response_minutes, resolution_minutes) AS (
        VALUES
          ('urgent'::varchar, 15, 60),
          ('high'::varchar, 30, 240),
          ('medium'::varchar, 60, 480),
          ('low'::varchar, 120, 1440)
      )
      INSERT INTO public.sla_policies (tenant_id, priority, response_minutes, resolution_minutes)
      SELECT t.tenant_id, d.priority, d.response_minutes, d.resolution_minutes
      FROM public.tenants t
      CROSS JOIN defaults d
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.sla_policies sp
        WHERE sp.tenant_id = t.tenant_id
          AND LOWER(sp.priority) = LOWER(d.priority)
      )
    `);

    // 3. Gán sla_id cho các ticket cũ chưa có sla_id khớp đúng doanh nghiệp và mức ưu tiên
    await queryRunner.query(`
      UPDATE public.tickets tk
      SET sla_id = sp.sla_id
      FROM public.sla_policies sp
      WHERE tk.sla_id IS NULL
        AND sp.tenant_id = tk.tenant_id
        AND LOWER(sp.priority) = LOWER(COALESCE(tk.priority, 'medium'))
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE public.tickets
        DROP COLUMN IF EXISTS sla_breached_at
    `);
  }
}
