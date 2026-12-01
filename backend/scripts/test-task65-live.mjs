import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hash } from 'bcryptjs';
import dataSource from '../dist/database/data-source.js';

const db = process.env.DB_DATABASE;
assert.match(db ?? '', /^helpdesk_task6[34]_[0-9_]+$/, 'Select the Task 6.3/6.4 test database');
const base = new URL(process.env.API_PREFIX || '/api/v1', `http://127.0.0.1:${Number(process.env.PORT || 3000)}`);
const password = randomBytes(24).toString('hex');
const passwordHash = await hash(password, 10);
const shops = ['A', 'B'].map(label => {
  const id = randomUUID();
  return {
    label, id, slug: 'test64-' + id, email: id + '@test.invalid',
    api: 'sk_' + randomBytes(32).toString('hex'), site: 'pk_' + randomUUID(),
    customer: randomUUID(), channel: randomUUID(), ticket: randomUUID(),
  };
});
const [a, b] = shops;

async function request(method, path, headers, body, expected = 200) {
  const res = await fetch(base.href + path, {
    method, headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  assert.equal(res.status, expected, `${method} ${path}: HTTP ${res.status}, expected ${expected}`);
  return res.json();
}

function sync(shop, customer = 'CUST-64', headers = { 'X-API-Key': shop.api }, expected = 200) {
  return request('POST', '/integrations/sync', headers, {
    external_customer_id: customer, external_order_id: 'DH-901',
    customer_name: 'Test customer', product_name: 'Product ' + shop.label,
    quantity: 1, total_amount: 100, currency: 'VND', order_status: 'PENDING',
  }, expected);
}

await dataSource.initialize();
let seeded = false;
try {
  await dataSource.transaction(async manager => {
    const [{ name }] = await manager.query('SELECT current_database() AS name');
    assert.equal(name, db);
    const [migration] = await manager.query('SELECT name FROM public.typeorm_migrations WHERE name = $1',
      ['AddShopOrders1796100000000']);
    assert.ok(migration, 'Apply AddShopOrders on the test database first');
    for (const shop of shops) {
      await manager.query("SELECT set_config('app.current_tenant_id', $1, true)", [shop.id]);
      await manager.query(`INSERT INTO public.tenants (tenant_id,name,slug,site_key,api_key_hash)
        VALUES ($1,$2,$3,$4,$5)`, [shop.id, shop.label, shop.slug, shop.site, createHash('sha256').update(shop.api).digest('hex')]);
      await manager.query(`INSERT INTO public.users (tenant_id, full_name, email, password_hash, role_id)
        VALUES ($1,'Test agent',$2,$3,(SELECT role_id FROM public.roles WHERE lower(role_name)='agent'))`,
        [shop.id, shop.email, passwordHash]);
      await manager.query(`INSERT INTO public.users (tenant_id,user_id,full_name,external_customer_id,role_id)
        VALUES ($1,$2,'Test customer','CUST-64',(SELECT role_id FROM public.roles WHERE lower(role_name)='customer'))`,
        [shop.id, shop.customer]);
      await manager.query(`INSERT INTO public.channels (tenant_id,channel_id,channel_name,channel_type)
        VALUES ($1,$2,'Test Web','web')`, [shop.id, shop.channel]);
      await manager.query(`INSERT INTO public.tickets (tenant_id,ticket_id,ticket_code,customer_id,channel_id,subject,ai_status)
        VALUES ($1,$2,$3,$4,$5,'Task 6.4','completed')`,
        [shop.id, shop.ticket, 'T64-' + shop.ticket.slice(0,12), shop.customer, shop.channel]);
    }
  });
  seeded = true;
  for (const shop of shops) {
    const context = await request('GET', '/integrations/widget/bootstrap', { 'X-Site-Key': shop.site });
    assert.equal(context.tenant_id, shop.id);
    const login = await request('POST', '/auth/login', {}, { email: shop.email, password, shop_slug: shop.slug });
    assert.equal(login.data.user.tenant_id, shop.id);
    shop.staff = { Authorization: 'Bearer ' + login.data.access_token };
    await sync(shop);
    const list = await request('GET', '/tickets', shop.staff);
    assert.deepEqual(list.data.map(t => t.ticket_id), [shop.ticket]);
    const linked = await request('PUT', '/integrations/tickets/' + shop.ticket + '/order', shop.staff, { external_order_id: 'DH-901' });
    assert.equal(linked.order_metadata.product_name, 'Product ' + shop.label);
    const detail = await request('GET', '/tickets/' + shop.ticket, shop.staff);
    assert.equal(detail.data.order_metadata.product_name, 'Product ' + shop.label);
  }
  console.log('PASS: A/B widget bootstrap, login, inbox and order snapshot');
  await sync(a);
  await sync(a, 'OTHER-CUSTOMER', undefined, 409);
  await sync(a, 'CUST-64', { 'X-Site-Key': a.site }, 401);
  await sync(a, 'CUST-64', { 'X-API-Key': 'invalid' }, 401);
  await request('GET', '/integrations/widget/bootstrap', { 'X-Site-Key': 'invalid' }, undefined, 401);
  await request('GET', '/tickets/' + b.ticket, a.staff, undefined, 404);
  await request('GET', '/tickets/' + b.ticket + '/conversation', a.staff, undefined, 404);
  await request('PUT', '/integrations/tickets/' + b.ticket + '/order', a.staff, { external_order_id: 'DH-901' }, 404);
  await request('POST', '/integrations/sync', { 'X-API-Key': a.api }, {
    external_customer_id: 'OTHER-CUSTOMER', external_order_id: 'OTHER-ORDER',
    customer_name: 'Other customer', product_name: 'Other product', quantity: 1,
    total_amount: 200, currency: 'VND', order_status: 'PENDING',
  });
  await request('PUT', '/integrations/tickets/' + a.ticket + '/order', a.staff, { external_order_id: 'OTHER-ORDER' }, 404);
  for (const shop of shops) {
    await dataSource.transaction(async manager => {
      await manager.query("SELECT set_config('app.current_tenant_id', $1, true)", [shop.id]);
      const orders = await manager.query('SELECT external_customer_id, product_name FROM public.shop_orders WHERE tenant_id=$1 AND external_order_id=$2', [shop.id, 'DH-901']);
      assert.deepEqual(orders, [{ external_customer_id: 'CUST-64', product_name: 'Product ' + shop.label }]);
    });
  }
  console.log('PASS: retries, ownership conflict, invalid keys and tenant isolation');

  for (const shop of shops) {
    await dataSource.transaction(async manager => {
      await manager.query("SELECT set_config('app.current_tenant_id', $1, true)", [shop.id]);
      const messageId = randomUUID();
      await manager.query(`INSERT INTO public.ticket_messages
        (tenant_id, message_id, ticket_id, sender_id, sender_type, content)
        VALUES ($1,$2,$3,$4,'customer',$5)`,
        [shop.id, messageId, shop.ticket, shop.customer,
          'Don DH-901 giao nham size, toi can doi gap! Urgent, please help immediately.']);
      await manager.query(`UPDATE public.tickets SET ai_status='completed',
        ai_input_message_id=$1, auto_pilot_action=NULL WHERE ticket_id=$2 AND tenant_id=$3`,
        [messageId, shop.ticket, shop.id]);
    });
    console.log('Testing Copilot for Shop ' + shop.label + ', ticket ' + shop.ticket);
    await request('POST', '/tickets/' + shop.ticket + '/re-triage', shop.staff, {});
    const detail = (await request('GET', '/tickets/' + shop.ticket, shop.staff)).data;
    assert.equal(detail.priority, 'urgent');
    assert.equal(detail.ai_status, 'completed');
    assert.ok(detail.ai_draft_reply?.includes('DH-901'), 'Draft must contain verified order code');
    assert.equal(detail.is_auto_resolved, false);
    assert.equal(detail.auto_pilot_action, 'escalated_to_agent');
    const list = await request('GET', '/tickets', shop.staff);
    assert.equal(list.data[0].ticket_id, shop.ticket);
    const summary = await request('GET', '/dashboard/summary', shop.staff);
    assert.equal(summary.total_tickets, 1);
    assert.equal(summary.urgent_tickets, 1);
    assert.equal(summary.by_sentiment.reduce((sum, row) => sum + row.count, 0), 1);
    await dataSource.transaction(async manager => {
      await manager.query("SELECT set_config('app.current_tenant_id', $1, true)", [shop.id]);
      const [{ count }] = await manager.query(`SELECT count(*)::int AS count FROM public.ticket_messages
        WHERE tenant_id=$1 AND ticket_id=$2 AND sender_type <> 'customer'`, [shop.id, shop.ticket]);
      assert.equal(count, 0, 'AI must not send a reply');
    });
    assert.ok(Number(detail.sentiment_score) > 0,
      'Zero AI confidence: inspect backend for Gemini fallback or provider failure');
    console.log('PASS: Shop ' + shop.label + ' urgent, order draft, dashboard, no automatic reply');
    console.log('Gemini model: ' + detail.ai_model + '; ticket: ' + shop.ticket);
  }
  await request('POST', '/tickets/' + b.ticket + '/re-triage', a.staff, {}, 404);

} finally {
  try {
    if (seeded) {
      await dataSource.transaction(async manager => {
        for (const shop of shops) {
          await manager.query("SELECT set_config('app.current_tenant_id', $1, true)", [shop.id]);
          for (const table of ['ticket_messages', 'ticket_status_history', 'shop_orders', 'round_robin_state', 'tickets', 'channels', 'users', 'tenants']) {
            await manager.query(`DELETE FROM public.${table} WHERE tenant_id=$1`, [shop.id]);
          }
        }
      });
    }
  } finally {
    await dataSource.destroy();
  }
}

console.log('PASS: temporary test data cleaned');
console.log('TASK 6.5 COPILOT API: PASS');
