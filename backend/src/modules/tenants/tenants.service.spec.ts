import { describe, it, expect, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { TenantsService } from './tenants.service.js';

describe('TenantsService', () => {
  it('createTenant sinh site_key và api_key duy nhất cho Shop mới', async () => {
    const repo = {
      findOne: vi.fn().mockResolvedValue(null),
      create: vi.fn((val) => ({ tenant_id: 't-1', ...val })),
      save: vi.fn(async (val) => val),
    };

    const service = new TenantsService(repo as never);
    const tenant = await service.createTenant({
      name: 'Shop Alpha',
      slug: 'Shop-Alpha',
    });

    expect(tenant.slug).toBe('shop-alpha');
    expect(tenant.site_key).toMatch(/^sk_[0-9a-f]{32}$/);
    expect(tenant.api_key).toMatch(/^ak_[0-9a-f]{32}$/);
  });

  it('ném ConflictException khi slug đã tồn tại', async () => {
    const repo = {
      findOne: vi.fn().mockResolvedValue({ tenant_id: 'existing' }),
    };

    const service = new TenantsService(repo as never);
    await expect(
      service.createTenant({ name: 'Shop A', slug: 'shop-a' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rotateKeys sinh cặp khóa mới và ném NotFoundException nếu không thấy Shop', async () => {
    const existing = {
      tenant_id: 't-1',
      site_key: 'sk_old',
      api_key: 'ak_old',
    };
    const repo = {
      findOne: vi.fn().mockResolvedValueOnce(existing).mockResolvedValueOnce(null),
      save: vi.fn(async (val) => val),
    };

    const service = new TenantsService(repo as never);
    const rotated = await service.rotateKeys('t-1');
    expect(rotated.site_key).not.toBe('sk_old');
    expect(rotated.api_key).not.toBe('ak_old');

    await expect(service.rotateKeys('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
