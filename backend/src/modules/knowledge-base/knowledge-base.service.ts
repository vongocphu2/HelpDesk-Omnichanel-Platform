import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { KnowledgeBase } from '../../database/entities/index.js';
import { withTenant } from '../../database/with-tenant.js';
import {
  assertPlanFeature,
  getPlanEntitlements,
  getTenantPlanTier,
} from '../../common/plans/plan-entitlements.js';
import type {
  CreateKnowledgeBaseDto,
  UpdateKnowledgeBaseDto,
  UploadKnowledgeFileDto,
} from './dto/knowledge-base.dto.js';
import {
  extractKeywords,
  extractSameOriginLinks,
  extractSectionsFromHtml,
  safeFetchHtml,
  type ExtractedKbSection,
} from './kb-url-importer.util.js';
import {
  chunkKnowledgeArticle,
  extractTextFromUploadedDocument,
} from './kb-chunker.util.js';
import { EmbeddingService } from './embedding.service.js';
import {
  DEFAULT_RAG_SIMILARITY_THRESHOLD,
  DEFAULT_RAG_TOP_K,
  KB_INGESTION_QUEUE,
  KB_JOB_EMBED_ARTICLE,
  KEYWORD_FALLBACK_MIN_MATCHES,
} from './kb-rag.constants.js';

export interface KbSearchResult {
  kb_id: string;
  chunk_id?: string;
  title: string;
  category: string;
  content: string;
  keywords: string[];
  score?: number;
}

export interface RagChunkMatch {
  chunk_id: string;
  kb_id: string;
  title: string;
  category: string;
  content: string;
  score: number;
}

export interface RagRetrievalResult {
  mode: 'vector' | 'keyword' | 'none';
  threshold_used: number;
  top_score: number | null;
  meets_threshold: boolean;
  chunks: RagChunkMatch[];
  embedding_model: string | null;
  embedding_dim: number | null;
  query_cache_hit: boolean;
  fallback_reason?: string;
}

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5MB

function normalizeKeywords(
  rawKeywords: string[] | undefined,
  title: string,
  content: string,
): string[] {
  const cleaned = (rawKeywords ?? [])
    .map((kw) => kw.trim().normalize('NFC').toLowerCase())
    .filter(Boolean);
  if (cleaned.length > 0) {
    return Array.from(new Set(cleaned)).slice(0, 30);
  }
  return extractKeywords(title, content);
}

function clampThreshold(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_RAG_SIMILARITY_THRESHOLD;
  return Math.min(0.95, Math.max(0.3, Math.round(num * 100) / 100));
}

@Injectable()
export class KnowledgeBaseService {
  private readonly logger = new Logger(KnowledgeBaseService.name);

  constructor(
    @InjectRepository(KnowledgeBase)
    private readonly kbRepo: Repository<KnowledgeBase>,
    @Optional() private readonly dataSource?: DataSource,
    @Optional() private readonly embeddingService?: EmbeddingService,
    @Optional()
    @InjectQueue(KB_INGESTION_QUEUE)
    private readonly kbQueue?: Queue,
  ) {}

  /**
   * Tra cứu bài viết theo từ khóa (dùng làm fallback khi Embedding API không khả dụng
   * hoặc doanh nghiệp chưa vector hóa tài liệu).
   * Chỉ lấy bài is_active = true và ĐÃ DUYỆT (status = 'published').
   */
  async findRelevant(
    subject: string,
    content: string,
    manager?: EntityManager,
  ): Promise<KbSearchResult[]> {
    const runner = manager ?? this.kbRepo;
    const normalizedQuery = `${subject ?? ''} ${content ?? ''}`.normalize('NFC');
    return runner.query(
      `
      SELECT kb.kb_id, kb.title, kb.category, kb.content, kb.keywords, hits.matches::int AS score
      FROM knowledge_base kb
      CROSS JOIN LATERAL (
        SELECT count(*) AS matches
        FROM jsonb_array_elements_text(kb.keywords) AS k(term)
        WHERE length(trim(term)) > 0 AND strpos(lower($1), lower(term)) > 0
      ) hits
      WHERE kb.is_active
        AND kb.status = 'published'
        AND hits.matches > 0
        AND (
          NULLIF(current_setting('app.current_tenant_id', true), '') IS NULL
          OR kb.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
        )
      ORDER BY hits.matches DESC, kb.title ASC
      LIMIT 3
    `,
      [normalizedQuery],
    );
  }

  private getDataSource(): DataSource {
    const ds = this.dataSource ?? this.kbRepo.manager?.dataSource;
    if (!ds) {
      throw new BadRequestException('DataSource chưa sẵn sàng.');
    }
    return ds;
  }

  /**
   * Đọc ngưỡng Cosine Similarity cấu hình theo từng doanh nghiệp.
   */
  async getTenantRagThreshold(tenantId: string): Promise<number> {
    try {
      const ds = this.getDataSource();
      const rows: Array<{ rag_similarity_threshold: number | string | null }> =
        await ds.query(
          `SELECT rag_similarity_threshold FROM public.tenants WHERE tenant_id = $1 LIMIT 1`,
          [tenantId],
        );
      return clampThreshold(rows[0]?.rag_similarity_threshold);
    } catch {
      return DEFAULT_RAG_SIMILARITY_THRESHOLD;
    }
  }

  async getRagSettings(tenantId: string): Promise<{
    rag_similarity_threshold: number;
    embedding_model: string;
    embedding_dim: number;
    total_published: number;
    indexed_articles: number;
    total_chunks: number;
  }> {
    const threshold = await this.getTenantRagThreshold(tenantId);
    const model = this.embeddingService?.getModelName() ?? 'gemini-embedding-001';
    const dim = this.embeddingService?.getDimensions() ?? 768;

    const stats = await withTenant(this.getDataSource(), tenantId, async (manager) => {
      const kbRows: Array<{ total_published: string; indexed_articles: string }> =
        await manager.query(
          `SELECT
             COUNT(*) FILTER (WHERE status = 'published' AND is_active = true) AS total_published,
             COUNT(*) FILTER (WHERE status = 'published' AND is_active = true AND embedding_status = 'completed') AS indexed_articles
           FROM public.knowledge_base
           WHERE tenant_id = $1`,
          [tenantId],
        );
      const chunkRows: Array<{ total_chunks: string }> = await manager.query(
        `SELECT COUNT(*) AS total_chunks
         FROM public.kb_chunks
         WHERE tenant_id = $1 AND embedding_model = $2 AND embedding_dim = $3`,
        [tenantId, model, dim],
      );
      return {
        total_published: Number(kbRows[0]?.total_published ?? 0),
        indexed_articles: Number(kbRows[0]?.indexed_articles ?? 0),
        total_chunks: Number(chunkRows[0]?.total_chunks ?? 0),
      };
    });

    return {
      rag_similarity_threshold: threshold,
      embedding_model: model,
      embedding_dim: dim,
      ...stats,
    };
  }

  async updateRagSettings(
    tenantId: string,
    threshold: number,
  ): Promise<{ rag_similarity_threshold: number }> {
    await assertPlanFeature(
      this.getDataSource(),
      tenantId,
      'allowCustomRagThreshold',
      'Tùy chỉnh ngưỡng Cosine Similarity RAG là tính năng dành riêng cho gói Pro. Vui lòng nâng cấp gói trong Cài đặt Doanh nghiệp.',
    );
    const safe = clampThreshold(threshold);
    await this.getDataSource().query(
      `UPDATE public.tenants SET rag_similarity_threshold = $1 WHERE tenant_id = $2`,
      [safe, tenantId],
    );
    return { rag_similarity_threshold: safe };
  }

  /**
   * Truy hồi RAG đa tầng (Ưu tiên Vector Embedding + Cosine Similarity trên PostgreSQL 16;
   * chỉ rơi về chế độ dự phòng Keyword với ngưỡng riêng khi Embedding không khả dụng hoặc chưa có chunk).
   */
  async retrieveForRag(
    tenantId: string,
    queryText: string,
    options?: { topK?: number; thresholdOverride?: number },
  ): Promise<RagRetrievalResult> {
    const cleanQuery = queryText.trim().normalize('NFC');
    const threshold =
      options?.thresholdOverride !== undefined
        ? clampThreshold(options.thresholdOverride)
        : await this.getTenantRagThreshold(tenantId);
    const topK = Math.min(Math.max(options?.topK ?? DEFAULT_RAG_TOP_K, 1), 8);

    if (!cleanQuery) {
      return {
        mode: 'none',
        threshold_used: threshold,
        top_score: null,
        meets_threshold: false,
        chunks: [],
        embedding_model: null,
        embedding_dim: null,
        query_cache_hit: false,
      };
    }

    let fallbackReason: string | undefined;

    // 1. Luồng chính: Vector Embedding (RETRIEVAL_QUERY) + SQL Cosine Similarity (Pre-filtered theo tenant_id + model + dim)
    if (this.embeddingService?.isConfigured()) {
      try {
        const embedded = await this.embeddingService.embedQuery(cleanQuery);
        const rows = await withTenant(this.getDataSource(), tenantId, async (manager) =>
          manager.query(
            `
            SELECT
              c.chunk_id,
              c.kb_id,
              c.title,
              kb.category,
              c.content,
              public.cosine_similarity(c.embedding, $1::double precision[]) AS score
            FROM public.kb_chunks c
            INNER JOIN public.knowledge_base kb
              ON kb.kb_id = c.kb_id
             AND kb.tenant_id = c.tenant_id
            WHERE c.tenant_id = $2::uuid
              AND kb.is_active = true
              AND kb.status = 'published'
              AND c.embedding_model = $3
              AND c.embedding_dim = $4
            ORDER BY score DESC NULLS LAST, c.chunk_index ASC
            LIMIT $5
            `,
            [embedded.vector, tenantId, embedded.model, embedded.dim, topK],
          ) as Promise<
            Array<{
              chunk_id: string;
              kb_id: string;
              title: string;
              category: string;
              content: string;
              score: number | string | null;
            }>
          >,
        );

        if (rows.length > 0) {
          const chunks: RagChunkMatch[] = rows
            .map((r) => ({
              chunk_id: r.chunk_id,
              kb_id: r.kb_id,
              title: r.title,
              category: r.category,
              content: r.content,
              score:
                r.score === null || r.score === undefined
                  ? 0
                  : Math.round(Number(r.score) * 10000) / 10000,
            }))
            .filter((c) => Number.isFinite(c.score));

          const topScore = chunks[0]?.score ?? null;
          return {
            mode: 'vector',
            threshold_used: threshold,
            top_score: topScore,
            meets_threshold: topScore !== null && topScore >= threshold,
            chunks,
            embedding_model: embedded.model,
            embedding_dim: embedded.dim,
            query_cache_hit: embedded.cacheHit,
          };
        }

        fallbackReason = 'Chưa có đoạn vector nào được lập chỉ mục cho doanh nghiệp này';
      } catch (err) {
        fallbackReason = `Lỗi dịch vụ Embedding: ${err instanceof Error ? err.message : String(err)}`;
        this.logger.warn(`[RAG VECTOR FALLBACK] tenant=${tenantId}; ${fallbackReason}`);
      }
    } else {
      fallbackReason = 'Chưa cấu hình GEMINI_API_KEY cho Embedding';
    }

    // 2. Chế độ dự phòng rõ ràng: Keyword Fallback (ngưỡng riêng = số từ khóa khớp >= 1, KHÔNG trộn với ngưỡng Cosine 0.65)
    try {
      const kwRows = await withTenant(this.getDataSource(), tenantId, (manager) =>
        this.findRelevant('', cleanQuery, manager),
      );
      if (kwRows.length === 0) {
        return {
          mode: 'none',
          threshold_used: KEYWORD_FALLBACK_MIN_MATCHES,
          top_score: 0,
          meets_threshold: false,
          chunks: [],
          embedding_model: null,
          embedding_dim: null,
          query_cache_hit: false,
          fallback_reason: fallbackReason,
        };
      }

      const chunks: RagChunkMatch[] = kwRows.slice(0, topK).map((row) => ({
        chunk_id: row.kb_id,
        kb_id: row.kb_id,
        title: row.title,
        category: row.category,
        content: `[${row.title}]\n${row.content}`,
        score: Number(row.score ?? 1),
      }));
      const topMatches = chunks[0]?.score ?? 0;

      return {
        mode: 'keyword',
        threshold_used: KEYWORD_FALLBACK_MIN_MATCHES,
        top_score: topMatches,
        meets_threshold: topMatches >= KEYWORD_FALLBACK_MIN_MATCHES,
        chunks,
        embedding_model: null,
        embedding_dim: null,
        query_cache_hit: false,
        fallback_reason: fallbackReason,
      };
    } catch {
      return {
        mode: 'none',
        threshold_used: threshold,
        top_score: null,
        meets_threshold: false,
        chunks: [],
        embedding_model: null,
        embedding_dim: null,
        query_cache_hit: false,
        fallback_reason: fallbackReason,
      };
    }
  }

  /**
   * Đưa bài tri thức vào BullMQ Queue xử lý bất đồng bộ (hoặc chạy trực tiếp nếu không có queue).
   */
  async enqueueArticleEmbedding(tenantId: string, kbId: string): Promise<void> {
    if (!this.embeddingService?.isConfigured()) return;
    if (this.kbQueue) {
      try {
        await this.kbQueue.add(
          KB_JOB_EMBED_ARTICLE,
          { tenantId, kbId },
          {
            jobId: `kb-embed-${tenantId}-${kbId}-${Date.now()}`,
            attempts: 3,
            backoff: { type: 'exponential', delay: 3000 },
            removeOnComplete: 50,
            removeOnFail: 100,
          },
        );
        return;
      } catch (err) {
        this.logger.warn(
          `[KB QUEUE] Không thể đẩy BullMQ cho kb=${kbId}, chuyển sang xử lý nền trực tiếp: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    void this.embedArticleNow(tenantId, kbId).catch((err) =>
      this.logger.warn(
        `[KB EMBED BG] Lỗi vector hóa kb=${kbId}: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }

  /**
   * Cắt chunk (overlap 14% + gắn tiêu đề + content_hash), chỉ gọi batchEmbedContents cho phần thay đổi,
   * rồi xóa chunk cũ + chèn chunk mới trong CÙNG 1 transaction (không làm mất chunk giữa chừng khi lỗi).
   */
  async embedArticleNow(
    tenantId: string,
    kbId: string,
  ): Promise<{ kb_id: string; chunk_count: number; reused: number; embedded: number }> {
    if (!this.embeddingService?.isConfigured()) {
      throw new BadRequestException('Chưa cấu hình GEMINI_API_KEY để vector hóa tài liệu.');
    }

    const model = this.embeddingService.getModelName();
    const dim = this.embeddingService.getDimensions();

    // 1. Đọc bài viết + các chunk cũ (nếu có) trong transaction đọc
    const snapshot = await withTenant(this.getDataSource(), tenantId, async (manager) => {
      const rows: KnowledgeBase[] = await manager.query(
        `SELECT kb_id, tenant_id, title, content, status, is_active
         FROM public.knowledge_base
         WHERE kb_id = $1 AND tenant_id = $2
         LIMIT 1`,
        [kbId, tenantId],
      );
      const article = rows[0];
      if (!article) return null;

      if (article.status !== 'published' || !article.is_active) {
        await manager.query(
          `DELETE FROM public.kb_chunks WHERE tenant_id = $1 AND kb_id = $2`,
          [tenantId, kbId],
        );
        await manager.query(
          `UPDATE public.knowledge_base
           SET embedding_status = 'pending', embedding_error = NULL, chunk_count = 0
           WHERE kb_id = $1 AND tenant_id = $2`,
          [kbId, tenantId],
        );
        return { article, inactive: true as const, existingByHash: new Map<string, number[]>() };
      }

      await manager.query(
        `UPDATE public.knowledge_base
         SET embedding_status = 'processing', embedding_error = NULL
         WHERE kb_id = $1 AND tenant_id = $2`,
        [kbId, tenantId],
      );

      const oldChunks: Array<{ content_hash: string; embedding: number[] }> = await manager.query(
        `SELECT content_hash, embedding
         FROM public.kb_chunks
         WHERE tenant_id = $1 AND kb_id = $2 AND embedding_model = $3 AND embedding_dim = $4`,
        [tenantId, kbId, model, dim],
      );
      const existingByHash = new Map<string, number[]>();
      for (const old of oldChunks) {
        if (Array.isArray(old.embedding) && old.embedding.length === dim) {
          existingByHash.set(old.content_hash, old.embedding);
        }
      }

      return { article, inactive: false as const, existingByHash };
    });

    if (!snapshot) {
      throw new NotFoundException('Không tìm thấy bài tri thức để vector hóa.');
    }
    if (snapshot.inactive) {
      return { kb_id: kbId, chunk_count: 0, reused: 0, embedded: 0 };
    }

    // 2. Chunking + Batch Embedding NGOÀI transaction để không giữ DB connection khi đợi mạng
    const chunks = chunkKnowledgeArticle(snapshot.article.title, snapshot.article.content);
    const toEmbedIdx: number[] = [];
    const toEmbedTexts: string[] = [];
    const vectors: Array<number[] | null> = chunks.map((chunk, idx) => {
      const reusedVec = snapshot.existingByHash.get(chunk.content_hash);
      if (reusedVec) return reusedVec;
      toEmbedIdx.push(idx);
      toEmbedTexts.push(chunk.content);
      return null;
    });

    try {
      if (toEmbedTexts.length > 0) {
        const res = await this.embeddingService.embedDocumentChunks(toEmbedTexts);
        for (let i = 0; i < toEmbedIdx.length; i += 1) {
          vectors[toEmbedIdx[i]] = res.vectors[i];
        }
      }

      // 3. Transaction swap nguyên tử: xóa chunk cũ -> chèn chunk mới -> cập nhật status = completed
      await withTenant(this.getDataSource(), tenantId, async (manager) => {
        await manager.query(
          `DELETE FROM public.kb_chunks WHERE tenant_id = $1 AND kb_id = $2`,
          [tenantId, kbId],
        );

        for (let i = 0; i < chunks.length; i += 1) {
          const ch = chunks[i];
          const vec = vectors[i];
          if (!vec) throw new Error(`Thiếu vector cho chunk ${i}`);
          await manager.query(
            `INSERT INTO public.kb_chunks (
               tenant_id, kb_id, chunk_index, title, content, content_hash,
               embedding, embedding_model, embedding_dim
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7::double precision[], $8, $9)`,
            [tenantId, kbId, ch.chunk_index, ch.title, ch.content, ch.content_hash, vec, model, dim],
          );
        }

        await manager.query(
          `UPDATE public.knowledge_base
           SET embedding_status = 'completed',
               embedding_error = NULL,
               chunk_count = $1,
               updated_at = CURRENT_TIMESTAMP
           WHERE kb_id = $2 AND tenant_id = $3`,
          [chunks.length, kbId, tenantId],
        );
      });

      this.logger.log(
        `[KB EMBED COMPLETED] tenant=${tenantId}; kb=${kbId}; chunks=${chunks.length} (reused=${chunks.length - toEmbedTexts.length}, new=${toEmbedTexts.length})`,
      );

      return {
        kb_id: kbId,
        chunk_count: chunks.length,
        reused: chunks.length - toEmbedTexts.length,
        embedded: toEmbedTexts.length,
      };
    } catch (err) {
      const errMsg = (err instanceof Error ? err.message : String(err)).slice(0, 400);
      // Rollback tự động giữ nguyên chunks cũ; chỉ cập nhật trạng thái lỗi
      await withTenant(this.getDataSource(), tenantId, async (manager) => {
        await manager.query(
          `UPDATE public.knowledge_base
           SET embedding_status = 'failed', embedding_error = $1
           WHERE kb_id = $2 AND tenant_id = $3`,
          [errMsg, kbId, tenantId],
        );
      }).catch(() => undefined);
      throw err;
    }
  }

  /**
   * Vector hóa lại toàn bộ bài đã xuất bản của doanh nghiệp hiện tại.
   */
  async reindexTenant(
    tenantId: string,
    sync = false,
  ): Promise<{ queued: number; completed: number; total_chunks: number }> {
    const articles = await withTenant(this.getDataSource(), tenantId, async (manager) =>
      manager.query(
        `SELECT kb_id
         FROM public.knowledge_base
         WHERE tenant_id = $1 AND status = 'published' AND is_active = true
         ORDER BY updated_at DESC`,
        [tenantId],
      ) as Promise<Array<{ kb_id: string }>>,
    );

    if (sync) {
      let completed = 0;
      let totalChunks = 0;
      for (const a of articles) {
        const res = await this.embedArticleNow(tenantId, a.kb_id);
        completed += 1;
        totalChunks += res.chunk_count;
      }
      return { queued: articles.length, completed, total_chunks: totalChunks };
    }

    for (const a of articles) {
      await this.enqueueArticleEmbedding(tenantId, a.kb_id);
    }
    return { queued: articles.length, completed: 0, total_chunks: 0 };
  }

  async list(tenantId: string): Promise<KnowledgeBase[]> {
    return withTenant(this.getDataSource(), tenantId, async (manager) =>
      manager
        .getRepository(KnowledgeBase)
        .createQueryBuilder('kb')
        .where('kb.tenant_id = :tenantId', { tenantId })
        .orderBy("CASE WHEN kb.status = 'draft' THEN 0 ELSE 1 END", 'ASC')
        .addOrderBy('kb.updated_at', 'DESC')
        .getMany(),
    );
  }

  async create(
    tenantId: string,
    dto: CreateKnowledgeBaseDto,
  ): Promise<KnowledgeBase> {
    const planTier = await getTenantPlanTier(this.getDataSource(), tenantId);
    const entitlements = getPlanEntitlements(planTier);
    if (entitlements.maxKbArticles !== null) {
      const countRows: Array<{ cnt?: string }> = await withTenant(
        this.getDataSource(),
        tenantId,
        (manager) =>
          manager.query(
            `SELECT COUNT(*)::text AS cnt FROM public.knowledge_base WHERE tenant_id = $1`,
            [tenantId],
          ),
      ).catch(() => []);
      if (Number(countRows[0]?.cnt ?? 0) >= entitlements.maxKbArticles) {
        throw new ForbiddenException(
          `Gói ${entitlements.label} giới hạn tối đa ${entitlements.maxKbArticles} bài tri thức. Vui lòng nâng cấp lên gói Plus hoặc Pro để mở rộng kho tri thức.`,
        );
      }
    }

    const title = dto.title.trim().normalize('NFC');
    const content = dto.content.trim().normalize('NFC');
    const keywords = normalizeKeywords(dto.keywords, title, content);
    const category = dto.category ?? 'faq';
    const status = dto.status ?? 'published';
    const isActive = dto.is_active ?? true;

    const created = await withTenant(this.getDataSource(), tenantId, async (manager) => {
      const rows: KnowledgeBase[] = await manager.query(
        `INSERT INTO public.knowledge_base (
           tenant_id, title, category, content, keywords, is_active, status, embedding_status
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 'pending')
         RETURNING kb_id, tenant_id, title, category, content, keywords, is_active, source_url, status, embedding_status, embedding_error, chunk_count, created_at, updated_at`,
        [tenantId, title, category, content, JSON.stringify(keywords), isActive, status],
      );
      return rows[0];
    });

    if (created && status === 'published' && isActive) {
      await this.enqueueArticleEmbedding(tenantId, created.kb_id);
    }
    return created;
  }

  async update(
    tenantId: string,
    kbId: string,
    dto: UpdateKnowledgeBaseDto,
  ): Promise<KnowledgeBase> {
    const updatedArticle = await withTenant(this.getDataSource(), tenantId, async (manager) => {
      const existingRows: KnowledgeBase[] = await manager.query(
        `SELECT kb_id, tenant_id, title, category, content, keywords, is_active, source_url, status, embedding_status, embedding_error, chunk_count
         FROM public.knowledge_base
         WHERE kb_id = $1 AND tenant_id = $2
         LIMIT 1`,
        [kbId, tenantId],
      );
      const existing = existingRows[0];
      if (!existing) {
        throw new NotFoundException('Không tìm thấy bài tri thức trong doanh nghiệp hiện tại.');
      }

      const nextTitle = (dto.title ?? existing.title).trim().normalize('NFC');
      const nextContent = (dto.content ?? existing.content).trim().normalize('NFC');
      const nextCategory = dto.category ?? existing.category;
      const nextKeywords =
        dto.keywords !== undefined
          ? normalizeKeywords(dto.keywords, nextTitle, nextContent)
          : existing.keywords;
      const nextStatus = dto.status ?? existing.status;
      const nextActive = dto.is_active ?? existing.is_active;

      const needsReembed =
        nextStatus === 'published' &&
        nextActive &&
        (nextTitle !== existing.title ||
          nextContent !== existing.content ||
          existing.status !== 'published' ||
          existing.embedding_status !== 'completed');

      const nextEmbeddingStatus =
        nextStatus !== 'published' || !nextActive
          ? 'pending'
          : needsReembed
            ? 'pending'
            : existing.embedding_status;

      const updated: KnowledgeBase[] = await manager.query(
        `UPDATE public.knowledge_base
         SET title = $1,
             category = $2,
             content = $3,
             keywords = $4::jsonb,
             status = $5,
             is_active = $6,
             embedding_status = $7,
             embedding_error = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE kb_id = $8 AND tenant_id = $9
         RETURNING kb_id, tenant_id, title, category, content, keywords, is_active, source_url, status, embedding_status, embedding_error, chunk_count, created_at, updated_at`,
        [
          nextTitle,
          nextCategory,
          nextContent,
          JSON.stringify(nextKeywords),
          nextStatus,
          nextActive,
          nextEmbeddingStatus,
          kbId,
          tenantId,
        ],
      );
      if (!updated[0]) {
        throw new NotFoundException('Không tìm thấy bài tri thức trong doanh nghiệp hiện tại.');
      }

      if (nextStatus !== 'published' || !nextActive) {
        await manager.query(
          `DELETE FROM public.kb_chunks WHERE tenant_id = $1 AND kb_id = $2`,
          [tenantId, kbId],
        );
      }

      return { article: updated[0], needsReembed };
    });

    if (updatedArticle.needsReembed) {
      await this.enqueueArticleEmbedding(tenantId, kbId);
    }
    return updatedArticle.article;
  }

  async remove(tenantId: string, kbId: string): Promise<{ deleted: true; kb_id: string }> {
    return withTenant(this.getDataSource(), tenantId, async (manager) => {
      // FK ON DELETE CASCADE tự động xóa sạch kb_chunks cùng tenant
      const deleted: Array<{ kb_id: string }> = await manager.query(
        `DELETE FROM public.knowledge_base
         WHERE kb_id = $1 AND tenant_id = $2
         RETURNING kb_id`,
        [kbId, tenantId],
      );
      if (deleted.length === 0) {
        throw new NotFoundException('Không tìm thấy bài tri thức để xóa.');
      }
      return { deleted: true, kb_id: kbId };
    });
  }

  /**
   * Tải lên file tài liệu chính sách (.txt, .md, .pdf tối đa 5MB) -> trích xuất văn bản -> lưu bài & tự vector hóa nếu auto_publish.
   */
  async uploadDocument(
    tenantId: string,
    dto: UploadKnowledgeFileDto,
  ): Promise<KnowledgeBase> {
    await assertPlanFeature(
      this.getDataSource(),
      tenantId,
      'allowKbUrlAndPdf',
      'Tải lên file tài liệu (.pdf/.md/.txt) tự động vector hóa thuộc gói Plus trở lên. Vui lòng nâng cấp gói trong Cài đặt Doanh nghiệp.',
    );
    const cleanBase64 = dto.content_base64.replace(/^data:[^;]+;base64,/, '').trim();
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0) {
      throw new BadRequestException('File tải lên rỗng.');
    }
    if (buffer.length > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('Dung lượng file vượt quá giới hạn tối đa 5 MB.');
    }

    let extractedText = '';
    try {
      extractedText = extractTextFromUploadedDocument(
        dto.file_name,
        dto.mime_type || '',
        buffer,
      );
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Không thể đọc nội dung file tải lên.',
      );
    }

    if (extractedText.length < 15) {
      throw new BadRequestException(
        'Nội dung văn bản trích xuất từ file quá ngắn (< 15 ký tự).',
      );
    }

    const fallbackTitle = dto.file_name
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim()
      .slice(0, 255);
    const title = (dto.title?.trim() || fallbackTitle || 'Tài liệu chính sách').normalize('NFC');
    const content = extractedText.slice(0, 10000);
    const status: 'draft' | 'published' = dto.auto_publish ? 'published' : 'draft';

    return this.create(tenantId, {
      title,
      category: dto.category ?? 'policy',
      content,
      status,
      is_active: true,
    });
  }

  async importFromUrl(
    tenantId: string,
    rawUrl: string,
  ): Promise<{
    source_url: string;
    pages_scanned: number;
    imported_count: number;
    articles: KnowledgeBase[];
  }> {
    await assertPlanFeature(
      this.getDataSource(),
      tenantId,
      'allowKbUrlAndPdf',
      'Quét URL website tự động nạp Kho tri thức thuộc gói Plus trở lên. Vui lòng nâng cấp gói trong Cài đặt Doanh nghiệp.',
    );
    const rootPage = await safeFetchHtml(rawUrl);
    const rootUrl = rootPage.finalUrl;
    const allSections: ExtractedKbSection[] = extractSectionsFromHtml(
      rootPage.html,
      rootUrl,
    );

    const subLinks = extractSameOriginLinks(rootPage.html, rootUrl);
    let pagesScanned = 1;
    const scannedUrls = new Set<string>([rootUrl]);

    for (const subUrl of subLinks) {
      if (scannedUrls.has(subUrl)) continue;
      scannedUrls.add(subUrl);
      try {
        const subPage = await safeFetchHtml(subUrl);
        pagesScanned++;
        const subSections = extractSectionsFromHtml(subPage.html, subPage.finalUrl);
        for (const sec of subSections) {
          if (allSections.length >= 15) break;
          if (!allSections.some((s) => s.title.toLowerCase() === sec.title.toLowerCase())) {
            allSections.push(sec);
          }
        }
      } catch {
        // Bỏ qua trang con lỗi
      }
      if (allSections.length >= 15) break;
    }

    if (allSections.length === 0) {
      throw new BadRequestException(
        'Không trích xuất được nội dung văn bản từ trang web này (nội dung quá ngắn hoặc trang SPA trống — vui lòng nhập thủ công).',
      );
    }

    const savedArticles = await withTenant(
      this.getDataSource(),
      tenantId,
      async (manager) => {
        const sourceUrls = Array.from(new Set([rootUrl, ...allSections.map((s) => s.source_url)]));
        await manager.query(
          `DELETE FROM public.knowledge_base
           WHERE tenant_id = $1 AND source_url = ANY($2::varchar[])`,
          [tenantId, sourceUrls],
        );

        const inserted: KnowledgeBase[] = [];
        for (const sec of allSections) {
          const rows: KnowledgeBase[] = await manager.query(
            `INSERT INTO public.knowledge_base (
               tenant_id, title, category, content, keywords, is_active, source_url, status, embedding_status
             )
             VALUES ($1, $2, $3, $4, $5::jsonb, true, $6, 'draft', 'pending')
             RETURNING kb_id, tenant_id, title, category, content, keywords, is_active, source_url, status, embedding_status, embedding_error, chunk_count, created_at, updated_at`,
            [
              tenantId,
              sec.title,
              sec.category,
              sec.content,
              JSON.stringify(sec.keywords),
              sec.source_url,
            ],
          );
          if (rows[0]) inserted.push(rows[0]);
        }
        return inserted;
      },
    );

    return {
      source_url: rootUrl,
      pages_scanned: pagesScanned,
      imported_count: savedArticles.length,
      articles: savedArticles,
    };
  }
}
