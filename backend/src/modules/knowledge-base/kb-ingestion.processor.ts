import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { KB_INGESTION_QUEUE, KB_JOB_EMBED_ARTICLE } from './kb-rag.constants.js';
import { KnowledgeBaseService } from './knowledge-base.service.js';

export interface KbEmbedJobPayload {
  tenantId: string;
  kbId: string;
}

@Processor(KB_INGESTION_QUEUE, { concurrency: 2 })
export class KbIngestionProcessor extends WorkerHost {
  private readonly logger = new Logger(KbIngestionProcessor.name);

  constructor(private readonly kbService: KnowledgeBaseService) {
    super();
  }

  async process(job: Job<KbEmbedJobPayload>): Promise<unknown> {
    if (job.name !== KB_JOB_EMBED_ARTICLE) {
      return { skipped: true };
    }
    const { tenantId, kbId } = job.data;
    this.logger.log(
      `[KB INGESTION] Đang vector hóa bài kb=${kbId} (tenant=${tenantId}, attempt=${job.attemptsMade + 1})`,
    );
    return this.kbService.embedArticleNow(tenantId, kbId);
  }
}
