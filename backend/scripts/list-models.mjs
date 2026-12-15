import { config } from 'dotenv';
config({ path: '.env' });

const key = (process.env.GEMINI_API_KEY || process.env.LLM_API_KEY || '').trim();

if (!key) {
  console.error('Không tìm thấy GEMINI_API_KEY trong .env');
  process.exit(1);
}

try {
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
    headers: { 'X-goog-api-key': key },
  });

  const data = await res.json();

  if (data.models) {
    console.log('\n=== CÁC MODEL ĐANG KHẢ DỤNG CHO KEY CỦA BẠN ===\n');
    const available = data.models
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => m.name.replace('models/', ''));

    available.forEach((name) => console.log(`- ${name}`));
    console.log('\nBạn có thể copy 1 trong các tên model trên dán vào LLM_MODEL trong .env!\n');
  } else {
    console.error('Lỗi khi lấy danh sách models:', JSON.stringify(data, null, 2));
  }
} catch (err) {
  console.error('Lỗi kết nối:', err.message);
}
