import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { config } from 'dotenv';

config({ path: '.env' });

const client = new pg.Client({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USERNAME || 'postgres',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE || 'helpdesk_db',
});

const articles = [
  {
    title: 'Chính sách hoàn tiền',
    category: 'policy',
    content: 'Khách hàng có thể yêu cầu hoàn tiền trong vòng 7 ngày kể từ ngày mua hàng. Vui lòng cung cấp mã đơn hàng và lý do hoàn tiền. Tiền sẽ được hoàn trong 3-5 ngày làm việc.',
    keywords: ['hoàn tiền', 'refund', 'trả hàng', 'hủy đơn'],
  },
  {
    title: 'Hướng dẫn đổi mật khẩu',
    category: 'account',
    content: 'Để đổi mật khẩu, vào Cài đặt → Bảo mật → Đổi mật khẩu. Nhập mật khẩu cũ và mật khẩu mới (tối thiểu 8 ký tự). Nếu quên mật khẩu, chọn "Quên mật khẩu" tại trang đăng nhập.',
    keywords: ['mật khẩu', 'password', 'đổi mật khẩu', 'quên mật khẩu', 'login'],
  },
  {
    title: 'Thời gian làm việc & hỗ trợ',
    category: 'faq',
    content: 'Đội ngũ hỗ trợ làm việc từ 8:00 - 22:00, Thứ 2 đến Thứ 6. Thứ 7 và Chủ nhật từ 9:00 - 18:00. Ngoài giờ làm việc, bạn có thể gửi yêu cầu và chúng tôi sẽ phản hồi vào ngày làm việc tiếp theo.',
    keywords: ['giờ làm việc', 'thời gian', 'hỗ trợ', 'liên hệ', 'working hours'],
  },
  {
    title: 'Cam kết SLA - Thời gian phản hồi',
    category: 'policy',
    content: 'Chúng tôi cam kết phản hồi trong vòng 2 giờ với ticket thường và 30 phút với ticket khẩn cấp. Ticket được phân loại tự động dựa trên nội dung và mức độ ưu tiên.',
    keywords: ['SLA', 'thời gian phản hồi', 'response time', 'cam kết', 'khẩn cấp'],
  },
  {
    title: 'Hướng dẫn kết nối tài khoản',
    category: 'technical',
    content: 'Để kết nối tài khoản mạng xã hội, vào Cài đặt → Tích hợp → chọn nền tảng muốn kết nối. Hệ thống hỗ trợ Google, Facebook và GitHub. Mỗi tài khoản chỉ được kết nối với 1 email.',
    keywords: ['kết nối', 'tích hợp', 'đăng nhập', 'google', 'facebook', 'tài khoản'],
  },
  {
    title: 'Chính sách bảo mật dữ liệu',
    category: 'policy',
    content: 'Chúng tôi cam kết bảo mật thông tin cá nhân theo tiêu chuẩn GDPR. Dữ liệu được mã hóa và không chia sẻ cho bên thứ ba. Bạn có quyền yêu cầu xóa dữ liệu bất kỳ lúc nào.',
    keywords: ['bảo mật', 'dữ liệu', 'privacy', 'GDPR', 'thông tin cá nhân'],
  },
  {
    title: 'Hướng dẫn thanh toán & nâng cấp gói',
    category: 'billing',
    content: 'Hỗ trợ thanh toán qua thẻ Visa/Mastercard, MoMo và chuyển khoản ngân hàng. Để nâng cấp gói, vào Cài đặt → Gói dịch vụ → chọn gói mới. Hóa đơn được gửi qua email sau mỗi lần thanh toán.',
    keywords: ['thanh toán', 'payment', 'nâng cấp', 'gói dịch vụ', 'hóa đơn', 'billing'],
  },
];

await client.connect();
console.log(' Kết nối database thành công');

try {
  await client.query('BEGIN');

  // Tạo bảng nếu chưa có (TypeORM synchronize sẽ tự tạo khi backend chạy)
  let inserted = 0;
  for (const article of articles) {
    const existing = await client.query(
      'SELECT kb_id FROM knowledge_base WHERE title = $1',
      [article.title],
    );

    if (existing.rowCount === 0) {
      await client.query(
        `INSERT INTO knowledge_base (kb_id, title, category, content, keywords, is_active)
         VALUES ($1, $2, $3, $4, $5, true)`,
        [
          randomUUID(),
          article.title,
          article.category,
          article.content,
          JSON.stringify(article.keywords),
        ],
      );
      inserted++;
      console.log(` Đã thêm: ${article.title}`);
    } else {
      console.log(`  Bỏ qua (đã tồn tại): ${article.title}`);
    }
  }

  await client.query('COMMIT');
  console.log(`\n Seed hoàn thành! Đã thêm ${inserted}/${articles.length} bài viết.`);
} catch (error) {
  await client.query('ROLLBACK');
  console.error(' Lỗi:', error.message);
  throw error;
} finally {
  await client.end();
}
