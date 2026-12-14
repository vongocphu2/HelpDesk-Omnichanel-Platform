import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { DecisionGateService } from './decision-gate.service.js';
import configuration from '../../config/configuration.js';
import { Ticket, TicketMessage, User } from '../../database/entities/index.js';

vi.mock('../tickets/outbound-dispatcher.service.js', () => ({ OutboundDispatcherService: class {} }));
vi.mock('../tickets/tickets.gateway.js', () => ({ TicketsGateway: class {} }));
vi.mock('../tickets/round-robin-assignment.service.js', () => ({ RoundRobinAssignmentService: class {} }));

function setup(overrides: {
  priority?: string;
  verifiedTelegram?: boolean;
  assigned_agent_id?: string | null;
  ai_input_message_id?: string | null;
  order_metadata?: Record<string, unknown> | null;
  pilotResult?: Record<string, unknown>;
} = {}) {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const ticket = {
    ticket_id: '22222222-2222-4222-8222-222222222222',
    ticket_code: 'TK-1000',
    tenant_id: tenantId,
    customer_id: 'customer-user-id',
    channel: { channel_type: overrides.verifiedTelegram ? 'telegram' : 'web' },
    subject: 'Đổi size đơn DH-901',
    priority: overrides.priority ?? 'medium',
    status: 'open',
    assigned_agent_id: overrides.assigned_agent_id ?? null,
    auto_pilot_action: null,
    ai_input_message_id: overrides.ai_input_message_id ?? 'msg-1',
    order_metadata: overrides.order_metadata === undefined ? {
      external_order_id: 'DH-901',
      product_name: 'Áo Blazer đen XL',
    } : overrides.order_metadata,
  };

  const latestMessage = {
    message_id: overrides.ai_input_message_id ?? 'msg-1',
    sender_type: 'customer',
    content: 'Đơn DH-901 giao nhầm size, tôi cần đổi gấp',
    created_at: new Date(),
  };

  const events: string[] = [];
  const ticketRepo = {
    findOne: vi.fn().mockResolvedValue(ticket),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
  };
  const messageRepo = {
    findOne: vi.fn().mockResolvedValue(latestMessage),
  };

  const manager = {
    query: vi.fn().mockResolvedValue([]),
    getRepository: vi.fn((entity: unknown) => {
      if (entity === Ticket) return ticketRepo;
      if (entity === TicketMessage) return messageRepo;
      if (entity === User) return { findOne: vi.fn().mockResolvedValue({
        telegram_user_id: 'telegram-1', external_customer_id: 'CUST-001',
      }) };
      throw new Error('Unexpected entity');
    }),
  };

  const dataSource = {
    transaction: vi.fn(async (work: (m: typeof manager) => Promise<unknown>) => {
      events.push('tx:start');
      const res = await work(manager);
      events.push('tx:commit');
      return res;
    }),
  };

  const kbService = {
    findRelevant: vi.fn().mockResolvedValue([
      { kb_id: 'kb-1', title: 'Chính sách đổi size', category: 'faq', content: 'Hỗ trợ đổi trong 7 ngày', keywords: ['đổi size'] },
    ]),
  };

  const pilot = {
    analyze: vi.fn().mockImplementation(async () => {
      events.push('gemini:analyze');
      return {
        category: 'faq',
        is_urgent: false,
        sentiment: 'neutral',
        confidence_score: 0.95,
        draft_reply: 'Bản nháp chuẩn mực cho khách',
        reason: 'FAQ',
        can_auto_resolve: true,
        kb_source: 'Chính sách đổi size',
        ...overrides.pilotResult,
      };
    }),
  };

  const sendReply = vi.fn().mockResolvedValue({ delivered: true });
  const emitTicketUpdated = vi.fn(() => events.push('ws:ticket:updated'));
  const emitTriageCompleted = vi.fn(() => events.push('ws:triage:completed'));
  const assignNextAgent = vi.fn().mockImplementation(async () => {
    events.push('rr:assign');
    return { ...ticket, assigned_agent_id: 'agent-1' };
  });

  const moduleRef = {
    get: vi.fn((token: { name?: string }) => {
      if (token?.name === 'TicketsGateway') {
        return { emitTicketUpdated, emitTriageCompleted };
      }
      if (token?.name === 'RoundRobinAssignmentService') {
        return { assignNextAgent };
      }
      return { sendReply };
    }),
  };

  const config = {
    get: (key: string) => {
      if (key === 'ai.enabled') return true;
      if (key === 'ai.provider') return 'gemini';
      if (key === 'ai.model') return 'gemini-2.5-flash';
      return undefined;
    },
  };

  const gate = new DecisionGateService(
    dataSource as never,
    pilot as never,
    kbService as never,
    moduleRef as never,
    config as never,
  );

  return {
    tenantId,
    ticket,
    ticketRepo,
    messageRepo,
    manager,
    dataSource,
    kbService,
    pilot,
    sendReply,
    emitTicketUpdated,
    emitTriageCompleted,
    assignNextAgent,
    events,
    gate,
  };
}

describe('AI Copilot DecisionGateService (Task 6.5)', () => {
  it('respects an explicitly disabled AI configuration', () => {
    vi.stubEnv('AI_TRIAGE_ENABLED', 'false');
    try {
      expect(configuration().ai.enabled).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('auto-replies directly to customer for high-confidence FAQ when not paused and not urgent', async () => {
    const { gate, tenantId, ticket, ticketRepo, sendReply, assignNextAgent, emitTriageCompleted, emitTicketUpdated } =
      setup({
        priority: 'medium',
        pilotResult: {
          can_auto_resolve: true,
          confidence_score: 0.98,
          is_urgent: false,
          sentiment: 'positive',
          draft_reply: 'Chào anh/chị, chính sách bảo hành là 12 tháng ạ.',
        },
      });

    const result = await gate.process(tenantId, ticket.ticket_id, 'msg-1');

    expect(result.action).toBe('auto_replied');
    expect(result.draft_reply).toBe('Chào anh/chị, chính sách bảo hành là 12 tháng ạ.');
    expect(result.auto_sent_message).toBe('Chào anh/chị, chính sách bảo hành là 12 tháng ạ.');

    // Trường hợp 1: AI tự động gửi trả lời thẳng cho khách
    expect(sendReply).toHaveBeenCalledWith(
      ticket.ticket_id,
      null,
      { content: 'Chào anh/chị, chính sách bảo hành là 12 tháng ạ.', is_ai_draft: false },
      tenantId,
    );

    const [, changes] = ticketRepo.update.mock.calls[0];
    expect(changes.ai_draft_reply).toBe('Chào anh/chị, chính sách bảo hành là 12 tháng ạ.');
    expect(changes.auto_pilot_action).toBe('auto_replied');
    expect(changes.is_auto_resolved).toBe(true);

    expect(assignNextAgent).not.toHaveBeenCalled();
    expect(emitTriageCompleted).toHaveBeenCalledWith(
      expect.objectContaining({ tenant_id: tenantId, ticket_id: ticket.ticket_id }),
    );
    expect(emitTicketUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        tenant_id: tenantId,
        ticket_id: ticket.ticket_id,
      }),
    );
  });

  it('closes the read transaction BEFORE calling Gemini and emits Socket.IO AFTER write commit', async () => {
    const { gate, tenantId, ticket, manager, kbService, pilot, events } = setup({
      pilotResult: {
        can_auto_resolve: false,
        is_urgent: true,
        sentiment: 'frustrated',
      },
    });

    await gate.process(tenantId, ticket.ticket_id, 'msg-1');

    expect(manager.query).toHaveBeenCalledWith(
      "SELECT set_config('app.current_tenant_id', $1, true)",
      [tenantId],
    );
    expect(kbService.findRelevant).toHaveBeenCalledWith(
      ticket.subject,
      'Đơn DH-901 giao nhầm size, tôi cần đổi gấp',
      manager,
    );
    expect(pilot.analyze).toHaveBeenCalledWith(
      ticket.ticket_id,
      ticket.subject,
      'Đơn DH-901 giao nhầm size, tôi cần đổi gấp',
      expect.objectContaining({
        orderMetadata: ticket.order_metadata,
        kbArticles: expect.any(Array),
      }),
    );

    // Trình tự bắt buộc: đọc tx -> commit đọc -> gọi Gemini -> ghi tx -> phân công -> commit ghi -> phát WS
    expect(events).toEqual([
      'tx:start',
      'tx:commit',
      'gemini:analyze',
      'tx:start',
      'rr:assign',
      'tx:commit',
      'ws:triage:completed',
      'ws:ticket:updated',
    ]);
  });

  it('marks ticket URGENT and bumps queue when AI detects urgency', async () => {
    const { gate, tenantId, ticket, ticketRepo } = setup({
      pilotResult: {
        is_urgent: true,
        sentiment: 'frustrated',
        can_auto_resolve: false,
        draft_reply: 'Em đã ghi nhận yêu cầu đổi size cho đơn DH-901.',
      },
    });

    const result = await gate.process(tenantId, ticket.ticket_id, 'msg-1');

    expect(result.is_urgent).toBe(true);
    const [, changes] = ticketRepo.update.mock.calls[0];
    expect(changes.priority).toBe('urgent');
    expect(changes.is_urgent_bumped).toBe(true);
    expect(changes.ai_draft_reply).toContain('DH-901');
  });

  it('does not overwrite newer draft or reassign when ticket changed mid-triage', async () => {
    const { gate, tenantId, ticket, ticketRepo, assignNextAgent, emitTicketUpdated } = setup();
    ticketRepo.update.mockResolvedValueOnce({ affected: 0 });

    await expect(gate.process(tenantId, ticket.ticket_id, 'msg-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(assignNextAgent).not.toHaveBeenCalled();
    expect(emitTicketUpdated).not.toHaveBeenCalled();
  });

  it('does not reassign a ticket that already has an assigned agent', async () => {
    const { gate, tenantId, ticket, assignNextAgent } = setup({
      assigned_agent_id: 'existing-agent-id',
    });

    const result = await gate.process(tenantId, ticket.ticket_id, 'msg-1');

    expect(result.assigned_agent_id).toBe('existing-agent-id');
    expect(assignNextAgent).not.toHaveBeenCalled();
  });

  it('automatically attaches verified order from public.shop_orders when ticket.order_metadata is null', async () => {
    const { gate, tenantId, ticket, ticketRepo, manager, pilot, assignNextAgent } = setup({
      order_metadata: null,
      verifiedTelegram: true,
      pilotResult: {
        is_urgent: true,
        sentiment: 'frustrated',
        draft_reply: 'Em đã ghi nhận yêu cầu đổi size cho đơn DH-901 (Áo Blazer đen XL).',
      },
    });
    manager.query
      .mockResolvedValueOnce([]) // set_config read tx
      .mockResolvedValueOnce([
        {
          external_order_id: 'DH-901',
          product_name: 'Áo Blazer đen XL',
          quantity: 1,
          total_amount: '450000.00',
          currency: 'VND',
          order_status: 'PENDING',
        },
      ]) // shop_orders lookup by text
      .mockResolvedValueOnce([]); // set_config write tx

    await gate.process(tenantId, ticket.ticket_id, 'msg-1');

    expect(pilot.analyze).toHaveBeenCalledWith(
      ticket.ticket_id,
      ticket.subject,
      'Đơn DH-901 giao nhầm size, tôi cần đổi gấp',
      expect.objectContaining({
        orderMetadata: expect.objectContaining({
          external_order_id: 'DH-901',
          product_name: 'Áo Blazer đen XL',
        }),
      }),
    );

    const [, changes] = ticketRepo.update.mock.calls[0];
    expect(changes.order_metadata).toEqual(
      expect.objectContaining({
        external_order_id: 'DH-901',
        product_name: 'Áo Blazer đen XL',
      }),
    );
    expect(changes.ai_draft_reply).toContain('DH-901');
    expect(assignNextAgent).toHaveBeenCalledOnce();
  });

  it('does not look up orders or pass legacy unverified snapshots to Gemini for public web tickets', async () => {
    const { gate, tenantId, ticket, manager, pilot, ticketRepo } = setup({
      order_metadata: { external_order_id: 'DH-901', external_customer_id: 'unverified' },
    });
    await gate.process(tenantId, ticket.ticket_id, 'msg-1');
    expect(manager.query).toHaveBeenCalledTimes(2); // tenant setup in each transaction
    expect(pilot.analyze).toHaveBeenCalledWith(
      ticket.ticket_id, ticket.subject, expect.any(String), expect.objectContaining({ orderMetadata: null }),
    );
    expect(ticketRepo.update.mock.calls[0][1]).not.toHaveProperty('order_metadata');
  });
});
