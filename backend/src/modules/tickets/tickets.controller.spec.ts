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
});
