import { ConflictException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { withTenant } from '../../database/with-tenant.js';
import { TicketsService } from '../tickets/tickets.service.js';
import type { CreateTicketDto } from '../tickets/dto/create-ticket.dto.js';
import type { SyncOrderDto } from './dto/sync-order.dto.js';
import type { SupportedChannelType, UpsertChannelDto } from './dto/upsert-channel.dto.js';

export interface SyncOrderResult {
  external_order_id: string;
  external_customer_id: string;
  order_status: string;
}

interface ChannelRow {
  channel_id: string;
  channel_name: string;
  channel_type: SupportedChannelType;
  config_json: string | null;
}

const SECRET_CONFIG_KEYS = new Set([
  'telegram_bot_token',
  'bot_token',
  'telegram_webhook_secret',
  'webhook_secret',
  'imap_pass',
  'email_password',
  'smtp_pass',
]);

function parseConfigJson(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function readString(cfg: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = cfg[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function sanitizeChannel(row: ChannelRow) {
  const cfg = parseConfigJson(row.config_json);
  const sanitizedConfig: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cfg)) {
    if (!SECRET_CONFIG_KEYS.has(key)) {
      sanitizedConfig[key] = value;
    }
  }

  const hasBotToken = Boolean(readString(cfg, 'telegram_bot_token', 'bot_token'));
  const hasWebhookSecret = Boolean(
    readString(cfg, 'telegram_webhook_secret', 'webhook_secret'),
  );
  const hasImapPass = Boolean(readString(cfg, 'imap_pass', 'email_password'));
  const hasSmtpPass = Boolean(readString(cfg, 'smtp_pass', 'email_password'));

  const address =
    row.channel_type === 'email'
      ? readString(cfg, 'smtp_from', 'imap_user', 'email_user', 'smtp_user')
      : row.channel_type === 'telegram'
        ? readString(cfg, 'bot_username', 'telegram_bot_username')
        : null;

  const isActive =
    typeof cfg.is_active === 'boolean'
      ? cfg.is_active
      : row.channel_type === 'web'
        ? true
        : hasBotToken || hasImapPass || hasSmtpPass;

  return {
    channel_id: row.channel_id,
    channel_name: row.channel_name,
    name: row.channel_name,
    channel_type: row.channel_type,
    address,
    is_active: isActive,
    config: {
      ...sanitizedConfig,
      has_bot_token: hasBotToken,
      has_webhook_secret: hasWebhookSecret,
      has_imap_pass: hasImapPass,
      has_smtp_pass: hasSmtpPass,
    },
  };
}

@Injectable()
export class IntegrationsService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly ticketsService?: TicketsService,
  ) {}

  async createWidgetTicket(tenantId: string, dto: CreateTicketDto) {
    if (!this.ticketsService) {
      throw new ServiceUnavailableException('TicketsService chưa sẵn sàng.');
    }
    const created = await withTenant(this.dataSource, tenantId, (manager) =>
      this.ticketsService!.createFromWebForm(
        { ...dto, channel_type: 'web' },
        manager,
      ),
    );
    this.ticketsService.publishCreatedTicket(created);
    return {
      ticket_id: created.ticket_id,
      ticket_code: created.ticket_code,
      customer_id: created.customer_id,
      status: created.status,
      created_at: created.created_at,
    };
  }

  async linkOrder(tenantId: string, ticketId: string, orderId: string) {
    return withTenant(this.dataSource, tenantId, async (manager) => {
      // The customer identity comes from the stored ticket, never the request body.
      const rows = await manager.query(
        `WITH linked AS (
           UPDATE public.tickets t
           SET order_metadata = jsonb_build_object(
             'external_order_id', o.external_order_id, 'product_name', o.product_name,
             'quantity', o.quantity, 'total_amount', o.total_amount,
             'currency', o.currency, 'order_status', o.order_status
           )
           FROM public.users u JOIN public.shop_orders o
             ON o.tenant_id = u.tenant_id AND o.external_customer_id = u.external_customer_id
           WHERE t.ticket_id = $1 AND t.tenant_id = $2
             AND u.user_id = t.customer_id AND u.tenant_id = t.tenant_id
             AND o.external_order_id = $3
           RETURNING t.ticket_id, t.order_metadata
         ) SELECT * FROM linked`,
        [ticketId, tenantId, orderId],
      );
      if (!rows.length) throw new NotFoundException('Không tìm thấy đơn hàng phù hợp với ticket.');
      return rows[0];
    });
  }

  async sync(tenantId: string, dto: SyncOrderDto): Promise<SyncOrderResult> {
    return withTenant(this.dataSource, tenantId, async (manager) => {
      const rows: SyncOrderResult[] = await manager.query(
        `
          INSERT INTO public.shop_orders (
            tenant_id,
            external_order_id,
            external_customer_id,
            customer_name,
            product_name,
            quantity,
            total_amount,
            currency,
            order_status
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          ON CONFLICT (tenant_id, external_order_id) DO UPDATE SET
            customer_name = EXCLUDED.customer_name,
            product_name = EXCLUDED.product_name,
            quantity = EXCLUDED.quantity,
            total_amount = EXCLUDED.total_amount,
            currency = EXCLUDED.currency,
            order_status = EXCLUDED.order_status,
            updated_at = now()
          WHERE shop_orders.external_customer_id = EXCLUDED.external_customer_id
          RETURNING external_order_id, external_customer_id, order_status
        `,
        [
          tenantId,
          dto.external_order_id,
          dto.external_customer_id,
          dto.customer_name,
          dto.product_name,
          dto.quantity,
          dto.total_amount,
          dto.currency,
          dto.order_status,
        ],
      );

      if (rows.length === 0) {
        throw new ConflictException(
          'Mã đơn hàng đã tồn tại nhưng thuộc về một khách hàng khác trong cùng cửa hàng',
        );
      }

      return rows[0];
    });
  }

  async listChannels(tenantId: string) {
    return withTenant(this.dataSource, tenantId, async (manager) => {
      const rows: ChannelRow[] = await manager.query(
        `SELECT channel_id, channel_name, channel_type, config_json
         FROM public.channels
         WHERE tenant_id = $1
         ORDER BY channel_type ASC, channel_name ASC`,
        [tenantId],
      );
      return rows.map(sanitizeChannel);
    });
  }

  async upsertChannel(
    tenantId: string,
    dto: UpsertChannelDto,
    channelId?: string,
  ) {
    return withTenant(this.dataSource, tenantId, async (manager) => {
      let existing: ChannelRow | undefined;

      if (channelId) {
        const rows: ChannelRow[] = await manager.query(
          `SELECT channel_id, channel_name, channel_type, config_json
           FROM public.channels
           WHERE tenant_id = $1 AND channel_id = $2
           LIMIT 1`,
          [tenantId, channelId],
        );
        existing = rows[0];
        if (!existing) {
          throw new NotFoundException(`Không tìm thấy kênh: ${channelId}`);
        }
      } else {
        const rows: ChannelRow[] = await manager.query(
          `SELECT channel_id, channel_name, channel_type, config_json
           FROM public.channels
           WHERE tenant_id = $1 AND channel_type = $2
           ORDER BY channel_name ASC
           LIMIT 1`,
          [tenantId, dto.channel_type],
        );
        existing = rows[0];
      }

      const prevCfg = parseConfigJson(existing?.config_json ?? null);
      const nextCfg: Record<string, unknown> = { ...prevCfg };

      if (dto.config) {
        for (const [key, value] of Object.entries(dto.config)) {
          if (value === undefined) continue;
          if (
            SECRET_CONFIG_KEYS.has(key) &&
            typeof value === 'string' &&
            value.trim().length === 0
          ) {
            continue;
          }
          nextCfg[key] = value;
        }
      }

      if (typeof dto.is_active === 'boolean') {
        nextCfg.is_active = dto.is_active;
      }

      const defaultName =
        dto.channel_type === 'telegram'
          ? 'Telegram Bot'
          : dto.channel_type === 'email'
            ? 'Email Support'
            : 'Web Widget';
      const channelName =
        dto.channel_name?.trim() || existing?.channel_name || defaultName;
      const serializedConfig = JSON.stringify(nextCfg);

      if (existing) {
        const updated: ChannelRow[] = await manager.query(
          `UPDATE public.channels
           SET channel_name = $1,
               channel_type = $2,
               config_json = $3
           WHERE tenant_id = $4 AND channel_id = $5
           RETURNING channel_id, channel_name, channel_type, config_json`,
          [
            channelName,
            dto.channel_type,
            serializedConfig,
            tenantId,
            existing.channel_id,
          ],
        );
        return sanitizeChannel(updated[0]);
      }

      const inserted: ChannelRow[] = await manager.query(
        `INSERT INTO public.channels (
           tenant_id, channel_id, channel_name, channel_type, config_json
         )
         VALUES ($1, gen_random_uuid(), $2, $3, $4)
         RETURNING channel_id, channel_name, channel_type, config_json`,
        [tenantId, channelName, dto.channel_type, serializedConfig],
      );
      return sanitizeChannel(inserted[0]);
    });
  }
}
