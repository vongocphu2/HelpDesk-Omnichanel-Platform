import type { MigrationInterface, QueryRunner } from 'typeorm';

export class EnhanceKnowledgeBase1796600000000 implements MigrationInterface {
  name = 'EnhanceKnowledgeBase1796600000000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE public.knowledge_base
        ADD COLUMN IF NOT EXISTS source_url varchar(500),
        ADD COLUMN IF NOT EXISTS status varchar(20) NOT NULL DEFAULT 'published';

      CREATE INDEX IF NOT EXISTS idx_kb_tenant_source_url
        ON public.knowledge_base (tenant_id, source_url)
        WHERE source_url IS NOT NULL;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DROP INDEX IF EXISTS public.idx_kb_tenant_source_url;
      ALTER TABLE public.knowledge_base
        DROP COLUMN IF EXISTS status,
        DROP COLUMN IF EXISTS source_url;
    `);
  }
}
