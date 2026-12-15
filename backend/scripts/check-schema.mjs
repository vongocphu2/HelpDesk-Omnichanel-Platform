import pg from 'pg';
import { config } from 'dotenv';

config({ path: '.env' });

const client = new pg.Client({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USERNAME || 'postgres',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE || 'helpdesk_db',
});

async function checkSchema() {
  await client.connect();
  console.log('✅ Kết nối database thành công\n');

  try {
    // Kiểm tra cấu trúc bảng tickets
    const ticketsColumns = await client.query(`
      SELECT column_name, data_type 
      FROM information_schema.columns 
      WHERE table_name = 'tickets'
      ORDER BY ordinal_position
    `);
    console.log('=== TICKETS TABLE COLUMNS ===');
    ticketsColumns.rows.forEach(r => console.log(`  ${r.column_name} (${r.data_type})`));

    // Kiểm tra cấu trúc bảng users
    const usersColumns = await client.query(`
      SELECT column_name, data_type 
      FROM information_schema.columns 
      WHERE table_name = 'users'
      ORDER BY ordinal_position
    `);
    console.log('\n=== USERS TABLE COLUMNS ===');
    usersColumns.rows.forEach(r => console.log(`  ${r.column_name} (${r.data_type})`));

    // Lấy 5 ticket gần nhất
    const recentTickets = await client.query(`
      SELECT t.ticket_code, t.status, u.email as customer_email, u.full_name as customer_name
      FROM tickets t
      JOIN users u ON t.customer_id = u.user_id
      ORDER BY t.created_at DESC
      LIMIT 10
    `);
    console.log('\n=== 10 TICKET GẦN NHẤT ===');
    recentTickets.rows.forEach(r => 
      console.log(`  ${r.ticket_code} | ${r.customer_email} | ${r.customer_name} | ${r.status}`)
    );

  } finally {
    await client.end();
  }
}

checkSchema();
