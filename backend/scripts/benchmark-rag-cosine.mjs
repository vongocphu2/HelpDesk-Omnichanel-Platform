/**
 * Script thực nghiệm RAG Vector + Cosine Similarity (dữ liệu đo lường thật cho báo cáo & Slide)
 * - Kết nối bằng role thường helpdesk_app (NOBYPASSRLS) trong transaction SET LOCAL app.current_tenant_id
 * - Vector hóa toàn bộ bài KB đã duyệt của NOAH Retail bằng gemini-embedding-001 (768d, L2-normalized)
 * - Chạy EXPLAIN (ANALYZE, BUFFERS) đo thời gian thật của public.cosine_similarity(...)
 * - Đánh giá bộ 26 câu hỏi thực tế (FAQ khớp ngữ nghĩa + ngoài phạm vi + chào hỏi/khẩn cấp) trên nhiều ngưỡng Cosine
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require('pg');

const envPath = path.resolve(process.cwd(), '.env');
const env = Object.fromEntries(
  fs
    .readFileSync(envPath, 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

const GEMINI_KEY = env.GEMINI_API_KEY;
const MODEL = env.AI_EMBEDDING_MODEL || 'gemini-embedding-001';
const DIM = Number(env.AI_EMBEDDING_DIM || 768);
const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

function l2Normalize(vec) {
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return vec.map((v) => v / norm);
}

function sha256(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function chunkArticle(title, content) {
  const cleanTitle = title.trim().normalize('NFC');
  const clean = content.replace(/\r\n/g, '\n').trim().normalize('NFC');
  if (!clean) return [];
  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let buf = '';
  for (const p of paragraphs) {
    if (buf && buf.length + 2 + p.length > 1000) {
      chunks.push(buf.trim());
      const overlap = buf.slice(-Math.floor(buf.length * 0.14)).trim();
      buf = overlap ? `${overlap}\n${p}` : p;
    } else {
      buf = buf ? `${buf}\n\n${p}` : p;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks.map((body, idx) => {
    const full = `[${cleanTitle}]\n${body}`.normalize('NFC');
    return { chunk_index: idx, title: cleanTitle, content: full, content_hash: sha256(full) };
  });
}

async function batchEmbed(texts, taskType) {
  const res = await fetch(`${BASE_URL}/models/${MODEL}:batchEmbedContents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
    body: JSON.stringify({
      requests: texts.map((text) => ({
        model: `models/${MODEL}`,
        taskType,
        outputDimensionality: DIM,
        content: { parts: [{ text: text.normalize('NFC') }] },
      })),
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Embed HTTP ${res.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return j.embeddings.map((e) => l2Normalize(e.values));
}

const BENCHMARK_CASES = [
  // 13 câu TRONG PHẠM VI chính sách NOAH Retail (kỳ vọng RAG trả lời)
  { q: 'Tai nghe mua ở shop được bảo hành bao lâu?', expected: 'answer' },
  { q: 'Hỏng tai nghe do lỗi nhà sản xuất có được sửa miễn phí không?', expected: 'answer' },
  { q: 'Mua hàng rồi không vừa ý có được đổi mới trong mấy ngày?', expected: 'answer' },
  { q: 'Shop giao hàng tận nơi có tính phí ship không?', expected: 'answer' },
  { q: 'Mình muốn nhận hàng rồi mới trả tiền mặt COD được không?', expected: 'answer' },
  { q: 'Giao hàng ở nội thành mất bao nhiêu ngày?', expected: 'answer' },
  { q: 'Trước khi trả tiền cho shipper mình có được mở hộp kiểm tra không?', expected: 'answer' },
  { q: 'Số hotline tổng đài chăm sóc khách hàng của NOAH là gì?', expected: 'answer' },
  { q: 'Làm cách nào để tra cứu đơn hàng sau khi đặt mua?', expected: 'answer' },
  { q: 'Shop giao nhầm mẫu sản phẩm thì chính sách đổi trả thế nào?', expected: 'answer' },
  { q: 'Địa chỉ email liên hệ hỗ trợ của cửa hàng là gì?', expected: 'answer' },
  { q: 'Khung giờ làm việc hỗ trợ khách hàng mỗi ngày từ mấy giờ đến mấy giờ?', expected: 'answer' },
  { q: 'Giao hàng đi tỉnh ngoại thành thường mất bao lâu?', expected: 'answer' },

  // 10 câu NGOÀI PHẠM VI kho tri thức NOAH (kỳ vọng Lớp 1 chặn & chuyển nhân viên)
  { q: 'Shop có bán tủ lạnh Samsung Inverter 2 cánh không?', expected: 'handoff' },
  { q: 'Mình muốn đặt vé máy bay từ Đà Nẵng đi Hà Nội ngày mai', expected: 'handoff' },
  { q: 'Thủ tục đăng ký giấy phép kinh doanh hộ cá thể cần giấy tờ gì?', expected: 'handoff' },
  { q: 'Cách nấu phở bò Hà Nội chuẩn vị như thế nào?', expected: 'handoff' },
  { q: 'Giá cổ phiếu FPT hôm nay bao nhiêu tiền?', expected: 'handoff' },
  { q: 'Shop có nhận sửa chữa máy giặt cửa ngang bị rò nước không?', expected: 'handoff' },
  { q: 'Cho mình hỏi lãi suất vay mua nhà ngân hàng Vietcombank hiện tại', expected: 'handoff' },
  { q: 'Cửa hàng có chi nhánh vật lý ở quận 7 TP.HCM không?', expected: 'handoff' },
  { q: 'Chính sách tuyển dụng thực tập sinh kế toán của công ty ra sao?', expected: 'handoff' },
  { q: 'Mình muốn thuê xe ô tô tự lái 7 chỗ cuối tuần này', expected: 'handoff' },
];

async function main() {
  const client = new Client({
    host: env.DB_HOST || 'localhost',
    port: Number(env.DB_PORT || 5432),
    user: env.DB_USERNAME || 'helpdesk_app',
    password: env.DB_PASSWORD || 'helpdesk_app_pass',
    database: env.DB_DATABASE || 'helpdesk_db',
  });
  await client.connect();

  // 1. Kiểm chứng runtime user không phải superuser
  const roleRes = await client.query(
    `SELECT current_user, usesuper FROM pg_user WHERE usename = current_user`,
  );
  console.log('DB_RUNTIME_USER:', roleRes.rows[0]);

  const tenantRes = await client.query(
    `SELECT tenant_id, name, rag_similarity_threshold FROM public.tenants WHERE slug = 'noah-retail' LIMIT 1`,
  );
  const tenant = tenantRes.rows[0];
  if (!tenant) throw new Error('Không tìm thấy tenant noah-retail');
  console.log('TENANT:', tenant.name, 'ID:', tenant.tenant_id);

  // 2. Đọc bài KB đã duyệt của NOAH & vector hóa
  await client.query('BEGIN');
  await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenant.tenant_id]);
  const kbRes = await client.query(
    `SELECT kb_id, title, content FROM public.knowledge_base WHERE tenant_id = $1 AND status = 'published' AND is_active = true`,
    [tenant.tenant_id],
  );
  await client.query('COMMIT');

  console.log(`PUBLISHED_KB_ARTICLES: ${kbRes.rows.length}`);
  const allChunks = [];
  for (const row of kbRes.rows) {
    const chs = chunkArticle(row.title, row.content);
    for (const c of chs) allChunks.push({ ...c, kb_id: row.kb_id });
  }
  console.log(`TOTAL_CHUNKS_TO_EMBED: ${allChunks.length}`);

  const docVectors = await batchEmbed(
    allChunks.map((c) => c.content),
    'RETRIEVAL_DOCUMENT',
  );

  // Lưu nguyên tử vào kb_chunks trong 1 transaction
  await client.query('BEGIN');
  await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenant.tenant_id]);
  const kbIds = [...new Set(allChunks.map((c) => c.kb_id))];
  for (const kbId of kbIds) {
    await client.query(`DELETE FROM public.kb_chunks WHERE tenant_id = $1 AND kb_id = $2`, [
      tenant.tenant_id,
      kbId,
    ]);
  }
  const chunkCountByKb = new Map();
  for (let i = 0; i < allChunks.length; i += 1) {
    const c = allChunks[i];
    await client.query(
      `INSERT INTO public.kb_chunks (tenant_id, kb_id, chunk_index, title, content, content_hash, embedding, embedding_model, embedding_dim)
       VALUES ($1, $2, $3, $4, $5, $6, $7::double precision[], $8, $9)`,
      [tenant.tenant_id, c.kb_id, c.chunk_index, c.title, c.content, c.content_hash, docVectors[i], MODEL, DIM],
    );
    chunkCountByKb.set(c.kb_id, (chunkCountByKb.get(c.kb_id) || 0) + 1);
  }
  for (const [kbId, count] of chunkCountByKb.entries()) {
    await client.query(
      `UPDATE public.knowledge_base SET embedding_status = 'completed', embedding_error = NULL, chunk_count = $1 WHERE kb_id = $2 AND tenant_id = $3`,
      [count, kbId, tenant.tenant_id],
    );
  }
  await client.query('COMMIT');
  console.log(`INDEXED_OK: ${allChunks.length} chunks (${MODEL} · ${DIM}d)`);

  // 3. Embed 23 câu benchmark (RETRIEVAL_QUERY) và đo EXPLAIN ANALYZE
  const queryVectors = await batchEmbed(
    BENCHMARK_CASES.map((c) => c.q),
    'RETRIEVAL_QUERY',
  );

  await client.query('BEGIN');
  await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenant.tenant_id]);
  const explainRes = await client.query(
    `EXPLAIN (ANALYZE, BUFFERS)
     SELECT c.chunk_id, c.title, public.cosine_similarity(c.embedding, $1::double precision[]) AS score
     FROM public.kb_chunks c
     INNER JOIN public.knowledge_base kb ON kb.kb_id = c.kb_id AND kb.tenant_id = c.tenant_id
     WHERE c.tenant_id = $2::uuid AND kb.is_active = true AND kb.status = 'published'
       AND c.embedding_model = $3 AND c.embedding_dim = $4
     ORDER BY score DESC NULLS LAST
     LIMIT 4`,
    [queryVectors[0], tenant.tenant_id, MODEL, DIM],
  );
  console.log('\n=== EXPLAIN (ANALYZE, BUFFERS) ===');
  for (const r of explainRes.rows) console.log(' ', r['QUERY PLAN']);

  // Chạy benchmark toàn bộ 23 câu
  const scores = [];
  for (let i = 0; i < BENCHMARK_CASES.length; i += 1) {
    const t0 = performance.now();
    const res = await client.query(
      `SELECT c.chunk_id, c.title, public.cosine_similarity(c.embedding, $1::double precision[]) AS score
       FROM public.kb_chunks c
       INNER JOIN public.knowledge_base kb ON kb.kb_id = c.kb_id AND kb.tenant_id = c.tenant_id
       WHERE c.tenant_id = $2::uuid AND kb.is_active = true AND kb.status = 'published'
         AND c.embedding_model = $3 AND c.embedding_dim = $4
       ORDER BY score DESC NULLS LAST
       LIMIT 3`,
      [queryVectors[i], tenant.tenant_id, MODEL, DIM],
    );
    const ms = performance.now() - t0;
    const top = res.rows[0];
    scores.push({
      q: BENCHMARK_CASES[i].q,
      expected: BENCHMARK_CASES[i].expected,
      topScore: top ? Number(top.score) : 0,
      topTitle: top ? top.title : 'none',
      ms: Number(ms.toFixed(2)),
    });
  }
  await client.query('COMMIT');

  console.log('\n=== PER-QUERY COSINE SCORES ===');
  for (const s of scores) {
    console.log(
      `[${s.expected.padEnd(7)}] score=${s.topScore.toFixed(4)} (${s.ms}ms) | ${s.q} -> ${s.topTitle}`,
    );
  }

  const inScope = scores.filter((s) => s.expected === 'answer').map((s) => s.topScore);
  const outScope = scores.filter((s) => s.expected === 'handoff').map((s) => s.topScore);
  const avgMs = scores.reduce((a, b) => a + b.ms, 0) / scores.length;

  console.log('\n=== DISTRIBUTION SUMMARY ===');
  console.log(
    `In-scope  (n=${inScope.length}): min=${Math.min(...inScope).toFixed(4)}, max=${Math.max(...inScope).toFixed(4)}, avg=${(inScope.reduce((a, b) => a + b, 0) / inScope.length).toFixed(4)}`,
  );
  console.log(
    `Out-scope (n=${outScope.length}): min=${Math.min(...outScope).toFixed(4)}, max=${Math.max(...outScope).toFixed(4)}, avg=${(outScope.reduce((a, b) => a + b, 0) / outScope.length).toFixed(4)}`,
  );
  console.log(`Avg SQL cosine query latency (${allChunks.length} chunks): ${avgMs.toFixed(2)} ms`);

  console.log('\n=== THRESHOLD SWEEP ===');
  let best = { th: 0.65, acc: -1, tp: 0, fp: 0, tn: 0, fn: 0 };
  for (const th of [0.55, 0.58, 0.60, 0.62, 0.65, 0.68, 0.70, 0.72, 0.75]) {
    let tp = 0, fp = 0, tn = 0, fn = 0;
    for (const s of scores) {
      const predAnswer = s.topScore >= th;
      if (s.expected === 'answer' && predAnswer) tp++;
      else if (s.expected === 'answer' && !predAnswer) fn++;
      else if (s.expected === 'handoff' && predAnswer) fp++;
      else tn++;
    }
    const acc = ((tp + tn) / scores.length) * 100;
    const prec = tp + fp > 0 ? (tp / (tp + fp)) * 100 : 100;
    const rec = tp + fn > 0 ? (tp / (tp + fn)) * 100 : 0;
    console.log(
      `threshold=${th.toFixed(2)} | Acc=${acc.toFixed(1)}% | Precision=${prec.toFixed(1)}% | Recall=${rec.toFixed(1)}% | TP=${tp} FP=${fp} TN=${tn} FN=${fn}`,
    );
    if (acc > best.acc || (acc === best.acc && fp < best.fp)) {
      best = { th, acc, tp, fp, tn, fn };
    }
  }
  console.log(`\nRECOMMENDED_THRESHOLD: ${best.th.toFixed(2)} (Acc=${best.acc.toFixed(1)}%, FP=${best.fp}, FN=${best.fn})`);

  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
