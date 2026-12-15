import {
  afterEach,
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import {
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AppController } from '../src/app.controller.js';
import { AppService } from '../src/app.service.js';
import { AuthGuard } from '../src/modules/auth/auth.guard.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import type { AuthUser } from '../src/modules/auth/auth.service.js';
import { RolesGuard } from '../src/modules/auth/roles.guard.js';
import { SmartReplyService } from '../src/modules/ai/smart-reply.service.js';
import { OutboundDispatcherService } from '../src/modules/tickets/outbound-dispatcher.service.js';
import { TicketsController } from '../src/modules/tickets/tickets.controller.js';
import { TicketsService } from '../src/modules/tickets/tickets.service.js';

const ASSIGNMENT_ID = '22222222-2222-4222-8222-222222222222';
const TICKET_ID = 'TK-1001';

const AUTH_USERS: Record<string, AuthUser> = {
  admin: {
    user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    tenant_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    full_name: 'Test Admin',
    email: 'admin@example.com',
    role: 'admin',
  },
  manager: {
    user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    tenant_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    full_name: 'Test Manager',
    email: 'manager@example.com',
    role: 'manager',
  },
  agent: {
    user_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    tenant_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    full_name: 'Test Agent',
    email: 'agent@example.com',
    role: 'agent',
  },
};

describe('Health API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  it('reports the PostgreSQL connection', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200)
      .expect(({ body }) => expect(body.database.status).toBe('connected'));
  });

  afterAll(async () => {
    await app?.close();
  });
});

describe('HelpDesk API (e2e)', () => {
  let app: INestApplication<App>;
  let assignTicket: ReturnType<typeof vi.fn>;
  let assignTicketRoundRobin: ReturnType<typeof vi.fn>;
  let getActiveAgents: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    assignTicket = vi.fn(async (ticketId: string, agentId: string) => ({
      ticket_id: ticketId,
      assigned_agent_id: agentId,
    }));
    assignTicketRoundRobin = vi.fn(async () => ({
      ticket_id: TICKET_ID,
      assigned_agent_id: ASSIGNMENT_ID,
    }));
    getActiveAgents = vi.fn(async () => [
      { user_id: ASSIGNMENT_ID, full_name: 'Active Agent' },
    ]);

    const authService = {
      authenticate: vi.fn(async (token: string) => {
        const user = AUTH_USERS[token];
        if (!user) {
          throw new UnauthorizedException('Invalid test token');
        }
        return user;
      }),
    };

    const moduleFixture = await Test.createTestingModule({
      controllers: [AppController, TicketsController],
      providers: [
        AppService,
        AuthGuard,
        RolesGuard,
        {
          provide: AuthService,
          useValue: authService,
        },
        {
          provide: TicketsService,
          useValue: {
            assignTicket,
            assignTicketRoundRobin,
            getActiveAgents,
          },
        },
        {
          provide: SmartReplyService,
          useValue: {},
        },
        {
          provide: OutboundDispatcherService,
          useValue: {},
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  it('serves the root endpoint', async () => {
    await request(app.getHttpServer())
      .get('/api/v1')
      .expect(200)
      .expect('Hello World!');
  });

  it('requires authentication and denies Agents assignment permissions', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/tickets/agents')
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/tickets/agents')
      .set('Authorization', 'Bearer agent')
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/tickets/${TICKET_ID}/assign`)
      .set('Authorization', 'Bearer agent')
      .send({ agent_id: ASSIGNMENT_ID })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/tickets/${TICKET_ID}/assign-round-robin`)
      .set('Authorization', 'Bearer agent')
      .send({})
      .expect(403);

    expect(getActiveAgents).not.toHaveBeenCalled();
    expect(assignTicket).not.toHaveBeenCalled();
    expect(assignTicketRoundRobin).not.toHaveBeenCalled();
  });

  it('allows Managers to list active Agents', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/tickets/agents')
      .set('Authorization', 'Bearer manager')
      .expect(200);

    expect(response.body.data).toEqual([
      { user_id: ASSIGNMENT_ID, full_name: 'Active Agent' },
    ]);
    expect(getActiveAgents).toHaveBeenCalledOnce();
  });

  it.each(['manager', 'admin'] as const)(
    'allows %s to manually assign a ticket',
    async (role) => {
      const response = await request(app.getHttpServer())
        .patch(`/api/v1/tickets/${TICKET_ID}/assign`)
        .set('Authorization', `Bearer ${role}`)
        .send({ agent_id: ASSIGNMENT_ID })
        .expect(200);

      expect(assignTicket).toHaveBeenCalledWith(
        TICKET_ID,
        ASSIGNMENT_ID,
        AUTH_USERS[role].tenant_id,
      );
      expect(response.body.data).toEqual({
        ticket_id: TICKET_ID,
        assigned_agent_id: ASSIGNMENT_ID,
      });
    },
  );

  it('rejects a malformed Agent UUID before calling the assignment service', async () => {
    await request(app.getHttpServer())
      .patch(`/api/v1/tickets/${TICKET_ID}/assign`)
      .set('Authorization', 'Bearer manager')
      .send({ agent_id: 'not-a-uuid' })
      .expect(400);

    expect(assignTicket).not.toHaveBeenCalled();
  });

  it('allows Managers to assign an unassigned ticket through Round-robin', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/v1/tickets/${TICKET_ID}/assign-round-robin`)
      .set('Authorization', 'Bearer manager')
      .send({})
      .expect(200);

    expect(assignTicketRoundRobin).toHaveBeenCalledWith(
      TICKET_ID,
      false,
      AUTH_USERS.manager.tenant_id,
    );
    expect(response.body.data.assigned_agent_id).toBe(ASSIGNMENT_ID);
  });
});
