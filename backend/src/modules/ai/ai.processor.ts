/**
 * Task 6.2 — AI Queue Worker (Consumer)
 *
 * File này đóng vai trò "công nhân" nhận job từ hàng đợi BullMQ
 * và gọi DecisionGateService xử lý AI cho từng ticket.
 *
 * Luồng: TicketsService enqueue → Redis Queue → AiProcessor nhận → gọi AI
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { AI_QUEUE_NAME, AI_JOB_TRIAGE } from './ai.constants.js';
import { DecisionGateService } from './decision-gate.service.js';

/** Cấu trúc dữ liệu mà mỗi job mang theo */
export interface AiTriageJobData {
  ticketId: string;
  ticketCode: string;
  tenantId?: string | null;
}

@Processor(AI_QUEUE_NAME)
export class AiProcessor extends WorkerHost {
  private readonly logger = new Logger(AiProcessor.name);

  constructor(
    private readonly decisionGateService: DecisionGateService,
  ) {
    super();
  }

  /**
   * Hàm xử lý chính — BullMQ tự động gọi khi có job mới trong Queue.
   */
  async process(job: Job<AiTriageJobData>): Promise<void> {
    const { ticketId, ticketCode, tenantId } = job.data;

    switch (job.name) {
      case AI_JOB_TRIAGE: {
        this.logger.log(
          `[WORKER] Bắt đầu AI Triage — Ticket: ${ticketCode}${tenantId ? ` (Tenant: ${tenantId})` : ''} (Job: ${job.id}, Lần thử: ${job.attemptsMade + 1})`,
        );

        try {
          await this.decisionGateService.process(ticketId);
          this.logger.log(`[WORKER]  Hoàn tất AI Triage — Ticket: ${ticketCode}`);
        } catch (error: any) {
          this.logger.error(
            `[WORKER]  Lỗi AI Triage — Ticket: ${ticketCode} — ${error?.message}`,
          );
          // Ném lỗi để BullMQ kích hoạt cơ chế retry (backoff exponential)
          throw error;
        }
        break;
      }

      default:
        this.logger.warn(`[WORKER] Không tìm thấy handler cho job: ${job.name}`);
    }
  }
}