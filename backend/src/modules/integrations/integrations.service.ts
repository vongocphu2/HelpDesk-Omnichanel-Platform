import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { withTenant } from '../../database/with-tenant.js';
import type { SyncOrderDto } from './dto/sync-order.dto.js';

export interface SyncOrderResult {
  external_order_id: string;
  external_customer_id: string;
  order_status: string;
}

@Injectable()
export class IntegrationsService {
  constructor(private readonly dataSource: DataSource) {}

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
}
