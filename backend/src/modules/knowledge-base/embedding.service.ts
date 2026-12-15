import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import {
  DEFAULT_EMBEDDING_DIM,
  DEFAULT_EMBEDDING_MODEL,
  KB_INGESTION_QUEUE,
  QUERY_EMBEDDING_CACHE_TTL_SECONDS,
} from './kb-rag.constants.js';
import { l2Normalize, sha256Hex } from './kb-chunker.util.js';

export interface QueryEmbeddingResult {
  vector: number[];
  model: string;
  dim: number;
  cacheHit: boolean;
}

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const BATCH_SIZE = 50;

@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);

  constructor(
    private readonly config: ConfigService,
    @Optional()
    @InjectQueue(KB_INGESTION_QUEUE)
    private readonly kbQueue?: Queue,
  ) {}

  getModelName(): string {
    return (
      this.config.get<string>('AI_EMBEDDING_MODEL')?.trim() ||
      DEFAULT_EMBEDDING_MODEL
    );
  }

  getDimensions(): number {
    const raw = Number(this.config.get<string>('AI_EMBEDDING_DIM') ?? DEFAULT_EMBEDDING_DIM);
    return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_EMBEDDING_DIM;
  }

  private getApiKey(): string | null {
    const key =
      this.config.get<string>('ai.geminiApiKey')?.trim() ||
      this.config.get<string>('GEMINI_API_KEY')?.trim() ||
      '';
    return key || null;
  }

  isConfigured(): boolean {
    return Boolean(this.getApiKey());
  }

  /**
   * Batch Embedding cho các chunks tài liệu với taskType = RETRIEVAL_DOCUMENT.
   * Tất cả vector trả về đều được chuẩn hóa L2 và kiểm tra đúng số chiều.
   */
  async embedDocumentChunks(texts: string[]): Promise<{
    vectors: number[][];
    model: string;
    dim: number;
  }> {
    if (texts.length === 0) {
      return { vectors: [], model: this.getModelName(), dim: this.getDimensions() };
    }
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error('EMBEDDING_NOT_CONFIGURED');
    }

    const model = this.getModelName();
    const dim = this.getDimensions();
    const allVectors: number[][] = [];

    for (let offset = 0; offset < texts.length; offset += BATCH_SIZE) {
      const batch = texts.slice(offset, offset + BATCH_SIZE);
      const endpoint = `${GEMINI_BASE_URL}/models/${encodeURIComponent(model)}:batchEmbedContents`;

      const response = await fetch(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(25_000),
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          requests: batch.map((text) => ({
            model: `models/${model}`,
            taskType: 'RETRIEVAL_DOCUMENT',
            outputDimensionality: dim,
            content: {
              parts: [{ text: text.normalize('NFC') }],
            },
          })),
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        throw new Error(
          `GEMINI_BATCH_EMBED_HTTP_${response.status}: ${errBody.slice(0, 200)}`,
        );
      }

      const payload = (await response.json()) as {
        embeddings?: Array<{ values?: number[] }>;
      };
      const embeddings = payload.embeddings ?? [];
      if (embeddings.length !== batch.length) {
        throw new Error(
          `GEMINI_BATCH_EMBED_COUNT_MISMATCH: expected ${batch.length}, got ${embeddings.length}`,
        );
      }

      for (const item of embeddings) {
        const vals = item.values;
        if (!Array.isArray(vals) || vals.length !== dim) {
          throw new Error(
            `GEMINI_EMBED_DIM_MISMATCH: expected ${dim}, got ${vals?.length ?? 0}`,
          );
        }
        allVectors.push(l2Normalize(vals));
      }
    }

    return { vectors: allVectors, model, dim };
  }

  /**
   * Embed câu hỏi của khách hàng với taskType = RETRIEVAL_QUERY.
   * Tự động cache kết quả trong Redis theo SHA-256 câu hỏi chuẩn hóa NFC (TTL 24h).
   */
  async embedQuery(rawQuery: string): Promise<QueryEmbeddingResult> {
    const normalized = rawQuery.trim().normalize('NFC').replace(/\s+/g, ' ');
    if (!normalized) {
      throw new Error('EMPTY_EMBEDDING_QUERY');
    }

    const model = this.getModelName();
    const dim = this.getDimensions();
    const cacheKey = `rag:qemb:${model}:${dim}:${sha256Hex(normalized.toLowerCase())}`;

    // 1. Thử đọc từ Redis cache (nếu Redis sẵn sàng)
    const cached = await this.readRedisCache(cacheKey, dim);
    if (cached) {
      return { vector: cached, model, dim, cacheHit: true };
    }

    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error('EMBEDDING_NOT_CONFIGURED');
    }

    // 2. Gọi Gemini Embedding API với RETRIEVAL_QUERY
    const endpoint = `${GEMINI_BASE_URL}/models/${encodeURIComponent(model)}:embedContent`;
    const response = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model: `models/${model}`,
        taskType: 'RETRIEVAL_QUERY',
        outputDimensionality: dim,
        content: {
          parts: [{ text: normalized }],
        },
      }),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`GEMINI_QUERY_EMBED_HTTP_${response.status}: ${errBody.slice(0, 200)}`);
    }

    const payload = (await response.json()) as {
      embedding?: { values?: number[] };
    };
    const vals = payload.embedding?.values;
    if (!Array.isArray(vals) || vals.length !== dim) {
      throw new Error(`GEMINI_EMBED_DIM_MISMATCH: expected ${dim}, got ${vals?.length ?? 0}`);
    }

    const normalizedVector = l2Normalize(vals);

    // 3. Lưu Redis cache (không chặn luồng nếu Redis lỗi)
    await this.writeRedisCache(cacheKey, normalizedVector);

    return {
      vector: normalizedVector,
      model,
      dim,
      cacheHit: false,
    };
  }

  private async getRedisClient(): Promise<{
    get(key: string): Promise<string | null>;
    set(key: string, value: string, mode: string, ttl: number): Promise<unknown>;
  } | null> {
    if (!this.kbQueue) return null;
    const raw = (this.kbQueue as unknown as {
      client?: Promise<{
        get(key: string): Promise<string | null>;
        set(key: string, value: string, mode: string, ttl: number): Promise<unknown>;
      }>;
    }).client;
    if (!raw) return null;
    return await raw;
  }

  private async readRedisCache(key: string, expectedDim: number): Promise<number[] | null> {
    try {
      const client = await this.getRedisClient();
      if (!client) return null;
      const raw = await client.get(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length === expectedDim) {
        return parsed as number[];
      }
      return null;
    } catch {
      return null;
    }
  }

  private async writeRedisCache(key: string, vector: number[]): Promise<void> {
    try {
      const client = await this.getRedisClient();
      if (!client) return;
      await client.set(key, JSON.stringify(vector), 'EX', QUERY_EMBEDDING_CACHE_TTL_SECONDS);
    } catch (err) {
      this.logger.debug(
        `Bỏ qua lỗi ghi Redis cache embedding: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
