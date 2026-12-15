import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../auth/auth.service.js';
import { TenantsService } from './tenants.service.js';

const tenantId = '11111111-1111-4111-8111-111111111111';
const otherTenantId = '22222222-2222-4222-8222-222222222222';
const apiKeyHash = 'stored-api-key-hash';

function setup() {
  const tenant = {
    tenant_id: tenantId,
    name: 'Shop A',
    slug: 'shop-a',
    site_key: 'pk_original',
    api_key_hash: apiKeyHash,
    status: 'active',
  };
  const repository = {
    create: vi.fn((value) => ({ ...value })),
    find: vi.fn().mockResolvedValue([tenant]),
    findOne: vi.fn().mockResolvedValue({ ...tenant }),
    save: vi.fn(async (value) => value),
  };
  const service = new TenantsService(repository as never);
  const admin: AuthUser = {
    user_id: '33333333-3333-4333-8333-333333333333',
    tenant_id: tenantId,
    full_name: 'Shop Admin',
    email: 'admin@example.com',
    role: 'admin',
  };
  const platformAdmin: AuthUser = {
    ...admin,
    role: 'platform_admin',
  };
  return { service, repository, tenant, admin, platformAdmin };
}

describe('TenantsService', () => {
  it('limits tenant admins to their Shop and never returns the API key hash', async () => {
    const { service, repository, admin } = setup();

    const shops = await service.list(admin);

    expect(repository.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: tenantId } }),
    );
    expect(shops).toEqual([
      expect.objectContaining({
        tenant_id: tenantId,
        name: 'Shop A',
        slug: 'shop-a',
        site_key: 'pk_original',
        status: 'active',
        api_key_configured: true,
        plan_tier: 'free',
        plan_billing_cycle: 'monthly',
        requested_plan_tier: null,
        requested_billing_cycle: null,
        upgrade_requested_at: null,
      }),
    ]);
    expect(JSON.stringify(shops)).not.toContain(apiKeyHash);
  });

  it('lets platform admins list all Shops', async () => {
    const { service, repository, platformAdmin } = setup();

    await service.list(platformAdmin);

    expect(repository.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} }),
    );
  });

  it('creates a Shop with a public site key and a hashed, one-time API key', async () => {
    const { service, repository } = setup();

    const result = await service.create({ name: 'New Shop', slug: 'new-shop' });

    expect(result.tenant.site_key).toMatch(/^pk_/);
    expect(result.api_key).toMatch(/^hd_live_/);
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        api_key_hash: createHash('sha256')
          .update(result.api_key, 'utf8')
          .digest('hex'),
      }),
    );
    expect(result.tenant).not.toHaveProperty('api_key_hash');
  });

  it('rotates the API key and persists only its hash', async () => {
    const { service, repository, admin } = setup();

    const result = await service.rotateApiKey(tenantId, admin);

    expect(result.api_key).toMatch(/^hd_live_/);
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        api_key_hash: createHash('sha256')
          .update(result.api_key, 'utf8')
          .digest('hex'),
      }),
    );
    expect(result.tenant).not.toHaveProperty('api_key_hash');
  });

  it('rotates the public site key and returns the replacement', async () => {
    const { service, repository, admin } = setup();

    const result = await service.rotateSiteKey(tenantId, admin);

    expect(result.site_key).toMatch(/^pk_/);
    expect(result.site_key).not.toBe('pk_original');
    expect(result.tenant.site_key).toBe(result.site_key);
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({ site_key: result.site_key }),
    );
  });

  it('does not allow tenant admins to access another Shop', async () => {
    const { service, repository, admin } = setup();

    await expect(service.get(otherTenantId, admin)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repository.findOne).not.toHaveBeenCalled();
  });

  it('prevents a platform admin from deactivating their own Shop', async () => {
    const { service, repository, platformAdmin } = setup();

    await expect(
      service.deactivate(tenantId.toUpperCase(), platformAdmin),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.findOne).not.toHaveBeenCalled();
  });

  it('prevents deactivating the current Shop through the update endpoint', async () => {
    const { service, repository, platformAdmin } = setup();

    await expect(
      service.update(tenantId, { status: 'inactive' }, platformAdmin),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.findOne).not.toHaveBeenCalled();
  });

  it('prevents tenant admins from changing Shop status', async () => {
    const { service, repository, admin } = setup();

    await expect(
      service.update(tenantId, { status: 'inactive' }, admin),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.findOne).not.toHaveBeenCalled();
  });
});
