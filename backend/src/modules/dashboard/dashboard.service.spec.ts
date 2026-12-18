import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { DashboardService } from './dashboard.service.js';

function createService(queryResults: unknown[]) {
  const query = vi.fn();
  // First call inside withTenant is set_config
  query.mockResolvedValueOnce([]);
  for (const res of queryResults) {
    query.mockResolvedValueOnce(res);
  }
  const manager = { query };
  const dataSource = {
    transaction: vi.fn(async (work: (m: typeof manager) => Promise<unknown>) => work(manager)),
  };
  return {
    service: new DashboardService(dataSource as never),
    query,
    dataSource,
  };
}

describe('DashboardService (Task 6.5 tenant-scoped summary)', () => {
  it('returns aggregated counts, channel/sentiment breakdown, and First Response SLA inside withTenant', async () => {
    const tenantId = '11111111-1111-4111-8111-111111111111';
    const { service, query } = createService([
      [{ total_tickets: 8, urgent_tickets: 2, ai_urgent_bumped_tickets: 2 }],
      [
        { channel: 'web', count: 5 },
        { channel: 'telegram', count: 3 },
      ],
      [
        { label: 'neutral', count: 4 },
        { label: 'frustrated', count: 2 },
        { label: 'unclassified', count: 2 },
      ],
      [{ eligible: 4, met: 3, avg_first_response_minutes: 4.5 }],
    ]);

    const summary = await service.getSummary(tenantId, {
      from: '2026-12-01',
      to: '2026-12-05',
    });

    expect(query).toHaveBeenNthCalledWith(
      1,
      "SELECT set_config('app.current_tenant_id', $1, true)",
      [tenantId],
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("($3::date) + interval '1 day'"),
      [tenantId, '2026-12-01', '2026-12-05'],
    );
    expect(summary).toEqual({
      total_tickets: 8,
      urgent_tickets: 2,
      ai_urgent_bumped_tickets: 2,
      by_channel: [
        { channel: 'web', count: 5 },
        { channel: 'telegram', count: 3 },
      ],
      by_sentiment: [
        { label: 'neutral', count: 4 },
        { label: 'frustrated', count: 2 },
        { label: 'unclassified', count: 2 },
      ],
      sla: {
        eligible: 4,
        met: 3,
        rate_percent: 75,
        avg_first_response_minutes: 4.5,
      },
    });
  });

  it('returns zeros, empty arrays, and rate_percent=null for a Shop with 0 tickets', async () => {
    const tenantId = '22222222-2222-4222-8222-222222222222';
    const { service } = createService([
      [{ total_tickets: 0, urgent_tickets: 0, ai_urgent_bumped_tickets: 0 }],
      [],
      [],
      [{ eligible: 0, met: 0, avg_first_response_minutes: null }],
    ]);

    const summary = await service.getSummary(tenantId, {});

    expect(summary).toEqual({
      total_tickets: 0,
      urgent_tickets: 0,
      ai_urgent_bumped_tickets: 0,
      by_channel: [],
      by_sentiment: [],
      sla: {
        eligible: 0,
        met: 0,
        rate_percent: null,
        avg_first_response_minutes: null,
      },
    });
  });

  it('rejects invalid calendar dates and reversed date ranges', async () => {
    const { service, dataSource } = createService([]);

    await expect(
      service.getSummary('shop-a', { from: '2026-02-31' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.getSummary('shop-a', { from: '2026-12-10', to: '2026-12-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(dataSource.transaction).not.toHaveBeenCalled();
  });
});
