import { describe, expect, it, vi } from 'vitest';
import type { CreateTicketDto } from '../tickets/dto/create-ticket.dto.js';
import { WebformService } from './webform.service.js';

describe('WebformService', () => {
  it('creates a web ticket inside the Shop identified by its site key', async () => {
    const ticketsService = {
      createFromWebFormForTenant: vi.fn().mockResolvedValue({
        ticket_id: 'ticket-1',
        ticket_code: 'TK-1001',
      }),
    };
    const emailService = { sendEmail: vi.fn() };
    const service = new WebformService(
      ticketsService as never,
      emailService as never,
    );
    const dto: CreateTicketDto = {
      customer_name: 'Test Customer',
      customer_email: 'customer@example.com',
      subject: 'Need help',
      description: 'Please help me with this order.',
      channel_type: 'email',
    };

    await service.submit(dto, 'tenant-from-site-key');

    expect(ticketsService.createFromWebFormForTenant).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_name: dto.customer_name,
        customer_email: dto.customer_email,
        subject: dto.subject,
        description: dto.description,
        channel_type: 'web',
      }),
      'tenant-from-site-key',
    );
  });
});
