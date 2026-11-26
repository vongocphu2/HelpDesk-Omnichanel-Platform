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

async function deleteTestTickets() {
  await client.connect();
  console.log('✅ Kết nối database thành công');

  try {
    await client.query('BEGIN');

    // Tìm ticket_id cần xóa (join với users để lấy email)
    const findTickets = await client.query(`
      SELECT t.ticket_id, t.ticket_code, u.email, u.full_name
      FROM tickets t
      JOIN users u ON t.customer_id = u.user_id
      WHERE u.email LIKE '%test%' 
      OR u.email LIKE '%example.com%'
      OR u.email LIKE '%autotest%'
      OR u.full_name LIKE '%Test%'
      OR u.full_name LIKE '%AutoTest%'
      OR u.email = 'mailer-daemon@googlemail.com'
    `);
    
    console.log(`📊 Tìm thấy ${findTickets.rows.length} ticket test cần xóa:`);
    findTickets.rows.forEach(r => console.log(`  - ${r.ticket_code} | ${r.email} | ${r.full_name}`));

    if (findTickets.rows.length === 0) {
      console.log('\n✅ Không có ticket test để xóa!');
      await client.query('ROLLBACK');
      return;
    }

    const ticketIds = findTickets.rows.map(r => r.ticket_id);

    // BƯỚC 1: Xóa tin nhắn của ticket test
    const deleteMessages = await client.query(`
      DELETE FROM ticket_messages 
      WHERE ticket_id = ANY($1::uuid[])
    `, [ticketIds]);
    console.log(`🗑️ Đã xóa ${deleteMessages.rowCount} tin nhắn`);

    // BƯỚC 2: Xóa lịch sử trạng thái
    const deleteHistory = await client.query(`
      DELETE FROM ticket_status_history 
      WHERE ticket_id = ANY($1::uuid[])
    `, [ticketIds]);
    console.log(`🗑️ Đã xóa ${deleteHistory.rowCount} lịch sử trạng thái`);

    // BƯỚC 3: Xóa ticket test
    const deleteTickets = await client.query(`
      DELETE FROM tickets 
      WHERE ticket_id = ANY($1::uuid[])
    `, [ticketIds]);
    console.log(`🗑️ Đã xóa ${deleteTickets.rowCount} ticket`);

    // BƯỚC 4: Không xóa users vì có thể còn được tham chiếu
    console.log(`⏭️ Bỏ qua xóa users (có thể còn được tham chiếu bởi ticket khác)`);

    await client.query('COMMIT');
    console.log('\n✅ Hoàn thành xóa dữ liệu test!');

  } catch (error) {
    await client.query('ROLLBACK');
    console.error('❌ Lỗi:', error.message);
    throw error;
  } finally {
    await client.end();
  }
}

deleteTestTickets();
