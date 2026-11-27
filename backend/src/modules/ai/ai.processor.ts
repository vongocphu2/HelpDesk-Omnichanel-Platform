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
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { Ticket } from '../../database/entities/index.js';
import { Job } from 'bullmq';
import { AI_QUEUE_NAME, AI_JOB_TRIAGE } from './ai.constants.js';
import { DecisionGateService } from './decision-gate.service.js';

/** Cấu trúc dữ liệu mà mỗi job mang theo */
export interface AiTriageJobData {
  ticketId: string;
  ticketCode: string;
  inputId?: string | null;
}

@Processor(AI_QUEUE_NAME)
export class AiProcessor extends WorkerHost {
  private readonly logger = new Logger(AiProcessor.name);

  constructor(
    private readonly decisionGateService: DecisionGateService,
    @InjectRepository(Ticket) private readonly tickets: Repository<Ticket>,
  ) {
    super();
  }

  /**
   * Hàm xử lý chính — BullMQ tự động gọi khi có job mới trong Queue.
   */
  async process(job: Job<AiTriageJobData>): Promise<void> {
    const { ticketId, ticketCode } = job.data;

    switch (job.name) {
      case AI_JOB_TRIAGE: {
        this.logger.log(
          `[WORKER] Bắt đầu AI Triage — Ticket: ${ticketCode} (Job: ${job.id}, Lần thử: ${job.attemptsMade + 1})`,
        );

        try {
          const ticket = await this.tickets.findOneBy({ ticket_id: ticketId });
          if (!ticket || ticket.ai_input_message_id !== (job.data.inputId ?? null) || ticket.ai_status !== 'pending' || ticket.auto_pilot_action ||
              ['closed', 'resolved'].includes(ticket.status)) return;
          await this.decisionGateService.process(ticketId);
          this.logger.log(`[WORKER]  Hoàn tất AI Triage — Ticket: ${ticketCode}`);
        } catch (error: any) {
          this.logger.error(
            `[WORKER]  Lỗi AI Triage — Ticket: ${ticketCode} — ${error?.message}`,
          );
          // Ném lỗi để BullMQ kích hoạt cơ chế retry (backoff exponential)
          if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
            await this.tickets.update({ ticket_id: ticketId, ai_status: 'pending', ai_input_message_id: job.data.inputId ?? IsNull(), auto_pilot_action: IsNull() }, {
              ai_status: 'failed', ai_error: 'AI_QUEUE_FAILED', ai_next_attempt_at: null,
            });
          }
          throw error;
        }
        break;
      }

      default:
        this.logger.warn(`[WORKER] Không tìm thấy handler cho job: ${job.name}`);
    }
  }
}