import { describe, expect, it, vi } from 'vitest';
import { isVerifiedOrderSnapshot, resolveVerifiedShopOrder } from './shop-order-lookup.js';

const order = {
  external_order_id: 'DH-901',
  product_name: 'Blazer',
  quantity: 1,
  total_amount: '450000.00',
  currency: 'VND',
  order_status: 'PENDING',
};

describe('resolveVerifiedShopOrder', () => {
  it('requires a verified customer binding before querying orders', async () => {
    const query = vi.fn();
    await expect(resolveVerifiedShopOrder({ query } as never, 'shop-a', null, 'DH-901')).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('scopes every lookup by shop and verified customer, including duplicate order codes', async () => {
    const orders = [
      { tenant: 'shop-a', owner: 'customer-a', ...order },
      { tenant: 'shop-b', owner: 'customer-a', ...order, product_name: 'Shirt' },
    ];
    const query = vi.fn(async (sql: string, [tenant, owner]: [string, string, string]) => {
      expect(sql).toContain('tenant_id = $1');
      expect(sql).toContain('external_customer_id = $2');
      expect(sql).toContain('regexp_split_to_array');
      return orders.filter((candidate) => candidate.tenant === tenant && candidate.owner === owner)
        .map(({ tenant: _tenant, owner: _owner, ...matchingOrder }) => matchingOrder);
    });
    const manager = { query } as never;
    await expect(resolveVerifiedShopOrder(manager, 'shop-a', 'customer-b', 'DH-901')).resolves.toBeNull();
    await expect(resolveVerifiedShopOrder(manager, 'shop-a', 'customer-a', 'DH-901')).resolves.toEqual({
      ...order, total_amount: 450000,
    });
    await expect(resolveVerifiedShopOrder(manager, 'shop-b', 'customer-a', 'DH-901')).resolves.toMatchObject({
      product_name: 'Shirt',
    });
    expect(query).toHaveBeenLastCalledWith(expect.any(String), ['shop-b', 'customer-a', 'DH-901']);
  });
});

describe('isVerifiedOrderSnapshot', () => {
  it('keeps staff-linked order snapshots and excludes legacy lookup snapshots', () => {
    expect(isVerifiedOrderSnapshot(order)).toBe(true);
    expect(isVerifiedOrderSnapshot({ ...order, external_customer_id: 'unverified' })).toBe(false);
  });
});
