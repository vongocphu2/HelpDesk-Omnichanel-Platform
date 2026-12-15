import { describe, it, expect, vi } from 'vitest';
import { TicketsGateway } from './tickets.gateway.js';
import { signVisitorToken } from '../integrations/widget-security.util.js';

// ─── Setup ────────────────────────────────────────────────────────────────────

function setup() {
  // AuthService mock — authenticate trả về user giả
  const authService = {
    authenticate: vi.fn().mockResolvedValue({
      user_id: 'agent-uuid',
      full_name: 'Agent Test',
      email: 'agent@test.com',
      role: 'agent',
    }),
  };

  const gateway = new TicketsGateway(authService as never);

  // Mock Socket.IO Server — emit/to là các mock function
  // Gateway dùng this.server.to(...).emit(...) để phát sóng
  const emitMock = vi.fn();
  const toMock = vi.fn().mockReturnValue({ emit: emitMock });
  gateway.server = { to: toMock } as never;

  return { gateway, toMock, emitMock, authService };
}

// ─── Test cases ───────────────────────────────────────────────────────────────

describe('TicketsGateway', () => {
  it('joins inbox only after authentication succeeds', async () => {
    const { gateway, authService } = setup();
    let authenticate!: (user: object) => void;
    authService.authenticate.mockReturnValueOnce(new Promise(resolve => { authenticate = resolve; }));
    const client = { id: 'socket', handshake: {auth:{token:'token'},query:{},headers:{}}, data:{}, join:vi.fn(), disconnect:vi.fn() };
    const pending = gateway.handleConnection(client as never);
    await gateway.handleJoinTicket(client as never, {ticket_id:'test'});
    expect(client.join).not.toHaveBeenCalled();
    authenticate({user_id:'agent', role:'agent'});
    await pending;
    expect(client.join).toHaveBeenCalledWith('inbox');
    await gateway.handleJoinTicket(client as never, {ticket_id:'test'});
    expect(client.join).toHaveBeenCalledWith('ticket:test');
  });

  it('disconnects an invalid token without joining rooms', async () => {
    const { gateway, authService } = setup();
    authService.authenticate.mockRejectedValueOnce(new Error('invalid token'));
    const client = {id:'socket',handshake:{auth:{token:'bad'},query:{},headers:{}},data:{},join:vi.fn(),disconnect:vi.fn()};
    await gateway.handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalledOnce();
    expect(client.join).not.toHaveBeenCalled();
  });

  it('emitNewMessage phát tới đúng room của ticket', () => {
    // Gateway phải phát sóng tới room "ticket:<ticket_id>"
    // để chỉ những client đang xem ticket đó nhận được
    const { gateway, toMock, emitMock } = setup();

    gateway.emitNewMessage({
      message_id: 'msg-001',
      ticket_id: 'ticket-uuid-001',
      ticket_code: 'TK-0001',
      sender_type: 'agent',
      content: 'Chúng tôi đang xử lý.',
      created_at: new Date(),
      is_ai_draft: false,
    });

    // Phải gọi to('ticket:ticket-uuid-001') trước khi emit
    expect(toMock).toHaveBeenCalledWith(['ticket:ticket-uuid-001', 'inbox']);
    // Event name phải là 'message:new'
    expect(emitMock).toHaveBeenCalledWith(
      'message:new',
      expect.objectContaining({
        ticket_id: 'ticket-uuid-001',
        content: 'Chúng tôi đang xử lý.',
      }),
    );
  });

  it('emitTicketUpdated phát tới đúng room và inbox', () => {
    // Khi ticket thay đổi status/priority/assign → phát tới:
    // 1. room của ticket cụ thể
    // 2. room 'inbox' (danh sách tổng Unified Inbox cũng cập nhật)
    const { gateway, toMock, emitMock } = setup();

    gateway.emitTicketUpdated({
      ticket_id: 'ticket-uuid-002',
      ticket_code: 'TK-0002',
      status: 'resolved',
      priority: 'medium',
    });

    expect(toMock).toHaveBeenCalledWith(['ticket:ticket-uuid-002', 'inbox']);
    expect(emitMock).toHaveBeenCalledWith(
      'ticket:updated',
      expect.objectContaining({ status: 'resolved' }),
    );
  });

  it('emitTriageCompleted phát kết quả AI tới đúng room', () => {
    // Sau khi AI triage xong → phát kết quả để Frontend cập nhật
    // badge sentiment và cờ urgent mà không cần reload trang
    const { gateway, toMock, emitMock } = setup();

    gateway.emitTriageCompleted({
      ticket_id: 'ticket-uuid-003',
      ticket_code: 'TK-0003',
      sentiment_label: 'angry',
      urgency_score: 0.95,
      is_urgent_bumped: true,
    });

    expect(toMock).toHaveBeenCalledWith(['ticket:ticket-uuid-003', 'inbox']);
    expect(emitMock).toHaveBeenCalledWith(
      'triage:completed',
      expect.objectContaining({
        sentiment_label: 'angry',
        is_urgent_bumped: true,
      }),
    );
  });

  it('handleJoinTicket cho client vào đúng room', async () => {
    // Client gửi event join:ticket → server cho socket vào room tương ứng
    // để nhận các sự kiện realtime của ticket đó
    const { gateway } = setup();

    const joinMock = vi.fn();
    const client = { id: 'socket-001', data: { user: { role: 'agent' } }, join: joinMock } as never;

    await gateway.handleJoinTicket(client, { ticket_id: 'ticket-uuid-004' });

    expect(joinMock).toHaveBeenCalledWith('ticket:ticket-uuid-004');
  });

  it('handleLeaveTicket cho client rời room', () => {
    // Client đóng tab hoặc chuyển sang ticket khác → rời room cũ
    const { gateway } = setup();

    const leaveMock = vi.fn();
    const client = { id: 'socket-001', data: { user: { role: 'agent' } }, leave: leaveMock } as never;

    gateway.handleLeaveTicket(client, { ticket_id: 'ticket-uuid-004' });

    expect(leaveMock).toHaveBeenCalledWith('ticket:ticket-uuid-004');
  });

  it('scopes Socket.IO rooms by tenant_id for supervisors and isolates agents to user:<id>', async () => {
    const { gateway, authService, toMock, emitMock } = setup();
    // Admin/Manager vào cả room doanh nghiệp tenant:shop-a lẫn room cá nhân
    authService.authenticate.mockResolvedValueOnce({
      user_id: 'admin-shop-a',
      role: 'admin',
      tenant_id: 'shop-a',
    });
    const adminClient = {
      id: 'socket-admin',
      handshake: { auth: { token: 'token-admin' }, query: {}, headers: {} },
      data: {},
      join: vi.fn(),
      disconnect: vi.fn(),
    };
    await gateway.handleConnection(adminClient as never);
    expect(adminClient.join).toHaveBeenCalledWith('tenant:shop-a');
    expect(adminClient.join).toHaveBeenCalledWith('user:admin-shop-a');
    expect(adminClient.join).not.toHaveBeenCalledWith('inbox');

    // Agent CHỈ vào room cá nhân user:<id>, KHÔNG vào room tenant:shop-a để tránh lộ ticket của nhân viên khác
    authService.authenticate.mockResolvedValueOnce({
      user_id: 'agent-shop-a',
      role: 'agent',
      tenant_id: 'shop-a',
    });
    const agentClient = {
      id: 'socket-a',
      handshake: { auth: { token: 'token-a' }, query: {}, headers: {} },
      data: {},
      join: vi.fn(),
      disconnect: vi.fn(),
    };
    await gateway.handleConnection(agentClient as never);
    expect(agentClient.join).toHaveBeenCalledWith('user:agent-shop-a');
    expect(agentClient.join).not.toHaveBeenCalledWith('tenant:shop-a');
    expect(agentClient.join).not.toHaveBeenCalledWith('inbox');

    gateway.emitTriageCompleted({
      tenant_id: 'shop-a',
      ticket_id: 'ticket-a1',
      ticket_code: 'TK-A1',
      sentiment_label: 'frustrated',
      urgency_score: 0.9,
      is_urgent_bumped: true,
      assigned_agent_id: 'agent-shop-a',
    });
    expect(toMock).toHaveBeenCalledWith([
      'ticket:ticket-a1',
      'tenant:shop-a',
      'user:agent-shop-a',
    ]);
    expect(emitMock).toHaveBeenCalledWith(
      'triage:completed',
      expect.objectContaining({ tenant_id: 'shop-a', ticket_id: 'ticket-a1' }),
    );
  });

  it('từ chối kết nối widget khi thiếu hoặc sai siteKey / ticketCode / customerId', async () => {
    const authService = { authenticate: vi.fn() };
    const dataSource = {
      query: vi.fn().mockResolvedValue([]),
      transaction: vi.fn(),
    };
    const gateway = new TicketsGateway(authService as never, dataSource as never);

    const noCredsClient = {
      id: 'w-bad-1',
      handshake: { auth: {}, query: { ticketCode: 'TK-9001' }, headers: {} },
      data: {},
      join: vi.fn(),
      disconnect: vi.fn(),
    };
    await gateway.handleConnection(noCredsClient as never);
    expect(noCredsClient.disconnect).toHaveBeenCalledOnce();
    expect(noCredsClient.join).not.toHaveBeenCalled();

    const badSiteKeyClient = {
      id: 'w-bad-2',
      handshake: {
        auth: {},
        query: { siteKey: 'pk_fake', ticketCode: 'TK-9001', customerId: 'CUST-1' },
        headers: {},
      },
      data: {},
      join: vi.fn(),
      disconnect: vi.fn(),
    };
    await gateway.handleConnection(badSiteKeyClient as never);
    expect(badSiteKeyClient.disconnect).toHaveBeenCalledOnce();
    expect(badSiteKeyClient.join).not.toHaveBeenCalled();
  });

  it('cho phép widget vào widget:<ticketCode> khi xác thực siteKey + chủ ticket trong withTenant và không cho join:ticket', async () => {
    const authService = { authenticate: vi.fn() };
    const qb = {
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      getOne: vi.fn().mockResolvedValue({ ticket_id: 't-1', ticket_code: 'TK-9001' }),
    };
    const dataSource = {
      query: vi.fn().mockResolvedValue([{ tenant_id: 'shop-a' }]),
      transaction: vi.fn(async (cb: (m: unknown) => Promise<unknown>) =>
        cb({
          query: vi.fn().mockResolvedValue([]),
          getRepository: vi.fn().mockReturnValue({
            findOne: vi.fn().mockResolvedValue({ ticket_id: 't-1', ticket_code: 'TK-9001' }),
          }),
        }),
      ),
    };
    const gateway = new TicketsGateway(authService as never, dataSource as never);
    const emitMock = vi.fn();
    const toMock = vi.fn().mockReturnValue({ emit: emitMock });
    gateway.server = { to: toMock } as never;

    const visitorToken = await signVisitorToken({
      tenant_id: 'shop-a',
      ticket_id: 't-1',
      ticket_code: 'TK-9001',
      customer_id: 'CUST-A01',
    });

    const client = {
      id: 'w-ok',
      handshake: {
        auth: { siteKey: 'pk_shop_a', visitorToken },
        query: {},
        headers: {},
      },
      data: {},
      join: vi.fn(),
      disconnect: vi.fn(),
    };

    await gateway.handleConnection(client as never);
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.join).toHaveBeenCalledWith('widget:TK-9001');

    // Widget không có client.data.user nên không được phép join:ticket
    await gateway.handleJoinTicket(client as never, { ticket_id: 'other-ticket' });
    expect(client.join).not.toHaveBeenCalledWith('ticket:other-ticket');

    gateway.emitNewMessage({
      tenant_id: 'shop-a',
      message_id: 'msg-w1',
      ticket_id: 't-1',
      ticket_code: 'TK-9001',
      sender_type: 'agent',
      content: 'Shop đã phản hồi.',
      created_at: new Date(),
      is_ai_draft: false,
    });
    expect(toMock).toHaveBeenCalledWith('widget:TK-9001');
  });

  it('chặn nhân viên Shop A vào room ticket của Shop B hoặc ticket không được phân công/đồng hỗ trợ', async () => {
    const authService = { authenticate: vi.fn() };
    const findOne = vi
      .fn()
      .mockResolvedValueOnce(null) // ticket thuộc Shop B -> RLS trả null trong Shop A
      .mockResolvedValueOnce({
        ticket_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        assigned_agent_id: 'u-other-agent', // ticket của Agent khác, không phải đồng hỗ trợ
      })
      .mockResolvedValueOnce({
        ticket_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        assigned_agent_id: 'u-a', // ticket được phân công chính cho u-a
      })
      .mockResolvedValueOnce({
        ticket_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        assigned_agent_id: 'u-other-agent', // ticket mà u-a là đồng hỗ trợ
      });

    const txQuery = vi.fn(async (sql: string) => {
      if (sql.includes('ticket_collaborators')) {
        // Lần gọi đầu (ticket cccc): không phải collaborator -> []
        // Lần gọi sau (ticket dddd): có trong ticket_collaborators -> [{ id: 'collab-1' }]
        const callCount = txQuery.mock.calls.filter((c) =>
          String(c[0]).includes('ticket_collaborators'),
        ).length;
        return callCount >= 2 ? [{ id: 'collab-1' }] : [];
      }
      return [];
    });

    const dataSource = {
      query: vi.fn(),
      transaction: vi.fn(async (cb: (m: unknown) => Promise<unknown>) =>
        cb({
          query: txQuery,
          getRepository: vi.fn().mockReturnValue({ findOne }),
        }),
      ),
    };

    const gateway = new TicketsGateway(authService as never, dataSource as never);
    const client = {
      id: 'staff-shop-a',
      data: { user: { user_id: 'u-a', role: 'agent', tenant_id: 'shop-a' } },
      join: vi.fn(),
    };

    // 1. Ticket Shop B -> bị chặn
    await gateway.handleJoinTicket(client as never, {
      ticket_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    expect(client.join).not.toHaveBeenCalled();

    // 2. Ticket cùng Shop A nhưng của nhân viên khác -> bị chặn
    await gateway.handleJoinTicket(client as never, {
      ticket_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });
    expect(client.join).not.toHaveBeenCalled();

    // 3. Ticket được phân công chính -> cho phép vào room
    await gateway.handleJoinTicket(client as never, {
      ticket_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    });
    expect(client.join).toHaveBeenCalledWith(
      'ticket:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    );

    // 4. Ticket được Admin/Manager thêm làm đồng hỗ trợ -> cho phép vào room
    await gateway.handleJoinTicket(client as never, {
      ticket_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    });
    expect(client.join).toHaveBeenCalledWith(
      'ticket:dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    );
  });

});
