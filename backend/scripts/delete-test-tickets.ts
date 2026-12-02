// backend/scripts/delete-test-tickets.ts
import { Client } from 'pg';

// ---------- Kết nối DB ----------
const client = new Client({
  host: 'localhost',
  port: 5432,
  user: 'postgres',
  password: 'postgres',          // <-- sửa nếu mật khẩu khác
  database: 'helpdesk_db',
});

async function main() {
  await client.connect();

  // ---- Định danh các ticket test ----
  // Thay đổi pattern nếu bạn không dùng tiền tố TK-TEST-
  const pattern = 'TK-TEST-%';

  // Kiểm tra trước khi xóa (để chắc chắn chỉ xóa ticket test)
  const tickets = await client.query(
    `SELECT ticket_id, ticket_code
     FROM tickets
     WHERE ticket_code LIKE $1`,
    [pattern]
  );
  console.log('Ticket sẽ bị xóa:', tickets.rows.map(r => r.ticket_code));

  // XÓA TRONG GIAO DỊCH (transaction) để tránh lỗi khóa ngoại
  await client.query('BEGIN');

  await client.query(
    `DELETE FROM ticket_messages
     WHERE ticket_id IN (SELECT ticket_id FROM tickets WHERE ticket_code LIKE $1)`,
    [pattern]
  );

  await client.query(
    `DELETE FROM ticket_attachments
     WHERE ticket_id IN (SELECT ticket_id FROM tickets WHERE ticket_code LIKE $1)`,
    [pattern]
  );

  await client.query(
    `DELETE FROM ticket_audits
     WHERE ticket_id IN (SELECT ticket_id FROM tickets WHERE ticket_code LIKE $1)`,
    [pattern]
  );

  await client.query(
    `DELETE FROM tickets
     WHERE ticket_code LIKE $1`,
    [pattern]
  );

  await client.query('COMMIT');

  console.log('✅ Xóa thành công', tickets.rowCount, 'ticket test.');
  await client.end();
}

// Bắt lỗi để hiển thị thông tin chi tiết nếu có vấn đề
main().catch(err => {
  console.error('❌ Lỗi:', err);
  process.exit(1);
});