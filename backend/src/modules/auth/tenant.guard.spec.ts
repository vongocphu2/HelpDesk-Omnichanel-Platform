import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TenantGuard, type TenantRequest } from './tenant.guard.js';

function createContext(headers: Record<string, string | undefined>) {
  const req = {
    get: (name: string) => {
      const target = name.toLowerCase();
      for (const [k, v] of Object.entries(headers)) {
        if (k.toLowerCase() === target) return v;
      }
      return undefined;
    },
  } as unknown as TenantRequest;

  const ctx = {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;

  return { req, ctx };
}

describe('TenantGuard', () => {
  it('resolves tenantId from active X-Site-Key when mode is site-key', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue('site-key'),
    } as unknown as Reflector;
    const tenants = {
      findOne: vi.fn().mockResolvedValue({ tenant_id: 'shop-a-uuid' }),
    };

    const guard = new TenantGuard(reflector, tenants as never);
    const { req, ctx } = createContext({ 'X-Site-Key': 'pk_shop_a' });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.tenantId).toBe('shop-a-uuid');
    expect(tenants.findOne).toHaveBeenCalledWith({
      where: { site_key: 'pk_shop_a', status: 'active' },
      select: { tenant_id: true },
    });
  });

  it('hashes X-API-Key with SHA-256 and resolves active tenantId when mode is api-key', async () => {
    const rawApiKey = 'sk_' + 'a'.repeat(64);
    const expectedHash = createHash('sha256').update(rawApiKey, 'utf8').digest('hex');

    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue('api-key'),
    } as unknown as Reflector;
    const tenants = {
      findOne: vi.fn().mockResolvedValue({ tenant_id: 'shop-b-uuid' }),
    };

    const guard = new TenantGuard(reflector, tenants as never);
    const { req, ctx } = createContext({ 'X-API-Key': rawApiKey });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.tenantId).toBe('shop-b-uuid');
    expect(tenants.findOne).toHaveBeenCalledWith({
      where: { api_key_hash: expectedHash, status: 'active' },
      select: { tenant_id: true },
    });
  });

  it('rejects Site Key when route requires api-key', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue('api-key'),
    } as unknown as Reflector;
    const tenants = { findOne: vi.fn() };

    const guard = new TenantGuard(reflector, tenants as never);
    const { ctx } = createContext({ 'X-Site-Key': 'pk_shop_a' });

    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(tenants.findOne).not.toHaveBeenCalled();
  });

  it('rejects unknown or inactive API key with 401', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue('api-key'),
    } as unknown as Reflector;
    const tenants = { findOne: vi.fn().mockResolvedValue(null) };

    const guard = new TenantGuard(reflector, tenants as never);
    const { ctx } = createContext({ 'X-API-Key': 'sk_invalid' });

    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
