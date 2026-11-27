import { ConfigService } from '@nestjs/config';
import { ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';
import { Ticket } from '../../database/entities/index.js';
import { AutoPilotService } from './auto-pilot.service.js';
import { TriageError } from './triage-result.js';

export interface DecisionResult {
  ticket_id: string;
  ticket_code: string;
  action: 'auto_resolved' | 'escalated_to_agent';
  category: string;
  confidence_score: number;
  draft_reply: string;
  reason: string;
}

@Injectable()
export class DecisionGateService {
  private readonly logger = new Logger(DecisionGateService.name);

  constructor(
    @InjectRepository(Ticket)
    private readonly ticketRepo: Repository<Ticket>,
    private readonly autoPilot: AutoPilotService,
    private readonly moduleRef: ModuleRef,
    private readonly config: ConfigService,
  ) {}

  /**
   * Điểm vào chính của AI Auto-Pilot.
   * Gọi sau khi ticket được tạo xong.
   */
  async process(ticketId: string, allowSend = true): Promise<DecisionResult> {
    if (!this.config.get<boolean>('ai.enabled') || this.config.get<string>('ai.provider') !== 'gemini') {
      throw new ServiceUnavailableException('Auto-Pilot requires enabled Gemini triage');
    }
    // 1. Lấy ticket + tin nhắn đầu tiên
    // Hỗ trợ cả UUID và ticket_code (TK-xxxx)
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ticketId);
    
    const ticket = await this.ticketRepo.findOne({
      where: isUuid 
        ? { ticket_id: ticketId }
        : { ticket_code: ticketId },
      relations: { messages: true, channel: true, customer: true },
    });

    if (!ticket) {
      throw new TriageError('TICKET_NOT_FOUND', false);
    }

    if (['closed', 'resolved'].includes(ticket.status)) {
      throw new ConflictException('Ticket is closed');
    }

    const latestMessage = ticket.messages
      ?.filter((m) => m.sender_type === 'customer')
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime() || b.message_id.localeCompare(a.message_id))[0];

    if (!latestMessage) {
      throw new TriageError('NO_CUSTOMER_MESSAGE', false);
    }

    // 2. Gọi AutoPilotService phân tích
    const result = await this.autoPilot.analyze(
      ticketId,
      ticket.subject,
      latestMessage.content,
    );
    const isMediumOrBelow = ['low', 'medium'].includes(ticket.priority);

    // 3. Decision Gate
    const shouldAutoResolve =
      allowSend && isMediumOrBelow && !ticket.auto_pilot_action &&
      result.draft_reply.trim().length > 0 &&
      result.can_auto_resolve === true &&
      result.confidence_score >= 0.85 &&
      result.sentiment !== 'frustrated' &&
      result.is_urgent !== true;

    if (shouldAutoResolve) {
      return await this.executeAutoPilot(ticket, result);
    } else {
      return await this.escalateToAgent(ticket, result);
    }
  }

  /**
   * AUTO-PILOT: Tự động trả lời & đóng ticket
   */
  private async executeAutoPilot(
    ticket: Ticket,
    result: Awaited<ReturnType<AutoPilotService['analyze']>>,
  ): Promise<DecisionResult> {
    // Lazy load để tránh circular dependency
    const { OutboundDispatcherService } = await import(
      '../tickets/outbound-dispatcher.service.js'
    );
    const dispatcher = this.moduleRef.get(OutboundDispatcherService, {
      strict: false,
    });

    // Gửi phản hồi tự động ra kênh thật
    // Reserve the send before contacting a channel so retries cannot deliver twice.
    const reserved = await this.ticketRepo.update({
      ticket_id: ticket.ticket_id, ai_input_message_id: ticket.ai_input_message_id ?? IsNull(), auto_pilot_action: IsNull(),
      status: Not(In(['closed', 'resolved'])), priority: In(['low', 'medium']),
    }, {
      auto_pilot_action: 'escalated_to_agent', ai_status: 'completed',
      ai_reason: '[COPILOT] Kiểm tra kết quả gửi trước khi trả lời lại.',
      ai_draft_reply: result.draft_reply,
    });
    if (!reserved.affected) throw new ConflictException('Ticket changed during triage');

    const delivery = await dispatcher.sendReply(ticket.ticket_id, null, {
      content: result.draft_reply, is_ai_draft: true,
    });
    if (!delivery.delivered) {
      return this.escalateToAgent({ ...ticket, auto_pilot_action: 'escalated_to_agent' }, {
        ...result, reason: 'Không gửi được phản hồi qua kênh của khách.',
      });
    }

    const closed = await this.ticketRepo.update({
      ticket_id: ticket.ticket_id, ai_input_message_id: ticket.ai_input_message_id ?? IsNull(), auto_pilot_action: 'escalated_to_agent',
      status: Not(In(['resolved', 'closed'])), priority: In(['low', 'medium']),
    }, {
      status: 'resolved',
      closed_at: new Date(),
      ai_status: 'completed',
      ai_reason: `[AUTO-PILOT] ${result.reason}`,
      ai_analyzed_at: new Date(),
      ai_next_attempt_at: null,
      ai_error: null,
      sentiment_label: result.sentiment,
      sentiment_score: result.confidence_score,
      is_auto_resolved: true,
      auto_pilot_action: 'auto_resolved',
    });

    if (!closed.affected) throw new ConflictException('Ticket changed after delivery');
    // Phát WebSocket cập nhật realtime cho Frontend
    try {
      const { TicketsGateway } = await import(
        '../tickets/tickets.gateway.js'
      );
      const gateway = this.moduleRef.get(TicketsGateway, { strict: false });
      gateway?.emitTicketUpdated({
        ticket_id: ticket.ticket_id,
        ticket_code: ticket.ticket_code,
        status: 'resolved',
      });
    } catch {
      // Bỏ qua lỗi websocket nếu có
    }

    this.logger.log(
      `[AUTO-PILOT ] ticket=${ticket.ticket_code}; ` +
      `confidence=${result.confidence_score}; ` +
      `category=${result.category}`
    );

    return {
      ticket_id: ticket.ticket_id,
      ticket_code: ticket.ticket_code,
      action: 'auto_resolved',
      category: result.category,
      confidence_score: result.confidence_score,
      draft_reply: result.draft_reply,
      reason: result.reason,
    };
  }

  /**
   * COPILOT: Lưu draft và giữ ticket cho agent xử lý
   */
  private async escalateToAgent(
    ticket: Ticket,
    result: Awaited<ReturnType<AutoPilotService['analyze']>>,
  ): Promise<DecisionResult> {
    const isUrgent = result.is_urgent;
    // Cập nhật sentiment + ai_status = 'completed'
    const saved = await this.ticketRepo.update({
      ticket_id: ticket.ticket_id, ai_input_message_id: ticket.ai_input_message_id ?? IsNull(), status: Not(In(['closed', 'resolved'])),
      auto_pilot_action: ticket.auto_pilot_action ?? IsNull(),
    }, {
      ai_status: 'completed',
      ai_analyzed_at: new Date(),
      ai_next_attempt_at: null,
      ai_error: null,
      sentiment_label: result.sentiment,
      sentiment_score: result.confidence_score,
      urgency_score: result.is_urgent ? 0.9 : 0.2,
      ai_reason: `[COPILOT] ${result.reason}`,
      ...(isUrgent ? { priority: 'urgent', is_urgent_bumped: true } : {}),
      ai_draft_reply: result.draft_reply,
      auto_pilot_action: 'escalated_to_agent',
    });

    if (!saved.affected) throw new ConflictException('Ticket changed during triage');

    try {
      const { TicketsGateway } = await import(
        '../tickets/tickets.gateway.js'
      );
      const gateway = this.moduleRef.get(TicketsGateway, { strict: false });
      gateway?.emitTicketUpdated({
        ticket_id: ticket.ticket_id,
        ticket_code: ticket.ticket_code,
        priority: isUrgent ? 'urgent' : ticket.priority,
        is_urgent_bumped: isUrgent,
      });
    } catch {
      // Bỏ qua lỗi websocket
    }

    this.logger.log(
      `[COPILOT ] ticket=${ticket.ticket_code}; ` +
      `sentiment=${result.sentiment}; ` +
      `is_urgent=${result.is_urgent}`
    );

    return {
      ticket_id: ticket.ticket_id,
      ticket_code: ticket.ticket_code,
      action: 'escalated_to_agent',
      category: result.category,
      confidence_score: result.confidence_score,
      draft_reply: result.draft_reply,
      reason: result.reason,
    };
  }
}
