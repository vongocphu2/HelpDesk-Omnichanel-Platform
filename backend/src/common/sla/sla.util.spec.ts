import { describe, expect, it, vi } from 'vitest';
import {
  computeTicketSlaSnapshot,
  DEFAULT_SLA_POLICIES,
  resolveSlaPolicyId,
} from './sla.util.js';

describe('SLA utilities', () => {
  it('tính đúng trạng thái on_track, at_risk, breached và met từ chính sách SLA của DB', () => {
    const base = new Date('2026-12-15T10:00:00.000Z');
    const policy = { response_minutes: 15, resolution_minutes: 60 };

    const onTrack = computeTicketSlaSnapshot(
      { created_at: base, priority: 'urgent', status: 'new', sla: policy },
      new Date('2026-12-15T10:05:00.000Z'),
    );
    expect(onTrack.status).toBe('on_track');
    expect(onTrack.remaining_minutes).toBe(10);

    const atRisk = computeTicketSlaSnapshot(
      { created_at: base, priority: 'urgent', status: 'open', sla: policy },
      new Date('2026-12-15T10:12:00.000Z'),
    );
    expect(atRisk.status).toBe('at_risk');
    expect(atRisk.remaining_minutes).toBe(3);

    const breached = computeTicketSlaSnapshot(
      { created_at: base, priority: 'urgent', status: 'open', sla: policy },
      new Date('2026-12-15T10:20:00.000Z'),
    );
    expect(breached.status).toBe('breached');
    expect(breached.breached).toBe(true);

    const met = computeTicketSlaSnapshot(
      {
        created_at: base,
        priority: 'urgent',
        status: 'open',
        sla: policy,
        has_agent_reply: true,
      },
      new Date('2026-12-15T10:10:00.000Z'),
    );
    expect(met.status).toBe('met');
    expect(met.breached).toBe(false);
  });

  it('tra cứu sla_id đúng theo tenant và priority', async () => {
    expect(DEFAULT_SLA_POLICIES).toHaveLength(4);
    const manager = {
      query: vi.fn().mockResolvedValue([{ sla_id: 'sla-urgent-uuid' }]),
    };
    const id = await resolveSlaPolicyId(manager as never, 'tenant-1', 'urgent');
    expect(id).toBe('sla-urgent-uuid');
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('FROM public.sla_policies'),
      ['tenant-1', 'urgent'],
    );
  });
});
