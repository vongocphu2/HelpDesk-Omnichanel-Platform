import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  assertPlanFeature,
  buildTransferReference,
  computePlanAmountVnd,
  getPlanEntitlements,
} from './plan-entitlements.js';

describe('Plan entitlements (Free -> Plus -> Pro)', () => {
  it('enforces tier feature gates cleanly across Free, Plus, and Pro', async () => {
    const makeDs = (tier: string) =>
      ({ query: vi.fn().mockResolvedValue([{ plan_tier: tier }]) }) as never;

    await expect(
      assertPlanFeature(makeDs('free'), 't-1', 'allowEmailChannel', 'Need Plus'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      assertPlanFeature(makeDs('free'), 't-1', 'allowKbUrlAndPdf', 'Need Plus'),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      assertPlanFeature(makeDs('plus'), 't-1', 'allowEmailChannel', 'Need Plus'),
    ).resolves.toMatchObject({ tier: 'plus', maxStaff: 10, maxKbArticles: 50 });
    await expect(
      assertPlanFeature(makeDs('plus'), 't-1', 'allowCustomRagThreshold', 'Need Pro'),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      assertPlanFeature(makeDs('pro'), 't-1', 'allowCustomRagThreshold', 'Need Pro'),
    ).resolves.toMatchObject({ tier: 'pro', maxStaff: null, maxKbArticles: null });
  });

  it('computes monthly/yearly amounts and transfer reference deterministically', () => {
    expect(getPlanEntitlements('free').maxStaff).toBe(2);
    expect(computePlanAmountVnd('plus', 'monthly')).toBe(390_000);
    expect(computePlanAmountVnd('plus', 'yearly')).toBe(3_744_000);
    expect(computePlanAmountVnd('pro', 'monthly')).toBe(990_000);
    expect(computePlanAmountVnd('pro', 'yearly')).toBe(9_504_000);
    expect(buildTransferReference('noah-retail', 'plus')).toBe('HDP-NOAHRETAIL-PLUS');
  });
});
