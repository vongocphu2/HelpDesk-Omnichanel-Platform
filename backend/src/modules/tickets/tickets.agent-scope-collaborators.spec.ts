import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { TicketsService } from './tickets.service.js';
import { OutboundDispatcherService } from './outbound-dispatcher.service.js';
import { Ticket, TicketCollaborator, User } from '../../database/entities/index.js';

function createQueryBuilderMock(overrides: Record<string, unknown> = {}) {
  const qb: Record<string, unknown> = {
    leftJoin: vi.fn().mockReturnThis(),
    leftJoinAndSelect: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    setLock: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    addSelect: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    addOrderBy: vi.fn().mockReturnThis(),
    offset: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    clone: vi.fn(() => qb),
    getCount: vi.fn().mockResolvedValue(0),
    getRawMany: vi.fn().mockResolvedValue([]),
    getMany: vi.fn().mockResolvedValue([]),
    getOne: vi.fn().mockResolvedValue(null),
    ...overrides,
  };
  return qb;
}

describe('Agent Ticket Scoping & Collaborators (Đồng hỗ trợ)', () => {
  const TENANT_ID = '11111111-1111-4111-8111-111111111111';
  const AGENT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const AGENT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const AGENT_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const ADMIN_ID = '99999999-9999-4999-8999-999999999999';
  const TICKET_ID = '22222222-2222-4222-8222-222222222222';

  it('findAll tự động ép điều kiện lọc chỉ lấy ticket của Agent (phụ trách chính hoặc đồng hỗ trợ)', async () => {
    const qb = createQueryBuilderMock({ getCount: vi.fn().mockResolvedValue(0) });
    const managerQuery = vi.fn().mockResolvedValue([
      { all_count: '2', urgent_count: '1', unassigned_count: '0', mine_count: '2' },
    ]);
    const repo = {
      createQueryBuilder: vi.fn().mockReturnValue(qb),
      manager: { query: managerQuery },
    };
    const dataSource = {
      transaction: vi.fn(async (cb: (m: unknown) => Promise<unknown>) =>
        cb({
          query: vi.fn().mockResolvedValue([]),
          getRepository: vi.fn().mockReturnValue(repo),
        }),
      ),
    };
    const service = new TicketsService(
      { manager: { dataSource } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { emitTicketUpdated: vi.fn(), emitNewMessage: vi.fn() } as never,
    );

    const res = await service.findAll({}, TENANT_ID, AGENT_A, 'agent');

    const andWhereCalls = (qb.andWhere as ReturnType<typeof vi.fn>).mock.calls;
    const hasAgentScope = andWhereCalls.some(
      ([clause, params]) =>
        typeof clause === 'string' &&
        clause.includes('ticket.assigned_agent_id = :scopedAgentId') &&
        clause.includes('public.ticket_collaborators') &&
        (params as Record<string, unknown>)?.scopedAgentId === AGENT_A,
    );
    expect(hasAgentScope).toBe(true);
    expect(res.tab_counts).toEqual({ all: 2, urgent: 1, unassigned: 0, mine: 2 });
  });

  it('findInboxTicket chặn 403 đối với Agent không được phân công, nhưng cho phép Agent chính, Đồng hỗ trợ và Admin', async () => {
    const ticketRecord = {
      ticket_id: TICKET_ID,
      ticket_code: 'TK-9001',
      tenant_id: TENANT_ID,
      assigned_agent_id: AGENT_A,
      collaborators: [{ user_id: AGENT_B }],
      messages: [],
    };
    const qb = createQueryBuilderMock({ getOne: vi.fn().mockResolvedValue(ticketRecord) });
    const dataSource = {
      transaction: vi.fn(async (cb: (m: unknown) => Promise<unknown>) =>
        cb({
          query: vi.fn().mockResolvedValue([]),
          getRepository: vi.fn().mockReturnValue({
            createQueryBuilder: vi.fn().mockReturnValue(qb),
          }),
        }),
      ),
    };
    const service = new TicketsService(
      { manager: { dataSource } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { emitTicketUpdated: vi.fn(), emitNewMessage: vi.fn() } as never,
    );

    // Agent C không phụ trách và không đồng hỗ trợ -> 403
    await expect(
      service.findInboxTicket('TK-9001', TENANT_ID, { userId: AGENT_C, role: 'agent' }),
    ).rejects.toThrow(ForbiddenException);

    // Agent A (phụ trách chính) -> xem được
    const asPrimary = await service.findInboxTicket('TK-9001', TENANT_ID, {
      userId: AGENT_A,
      role: 'agent',
    });
    expect(asPrimary.ticket_code).toBe('TK-9001');

    // Agent B (đồng hỗ trợ) -> xem được
    const asCollab = await service.findInboxTicket('TK-9001', TENANT_ID, {
      userId: AGENT_B,
      role: 'agent',
    });
    expect(asCollab.ticket_code).toBe('TK-9001');

    // Admin -> xem được mọi ticket
    const asAdmin = await service.findInboxTicket('TK-9001', TENANT_ID, {
      userId: ADMIN_ID,
      role: 'admin',
    });
    expect(asAdmin.ticket_code).toBe('TK-9001');
  });

  it('OutboundDispatcherService chặn Agent lạ trả lời (403) nhưng cho phép đồng hỗ trợ gửi phản hồi', async () => {
    const ticket = {
      ticket_id: TICKET_ID,
      ticket_code: 'TK-9001',
      tenant_id: TENANT_ID,
      assigned_agent_id: AGENT_A,
      channel: { channel_type: 'web', config_json: null },
      customer: { email: 'khach@example.com' },
    };
    const queryMock = vi.fn().mockResolvedValue([{ user_id: AGENT_B }]);
    const ticketRepo = {
      findOne: vi.fn().mockResolvedValue(ticket),
      update: vi.fn().mockResolvedValue(undefined),
      manager: { query: queryMock },
    };
    const messageRepo = {
      create: vi.fn((x) => x),
      save: vi.fn(async (x) => ({ ...x, message_id: 'msg-1', created_at: new Date() })),
    };
    const emitNewMessage = vi.fn();

    const dispatcher = new OutboundDispatcherService(
      ticketRepo as never,
      messageRepo as never,
      {} as never,
      { get: vi.fn() } as never,
      { emitNewMessage } as never,
      { get: vi.fn() } as never,
    );

    // Agent C không liên quan -> 403 Forbidden
    await expect(
      dispatcher.sendReply('TK-9001', AGENT_C, { content: 'Xin chào' }, TENANT_ID, 'agent'),
    ).rejects.toThrow(ForbiddenException);

    // Agent B là đồng hỗ trợ -> gửi được và phát realtime cho cả Agent A + Agent B
    const res = await dispatcher.sendReply(
      'TK-9001',
      AGENT_B,
      { content: 'Mình hỗ trợ thêm cho bạn nhé' },
      TENANT_ID,
      'agent',
    );
    expect(res.delivered).toBe(true);
    expect(emitNewMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        participant_user_ids: expect.arrayContaining([AGENT_A, AGENT_B]),
      }),
    );
  });

  it('addCollaborator & removeCollaborator thêm/gỡ đồng hỗ trợ và phát realtime đúng user', async () => {
    const collabRepo = {
      findOne: vi.fn().mockResolvedValue(null),
      create: vi.fn((x) => x),
      save: vi.fn(async (x) => ({ id: 'collab-1', ...x })),
      delete: vi
        .fn()
        .mockResolvedValueOnce({ affected: 1 })
        .mockResolvedValueOnce({ affected: 0 }),
    };

    const ticketForLock = {
      ticket_id: TICKET_ID,
      ticket_code: 'TK-9001',
      tenant_id: TENANT_ID,
      assigned_agent_id: AGENT_A,
    };

    const updatedAfterAdd = {
      ...ticketForLock,
      status: 'open',
      priority: 'high',
      is_urgent_bumped: false,
      collaborators: [{ user_id: AGENT_B, user: { user_id: AGENT_B, full_name: 'Agent B' } }],
    };
    const updatedAfterRemove = {
      ...ticketForLock,
      status: 'open',
      priority: 'high',
      is_urgent_bumped: false,
      collaborators: [],
    };

    const ticketGetOne = vi
      .fn()
      // addCollaborator (Agent A -> bị chặn vì là primary)
      .mockResolvedValueOnce(ticketForLock)
      // addCollaborator (Agent B -> thành công + findById)
      .mockResolvedValueOnce(ticketForLock)
      .mockResolvedValueOnce(updatedAfterAdd)
      // removeCollaborator (Agent B -> thành công + findById)
      .mockResolvedValueOnce(ticketForLock)
      .mockResolvedValueOnce(updatedAfterRemove)
      // removeCollaborator (Agent C không tồn tại -> 404)
      .mockResolvedValueOnce(ticketForLock);

    const userGetOne = vi
      .fn()
      .mockResolvedValueOnce({ user_id: AGENT_A, full_name: 'Agent A' })
      .mockResolvedValueOnce({ user_id: AGENT_B, full_name: 'Agent B' });

    const ticketRepoMock = {
      createQueryBuilder: vi.fn(() => createQueryBuilderMock({ getOne: ticketGetOne })),
    };
    const userRepoMock = {
      createQueryBuilder: vi.fn(() => createQueryBuilderMock({ getOne: userGetOne })),
    };

    const dataSource = {
      transaction: vi.fn(async (cb: (m: unknown) => Promise<unknown>) =>
        cb({
          query: vi.fn().mockResolvedValue([]),
          getRepository: vi.fn((entity: unknown) => {
            if (entity === Ticket) return ticketRepoMock;
            if (entity === User) return userRepoMock;
            if (entity === TicketCollaborator) return collabRepo;
            return ticketRepoMock;
          }),
        }),
      ),
    };

    const emitTicketUpdated = vi.fn();
    const service = new TicketsService(
      { manager: { dataSource } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { emitTicketUpdated, emitNewMessage: vi.fn() } as never,
    );

    // 1. Không cho thêm trùng người phụ trách chính
    await expect(
      service.addCollaborator('TK-9001', AGENT_A, ADMIN_ID, TENANT_ID),
    ).rejects.toThrow(BadRequestException);

    // 2. Thêm Agent B làm đồng hỗ trợ thành công
    const added = await service.addCollaborator('TK-9001', AGENT_B, ADMIN_ID, TENANT_ID);
    expect(added.collaborators).toHaveLength(1);
    expect(emitTicketUpdated).toHaveBeenLastCalledWith(
      expect.objectContaining({
        ticket_code: 'TK-9001',
        collaborator_ids: [AGENT_B],
        participant_user_ids: expect.arrayContaining([AGENT_A, AGENT_B]),
      }),
    );

    // 3. Gỡ Agent B -> phát realtime cho cả Agent B để UI tự gỡ ticket
    const removed = await service.removeCollaborator('TK-9001', AGENT_B, TENANT_ID);
    expect(removed.collaborators).toHaveLength(0);
    expect(emitTicketUpdated).toHaveBeenLastCalledWith(
      expect.objectContaining({
        ticket_code: 'TK-9001',
        collaborator_ids: [],
        participant_user_ids: expect.arrayContaining([AGENT_A, AGENT_B]),
      }),
    );

    // 4. Gỡ người không có trong danh sách -> 404
    await expect(
      service.removeCollaborator('TK-9001', AGENT_C, TENANT_ID),
    ).rejects.toThrow(NotFoundException);
  });
});
