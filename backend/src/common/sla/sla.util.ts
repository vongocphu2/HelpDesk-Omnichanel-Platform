import type { EntityManager } from 'typeorm';

export interface SlaPolicySpec {
  priority: 'urgent' | 'high' | 'medium' | 'low';
  response_minutes: number;
  resolution_minutes: number;
}

export const DEFAULT_SLA_POLICIES: readonly SlaPolicySpec[] = [
  { priority: 'urgent', response_minutes: 15, resolution_minutes: 60 },
  { priority: 'high', response_minutes: 30, resolution_minutes: 240 },
  { priority: 'medium', response_minutes: 60, resolution_minutes: 480 },
  { priority: 'low', response_minutes: 120, resolution_minutes: 1440 },
] as const;

export function getDefaultSlaSpec(priority?: string | null): SlaPolicySpec {
  const normalized = String(priority ?? 'medium').trim().toLowerCase();
  return (
    DEFAULT_SLA_POLICIES.find((p) => p.priority === normalized) ??
    DEFAULT_SLA_POLICIES[2]
  );
}

export async function seedDefaultSlaPoliciesForTenant(
  manager: EntityManager,
  tenantId: string,
): Promise<void> {
  if (typeof manager?.query !== 'function' || !tenantId) return;
  for (const policy of DEFAULT_SLA_POLICIES) {
    await manager.query(
      `INSERT INTO public.sla_policies (tenant_id, priority, response_minutes, resolution_minutes)
       SELECT $1::uuid, $2::varchar, $3::int, $4::int
       WHERE NOT EXISTS (
         SELECT 1 FROM public.sla_policies
         WHERE tenant_id = $1::uuid AND LOWER(priority) = LOWER($2::varchar)
       )`,
      [tenantId, policy.priority, policy.response_minutes, policy.resolution_minutes],
    );
  }
}

export async function resolveSlaPolicyId(
  manager: EntityManager | undefined,
  tenantId: string | null | undefined,
  priority: string | null | undefined,
): Promise<string | null> {
  if (!manager || typeof manager.query !== 'function' || !tenantId) {
    return null;
  }
  const normalized = getDefaultSlaSpec(priority).priority;
  try {
    const rows: Array<{ sla_id?: string }> = await manager.query(
      `SELECT sla_id
       FROM public.sla_policies
       WHERE tenant_id = $1::uuid AND LOWER(priority) = LOWER($2::varchar)
       ORDER BY response_minutes ASC
       LIMIT 1`,
      [tenantId, normalized],
    );
    return typeof rows?.[0]?.sla_id === 'string' ? rows[0].sla_id : null;
  } catch {
    return null;
  }
}

export interface TicketSlaSnapshot {
  response_minutes: number;
  resolution_minutes: number;
  due_at: string;
  breached: boolean;
  status: 'met' | 'breached' | 'at_risk' | 'on_track';
  remaining_minutes: number;
}

export function computeTicketSlaSnapshot(
  input: {
    created_at: Date | string;
    priority?: string | null;
    status?: string | null;
    sla_breached_at?: Date | string | null;
    sla?: { response_minutes?: number | null; resolution_minutes?: number | null } | null;
    has_agent_reply?: boolean;
  },
  now = new Date(),
): TicketSlaSnapshot {
  const fallback = getDefaultSlaSpec(input.priority);
  const responseMinutes =
    Number(input.sla?.response_minutes) > 0
      ? Number(input.sla?.response_minutes)
      : fallback.response_minutes;
  const resolutionMinutes =
    Number(input.sla?.resolution_minutes) > 0
      ? Number(input.sla?.resolution_minutes)
      : fallback.resolution_minutes;

  const createdAt =
    input.created_at instanceof Date ? input.created_at : new Date(input.created_at);
  const dueAt = new Date(createdAt.getTime() + responseMinutes * 60_000);
  const remainingMinutes = Math.floor((dueAt.getTime() - now.getTime()) / 60_000);
  const isClosed =
    input.status === 'resolved' || input.status === 'closed';
  const alreadyBreached = Boolean(input.sla_breached_at);

  let status: TicketSlaSnapshot['status'];
  if (isClosed || input.has_agent_reply) {
    status = alreadyBreached ? 'breached' : 'met';
  } else if (alreadyBreached || remainingMinutes <= 0) {
    status = 'breached';
  } else if (remainingMinutes <= Math.max(5, Math.ceil(responseMinutes * 0.25))) {
    status = 'at_risk';
  } else {
    status = 'on_track';
  }

  return {
    response_minutes: responseMinutes,
    resolution_minutes: resolutionMinutes,
    due_at: dueAt.toISOString(),
    breached: status === 'breached',
    status,
    remaining_minutes: remainingMinutes,
  };
}
