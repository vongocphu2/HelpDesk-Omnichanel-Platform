import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { Ticket, TicketMessage } from '../../database/entities/index.js';
import { TriageProviderService } from './triage-provider.service.js';
import { TicketTriageService } from './ticket-triage.service.js';
import { SmartReplyService } from './smart-reply.service.js';
import { AiController } from './ai.controller.js';
import { AuthModule } from '../auth/auth.module.js';
import { KnowledgeBaseModule } from '../knowledge-base/knowledge-base.module.js';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AutoPilotService } from './auto-pilot.service.js';
import { DecisionGateService } from './decision-gate.service.js';
import { AI_QUEUE_NAME } from './ai.constants.js';
import { TicketsRealtimeModule } from '../tickets/tickets-realtime.module.js';
import { AiProcessor } from './ai.processor.js';

@Module({
  imports: [
    AuthModule,
    TicketsRealtimeModule,
    KnowledgeBaseModule,
    TypeOrmModule.forFeature([Ticket, TicketMessage]),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: 10,
        blockDuration: 60_000,
      },
    ]),
    // Task 6.1: Đăng ký Queue AI với retry tự động
    BullModule.registerQueue({
      name: AI_QUEUE_NAME,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
        removeOnComplete: true,
        removeOnFail: true,
      },
    }),
  ],
  controllers: [AiController],
  providers: [
    TriageProviderService,
    ThrottlerGuard,
    TicketTriageService,
    SmartReplyService,
    AutoPilotService,
    DecisionGateService,
    AiProcessor,
  ],
  exports: [
    SmartReplyService,
    TriageProviderService,
    AutoPilotService,
    DecisionGateService,
  ],
})
export class AiModule {}