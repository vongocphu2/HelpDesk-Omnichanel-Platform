// Run after `npm run build` against the dedicated PostgreSQL QA container.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { hash } from 'bcryptjs';
import { DataSource } from 'typeorm';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import * as entities from '../dist/database/entities/index.js';
import { EmailProcessedMessage } from '../dist/modules/email/email-processed.entity.js';
import { TelegramProcessedUpdate } from '../dist/modules/telegram/telegram-processed-update.entity.js';
import { AddRoundRobinState1794700800000 } from '../dist/database/migrations/1794700800000-AddRoundRobinState.js';

const port = 3044;
const password = 'Sprint4-local-QA-2026!';
Object.assign(process.env, {
  NODE_ENV: 'test',
  PORT: String(port),
  API_PREFIX: '/api/v1',
  DB_HOST: '127.0.0.1',
  DB_PORT: '5544',
  DB_USERNAME: 'postgres',
  DB_PASSWORD: 'sprint4-local-qa-only',
  DB_DATABASE: 'helpdesk_sprint4_qa',
  DB_SYNCHRONIZE: 'false',
  JWT_SECRET: randomBytes(32).toString('hex'),
  AI_TRIAGE_ENABLED: 'false',
  TELEGRAM_BOT_TOKEN: '',
  EMAIL_IMAP_HOST: '',
});

const db = new DataSource({
  type: 'postgres',
  host: '127.0.0.1',
  port: 5544,
  username: 'postgres',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  entities: [
    ...Object.values(entities),
    EmailProcessedMessage,
    TelegramProcessedUpdate,
  ],
  migrations: [AddRoundRobinState1794700800000],
  migrationsTableName: 'typeorm_migrations',
});
await db.initialize();
const existing = await db.query(
  "SELECT tablename FROM pg_tables WHERE schemaname='public'",
);
assert.equal(
  existing.length,
  0,
  'Use an empty dedicated QA database for this test',
);
await db.synchronize();
await db.runMigrations();
assert.equal(await db.showMigrations(), false);

const { User, Role, Team, Channel, Ticket } = entities;
const roleIds = {};
for (const role_name of ['admin', 'manager', 'agent', 'customer']) {
  roleIds[role_name] = (
    await db.getRepository(Role).save({ role_name })
  ).role_id;
}
const accounts = {};
const password_hash = await hash(password, 10);
for (const [name, role, status] of [
  ['admin', 'admin', 'active'],
  ['manager', 'manager', 'active'],
  ['a', 'agent', 'active'],
  ['b', 'agent', 'active'],
  ['c', 'agent', 'active'],
  ['inactive', 'agent', 'inactive'],
  ['customer', 'customer', 'active'],
]) {
  accounts[name] = await db.getRepository(User).save({
    full_name: `QA ${name.toUpperCase()}`,
    email: `${name}@sprint4.test`,
    password_hash,
    role_id: roleIds[role],
    status,
  });
}
const channel = await db
  .getRepository(Channel)
  .save({ channel_name: 'QA Web', channel_type: 'web' });
const team = await db.getRepository(Team).save({ team_name: 'Empty QA team' });
const { AppModule } = await import('../dist/app.module.js');
const app = await NestFactory.create(AppModule, { logger: ['error'] });
app.setGlobalPrefix('api/v1');
app.enableCors({ origin: true, credentials: true });
app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
await app.listen(port, '127.0.0.1');
const base = `http://127.0.0.1:${port}/api/v1`;
const tokens = {};
const checks = [];
function passed(name) {
  checks.push(name);
  console.log(`PASS ${name}`);
}
async function request(
  path,
  status,
  role = 'manager',
  body,
  method = body ? 'POST' : 'GET',
) {
  const response = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(tokens[role] ? { Authorization: `Bearer ${tokens[role]}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  assert.equal(
    response.status,
    status,
    `${method} ${path}: ${JSON.stringify(data)}`,
  );
  return data;
}
async function makeTicket(values = {}) {
  return db.getRepository(Ticket).save({
    ticket_code: `QA-${randomUUID().slice(0, 12)}`,
    customer_id: accounts.customer.user_id,
    channel_id: channel.channel_id,
    subject: 'Sprint 4 QA ticket',
    status: 'open',
    priority: 'medium',
    ai_status: 'skipped',
    ...values,
  });
}

try {
  for (const name of ['admin', 'manager', 'a']) {
    const login = await request('/auth/login', 200, 'anonymous', {
      email: accounts[name].email,
      password,
    });
    tokens[name] = login.data.access_token;
  }
  const target = await makeTicket();
  await request('/tickets/agents', 401, 'anonymous');
  await request('/tickets/agents', 403, 'a');
  await request(
    `/tickets/${target.ticket_id}/assign`,
    403,
    'a',
    { agent_id: accounts.b.user_id },
    'PATCH',
  );
  await request(
    `/tickets/${target.ticket_id}/assign-round-robin`,
    403,
    'a',
    {},
  );
  const list = await request('/tickets/agents', 200);
  assert.equal(list.data.length, 3);
  assert.ok(!JSON.stringify(list).includes('password_hash'));
  passed('RBAC denies anonymous/Agent assignment and lists only active Agents');

  await request(
    `/tickets/${target.ticket_code}/assign`,
    200,
    'manager',
    { agent_id: accounts.a.user_id },
    'PATCH',
  );
  assert.equal(
    (await request(`/tickets/${target.ticket_id}`, 200)).data.assigned_agent_id,
    accounts.a.user_id,
  );
  await request(
    `/tickets/${target.ticket_id}/assign`,
    200,
    'admin',
    { agent_id: accounts.b.user_id },
    'PATCH',
  );
  assert.equal(
    (await request(`/tickets/${target.ticket_id}`, 200)).data.assigned_agent_id,
    accounts.b.user_id,
  );
  for (const name of ['inactive', 'manager']) {
    await request(
      `/tickets/${target.ticket_id}/assign`,
      400,
      'manager',
      { agent_id: accounts[name].user_id },
      'PATCH',
    );
  }
  await request(
    `/tickets/${target.ticket_id}/assign`,
    400,
    'manager',
    { agent_id: 'invalid' },
    'PATCH',
  );
  passed(
    'Manual assignment persists across reads and rejects inactive/non-Agent targets',
  );

  const ordered = [accounts.a, accounts.b, accounts.c].sort((a, b) =>
    a.user_id.localeCompare(b.user_id),
  );
  const selected = [];
  for (let index = 0; index < 4; index++) {
    const ticket = await makeTicket();
    const result = await request(
      `/tickets/${ticket.ticket_id}/assign-round-robin`,
      200,
      'manager',
      {},
    );
    selected.push(result.data.assigned_agent_id);
    await request(
      `/tickets/${ticket.ticket_id}/assign-round-robin`,
      409,
      'manager',
      {},
    );
  }
  assert.deepEqual(selected, [
    ordered[0].user_id,
    ordered[1].user_id,
    ordered[2].user_id,
    ordered[0].user_id,
  ]);
  passed('Round-robin A/B/C/A, no overwrite of assigned tickets');

  const concurrent = await Promise.all(
    Array.from({ length: 12 }, () => makeTicket()),
  );
  const assignments = await Promise.all(
    concurrent.map((ticket) =>
      request(
        `/tickets/${ticket.ticket_id}/assign-round-robin`,
        200,
        'manager',
        {},
      ),
    ),
  );
  for (const agent of ordered)
    assert.equal(
      assignments.filter(
        (result) => result.data.assigned_agent_id === agent.user_id,
      ).length,
      4,
    );
  const same = await makeTicket();
  const responses = await Promise.all(
    [200, 409].map(() =>
      fetch(`${base}/tickets/${same.ticket_id}/assign-round-robin`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.manager}` },
      }),
    ),
  );
  assert.deepEqual(
    responses.map((response) => response.status).sort(),
    [200, 409],
  );
  passed(
    'Concurrent routing is fair, simultaneous requests for one ticket yield 200/409',
  );

  const empty = await makeTicket({ team_id: team.team_id });
  await request(
    `/tickets/${empty.ticket_id}/assign-round-robin`,
    409,
    'manager',
    {},
  );
  assert.equal(
    (await request(`/tickets/${empty.ticket_id}`, 200)).data.assigned_agent_id,
    null,
  );
  const created = await request('/tickets', 201, 'anonymous', {
    customer_name: 'QA Customer',
    customer_email: accounts.customer.email,
    subject: 'Sprint4 web intake',
    description: 'A local test request with full ticket transaction.',
  });
  assert.ok(created.data.assigned_agent_id);
  passed(
    'No-Agent team stays unassigned, real Web intake routes automatically',
  );

  await db
    .getRepository(User)
    .update({ role_id: roleIds.agent }, { status: 'inactive' });
  const waiting = await request('/tickets', 201, 'anonymous', {
    customer_name: 'QA Customer',
    customer_email: accounts.customer.email,
    subject: 'No active Agent intake',
    description: 'This ticket must remain available for later assignment.',
  });
  assert.equal(waiting.data.assigned_agent_id, null);
  await db.getRepository(User).update(
    ordered.map((agent) => agent.user_id),
    { status: 'active' },
  );
  passed('Intake with no active Agents still commits an unassigned ticket');

  const update = await request(
    `/tickets/${target.ticket_id}`,
    200,
    'a',
    { status: 'closed', priority: 'low' },
    'PATCH',
  );
  assert.ok(update.data.closed_at);
  assert.ok(
    update.data.status_history.some(
      (history) => history.changed_by === accounts.a.user_id,
    ),
  );
  assert.equal(
    (await request(`/tickets/${target.ticket_id}`, 200)).data.priority,
    'low',
  );
  await request(
    `/tickets/${target.ticket_id}`,
    200,
    'manager',
    { status: 'open' },
    'PATCH',
  );
  assert.equal(
    (await request(`/tickets/${target.ticket_id}`, 200)).data.closed_at,
    null,
  );
  passed(
    'Status/priority persist, closing/reopening and JWT history actor are correct',
  );

  for (let index = 0; index < 125; index++) {
    await makeTicket({
      subject: `QA pagination ${index}`,
      sentiment_label: index === 124 ? 'positive' : 'neutral',
      ai_status: 'completed',
      created_at: new Date(Date.now() + index * 1000),
    });
  }
  const urgent = await makeTicket({
    subject: 'OLD URGENT',
    is_urgent_bumped: true,
    priority: 'urgent',
    ai_status: 'completed',
    sentiment_label: 'frustrated',
    created_at: new Date('2026-01-01'),
  });
  const page1 = await request('/tickets?limit=10&page=1', 200);
  assert.equal(page1.data[0].ticket_id, urgent.ticket_id);
  assert.ok(page1.total > 100 && page1.totalPages > 10);
  const filtered = await request(
    '/tickets?sentiment_label=positive&status=open&priority=medium',
    200,
  );
  assert.equal(filtered.total, 1);
  const mine = await request(
    `/tickets?assigned_agent_id=${accounts.b.user_id}`,
    200,
  );
  assert.ok(
    mine.data.every(
      (ticket) => ticket.assigned_agent_id === accounts.b.user_id,
    ),
  );
  const pageLast = await request(
    `/tickets?limit=10&page=${page1.totalPages}`,
    200,
  );
  assert.ok(pageLast.data.length > 0);
  passed(
    'Server filters/pagination cover >100 tickets and old AI Urgent remains first',
  );

  const stateBefore = await db.query(
    'SELECT last_agent_id FROM round_robin_state WHERE scope_key=$1',
    ['global'],
  );
  await app.close();
  const restarted = await NestFactory.create(AppModule, { logger: ['error'] });
  restarted.setGlobalPrefix('api/v1');
  restarted.enableCors({ origin: true, credentials: true });
  restarted.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true }),
  );
  await restarted.listen(port, '127.0.0.1');
  const next = await makeTicket();
  const lastIndex = ordered.findIndex(
    (agent) => agent.user_id === stateBefore[0].last_agent_id,
  );
  const result = await request(
    `/tickets/${next.ticket_id}/assign-round-robin`,
    200,
    'manager',
    {},
  );
  assert.equal(
    result.data.assigned_agent_id,
    ordered[(lastIndex + 1) % 3].user_id,
  );
  passed('Round-robin resumes from persisted cursor after server restart');
  console.log(`PASS ${checks.length} live acceptance groups`);
  if (process.argv.includes('--serve')) {
    console.log(
      `QA server ready on ${base}. Login manager@sprint4.test / ${password}`,
    );
    await new Promise((resolve) => process.once('SIGINT', resolve));
  }
  await restarted.close();
} finally {
  await app.close();
  await db.destroy();
}
