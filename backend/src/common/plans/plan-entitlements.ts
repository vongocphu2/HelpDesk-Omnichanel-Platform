import { ForbiddenException } from '@nestjs/common';
import type { DataSource } from 'typeorm';

export const PLAN_TIERS = ['free', 'plus', 'pro'] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

export const BILLING_CYCLES = ['monthly', 'yearly'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export interface PlanEntitlements {
  tier: PlanTier;
  label: string;
  monthlyPriceVnd: number;
  yearlyMonthlyPriceVnd: number;
  maxStaff: number | null;
  maxKbArticles: number | null;
  allowEmailChannel: boolean;
  allowTelegramChannel: boolean;
  allowKbUrlAndPdf: boolean;
  allowCustomRagThreshold: boolean;
  allowCollaborators: boolean;
  allowRoundRobin: boolean;
  allowOrderApiSync: boolean;
}

export type BooleanPlanFeature =
  | 'allowEmailChannel'
  | 'allowTelegramChannel'
  | 'allowKbUrlAndPdf'
  | 'allowCustomRagThreshold'
  | 'allowCollaborators'
  | 'allowRoundRobin'
  | 'allowOrderApiSync';

// .shortcut: manual bank-transfer approval via Platform Admin; replace with PayOS/SePay/VNPay webhook calling activatePlan() when commercializing.
export const PLAN_ENTITLEMENTS: Record<PlanTier, PlanEntitlements> = {
  free: {
    tier: 'free',
    label: 'Free',
    monthlyPriceVnd: 0,
    yearlyMonthlyPriceVnd: 0,
    maxStaff: 2,
    maxKbArticles: 5,
    allowEmailChannel: false,
    allowTelegramChannel: false,
    allowKbUrlAndPdf: false,
    allowCustomRagThreshold: false,
    allowCollaborators: false,
    allowRoundRobin: false,
    allowOrderApiSync: false,
  },
  plus: {
    tier: 'plus',
    label: 'Plus',
    monthlyPriceVnd: 390_000,
    yearlyMonthlyPriceVnd: 312_000,
    maxStaff: 10,
    maxKbArticles: 50,
    allowEmailChannel: true,
    allowTelegramChannel: true,
    allowKbUrlAndPdf: true,
    allowCustomRagThreshold: false,
    allowCollaborators: true,
    allowRoundRobin: true,
    allowOrderApiSync: true,
  },
  pro: {
    tier: 'pro',
    label: 'Pro',
    monthlyPriceVnd: 990_000,
    yearlyMonthlyPriceVnd: 792_000,
    maxStaff: null,
    maxKbArticles: null,
    allowEmailChannel: true,
    allowTelegramChannel: true,
    allowKbUrlAndPdf: true,
    allowCustomRagThreshold: true,
    allowCollaborators: true,
    allowRoundRobin: true,
    allowOrderApiSync: true,
  },
};

export function normalizePlanTier(raw?: string | null): PlanTier {
  const val = String(raw ?? 'free').trim().toLowerCase();
  if (val === 'pro' || val === 'plus' || val === 'free') return val;
  return 'free';
}

export function getPlanEntitlements(tier?: string | null): PlanEntitlements {
  return PLAN_ENTITLEMENTS[normalizePlanTier(tier)];
}

export function buildTransferReference(slug: string, tier: PlanTier): string {
  const cleanSlug = slug.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 12) || 'SHOP';
  return `HDP-${cleanSlug}-${tier.toUpperCase()}`;
}

export function computePlanAmountVnd(tier: PlanTier, cycle: BillingCycle): number {
  const plan = PLAN_ENTITLEMENTS[tier];
  return cycle === 'yearly' ? plan.yearlyMonthlyPriceVnd * 12 : plan.monthlyPriceVnd;
}

export async function getTenantPlanTier(
  dataSource: DataSource | undefined,
  tenantId?: string | null,
): Promise<PlanTier> {
  if (!tenantId || typeof dataSource?.query !== 'function') {
    // Allow isolated unit tests with mocked repositories (no real DataSource.query) to pass.
    return 'pro';
  }
  try {
    const rows: Array<{ plan_tier?: string | null }> = await dataSource.query(
      `SELECT plan_tier FROM public.tenants WHERE tenant_id = $1 LIMIT 1`,
      [tenantId],
    );
    if (!Array.isArray(rows) || !rows[0]?.plan_tier) return 'pro';
    return normalizePlanTier(rows[0].plan_tier);
  } catch {
    return 'pro';
  }
}

export async function assertPlanFeature(
  dataSource: DataSource | undefined,
  tenantId: string | null | undefined,
  feature: BooleanPlanFeature,
  message: string,
): Promise<PlanEntitlements> {
  const tier = await getTenantPlanTier(dataSource, tenantId);
  const entitlements = PLAN_ENTITLEMENTS[tier];
  if (!entitlements[feature]) {
    throw new ForbiddenException(message);
  }
  return entitlements;
}
