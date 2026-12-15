// Reprocess all tickets through the AI auto‑pilot pipeline
// Run with: npx ts-node scripts/reprocess-all-tickets.ts
// Ensure the backend is running and the .env variables are set.

import { Client } from 'pg';

// DB connection – adjust if you use different credentials
const client = new Client({
  host: 'localhost',
  port: 5432,
  user: 'postgres',
  password: 'postgres',
  database: 'helpdesk_db',
});

async function processTicket(ticketId: string) {
  // Call the NestJS service via HTTP endpoint (adjust URL if needed)
  // Assuming an endpoint POST /api/auto-pilot/process/:id exists
  const fetch = (await import('node-fetch')).default;
  const url = `http://localhost:3000/api/auto-pilot/process/${ticketId}`;
  try {
    const res = await fetch(url, { method: 'POST' });
    const data = await res.json();
    console.log(`[AUTO-PILOT] ticket=${ticketId} result=${data.status}`);
  } catch (e) {
    console.error(`[ERROR] ticket=${ticketId}`, e);
  }
}

async function main() {
  await client.connect();
  // Select tickets that are not yet auto‑resolved or have failed
  const { rows } = await client.query(
    `SELECT ticket_id FROM tickets WHERE is_auto_resolved = false OR ai_status <> 'completed'`
  );
  console.log(`Found ${rows.length} tickets to re‑process`);

  for (const row of rows) {
    await processTicket(row.ticket_id);
    // Small delay to avoid rate‑limit throttling
    await new Promise(r => setTimeout(r, 200));
  }

  await client.end();
  console.log('Re‑process finished');
}

main().catch(err => {
  console.error('Fatal error', err);
  process.exit(1);
});
