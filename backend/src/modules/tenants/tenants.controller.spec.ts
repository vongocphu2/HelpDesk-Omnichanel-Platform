import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthGuard } from '../auth/auth.guard.js';
import type { AuthUser } from '../auth/auth.service.js';
import { AuthService } from '../auth/auth.service.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { TenantsController } from './tenants.controller.js';
import { TenantsService } from './tenants.service.js';

const tenantAdmin: AuthUser = {
  user_id: '11111111-1111-4111-8111-111111111111',
  tenant_id: '22222222-2222-4222-8222-222222222222',
  full_name: 'Tenant Admin',
  email: 'tenant-admin@example.com',
  role: 'admin',
};
const platformAdmin: AuthUser = {
  ...tenantAdmin,
  user_id: '33333333-3333-4333-8333-333333333333',
  role: 'platform_admin',
};
const agent: AuthUser = { ...tenantAdmin, role: 'agent' };

describe('TenantsController RBAC', () => {
  let app: INestApplication;
  const service = {
    list: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue({ tenant: {}, api_key: 'one-time-key' }),
  };

  beforeEach(async () => {
    service.list.mockClear();
    service.create.mockClear();
    const module = await Test.createTestingModule({
      controllers: [TenantsController],
      providers: [
        AuthGuard,
        RolesGuard,
        {
          provide: AuthService,
          useValue: {
            authenticate: vi.fn(async (token: string) => {
              const users: Record<string, AuthUser> = {
                admin: tenantAdmin,
                platform: platformAdmin,
                agent,
              };
              const user = users[token];
              if (!user) throw new UnauthorizedException();
              return user;
            }),
          },
        },
        { provide: TenantsService, useValue: service },
      ],
    }).compile();

    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('denies staff roles without Shop administration access', async () => {
    await request(app.getHttpServer())
      .get('/tenants')
      .set('Authorization', 'Bearer agent')
      .expect(403);

    expect(service.list).not.toHaveBeenCalled();
  });

  it('allows a tenant admin to list only through their authenticated context', async () => {
    await request(app.getHttpServer())
      .get('/tenants')
      .set('Authorization', 'Bearer admin')
      .expect(200);

    expect(service.list).toHaveBeenCalledWith(tenantAdmin);
  });

  it('restricts Shop creation to platform admins', async () => {
    await request(app.getHttpServer())
      .post('/tenants')
      .set('Authorization', 'Bearer admin')
      .send({ name: 'New Shop', slug: 'new-shop' })
      .expect(403);

    await request(app.getHttpServer())
      .post('/tenants')
      .set('Authorization', 'Bearer platform')
      .send({ name: 'New Shop', slug: 'new-shop' })
      .expect(201);

    expect(service.create).toHaveBeenCalledWith({
      name: 'New Shop',
      slug: 'new-shop',
    });
  });
});
