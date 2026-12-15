import type { EntityManager } from 'typeorm';

interface ShopOrderRow {
  external_order_id: string;
  product_name: string;
  quantity: number | string;
  total_amount: number | string;
  currency: string;
  order_status: string;
}

/** Task 6.4's staff link and the verified lookup both store order-only snapshots. */
export function isVerifiedOrderSnapshot(
  snapshot: Record<string, unknown> | null | undefined,
): snapshot is Record<string, unknown> {
  return typeof snapshot?.external_order_id === 'string' &&
    snapshot.external_order_id.length > 0 &&
    !Object.hasOwn(snapshot, 'customer_name') &&
    !Object.hasOwn(snapshot, 'external_customer_id');
}

/** Call within the tenant transaction using the sender's verified customer binding. */
export async function resolveVerifiedShopOrder(
  manager: EntityManager,
  tenantId: string,
  verifiedCustomerId: string | null | undefined,
  text: string,
) {
  if (!tenantId || !verifiedCustomerId || !text.trim()) return null;

  const [row]: ShopOrderRow[] = await manager.query(
    `
      SELECT external_order_id, product_name, quantity, total_amount, currency, order_status
      FROM public.shop_orders
      WHERE tenant_id = $1
        AND external_customer_id = $2
        AND upper(external_order_id) = ANY(regexp_split_to_array(upper($3), '[^[:alnum:]_-]+'))
      ORDER BY length(external_order_id) DESC, external_order_id
      LIMIT 1
    `,
    [tenantId, verifiedCustomerId, text],
  );
  return row ? { ...row, quantity: Number(row.quantity), total_amount: Number(row.total_amount) } : null;
}
