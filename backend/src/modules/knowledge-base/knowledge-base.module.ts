import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { KnowledgeBase } from '../../database/entities/index.js';
import { KnowledgeBaseService } from './knowledge-base.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([KnowledgeBase])],
  providers: [KnowledgeBaseService],
  exports: [KnowledgeBaseService],
})
export class KnowledgeBaseModule {}
