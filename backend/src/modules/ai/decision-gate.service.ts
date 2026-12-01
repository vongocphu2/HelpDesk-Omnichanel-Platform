import { ConfigService } from '@nestjs/config';
import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DataSource, In, IsNull, Not } from 'typeorm';
import { Ticket, TicketMessage, User } from '../../database/entities/index.js';
import { withTenant } from '../../database/with-tenant.js';
import { KnowledgeBaseService, type KbSearchResult } from '../knowledge-base/knowledge-base.service.js';
import { isVerifiedOrderSnapshot, resolveVerifiedShopOrder } from '../tickets/shop-order-lookup.js';
import { AutoPilotService } from './auto-pilot.service.js';
import { TriageError } from './triage-result.js';

export interface DecisionResult {
  ticket_id: string;
  ticket_code: string;
  action: 'escalated_to_agent';
  category: string;
  confidence_score: number;
  draft_reply: string;
  reason: string;
  is_urgent: boolean;
  sentiment: string;
  assigned_agent_id: string | null;
}

interface TriageReadSnapshot {
  ticket_id: string;
  ticket_code: string;
  tenant_id: string;
  subject: string;
  priority: string;
  status: string;
  assigned_agent_id: string | null;
  auto_pilot_action: string | null;
  ai_input_message_id: string | null;
  order_metadata: Record<string, unknown> | null;
  should_persist_order_metadata: boolean;
  latest_message_content: string;
  kb_articles: KbSearchResult[];
}

@Injectable()
export class DecisionGateService {
  private readonly logger = new Logger(DecisionGateService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly autoPilot: AutoPilotService,
    private readonly kbService: KnowledgeBaseService,
    private readonly moduleRef: ModuleRef,
    private readonly config: ConfigService,
  ) {}

  /**
   * Điểm vào chính của AI Copilot.
   * Luôn lưu nháp để nhân viên CSKH duyệt — KHÔNG BAO GIỜ tự gửi tin ra kênh khách.
   *
   * Thứ tự chuẩn (Task 6.5):
   * 1. Đọc ticket, tin khách mới nhất, order_metadata và KB trong transaction đúng Shop.
   * 2. Đóng transaction đọc rồi mới gọi Gemini để không giữ DB connection khi đợi mạng.
   * 3. Mở transaction mới đúng Shop để lưu nháp/priority có kiểm tra điều kiện chống ghi đè,
   *    sau đó phân công tự động nếu ticket chưa có agent.
   * 4. Phát sự kiện Socket.IO theo tenant sau khi transaction đã commit.
   */
  async process(
    tenantId: string,
    ticketId: string,
    expectedInputId?: string | null,
  ): Promise<DecisionResult> {
    if (!this.config.get<boolean>('ai.enabled') || this.config.get<string>('ai.provider') !== 'gemini') {
      throw new ServiceUnavailableException('AI Copilot requires enabled Gemini triage');
    }
    if (!tenantId?.trim()) {
      throw new TriageError('TENANT_CONTEXT_REQUIRED', false);
    }

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ticketId);

    // 1. Transaction đọc: lấy dữ liệu ticket + KB trong đúng tenant context
    const snapshot = await withTenant(this.dataSource, tenantId, async (manager): Promise<TriageReadSnapshot> => {
      const ticketRepo = manager.getRepository(Ticket);
      const messageRepo = manager.getRepository(TicketMessage);

      const ticket = await ticketRepo.findOne({
        where: isUuid
          ? { ticket_id: ticketId, tenant_id: tenantId }
          : { ticket_code: ticketId, tenant_id: tenantId },
        relations: { channel: true },
      });

      if (!ticket) {
        throw new NotFoundException('Không tìm thấy ticket trong Shop hiện tại');
      }

      if (['closed', 'resolved'].includes(ticket.status)) {
        throw new ConflictException('Ticket is closed');
      }

      const currentInputId = ticket.ai_input_message_id ?? null;
      if (expectedInputId !== undefined && currentInputId !== expectedInputId) {
        throw new ConflictException('Ticket changed during triage');
      }

      const latestMessage = await messageRepo.findOne({
        where: { ticket_id: ticket.ticket_id, tenant_id: tenantId, sender_type: 'customer' },
        order: { created_at: 'DESC', message_id: 'DESC' },
      });

      if (!latestMessage) {
        throw new TriageError('NO_CUSTOMER_MESSAGE', false);
      }

      const kbArticles = await this.kbService.findRelevant(
        ticket.subject,
        latestMessage.content,
        manager,
      );

      const linkedOrder = isVerifiedOrderSnapshot(ticket.order_metadata) ? ticket.order_metadata : null;
      let matchedOrder = null;
      if (!linkedOrder && ticket.channel?.channel_type === 'telegram' && ticket.customer_id) {
        const customer = await manager.getRepository(User).findOne({
          where: { user_id: ticket.customer_id, tenant_id: tenantId, status: 'active' },
          select: { telegram_user_id: true, external_customer_id: true },
        });
        if (customer?.telegram_user_id) {
          matchedOrder = await resolveVerifiedShopOrder(
            manager, tenantId, customer.external_customer_id, `${ticket.subject} ${latestMessage.content}`,
          );
        }
      }

      return {
        ticket_id: ticket.ticket_id,
        ticket_code: ticket.ticket_code,
        tenant_id: ticket.tenant_id ?? tenantId,
        subject: ticket.subject,
        priority: ticket.priority,
        status: ticket.status,
        assigned_agent_id: ticket.assigned_agent_id ?? null,
        auto_pilot_action: ticket.auto_pilot_action ?? null,
        ai_input_message_id: currentInputId,
        order_metadata: linkedOrder ?? matchedOrder,
        should_persist_order_metadata: Boolean(matchedOrder),
        latest_message_content: latestMessage.content,
        kb_articles: kbArticles,
      };
    });

    // 2. Gọi Gemini ngoài transaction để không giữ DB connection khi đợi mạng
    const result = await this.autoPilot.analyze(
      snapshot.ticket_id,
      snapshot.subject,
      snapshot.latest_message_content,
      {
        kbArticles: snapshot.kb_articles,
        orderMetadata: snapshot.order_metadata,
      },
    );

    // 3. Luôn lưu nháp cho CSKH duyệt (không bao giờ tự gửi ra kênh khách)
    return this.escalateToAgent(tenantId, snapshot, result);
  }

  /**
   * COPILOT: Lưu nháp, cập nhật priority/sentiment và phân công tự động (nếu chưa có agent)
   */
  private async escalateToAgent(
    tenantId: string,
    snapshot: TriageReadSnapshot,
    result: Awaited<ReturnType<AutoPilotService['analyze']>>,
  ): Promise<DecisionResult> {
    const isUrgent = result.is_urgent === true;
    const urgencyScore = isUrgent ? 0.9 : 0.2;
    const finalPriority = isUrgent ? 'urgent' : snapshot.priority;

    // Transaction ghi đúng Shop
    const assignedAgentId = await withTenant(this.dataSource, tenantId, async (manager) => {
      const ticketRepo = manager.getRepository(Ticket);

      const saved = await ticketRepo.update(
        {
          ticket_id: snapshot.ticket_id,
          tenant_id: tenantId,
          ai_input_message_id: snapshot.ai_input_message_id ?? IsNull(),
          status: Not(In(['closed', 'resolved'])),
          auto_pilot_action: snapshot.auto_pilot_action ?? IsNull(),
        },
        {
          ai_status: 'completed',
          ai_analyzed_at: new Date(),
          ai_next_attempt_at: null,
          ai_error: null,
          ai_model: this.config.get<string>('ai.model') ?? null,
          sentiment_label: result.sentiment,
          sentiment_score: result.confidence_score,
          urgency_score: urgencyScore,
          ai_reason: `[COPILOT] ${result.reason}`,
          ...(isUrgent ? { priority: 'urgent', is_urgent_bumped: true } : {}),
          ...(snapshot.should_persist_order_metadata && snapshot.order_metadata
            ? { order_metadata: snapshot.order_metadata as never }
            : {}),
          ai_draft_reply: result.draft_reply,
          is_auto_resolved: false,
          auto_pilot_action: 'escalated_to_agent',
        },
      );

      if (!saved.affected) {
        throw new ConflictException('Ticket changed during triage');
      }

      // Phân công tự động sau triage nếu ticket chưa có agent
      if (snapshot.assigned_agent_id) {
        return snapshot.assigned_agent_id;
      }

      try {
        const { RoundRobinAssignmentService } = await import(
          '../tickets/round-robin-assignment.service.js'
        );
        const assignment = this.moduleRef.get(RoundRobinAssignmentService, {
          strict: false,
        });
        if (assignment) {
          const assigned = await assignment.assignNextAgent(
            snapshot.ticket_id,
            manager,
          );
          return assigned.assigned_agent_id ?? null;
        }
      } catch (error) {
        if (error instanceof ConflictException) {
          const latest = await ticketRepo.findOne({
            where: { ticket_id: snapshot.ticket_id, tenant_id: tenantId },
            select: { ticket_id: true, assigned_agent_id: true },
          });
          if (latest?.assigned_agent_id) {
            return latest.assigned_agent_id;
          }
          this.logger.warn(
            `[COPILOT] ticket=${snapshot.ticket_code} chưa phân công được agent: ${error.message}`,
          );
          return null;
        }
        throw error;
      }

      return null;
    });

    // 4. Phát sự kiện WebSocket theo tenant sau khi đã commit
    try {
      const { TicketsGateway } = await import(
        '../tickets/tickets.gateway.js'
      );
      const gateway = this.moduleRef.get(TicketsGateway, { strict: false });
      gateway?.emitTriageCompleted({
        tenant_id: tenantId,
        ticket_id: snapshot.ticket_id,
        ticket_code: snapshot.ticket_code,
        sentiment_label: result.sentiment,
        urgency_score: urgencyScore,
        is_urgent_bumped: isUrgent,
      });
      gateway?.emitTicketUpdated({
        tenant_id: tenantId,
        ticket_id: snapshot.ticket_id,
        ticket_code: snapshot.ticket_code,
        priority: finalPriority,
        is_urgent_bumped: isUrgent,
        assigned_agent_id: assignedAgentId,
      });
    } catch {
      // Bỏ qua lỗi websocket nếu có
    }

    this.logger.log(
      `[COPILOT] tenant=${tenantId}; ticket=${snapshot.ticket_code}; ` +
        `sentiment=${result.sentiment}; is_urgent=${isUrgent}; assigned_agent=${assignedAgentId ?? 'unassigned'}`,
    );

    return {
      ticket_id: snapshot.ticket_id,
      ticket_code: snapshot.ticket_code,
      action: 'escalated_to_agent',
      category: result.category,
      confidence_score: result.confidence_score,
      draft_reply: result.draft_reply,
      reason: result.reason,
      is_urgent: isUrgent,
      sentiment: result.sentiment,
      assigned_agent_id: assignedAgentId,
    };
  }
}
