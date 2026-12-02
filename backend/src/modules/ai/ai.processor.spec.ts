import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { AiProcessor } from './ai.processor.js';
import { AI_JOB_TRIAGE } from './ai.constants.js';
import { Ticket } from '../../database/entities/index.js';

vi.mock('../tickets/tickets.gateway.js', () => ({ TicketsGateway: class {} }));
vi.mock('../tickets/round-robin-assignment.service.js', () => ({ RoundRobinAssignmentService: class {} }));

function setup(ticketOverrides: Record<string, unknown> = {}) {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const ticket = {
    ticket_id: '22222222-2222-4222-8222-222222222222',
    ticket_code: 'TK-2001',
    tenant_id: tenantId,
    ai_status: 'pending',
    ai_input_message_id: 'msg-1',
    auto_pilot_action: null,
    status: 'new',
    priority: 'medium',
    is_urgent_bumped: false,
    assigned_agent_id: null,
    ...ticketOverrides,
  };

  const ticketRepo = {
    findOneBy: vi.fn().mockResolvedValue(ticket),
    findOne: vi.fn().mockResolvedValue(ticket),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
  };

  const manager = {
    query: vi.fn().mockResolvedValue([]),
    getRepository: vi.fn((entity: unknown) => {
      if (entity === Ticket) return ticketRepo;
      throw new Error('Unexpected entity');
    }),
  };

  const dataSource = {
    transaction: vi.fn(async (work: (m: typeof manager) => Promise<unknown>) => work(manager)),
  };

  const decisionGateService = {
    process: vi.fn().mockResolvedValue({ action: 'escalated_to_agent' }),
  };

  const assignNextAgent = vi.fn().mockResolvedValue({ ...ticket, assigned_agent_id: 'agent-fallback' });
  const emitTicketUpdated = vi.fn();

  const moduleRef = {
    get: vi.fn((token: { name?: string }) => {
      if (token?.name === 'RoundRobinAssignmentService') return { assignNextAgent };
      if (token?.name === 'TicketsGateway') return { emitTicketUpdated };
      return null;
    }),
  };

  const processor = new AiProcessor(
    decisionGateService as never,
    dataSource as never,
    moduleRef as never,
  );

  return {
    tenantId,
    ticket,
    ticketRepo,
    manager,
    dataSource,
    decisionGateService,
    assignNextAgent,
    emitTicketUpdated,
    processor,
  };
}

describe('AiProcessor (Task 6.5 tenant-scoped worker)', () => {
  it('skips legacy jobs missing tenantId cleanly without throwing', async () => {
    const { processor, dataSource, decisionGateService } = setup();

    await processor.process({
      id: 'legacy-1',
      name: AI_JOB_TRIAGE,
      data: { ticketId: 't1', ticketCode: 'TK-1' } as never,
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as never);

    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(decisionGateService.process).not.toHaveBeenCalled();
  });

  it('runs inside withTenant and forwards tenantId + inputId to DecisionGateService', async () => {
    const { processor, tenantId, ticket, manager, decisionGateService } = setup();

    await processor.process({
      id: 'job-1',
      name: AI_JOB_TRIAGE,
      data: {
        tenantId,
        ticketId: ticket.ticket_id,
        ticketCode: ticket.ticket_code,
        inputId: 'msg-1',
      },
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as never);

    expect(manager.query).toHaveBeenCalledWith(
      "SELECT set_config('app.current_tenant_id', $1, true)",
      [tenantId],
    );
    expect(decisionGateService.process).toHaveBeenCalledWith(
      tenantId,
      ticket.ticket_id,
      'msg-1',
    );
  });

  it('ignores stale retry when a newer message already superseded inputId', async () => {
    const { processor, tenantId, ticket, decisionGateService } = setup({
      ai_input_message_id: 'msg-2',
    });

    await processor.process({
      id: 'job-stale',
      name: AI_JOB_TRIAGE,
      data: {
        tenantId,
        ticketId: ticket.ticket_id,
        ticketCode: ticket.ticket_code,
        inputId: 'msg-1',
      },
      attemptsMade: 1,
      opts: { attempts: 3 },
    } as never);

    expect(decisionGateService.process).not.toHaveBeenCalled();
  });

  it('absorbs ConflictException cleanly when ticket changed mid-triage', async () => {
    const { processor, tenantId, ticket, decisionGateService, ticketRepo } = setup();
    decisionGateService.process.mockRejectedValueOnce(
      new ConflictException('Ticket changed during triage'),
    );

    await expect(
      processor.process({
        id: 'job-race',
        name: AI_JOB_TRIAGE,
        data: {
          tenantId,
          ticketId: ticket.ticket_id,
          ticketCode: ticket.ticket_code,
          inputId: 'msg-1',
        },
        attemptsMade: 2,
        opts: { attempts: 3 },
      } as never),
    ).resolves.toBeUndefined();

    expect(ticketRepo.update).not.toHaveBeenCalled();
  });

  it('records failed AI state AND still routes ticket to CSKH when retries are exhausted', async () => {
    const {
      processor,
      tenantId,
      ticket,
      decisionGateService,
      ticketRepo,
      assignNextAgent,
      emitTicketUpdated,
    } = setup();

    decisionGateService.process.mockRejectedValueOnce(new Error('AI_HTTP_503'));

    await expect(
      processor.process({
        id: 'job-fail',
        name: AI_JOB_TRIAGE,
        data: {
          tenantId,
          ticketId: ticket.ticket_id,
          ticketCode: ticket.ticket_code,
          inputId: 'msg-1',
        },
        attemptsMade: 2,
        opts: { attempts: 3 },
      } as never),
    ).rejects.toThrow('AI_HTTP_503');

    expect(ticketRepo.update).toHaveBeenCalledWith(
      expect.objectContaining({
        ticket_id: ticket.ticket_id,
        tenant_id: tenantId,
        ai_status: 'pending',
        ai_input_message_id: 'msg-1',
      }),
      {
        ai_status: 'failed',
        ai_error: 'AI_QUEUE_FAILED',
        ai_next_attempt_at: null,
      },
    );
    expect(assignNextAgent).toHaveBeenCalledOnce();
    expect(emitTicketUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        tenant_id: tenantId,
        ticket_id: ticket.ticket_id,
        assigned_agent_id: 'agent-fallback',
      }),
    );
  });
});
