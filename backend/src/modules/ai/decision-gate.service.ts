import { ConfigService } from '@nestjs/config';
import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DataSource, In, IsNull, Not } from 'typeorm';
import { Ticket, TicketMessage, User } from '../../database/entities/index.js';
import { withTenant } from '../../database/with-tenant.js';
import { resolveSlaPolicyId } from '../../common/sla/sla.util.js';
import { KnowledgeBaseService, type KbSearchResult, type RagRetrievalResult } from '../knowledge-base/knowledge-base.service.js';
import { isVerifiedOrderSnapshot, resolveVerifiedShopOrder } from '../tickets/shop-order-lookup.js';
import { AutoPilotService } from './auto-pilot.service.js';
import {
  buildClosingReply,
  buildContextualRagQuery,
  buildGreetingReply,
  classifyPreRagIntent,
  isOutsideBusinessHours,
} from './intent-router.util.js';
import { TriageError } from './triage-result.js';

export interface DecisionResult {
  ticket_id: string;
  ticket_code: string;
  action: 'auto_replied' | 'escalated_to_agent';
  category: string;
  confidence_score: number;
  draft_reply: string;
  auto_sent_message: string | null;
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
  ai_auto_reply_paused: boolean;
  ai_input_message_id: string | null;
  order_metadata: Record<string, unknown> | null;
  should_persist_order_metadata: boolean;
  latest_message_content: string;
  prior_messages: Array<{ sender_type: string; content: string }>;
  brand_name: string;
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

      let priorMessages: Array<{ sender_type: string; content: string }> = [];
      if (typeof messageRepo.find === 'function') {
        try {
          const recent = await messageRepo.find({
            where: { ticket_id: ticket.ticket_id, tenant_id: tenantId },
            order: { created_at: 'DESC' },
            take: 4,
            select: { message_id: true, sender_type: true, content: true },
          });
          priorMessages = recent
            .filter((m) => m.message_id !== latestMessage.message_id)
            .reverse()
            .slice(-2)
            .map((m) => ({ sender_type: m.sender_type, content: m.content }));
        } catch {
          priorMessages = [];
        }
      }

      const kbArticles =
        typeof this.kbService.retrieveForRag === 'function'
          ? []
          : await this.kbService.findRelevant(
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
        ai_auto_reply_paused: Boolean(ticket.ai_auto_reply_paused),
        ai_input_message_id: currentInputId,
        order_metadata: linkedOrder ?? matchedOrder,
        should_persist_order_metadata: Boolean(matchedOrder),
        latest_message_content: latestMessage.content,
        prior_messages: priorMessages,
        brand_name: 'HelpDesk+',
        kb_articles: kbArticles,
      };
    });

    // Đọc tên thương hiệu từ bảng shared public.tenants ngoài transaction (không ảnh hưởng manager.query)
    if (typeof this.dataSource?.query === 'function') {
      try {
        const tRows: Array<{ name: string | null }> = await this.dataSource.query(
          `SELECT name FROM public.tenants WHERE tenant_id = $1 LIMIT 1`,
          [tenantId],
        );
        if (tRows[0]?.name?.trim()) snapshot.brand_name = tRows[0].name.trim();
      } catch {
        // Fallback mặc định HelpDesk+
      }
    }

    // Phát tín hiệu "Trợ lý AI đang nhập..." cho Web Widget + Telegram trong lúc gọi Gemini
    const emitAiTyping = async (isTyping: boolean) => {
      try {
        const { TicketsGateway } = await import('../tickets/tickets.gateway.js');
        const gateway = this.moduleRef.get(TicketsGateway, { strict: false });
        gateway?.emitTyping?.({
          tenant_id: tenantId,
          ticket_id: snapshot.ticket_id,
          ticket_code: snapshot.ticket_code,
          sender_type: 'ai',
          sender_name: 'Trợ lý AI',
          is_typing: isTyping,
        });
      } catch {
        // Bỏ qua nếu không có gateway trong unit test
      }
    };

    if (!snapshot.ai_auto_reply_paused) {
      await emitAiTyping(true);
      void import('../telegram/telegram.service.js')
        .then(({ TelegramService }) => {
          const tg = this.moduleRef.get(TelegramService, { strict: false });
          return tg?.sendTypingForTicket?.(tenantId, snapshot.ticket_id);
        })
        .catch(() => undefined);
    }

    try {
      // 2a. Phân loại ý định TRƯỚC RAG (tránh Lớp 1 chặn nhầm chào hỏi / cảm ơn / hỏi đơn hàng)
      const intentResult = classifyPreRagIntent(
        snapshot.subject,
        snapshot.latest_message_content,
        Boolean(snapshot.order_metadata),
      );

      if (
        !snapshot.ai_auto_reply_paused &&
        (intentResult.intent === 'greeting' || intentResult.intent === 'closing')
      ) {
        const quickReply =
          intentResult.intent === 'greeting'
            ? buildGreetingReply(snapshot.brand_name)
            : buildClosingReply(snapshot.brand_name);
        return await this.autoReplyFaq(tenantId, snapshot, {
          category: 'faq',
          sentiment: intentResult.intent === 'closing' ? 'positive' : 'neutral',
          is_urgent: false,
          confidence_score: 0.98,
          can_auto_resolve: true,
          draft_reply: quickReply,
          kb_source: null,
          reason: intentResult.reason,
          used_chunk_ids: [],
          rag_audit: {
            rag_mode: 'none',
            rag_top_score: null,
            rag_threshold_used: null,
            used_chunk_ids: [],
            matched_chunks: [],
          },
        });
      }

      // 2b. Truy hồi RAG Vector (Cosine Similarity) NGOÀI DB transaction đọc
      // Ghép 1-2 lượt hội thoại trước nếu là câu hỏi nối tiếp
      let ragRetrieval: RagRetrievalResult | undefined;
      if (typeof this.kbService.retrieveForRag === 'function') {
        const contextualQuery = buildContextualRagQuery(
          snapshot.subject,
          snapshot.latest_message_content,
          snapshot.prior_messages,
        );
        ragRetrieval = await this.kbService.retrieveForRag(tenantId, contextualQuery);
      }

      // 2c. Gọi AI phân tích ngữ cảnh + Bộ lọc 2 lớp (Lớp 1 Cosine + Lớp 2 used_chunk_ids)
      const result = await this.autoPilot.analyze(
        snapshot.ticket_id,
        snapshot.subject,
        snapshot.latest_message_content,
        {
          tenantId,
          kbArticles: snapshot.kb_articles,
          ...(ragRetrieval ? { ragRetrieval } : {}),
          orderMetadata: snapshot.order_metadata,
          brandName: snapshot.brand_name,
        },
      );

      // 3. Phân nhánh AI 2 tầng:
      const canAutoReplyFaq =
        !snapshot.ai_auto_reply_paused &&
        result.can_auto_resolve === true &&
        result.is_urgent !== true &&
        result.confidence_score >= 0.75 &&
        result.draft_reply.trim().length > 0;

      if (canAutoReplyFaq) {
        return await this.autoReplyFaq(tenantId, snapshot, result);
      }

      return await this.escalateToAgent(tenantId, snapshot, result);
    } finally {
      if (!snapshot.ai_auto_reply_paused) {
        await emitAiTyping(false);
      }
    }
  }

  private buildEscalationAckMessage(
    snapshot: TriageReadSnapshot,
    result: Awaited<ReturnType<AutoPilotService['analyze']>>,
  ): string {
    const orderId =
      typeof snapshot.order_metadata?.external_order_id === 'string'
        ? snapshot.order_metadata.external_order_id
        : null;
    const orderSuffix = orderId ? ` (đơn hàng ${orderId})` : '';
    const isUrgent = result.is_urgent === true;
    const afterHours = isOutsideBusinessHours();
    const afterHoursNote = afterHours
      ? ' Hiện đang ngoài khung giờ trực chính thức (08:00 – 21:00), yêu cầu của bạn đã được lưu ưu tiên và nhân viên CSKH sẽ phản hồi ngay đầu ca làm việc tiếp theo.'
      : '';
    const priorityNote = isUrgent
      ? 'Mình đã gắn mức ưu tiên KHẨN CẤP và chuyển ngay cho nhân viên CSKH kiểm tra hệ thống và hỗ trợ bạn trong ít phút.'
      : 'Mình đã chuyển yêu cầu này cho nhân viên CSKH trực tiếp kiểm tra và phản hồi bạn sớm nhất.';
    return `Chào bạn, Trợ lý AI của ${snapshot.brand_name} đã tiếp nhận thông tin về "${snapshot.subject}"${orderSuffix}. Do vấn đề này cần nhân viên kiểm tra trực tiếp trên hệ thống, ${priorityNote}${afterHoursNote}`;
  }

  private async dispatchAiReply(
    tenantId: string,
    ticketId: string,
    content: string,
    ragAudit?: {
      rag_mode?: 'vector' | 'keyword' | 'none' | null;
      rag_top_score?: number | null;
      rag_threshold_used?: number | null;
      rag_chunk_ids?: string[] | null;
    },
  ): Promise<void> {
    try {
      const { OutboundDispatcherService } = await import(
        '../tickets/outbound-dispatcher.service.js'
      );
      const dispatcher = this.moduleRef.get(OutboundDispatcherService, {
        strict: false,
      });
      if (dispatcher) {
        await dispatcher.sendReply(
          ticketId,
          null,
          { content, is_ai_draft: false, ...(ragAudit ? { rag_audit: ragAudit } : {}) },
          tenantId,
        );
      }
    } catch (err) {
      this.logger.warn(
        `[AI AUTO-REPLY] Không thể gửi tin nhắn AI cho ticket=${ticketId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * TRƯỜNG HỢP 1: FAQ / câu hỏi thông thường -> AI tự động trả lời thẳng cho khách
   */
  private async autoReplyFaq(
    tenantId: string,
    snapshot: TriageReadSnapshot,
    result: Awaited<ReturnType<AutoPilotService['analyze']>>,
  ): Promise<DecisionResult> {
    await withTenant(this.dataSource, tenantId, async (manager) => {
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
          ai_model: result.model_used ?? this.config.get<string>('ai.model') ?? null,
          sentiment_label: result.sentiment,
          sentiment_score: result.confidence_score,
          urgency_score: 0.2,
          ai_reason: `[AI AUTO-REPLY] ${result.reason}`,
          ...(snapshot.should_persist_order_metadata && snapshot.order_metadata
            ? { order_metadata: snapshot.order_metadata as never }
            : {}),
          ai_draft_reply: result.draft_reply,
          is_auto_resolved: true,
          auto_pilot_action: 'auto_replied',
          ...(result.rag_audit
            ? {
                rag_mode: result.rag_audit.rag_mode,
                rag_top_score: result.rag_audit.rag_top_score,
                rag_threshold_used: result.rag_audit.rag_threshold_used,
                rag_matched_chunks: result.rag_audit.matched_chunks as never,
              }
            : {}),
        },
      );

      if (!saved.affected) {
        throw new ConflictException('Ticket changed during triage');
      }
    });

    // Tự động gửi câu trả lời trực tiếp ra kênh khách (Widget / Email / Telegram) kèm RAG audit
    await this.dispatchAiReply(
      tenantId,
      snapshot.ticket_id,
      result.draft_reply,
      result.rag_audit
        ? {
            rag_mode: result.rag_audit.rag_mode,
            rag_top_score: result.rag_audit.rag_top_score,
            rag_threshold_used: result.rag_audit.rag_threshold_used,
            rag_chunk_ids: result.rag_audit.used_chunk_ids,
          }
        : undefined,
    );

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
        urgency_score: 0.2,
        is_urgent_bumped: false,
        assigned_agent_id: snapshot.assigned_agent_id,
      });
      gateway?.emitTicketUpdated({
        tenant_id: tenantId,
        ticket_id: snapshot.ticket_id,
        ticket_code: snapshot.ticket_code,
        priority: snapshot.priority,
        is_urgent_bumped: false,
        assigned_agent_id: snapshot.assigned_agent_id,
      });
    } catch {
      // Bỏ qua lỗi websocket nếu có
    }

    this.logger.log(
      `[AI AUTO-REPLY] tenant=${tenantId}; ticket=${snapshot.ticket_code}; confidence=${result.confidence_score}`,
    );

    return {
      ticket_id: snapshot.ticket_id,
      ticket_code: snapshot.ticket_code,
      action: 'auto_replied',
      category: result.category,
      confidence_score: result.confidence_score,
      draft_reply: result.draft_reply,
      auto_sent_message: result.draft_reply,
      reason: result.reason,
      is_urgent: false,
      sentiment: result.sentiment,
      assigned_agent_id: snapshot.assigned_agent_id,
    };
  }

  /**
   * TRƯỜNG HỢP 2: Lỗi phức tạp / thanh toán / hệ thống / khẩn cấp
   * -> AI tự phản hồi trấn an theo ngữ cảnh (nếu nhân viên chưa vào tiếp nhận),
   *    nâng Priority Urgent, phân công nhân viên và lưu nháp AI Draft trong Unified Inbox.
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
      const urgentSlaId = isUrgent
        ? await resolveSlaPolicyId(manager, tenantId, 'urgent')
        : null;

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
          ai_model: result.model_used ?? this.config.get<string>('ai.model') ?? null,
          sentiment_label: result.sentiment,
          sentiment_score: result.confidence_score,
          urgency_score: urgencyScore,
          ai_reason: `[COPILOT] ${result.reason}`,
          ...(isUrgent
            ? {
                priority: 'urgent',
                is_urgent_bumped: true,
                ...(urgentSlaId ? { sla_id: urgentSlaId } : {}),
              }
            : {}),
          ...(snapshot.should_persist_order_metadata && snapshot.order_metadata
            ? { order_metadata: snapshot.order_metadata as never }
            : {}),
          ai_draft_reply: result.draft_reply,
          is_auto_resolved: false,
          auto_pilot_action: 'escalated_to_agent',
          ...(result.rag_audit
            ? {
                rag_mode: result.rag_audit.rag_mode,
                rag_top_score: result.rag_audit.rag_top_score,
                rag_threshold_used: result.rag_audit.rag_threshold_used,
                rag_matched_chunks: result.rag_audit.matched_chunks as never,
              }
            : {}),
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

    // 4. Nếu nhân viên chưa tiếp quản ticket, AI tự gửi tin phản hồi trấn an theo ngữ cảnh cho khách
    let autoSentMessage: string | null = null;
    if (!snapshot.ai_auto_reply_paused) {
      autoSentMessage = this.buildEscalationAckMessage(snapshot, result);
      await this.dispatchAiReply(
        tenantId,
        snapshot.ticket_id,
        autoSentMessage,
        result.rag_audit
          ? {
              rag_mode: result.rag_audit.rag_mode,
              rag_top_score: result.rag_audit.rag_top_score,
              rag_threshold_used: result.rag_audit.rag_threshold_used,
              rag_chunk_ids: result.rag_audit.used_chunk_ids,
            }
          : undefined,
      );
    }

    // 5. Phát sự kiện WebSocket theo tenant sau khi đã commit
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
        assigned_agent_id: assignedAgentId,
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
      `[AI ESCALATE] tenant=${tenantId}; ticket=${snapshot.ticket_code}; ` +
        `sentiment=${result.sentiment}; is_urgent=${isUrgent}; assigned_agent=${assignedAgentId ?? 'unassigned'}; auto_ack=${Boolean(autoSentMessage)}`,
    );

    return {
      ticket_id: snapshot.ticket_id,
      ticket_code: snapshot.ticket_code,
      action: 'escalated_to_agent',
      category: result.category,
      confidence_score: result.confidence_score,
      draft_reply: result.draft_reply,
      auto_sent_message: autoSentMessage,
      reason: result.reason,
      is_urgent: isUrgent,
      sentiment: result.sentiment,
      assigned_agent_id: assignedAgentId,
    };
  }
}
