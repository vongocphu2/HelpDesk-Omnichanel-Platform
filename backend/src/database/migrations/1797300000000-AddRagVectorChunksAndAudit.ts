import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRagVectorChunksAndAudit1797300000000 implements MigrationInterface {
  name = 'AddRagVectorChunksAndAudit1797300000000';

  async up(runner: QueryRunner): Promise<void> {
    const currentTenant =
      "NULLIF(current_setting('app.current_tenant_id', true), '')::uuid";

    await runner.query(`
      -- 1. Cấu hình ngưỡng Cosine Similarity theo từng doanh nghiệp (mặc định 0.65)
      ALTER TABLE public.tenants
        ADD COLUMN IF NOT EXISTS rag_similarity_threshold double precision NOT NULL DEFAULT 0.65;

      -- 2. Trạng thái xử lý vector hóa trên bảng knowledge_base + khóa duy nhất kép cho FK cùng tenant
      ALTER TABLE public.knowledge_base
        ADD COLUMN IF NOT EXISTS embedding_status varchar(20) NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS embedding_error text,
        ADD COLUMN IF NOT EXISTS chunk_count int NOT NULL DEFAULT 0;

      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'uq_knowledge_base_tenant_id_pair'
        ) THEN
          ALTER TABLE public.knowledge_base
            ADD CONSTRAINT uq_knowledge_base_tenant_id_pair UNIQUE (tenant_id, kb_id);
        END IF;
      END
      $$;

      -- 3. Bảng kb_chunks lưu đoạn tri thức + vector 768 chiều (L2-normalized) + metadata model
      CREATE TABLE IF NOT EXISTS public.kb_chunks (
        chunk_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL DEFAULT (${currentTenant}) REFERENCES public.tenants(tenant_id) ON DELETE CASCADE,
        kb_id uuid NOT NULL,
        chunk_index int NOT NULL,
        title varchar(255) NOT NULL,
        content text NOT NULL,
        content_hash varchar(64) NOT NULL,
        embedding double precision[] NOT NULL,
        embedding_model varchar(80) NOT NULL,
        embedding_dim int NOT NULL,
        created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT uq_kb_chunks_kb_index UNIQUE (kb_id, chunk_index),
        CONSTRAINT fk_kb_chunks_article_shop
          FOREIGN KEY (tenant_id, kb_id)
          REFERENCES public.knowledge_base (tenant_id, kb_id)
          ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_kb_chunks_tenant_model_dim
        ON public.kb_chunks (tenant_id, embedding_model, embedding_dim);

      CREATE INDEX IF NOT EXISTS idx_kb_chunks_tenant_kb
        ON public.kb_chunks (tenant_id, kb_id);

      DROP POLICY IF EXISTS tenant_isolation ON public.kb_chunks;
      CREATE POLICY tenant_isolation ON public.kb_chunks
        USING (tenant_id = ${currentTenant})
        WITH CHECK (tenant_id = ${currentTenant});

      ALTER TABLE public.kb_chunks ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.kb_chunks FORCE ROW LEVEL SECURITY;

      -- 4. Hàm SQL tính Cosine Similarity an toàn (IMMUTABLE STRICT PARALLEL SAFE) trên PostgreSQL 16 gốc
      -- Khi vector đã chuẩn hóa L2 trước khi lưu, kết quả khớp chính xác tuyệt đối với tích vô hướng.
      CREATE OR REPLACE FUNCTION public.cosine_similarity(a double precision[], b double precision[])
      RETURNS double precision
      LANGUAGE sql
      IMMUTABLE
      STRICT
      PARALLEL SAFE
      AS $$
        SELECT CASE
          WHEN array_length(a, 1) IS DISTINCT FROM array_length(b, 1)
            OR array_length(a, 1) IS NULL THEN NULL
          ELSE (
            SELECT sum(x * y) / NULLIF(sqrt(sum(x * x)) * sqrt(sum(y * y)), 0)
            FROM unnest(a, b) AS t(x, y)
          )
        END
      $$;

      -- 5. Cột Audit RAG cho Ticket & Tin nhắn (lưu rag_mode, điểm Cosine, ngưỡng, Top-K chunks)
      ALTER TABLE public.tickets
        ADD COLUMN IF NOT EXISTS rag_mode varchar(20),
        ADD COLUMN IF NOT EXISTS rag_top_score double precision,
        ADD COLUMN IF NOT EXISTS rag_threshold_used double precision,
        ADD COLUMN IF NOT EXISTS rag_matched_chunks jsonb;

      ALTER TABLE public.ticket_messages
        ADD COLUMN IF NOT EXISTS rag_mode varchar(20),
        ADD COLUMN IF NOT EXISTS rag_top_score double precision,
        ADD COLUMN IF NOT EXISTS rag_threshold_used double precision,
        ADD COLUMN IF NOT EXISTS rag_chunk_ids jsonb;

      -- 6. Cấp quyền cho role ứng dụng không phải superuser (helpdesk_app)
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'helpdesk_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO helpdesk_app;
          GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO helpdesk_app;
          GRANT EXECUTE ON FUNCTION public.cosine_similarity(double precision[], double precision[]) TO helpdesk_app;
        END IF;
      END
      $$;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE public.ticket_messages
        DROP COLUMN IF EXISTS rag_chunk_ids,
        DROP COLUMN IF EXISTS rag_threshold_used,
        DROP COLUMN IF EXISTS rag_top_score,
        DROP COLUMN IF EXISTS rag_mode;

      ALTER TABLE public.tickets
        DROP COLUMN IF EXISTS rag_matched_chunks,
        DROP COLUMN IF EXISTS rag_threshold_used,
        DROP COLUMN IF EXISTS rag_top_score,
        DROP COLUMN IF EXISTS rag_mode;

      DROP FUNCTION IF EXISTS public.cosine_similarity(double precision[], double precision[]);
      DROP TABLE IF EXISTS public.kb_chunks;

      ALTER TABLE public.knowledge_base
        DROP COLUMN IF EXISTS chunk_count,
        DROP COLUMN IF EXISTS embedding_error,
        DROP COLUMN IF EXISTS embedding_status;

      ALTER TABLE public.tenants
        DROP COLUMN IF EXISTS rag_similarity_threshold;
    `);
  }
}
