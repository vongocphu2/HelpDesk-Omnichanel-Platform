import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const api = `http://127.0.0.1:${process.env.PORT || 3316}/api/v1`;
const mailbox = 'http://127.0.0.1:58026/api/v1';
const password = process.env.AUTH_TEST_PASSWORD;
assert.ok(password && process.env.DB_DATABASE === 'helpdesk_s6_test', 'Load the local demo .env');
let token;
async function request(path, data) {
  const response = await fetch(api + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: data && JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
  });
  assert.ok(response.ok, `${path} returned HTTP ${response.status}`);
  return response.json();
}

token = (await request('/auth/login', { email: 'admin@example.com', password })).data.access_token;
const readiness = await request('/ai/triage/status');
assert.ok(readiness.ready && readiness.provider === 'gemini', 'Enable Gemini for this demo');
for (const [name, subject, description] of [
  ['agent', 'Giao dịch bị trừ tiền hai lần', 'Tôi bị trừ tiền hai lần, nhờ kiểm tra giao dịch khẩn cấp.'],
  ['faq', 'Giờ làm việc', 'Cho tôi hỏi giờ làm việc của bộ phận hỗ trợ từ thứ Hai đến thứ Sáu?'],
]) {
  const address = `${name}-${randomUUID()}@example.test`;
  const { data: created } = await request('/tickets', {
    customer_name: 'Sprint Six QA', customer_email: address, subject, description, channel_type: 'web',
  });
  const route = `/tickets/${created.ticket_code}`;
  console.log(`Created ${created.ticket_code}: ${subject}`);
  let ticket;
  for (let i = 0; i < 90; i++) {
    ticket = (await request(route)).data;
    if (['completed', 'failed'].includes(ticket.ai_status)) break;
    await sleep(1000);
  }
  assert.equal(ticket.ai_status, 'completed', ticket.ai_error ?? 'Worker did not complete');
  const { data: history } = await request(route + '/conversation');
  const replies = history.messages.filter(message => message.sender_type === 'ai');
  const response = await fetch(mailbox + '/search?query=' + encodeURIComponent('to:' + address));
  assert.equal(response.status, 200);
  const mail = (await response.json()).messages;
  if (name === 'agent') {
    assert.equal(ticket.priority, 'urgent');
    assert.equal(ticket.auto_pilot_action, 'escalated_to_agent');
    assert.ok(!['closed', 'resolved'].includes(ticket.status));
    assert.equal(replies.length, 0);
    assert.equal(mail.length, 0);
  } else {
    assert.equal(ticket.auto_pilot_action, 'auto_resolved', ticket.ai_reason);
    assert.equal(ticket.status, 'resolved');
    assert.equal(replies.length, 1);
    assert.equal(mail.length, 1);
    assert.ok(mail[0].Subject.includes(created.ticket_code));
    const envelope = await (await fetch(mailbox + '/message/' + mail[0].ID)).json();
    assert.equal(envelope.Text.trim().replaceAll('\r\n', '\n'), replies[0].content.trim().replaceAll('\r\n', '\n'));
  }
  console.log(`PASS ${created.ticket_code}: ${ticket.auto_pilot_action}, priority=${ticket.priority}, mail=${mail.length}`);
}
