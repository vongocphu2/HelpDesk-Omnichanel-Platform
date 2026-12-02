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

async function checkAIStatus() {
  await client.connect();
  console.log('✅ Kết nối database thành công\n');

  try {
    // Kiểm tra 15 ticket gần nhất với đầy đủ thông tin AI
    const result = await client.query(`
      SELECT 
        t.ticket_code,
        t.status,
        t.priority,
        t.sentiment_label,
        t.sentiment_score,
        t.ai_status,
        t.auto_pilot_action,
        t.is_auto_resolved,
        t.is_urgent_bumped,
        LEFT(t.ai_reason, 80) as ai_reason_preview,
        LEFT(t.ai_draft_reply, 80) as draft_preview,
        u.email as customer_email,
        t.created_at
      FROM tickets t
      JOIN users u ON t.customer_id = u.user_id
      ORDER BY t.created_at DESC
      LIMIT 15
    `);

    console.log('=== 15 TICKET GẦN NHẤT (AI STATUS) ===\n');
    console.log('Mã Ticket | Status | Sentiment | AI Status | Auto-Pilot | Priority | Email');
    console.log('-'.repeat(100));

    result.rows.forEach(r => {
      const sentiment = r.sentiment_label || 'NULL';
      const aiStatus = r.ai_status || 'NULL';
      const autoPilot = r.auto_pilot_action || 'NULL';
      const isAuto = r.is_auto_resolved ? '✅' : '❌';
      
      console.log(
        `${r.ticket_code} | ${r.status} | ${sentiment} | ${aiStatus} | ${autoPilot} | ${r.priority} | ${r.customer_email}`
      );
    });

    // Thống kê
    const stats = await client.query(`
      SELECT 
        COUNT(*) as total,
        COUNT(sentiment_label) as has_sentiment,
        COUNT(CASE WHEN is_auto_resolved = true THEN 1 END) as auto_resolved,
        COUNT(CASE WHEN auto_pilot_action = 'escalated_to_agent' THEN 1 END) as escalated,
        COUNT(CASE WHEN ai_status = 'completed' THEN 1 END) as ai_completed,
        COUNT(CASE WHEN ai_status = 'pending' THEN 1 END) as ai_pending
      FROM tickets
    `);

    console.log('\n=== THỐNG KÊ ===');
    console.log(`Tổng ticket: ${stats.rows[0].total}`);
    console.log(`Có sentiment: ${stats.rows[0].has_sentiment}`);
    console.log(`AI hoàn thành: ${stats.rows[0].ai_completed}`);
    console.log(`AI đang chờ: ${stats.rows[0].ai_pending}`);
    console.log(`Auto-resolved: ${stats.rows[0].auto_resolved}`);
    console.log(`Escalated to Agent: ${stats.rows[0].escalated}`);

  } finally {
    await client.end();
  }
}

checkAIStatus();
