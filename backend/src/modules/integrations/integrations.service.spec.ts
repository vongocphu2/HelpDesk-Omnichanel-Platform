import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { IntegrationsService } from './integrations.service.js';

describe('IntegrationsService', () => {
  it('rejects an unmatched ticket/customer/order within the tenant transaction', async () => {
    const query = vi.fn().mockResolvedValue([]);
    const service = new IntegrationsService({
      transaction: (work: (manager: { query: typeof query }) => Promise<unknown>) => work({ query }),
    } as never);
    await expect(service.linkOrder('shop-a', 'ticket-a', 'order-b')).rejects.toBeInstanceOf(NotFoundException);
    expect(query.mock.calls[1][1]).toEqual(['ticket-a', 'shop-a', 'order-b']);
  });

  const sampleDto = {
    external_customer_id: 'CUST-001',
    external_order_id: 'DH-901',
    customer_name: 'Khách demo',
    product_name: 'Áo Blazer đen XL',
    quantity: 1,
    total_amount: 450000,
    currency: 'VND',
    order_status: 'PENDING',
  };

  it('sets tenant context via withTenant and returns upserted order summary', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          external_order_id: 'DH-901',
          external_customer_id: 'CUST-001',
          order_status: 'PENDING',
        },
      ]);

    const dataSource = {
      transaction: vi.fn(async (cb: (m: { query: typeof query }) => Promise<unknown>) =>
        cb({ query }),
      ),
    };

    const service = new IntegrationsService(dataSource as never);
    const result = await service.sync('tenant-a-id', sampleDto);

    expect(result).toEqual({
      external_order_id: 'DH-901',
      external_customer_id: 'CUST-001',
      order_status: 'PENDING',
    });
    expect(query).toHaveBeenNthCalledWith(
      1,
      "SELECT set_config('app.current_tenant_id', $1, true)",
      ['tenant-a-id'],
    );
    expect(query.mock.calls[1][1]).toEqual([
      'tenant-a-id',
      'DH-901',
      'CUST-001',
      'Khách demo',
      'Áo Blazer đen XL',
      1,
      450000,
      'VND',
      'PENDING',
    ]);
  });

  it('throws 409 Conflict when same order ID belongs to a different customer in the same shop', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const dataSource = {
      transaction: vi.fn(async (cb: (m: { query: typeof query }) => Promise<unknown>) =>
        cb({ query }),
      ),
    };

    const service = new IntegrationsService(dataSource as never);
    await expect(service.sync('tenant-a-id', sampleDto)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
