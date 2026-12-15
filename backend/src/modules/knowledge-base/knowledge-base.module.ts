import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { TypeOrmModule } from '@nestjs/typeorm';
import { KbChunk, KnowledgeBase } from '../../database/entities/index.js';
import { AuthModule } from '../auth/auth.module.js';
import { EmbeddingService } from './embedding.service.js';
import { KbIngestionProcessor } from './kb-ingestion.processor.js';
import { KB_INGESTION_QUEUE } from './kb-rag.constants.js';
import { KnowledgeBaseController } from './knowledge-base.controller.js';
import { KnowledgeBaseService } from './knowledge-base.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([KnowledgeBase, KbChunk]),
    BullModule.registerQueue({ name: KB_INGESTION_QUEUE }),
    AuthModule,
  ],
  controllers: [KnowledgeBaseController],
  providers: [KnowledgeBaseService, EmbeddingService, KbIngestionProcessor],
  exports: [KnowledgeBaseService, EmbeddingService],
})
export class KnowledgeBaseModule {}
