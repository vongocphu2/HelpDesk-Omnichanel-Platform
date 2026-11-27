import { describe, expect, it, vi } from 'vitest';
import { DecisionGateService } from './decision-gate.service.js';
import configuration from '../../config/configuration.js';

vi.mock('../tickets/outbound-dispatcher.service.js', () => ({ OutboundDispatcherService: class {} }));
vi.mock('../tickets/tickets.gateway.js', () => ({ TicketsGateway: class {} }));

function setup(priority = 'medium', delivered = true) {
  const ticket = { ticket_id: 'id', ticket_code: 'TK-1000', priority, status: 'open',
    messages: [{ sender_type: 'customer', content: 'question', created_at: new Date() }] };
  const repo = { findOne: vi.fn().mockResolvedValue(ticket), update: vi.fn().mockResolvedValue({ affected: 1 }) };
  const sendReply = vi.fn().mockResolvedValue({ delivered });
  const pilot = { analyze: vi.fn().mockResolvedValue({ category: 'faq', is_urgent: false, sentiment: 'neutral',
    confidence_score: 0.9, draft_reply: 'A reply', reason: 'FAQ', can_auto_resolve: true }) };
  const gate = new DecisionGateService(repo as never, pilot as never,
    { get: () => ({ sendReply, emitTicketUpdated: vi.fn() }) } as never,
    { get: (key: string) => key === 'ai.enabled' ? true : 'gemini' } as never);
  return { gate, repo, sendReply, pilot, ticket };
}

describe('Auto-Pilot delivery', () => {
  it('respects an explicitly disabled AI configuration', () => {
    vi.stubEnv('AI_TRIAGE_ENABLED', 'false');
    try { expect(configuration().ai.enabled).toBe(false); } finally { vi.unstubAllEnvs(); }
  });

  it.each(['urgent', 'high'])('keeps %s tickets for staff', async (priority) => {
    const { gate, sendReply } = setup(priority);
    expect((await gate.process('id')).action).toBe('escalated_to_agent');
    expect(sendReply).not.toHaveBeenCalled();
  });

  it('only closes the ticket after confirmed delivery', async () => {
    for (const delivered of [true, false]) {
      const { gate, repo, sendReply } = setup('medium', delivered);
      expect((await gate.process('id')).action).toBe(delivered ? 'auto_resolved' : 'escalated_to_agent');
      expect(sendReply).toHaveBeenCalledOnce();
      expect(repo.update.mock.calls.some(([, changes]) => changes.status === 'resolved')).toBe(delivered);
    }
  });

  it('does not send if another worker has already reserved the reply', async () => {
    const { gate, repo, sendReply } = setup();
    repo.update.mockResolvedValueOnce({ affected: 0 });
    await expect(gate.process('id')).rejects.toThrow('changed');
    expect(sendReply).not.toHaveBeenCalled();
  });

  it('analyzes the latest inbound message and binds the decision to that input', async () => {
    const { gate, repo, pilot, ticket } = setup('high');
    repo.findOne.mockResolvedValueOnce({ ...ticket, ai_input_message_id: 'new-id',
      messages: [
        { message_id: 'old-id', sender_type: 'customer', content: 'original', created_at: new Date(0) },
        { message_id: 'new-id', sender_type: 'customer', content: 'follow-up', created_at: new Date(1000) },
      ],
    });
    await gate.process('id');
    expect(pilot.analyze.mock.calls[0][2]).toBe('follow-up');
    expect(repo.update.mock.calls[0][0].ai_input_message_id).toBe('new-id');
  });

  it('keeps an explicit re-triage in draft mode', async () => {
    const { gate, sendReply } = setup();
    expect((await gate.process('id', false)).action).toBe('escalated_to_agent');
    expect(sendReply).not.toHaveBeenCalled();
  });
});
