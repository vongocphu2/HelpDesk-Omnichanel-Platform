import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { withTenant } from '../../database/with-tenant.js';
import type { DashboardSummaryQueryDto } from './dto/dashboard-summary-query.dto.js';

export interface DashboardChannelCount {
  channel: string;
  count: number;
}

export interface DashboardSentimentCount {
  label: string;
  count: number;
}

export interface DashboardSlaSummary {
  eligible: number;
  met: number;
  rate_percent: number | null;
  avg_first_response_minutes: number | null;
}

export interface DashboardSummaryResult {
  total_tickets: number;
  urgent_tickets: number;
  ai_urgent_bumped_tickets: number;
  by_channel: DashboardChannelCount[];
  by_sentiment: DashboardSentimentCount[];
  sla: DashboardSlaSummary;
}

interface TotalsRow {
  total_tickets: number | string;
  urgent_tickets: number | string;
  ai_urgent_bumped_tickets: number | string;
}

interface ChannelRow {
  channel: string;
  count: number | string;
}

interface SentimentRow {
  label: string;
  count: number | string;
}

interface SlaRow {
  eligible: number | string;
  met: number | string;
  avg_first_response_minutes: number | string | null;
}

function validateCalendarDate(value: string, field: 'from' | 'to'): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    throw new BadRequestException(
      `Tham số ${field} phải theo định dạng YYYY-MM-DD`,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new BadRequestException(`Ngày ${field} không hợp lệ: ${value}`);
  }
  return value.trim();
}

@Injectable()
export class DashboardService {
  constructor(private readonly dataSource: DataSource) {}

  async getSummary(
    tenantId: string,
    query: DashboardSummaryQueryDto = {},
    actor?: { userId?: string | null; role?: string | null },
  ): Promise<DashboardSummaryResult> {
    const fromDate = query.from ? validateCalendarDate(query.from, 'from') : null;
    const toDate = query.to ? validateCalendarDate(query.to, 'to') : null;

    if (fromDate && toDate && fromDate > toDate) {
      throw new BadRequestException(
        'Ngày bắt đầu (from) không được lớn hơn ngày kết thúc (to)',
      );
    }

    const isAgentScope =
      actor?.role?.toLowerCase() === 'agent' && Boolean(actor.userId);
    const agentFilterSql = isAgentScope
      ? ` AND (t.assigned_agent_id = $4::uuid OR EXISTS (
            SELECT 1 FROM public.ticket_collaborators tc
            WHERE tc.ticket_id = t.ticket_id
              AND tc.tenant_id = $1
              AND tc.user_id = $4::uuid
          ))`
      : '';

    return withTenant(this.dataSource, tenantId, async (manager) => {
      const params = isAgentScope
        ? [tenantId, fromDate, toDate, actor!.userId]
        : [tenantId, fromDate, toDate];

      const totalsRows: TotalsRow[] = await manager.query(
        `
          SELECT
            COUNT(*)::int AS total_tickets,
            COUNT(*) FILTER (WHERE t.priority = 'urgent')::int AS urgent_tickets,
            COUNT(*) FILTER (WHERE t.is_urgent_bumped = true)::int AS ai_urgent_bumped_tickets
          FROM public.tickets t
          WHERE t.tenant_id = $1
            AND ($2::date IS NULL OR t.created_at >= ($2::date)::timestamp)
            AND ($3::date IS NULL OR t.created_at < (($3::date) + interval '1 day')::timestamp)${agentFilterSql}
        `,
        params,
      );

      const channelRows: ChannelRow[] = await manager.query(
        `
          SELECT
            c.channel_type AS channel,
            COUNT(*)::int AS count
          FROM public.tickets t
          INNER JOIN public.channels c
            ON c.channel_id = t.channel_id
           AND c.tenant_id = t.tenant_id
          WHERE t.tenant_id = $1
            AND ($2::date IS NULL OR t.created_at >= ($2::date)::timestamp)
            AND ($3::date IS NULL OR t.created_at < (($3::date) + interval '1 day')::timestamp)${agentFilterSql}
          GROUP BY c.channel_type
          ORDER BY count DESC, c.channel_type ASC
        `,
        params,
      );

      const sentimentRows: SentimentRow[] = await manager.query(
        `
          SELECT
            COALESCE(NULLIF(trim(t.sentiment_label), ''), 'unclassified') AS label,
            COUNT(*)::int AS count
          FROM public.tickets t
          WHERE t.tenant_id = $1
            AND ($2::date IS NULL OR t.created_at >= ($2::date)::timestamp)
            AND ($3::date IS NULL OR t.created_at < (($3::date) + interval '1 day')::timestamp)${agentFilterSql}
          GROUP BY label
          ORDER BY count DESC, label ASC
        `,
        params,
      );

      const slaRows: SlaRow[] = await manager.query(
        `
          WITH filtered_tickets AS (
            SELECT t.ticket_id, t.tenant_id, t.created_at, t.priority, t.sla_id
            FROM public.tickets t
            WHERE t.tenant_id = $1
              AND ($2::date IS NULL OR t.created_at >= ($2::date)::timestamp)
              AND ($3::date IS NULL OR t.created_at < (($3::date) + interval '1 day')::timestamp)${agentFilterSql}
          ),
          ticket_sla AS (
            SELECT
              ft.ticket_id,
              ft.created_at,
              COALESCE(sp_direct.response_minutes, sp_priority.response_minutes) AS response_minutes,
              (
                SELECT MIN(m.created_at)
                FROM public.ticket_messages m
                WHERE m.ticket_id = ft.ticket_id
                  AND m.tenant_id = ft.tenant_id
                  AND (
                    m.sender_type = 'agent'
                    OR (m.sender_type = 'ai' AND COALESCE(m.is_ai_draft, false) = false)
                  )
              ) AS first_agent_reply_at
            FROM filtered_tickets ft
            LEFT JOIN public.sla_policies sp_direct
              ON sp_direct.sla_id = ft.sla_id
             AND sp_direct.tenant_id = ft.tenant_id
            LEFT JOIN LATERAL (
              SELECT sp.response_minutes
              FROM public.sla_policies sp
              WHERE sp.tenant_id = ft.tenant_id
                AND LOWER(sp.priority) = LOWER(ft.priority)
              ORDER BY sp.response_minutes ASC
              LIMIT 1
            ) sp_priority ON ft.sla_id IS NULL
          )
          SELECT
            COUNT(*) FILTER (
              WHERE response_minutes IS NOT NULL
                AND response_minutes > 0
                AND (
                  first_agent_reply_at IS NOT NULL
                  OR LOCALTIMESTAMP > created_at + make_interval(mins => response_minutes)
                )
            )::int AS eligible,
            COUNT(*) FILTER (
              WHERE response_minutes IS NOT NULL
                AND response_minutes > 0
                AND first_agent_reply_at IS NOT NULL
                AND first_agent_reply_at <= created_at + make_interval(mins => response_minutes)
            )::int AS met,
            ROUND(
              (
                AVG(EXTRACT(EPOCH FROM (first_agent_reply_at - created_at)) / 60.0)
                FILTER (WHERE first_agent_reply_at IS NOT NULL AND first_agent_reply_at >= created_at)
              )::numeric,
              1
            )::float AS avg_first_response_minutes
          FROM ticket_sla
        `,
        params,
      );

      const totals = totalsRows[0] ?? {
        total_tickets: 0,
        urgent_tickets: 0,
        ai_urgent_bumped_tickets: 0,
      };
      const slaRow = slaRows[0] ?? {
        eligible: 0,
        met: 0,
        avg_first_response_minutes: null,
      };
      const eligible = Number(slaRow.eligible ?? 0);
      const met = Number(slaRow.met ?? 0);
      const ratePercent =
        eligible === 0 ? null : Math.round((met / eligible) * 10000) / 100;
      const avgFirstResponseMinutes =
        slaRow.avg_first_response_minutes == null
          ? null
          : Number(slaRow.avg_first_response_minutes);

      return {
        total_tickets: Number(totals.total_tickets ?? 0),
        urgent_tickets: Number(totals.urgent_tickets ?? 0),
        ai_urgent_bumped_tickets: Number(totals.ai_urgent_bumped_tickets ?? 0),
        by_channel: channelRows.map((row) => ({
          channel: row.channel,
          count: Number(row.count),
        })),
        by_sentiment: sentimentRows.map((row) => ({
          label: row.label,
          count: Number(row.count),
        })),
        sla: {
          eligible,
          met,
          rate_percent: ratePercent,
          avg_first_response_minutes: avgFirstResponseMinutes,
        },
      };
    });
  }
}
