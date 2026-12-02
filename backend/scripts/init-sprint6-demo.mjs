import assert from 'node:assert/strict';
import { DataSource } from 'typeorm';
import * as entities from '../dist/database/entities/index.js';
import { EmailProcessedMessage } from '../dist/modules/email/email-processed.entity.js';
import { TelegramProcessedUpdate } from '../dist/modules/telegram/telegram-processed-update.entity.js';
import { AddRoundRobinState1794700800000 } from '../dist/database/migrations/1794700800000-AddRoundRobinState.js';
import { AddAutoPilot1795737600000 } from '../dist/database/migrations/1795737600000-AddAutoPilot.js';

const { DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD, DB_DATABASE } = process.env;
assert.ok(['localhost', '127.0.0.1'].includes(DB_HOST) && DB_DATABASE === 'helpdesk_s6_test',
  'Use the local Sprint 6 demo database.');
const db = new DataSource({
  type: 'postgres', host: DB_HOST, port: Number(DB_PORT), database: DB_DATABASE,
  username: DB_USERNAME, password: DB_PASSWORD,
  entities: [...Object.values(entities), EmailProcessedMessage, TelegramProcessedUpdate],
});
await db.initialize();
try {
  const [{ count }] = await db.query("SELECT count(*) FROM pg_tables WHERE schemaname = 'public'");
  if (Number(count) === 0) await db.synchronize();
  await db.transaction(async manager => {
    const [{ state }] = await manager.query("SELECT to_regclass('public.round_robin_state') AS state");
    if (!state) await new AddRoundRobinState1794700800000().up(manager.queryRunner);
    await new AddAutoPilot1795737600000().up(manager.queryRunner);
  });
  console.log('Sprint 6 demo schema ready');
} finally {
  await db.destroy();
}
