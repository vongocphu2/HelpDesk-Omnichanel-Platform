import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { HealthController } from '../src/modules/health/health.controller.js';
import { HealthService } from '../src/modules/health/health.service.js';

const databaseName = process.env.DB_DATABASE ?? '';
const isDedicatedTestDatabase = /^helpdesk_task613_[0-9_]+$/.test(databaseName);
const testSuite = isDedicatedTestDatabase ? describe : describe.skip;

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const candidate = error as {
    code?: unknown;
    driverError?: { code?: unknown };
  };
  if (typeof candidate.code === 'string') return candidate.code;
  if (typeof candidate.driverError?.code === 'string') {
    return candidate.driverError.code;
  }
  return undefined;
}

testSuite(
  `Tenant isolation integration (${isDedicatedTestDatabase ? databaseName : 'skipped: set DB_DATABASE to helpdesk_task613_<timestamp>'})`,
  () => {
    let app: INestApplication<App> | undefined;
    let dataSource: DataSource | undefined;

    beforeAll(async () => {
      const dsModule = await import('../src/database/data-source.js');
      dataSource = dsModule.default;
      await dataSource.initialize();
      const [database] = await dataSource.query(
        'SELECT current_database() AS name',
      );
      expect(database.name).toBe(databaseName);

      await dataSource.query(
        `INSERT INTO public.roles (role_id, role_name)
         VALUES (gen_random_uuid(), 'customer')
         ON CONFLICT (role_name) DO NOTHING`,
      );
      const migration = await dataSource.query(
        'SELECT name FROM public.typeorm_migrations WHERE name = $1',
        ['AddMultiTenantRls1796000000000'],
      );
      expect(migration).toHaveLength(1);

      const moduleFixture = await Test.createTestingModule({
        controllers: [HealthController],
        providers: [
          HealthService,
          { provide: DataSource, useValue: dataSource },
        ],
      }).compile();

      app = moduleFixture.createNestApplication();
      app.setGlobalPrefix('api/v1');
      await app.init();
    });

    afterAll(async () => {
      await app?.close();
      if (dataSource?.isInitialized) await dataSource.destroy();
    });

    it('isolates Shop A and Shop B reads and writes with forced RLS', async () => {
      const runId = randomUUID();
      const roleName = `task613_probe_${runId.replaceAll('-', '')}`;
      const shopA = {
        id: randomUUID(),
        slug: `task613-a-${runId}`,
        siteKey: `pk_${randomUUID()}`,
      };
      const shopB = {
        id: randomUUID(),
        slug: `task613-b-${runId}`,
        siteKey: `pk_${randomUUID()}`,
      };
      const runner = dataSource!.createQueryRunner();

      await runner.connect();
      try {
        await runner.startTransaction();
        const [dbRole] = await runner.query(
          `SELECT rolsuper FROM pg_roles WHERE rolname = current_user`,
        );
        expect(dbRole.rolsuper).toBe(true);

        await runner.query(
          `INSERT INTO public.tenants (tenant_id, name, slug, site_key)
           VALUES ($1, 'Task 6.13 Shop A', $2, $3),
                  ($4, 'Task 6.13 Shop B', $5, $6)`,
          [
            shopA.id,
            shopA.slug,
            shopA.siteKey,
            shopB.id,
            shopB.slug,
            shopB.siteKey,
          ],
        );

        await runner.query(
          `CREATE ROLE "${roleName}" NOLOGIN NOSUPERUSER NOBYPASSRLS`,
        );
        await runner.query(`GRANT USAGE ON SCHEMA public TO "${roleName}"`);
        await runner.query(`GRANT SELECT ON public.roles TO "${roleName}"`);
        await runner.query(
          `GRANT SELECT, INSERT, UPDATE ON public.users, public.channels,
           public.tickets, public.ticket_messages TO "${roleName}"`,
        );
        await runner.query(`SET LOCAL ROLE "${roleName}"`);
        const [probeRole] = await runner.query(
          `SELECT rolsuper, rolbypassrls
           FROM pg_roles WHERE rolname = current_user`,
        );
        expect(probeRole).toEqual({ rolsuper: false, rolbypassrls: false });

        const testTickets: Array<{ tenantId: string; ticketId: string }> = [];
        for (const shop of [shopA, shopB]) {
          await runner.query(
            `SELECT set_config('app.current_tenant_id', $1, true)`,
            [shop.id],
          );
          const [customer] = await runner.query(
            `INSERT INTO public.users (full_name, role_id, external_customer_id)
             VALUES ('Task 6.13 customer',
               (SELECT role_id FROM public.roles WHERE lower(role_name) = 'customer'),
               'CUST-613')
             RETURNING user_id`,
          );
          const [channel] = await runner.query(
            `INSERT INTO public.channels (channel_name, channel_type)
             VALUES ('Task 6.13 Web', 'web')
             RETURNING channel_id`,
          );
          const [ticket] = await runner.query(
            `INSERT INTO public.tickets (ticket_code, customer_id, channel_id, subject)
             VALUES ($1, $2, $3, 'Task 6.13 tenant isolation')
             RETURNING ticket_id`,
            [
              `T613-${shop.id.slice(0, 12)}`,
              customer.user_id,
              channel.channel_id,
            ],
          );
          await runner.query(
            `INSERT INTO public.ticket_messages (ticket_id, sender_type, content)
             VALUES ($1, 'customer', 'Task 6.13 RLS fixture')`,
            [ticket.ticket_id],
          );
          testTickets.push({ tenantId: shop.id, ticketId: ticket.ticket_id });
        }

        for (const [index, shop] of [shopA, shopB].entries()) {
          const ownTicket = testTickets[index];
          const otherTicket = testTickets[1 - index];
          await runner.query(
            `SELECT set_config('app.current_tenant_id', $1, true)`,
            [shop.id],
          );
          const visibleTickets = await runner.query(
            `SELECT ticket_id FROM public.tickets ORDER BY ticket_id`,
          );
          const visibleMessages = await runner.query(
            `SELECT message_id FROM public.ticket_messages`,
          );
          const visibleCustomers = await runner.query(
            `SELECT user_id FROM public.users
             WHERE external_customer_id = 'CUST-613'`,
          );
          expect(
            visibleTickets.map((row: { ticket_id: string }) => row.ticket_id),
          ).toEqual([ownTicket.ticketId]);
          expect(visibleMessages).toHaveLength(1);
          expect(visibleCustomers).toHaveLength(1);

          const crossShopUpdate = await runner.query(
            `UPDATE public.tickets SET subject = 'Cross-Shop write'
             WHERE ticket_id = $1 RETURNING ticket_id`,
            [otherTicket.ticketId],
          );
          const [updatedRows, affectedCount] =
            Array.isArray(crossShopUpdate) && Array.isArray(crossShopUpdate[0])
              ? crossShopUpdate
              : [
                  crossShopUpdate,
                  Array.isArray(crossShopUpdate) ? crossShopUpdate.length : 0,
                ];
          expect(updatedRows).toHaveLength(0);
          expect(affectedCount).toBe(0);
        }

        await runner.query(
          `SELECT set_config('app.current_tenant_id', $1, true)`,
          [shopA.id],
        );
        await runner.query('SAVEPOINT cross_shop_insert');
        let writeError: unknown;
        try {
          await runner.query(
            `INSERT INTO public.channels (tenant_id, channel_name, channel_type)
             VALUES ($1, 'Task 6.13 denied channel', 'web')`,
            [shopB.id],
          );
        } catch (error) {
          writeError = error;
        }
        await runner.query('ROLLBACK TO SAVEPOINT cross_shop_insert');
        expect(postgresErrorCode(writeError)).toBe('42501');

        await runner.rollbackTransaction();
        await runner.startTransaction();
        const [tenantContext] = await runner.query(
          `SELECT current_setting('app.current_tenant_id', true) AS value`,
        );
        expect(tenantContext.value ?? '').toBe('');
      } finally {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
        await runner.release();
      }
    });

    it('keeps API health p95 below 500ms with 10 concurrent requests', async () => {
      const durations: number[] = [];
      const server = app!.getHttpServer();

      for (let batch = 0; batch < 3; batch += 1) {
        const batchDurations = await Promise.all(
          Array.from({ length: 10 }, async () => {
            const start = performance.now();
            const response = await request(server)
              .get('/api/v1/health')
              .expect(200);
            expect(response.body.database.status).toBe('connected');
            return performance.now() - start;
          }),
        );
        durations.push(...batchDurations);
      }

      durations.sort((left, right) => left - right);
      const p95Ms = durations[Math.ceil(durations.length * 0.95) - 1];
      console.info(`GET /api/v1/health p95: ${p95Ms.toFixed(2)}ms`);
      expect(p95Ms).toBeLessThan(500);
    });
  },
);
