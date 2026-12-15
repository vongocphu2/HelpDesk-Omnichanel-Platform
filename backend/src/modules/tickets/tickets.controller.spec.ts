import { describe, expect, it, vi } from 'vitest';
import { TicketsController } from './tickets.controller.js';

describe('public ticket creation response', () => {
  it('returns a receipt without order metadata, customer identity or conversation', async () => {
    const createdAt = new Date();
    const createFromWebForm = vi.fn().mockResolvedValue({
      ticket_id: 'ticket-id',
      ticket_code: 'TK-1001',
      status: 'new',
      created_at: createdAt,
      order_metadata: { external_order_id: 'DH-901' },
      customer: { external_customer_id: 'customer-id' },
      messages: [{ content: 'Internal ticket information' }],
    });
    const controller = new TicketsController({ createFromWebForm } as never, {} as never, {} as never, {} as never);
    const result = await controller.createFromWebForm({
      customer_name: 'Test Customer',
      customer_email: 'customer@example.test',
      subject: 'Order support',
      description: 'Please check my order.',
    });
    expect(result.data).toEqual({
      ticket_id: 'ticket-id', ticket_code: 'TK-1001', status: 'new', created_at: createdAt,
    });
  });

  it('truyền tenant_id cho update, assignTicket và assignTicketRoundRobin để chống cross-tenant', async () => {
    const update = vi.fn().mockResolvedValue({
      ticket_id: 't-1',
      ticket_code: 'TK-1001',
      status: 'open',
      priority: 'high',
      is_urgent_bumped: false,
      closed_at: null,
      status_history: [],
    });
    const assignTicket = vi.fn().mockResolvedValue({ ticket_id: 't-1' });
    const assignTicketRoundRobin = vi.fn().mockResolvedValue({ ticket_id: 't-1' });

    const controller = new TicketsController(
      { update, assignTicket, assignTicketRoundRobin } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const req = {
      user: {
        user_id: 'admin-1',
        role: 'admin',
        tenant_id: 'shop-a',
      },
    } as never;

    await controller.update('TK-1001', { status: 'open' }, req);
    expect(update).toHaveBeenCalledWith('TK-1001', { status: 'open' }, 'admin-1', 'shop-a');

    await controller.assignTicket('TK-1001', { agent_id: 'agent-1' }, req);
    expect(assignTicket).toHaveBeenCalledWith('TK-1001', 'agent-1', 'shop-a');

    await controller.assignTicketRoundRobin('TK-1001', { force: true }, req);
    expect(assignTicketRoundRobin).toHaveBeenCalledWith('TK-1001', true, 'shop-a');
  });
});
