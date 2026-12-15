/**
 * Task 6.2 & 6.5 — AI Queue Worker (Consumer) theo từng Tenant (Shop)
 *
 * File này đóng vai trò "công nhân" nhận job từ hàng đợi BullMQ,
 * đọc/ghi ticket trong đúng tenant context (withTenant + RLS),
 * và gọi DecisionGateService xử lý AI Copilot (chỉ lưu nháp, không tự gửi khách).
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { ConflictException, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DataSource, IsNull } from 'typeorm';
import { Ticket } from '../../database/entities/index.js';
import { withTenant } from '../../database/with-tenant.js';
import { Job } from 'bullmq';
import { AI_QUEUE_NAME, AI_JOB_TRIAGE } from './ai.constants.js';
import { DecisionGateService } from './decision-gate.service.js';
import { recordSystemIncident } from '../../common/incidents/platform-incident.util.js';

/** Cấu trúc dữ liệu mà mỗi job mang theo */
export interface AiTriageJobData {
  tenantId: string;
  ticketId: string;
  ticketCode: string;
  inputId?: string | null;
}

@Processor(AI_QUEUE_NAME)
export class AiProcessor extends WorkerHost {
  private readonly logger = new Logger(AiProcessor.name);

  constructor(
    private readonly decisionGateService: DecisionGateService,
    private readonly dataSource: DataSource,
    private readonly moduleRef: ModuleRef,
  ) {
    super();
  }

  /**
   * Hàm xử lý chính — BullMQ tự động gọi khi có job mới trong Queue.
   */
  async process(job: Job<AiTriageJobData>): Promise<void> {
    const { tenantId, ticketId, ticketCode } = job.data;

    switch (job.name) {
      case AI_JOB_TRIAGE: {
        if (!tenantId || !tenantId.trim()) {
          this.logger.warn(
            `[WORKER] Job cũ thiếu tenantId — bỏ qua ticket=${ticketCode} (Job: ${job.id}) để lượt quét phục hồi theo từng Shop tạo lại.`,
          );
          return;
        }

        const expectedInputId = job.data.inputId ?? null;
        this.logger.log(
          `[WORKER] Bắt đầu AI Triage — Tenant: ${tenantId} — Ticket: ${ticketCode} (Job: ${job.id}, Lần thử: ${job.attemptsMade + 1})`,
        );

        try {
          const shouldRun = await withTenant(this.dataSource, tenantId, async (manager) => {
            const ticket = await manager.getRepository(Ticket).findOneBy({
              ticket_id: ticketId,
              tenant_id: tenantId,
            });
            if (
              !ticket ||
              (ticket.ai_input_message_id ?? null) !== expectedInputId ||
              ticket.ai_status !== 'pending' ||
              ticket.auto_pilot_action ||
              ['closed', 'resolved'].includes(ticket.status)
            ) {
              return false;
            }
            return true;
          });

          if (!shouldRun) {
            this.logger.debug(
              `[WORKER] Bỏ qua job cũ/đã xử lý — Tenant: ${tenantId} — Ticket: ${ticketCode}`,
            );
            return;
          }

          await this.decisionGateService.process(tenantId, ticketId, expectedInputId);
          this.logger.log(`[WORKER] Hoàn tất AI Copilot — Tenant: ${tenantId} — Ticket: ${ticketCode}`);
        } catch (error: any) {
          if (error instanceof ConflictException) {
            this.logger.warn(
              `[WORKER] Bỏ qua kết quả cũ vì ticket đã thay đổi — Tenant: ${tenantId} — Ticket: ${ticketCode}: ${error.message}`,
            );
            return;
          }

          this.logger.error(
            `[WORKER] Lỗi AI Triage — Tenant: ${tenantId} — Ticket: ${ticketCode} — ${error?.message}`,
          );

          // Khi đã hết số lần retry, đánh dấu failed trong đúng Shop và vẫn đưa ticket tới CSKH
          if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
            const fallbackResult = await withTenant(this.dataSource, tenantId, async (manager) => {
              const ticketRepo = manager.getRepository(Ticket);
              const updated = await ticketRepo.update(
                {
                  ticket_id: ticketId,
                  tenant_id: tenantId,
                  ai_status: 'pending',
                  ai_input_message_id: expectedInputId ?? IsNull(),
                  auto_pilot_action: IsNull(),
                },
                {
                  ai_status: 'failed',
                  ai_error: 'AI_QUEUE_FAILED',
                  ai_next_attempt_at: null,
                },
              );

              if (!updated.affected) {
                return null;
              }

              let assignedAgentId: string | null = null;
              const current = await ticketRepo.findOne({
                where: { ticket_id: ticketId, tenant_id: tenantId },
                select: {
                  ticket_id: true,
                  ticket_code: true,
                  assigned_agent_id: true,
                  priority: true,
                  is_urgent_bumped: true,
                  ai_auto_reply_paused: true,
                },
              });

              if (current?.assigned_agent_id) {
                assignedAgentId = current.assigned_agent_id;
              } else if (current) {
                try {
                  const { RoundRobinAssignmentService } = await import(
                    '../tickets/round-robin-assignment.service.js'
                  );
                  const assignment = this.moduleRef.get(RoundRobinAssignmentService, {
                    strict: false,
                  });
                  if (assignment) {
                    const assigned = await assignment.assignNextAgent(ticketId, manager);
                    assignedAgentId = assigned.assigned_agent_id ?? null;
                  }
                } catch (assignErr) {
                  if (assignErr instanceof ConflictException) {
                    this.logger.warn(
                      `[WORKER FALLBACK] ticket=${ticketCode} chưa phân công được agent: ${assignErr.message}`,
                    );
                  } else {
                    throw assignErr;
                  }
                }
              }

              return current
                ? {
                    ticket_id: current.ticket_id,
                    ticket_code: current.ticket_code,
                    priority: current.priority,
                    is_urgent_bumped: current.is_urgent_bumped,
                    assigned_agent_id: assignedAgentId,
                    ai_auto_reply_paused: Boolean(current.ai_auto_reply_paused),
                  }
                : null;
            });

            // Cảnh báo tự động về Chủ nền tảng (Platform Owner) khi AI lỗi hoàn toàn sau mọi lần retry
            const errCode =
              typeof error?.code === 'string' && error.code
                ? error.code
                : 'AI_QUEUE_FAILED';
            void recordSystemIncident(this.dataSource, {
              tenantId,
              severity: 'critical',
              category: 'ai_model',
              errorCode: errCode,
              title: `AI xử lý thất bại hoàn toàn trên ticket ${ticketCode} (${errCode})`,
              details: `Tất cả model AI và ${job.opts.attempts ?? 1} lượt retry đều lỗi: ${error?.message || 'Unknown error'}. Hệ thống đã tự chuyển ticket cho nhân viên CSKH và gửi câu trấn an cho khách.`,
            });

            if (fallbackResult) {
              // Gửi câu trấn an dự phòng để khách không bị treo trắng ở khung chat
              if (!fallbackResult.ai_auto_reply_paused) {
                try {
                  const { OutboundDispatcherService } = await import(
                    '../tickets/outbound-dispatcher.service.js'
                  );
                  const dispatcher = this.moduleRef.get(OutboundDispatcherService, {
                    strict: false,
                  });
                  if (dispatcher) {
                    await dispatcher.sendReply(
                      fallbackResult.ticket_id,
                      null,
                      {
                        content: `Chào bạn, yêu cầu ${fallbackResult.ticket_code} của bạn đã được tiếp nhận và chuyển ngay đến nhân viên CSKH. Nhân viên sẽ kiểm tra và phản hồi bạn trong giây lát!`,
                        is_ai_draft: false,
                      },
                      tenantId,
                    );
                  }
                } catch {
                  // Không làm hỏng luồng fallback nếu outbound lỗi hoặc thiếu trong unit test
                }
              }

              try {
                const { TicketsGateway } = await import(
                  '../tickets/tickets.gateway.js'
                );
                const gateway = this.moduleRef.get(TicketsGateway, { strict: false });
                gateway?.emitTyping?.({
                  tenant_id: tenantId,
                  ticket_id: fallbackResult.ticket_id,
                  ticket_code: fallbackResult.ticket_code,
                  sender_type: 'ai',
                  sender_name: 'Trợ lý AI',
                  is_typing: false,
                });
                gateway?.emitTicketUpdated({
                  tenant_id: tenantId,
                  ticket_id: fallbackResult.ticket_id,
                  ticket_code: fallbackResult.ticket_code,
                  priority: fallbackResult.priority,
                  is_urgent_bumped: fallbackResult.is_urgent_bumped,
                  assigned_agent_id: fallbackResult.assigned_agent_id,
                });
              } catch {
                // Bỏ qua lỗi websocket nếu có
              }
            }
          }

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