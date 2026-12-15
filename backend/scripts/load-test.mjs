/**
 * Task 6.13 — Script kiểm thử tải API (Lộc hỗ trợ Đoan)
 *
 * Đo thời gian phản hồi API (mặc định: POST /api/v1/tickets hoặc GET /api/v1/health)
 * với mục tiêu SLA < 500ms và kiểm tra thông lượng (req/s).
 *
 * Cách chạy:
 *   node scripts/load-test.mjs
 *   BASE_URL=http://localhost:3000 TOTAL_REQUESTS=100 CONCURRENCY=20 node scripts/load-test.mjs
 *   TARGET_ENDPOINT=/api/v1/tickets METHOD=POST SITE_KEY=pk_... node scripts/load-test.mjs
 */

import { performance } from 'node:perf_hooks';

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const TARGET_ENDPOINT = process.env.TARGET_ENDPOINT || '/api/v1/tickets';
const METHOD = (process.env.METHOD || 'POST').toUpperCase();
const TOTAL_REQUESTS = Number(process.env.TOTAL_REQUESTS || 100);
const CONCURRENCY = Number(process.env.CONCURRENCY || 25);
const SLA_MS = Number(process.env.SLA_MS || 500);
const MIN_RPS = Number(process.env.MIN_RPS || 50);
const SITE_KEY = process.env.SITE_KEY || '';

function buildPayload(index) {
  return {
    customer_name: `LoadTest User ${index}`,
    customer_email: `loadtest_${Date.now()}_${index}@example.com`,
    subject: `Load test ticket #${index} kiem tra hieu nang API`,
    description: `Noi dung kiem tra tai he thong HelpDesk+ Multi-Tenant request thu ${index}.`,
    channel_type: 'web',
    priority: 'medium',
  };
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function runOne(index) {
  const url = `${BASE_URL}${TARGET_ENDPOINT}`;
  const headers = { 'Content-Type': 'application/json' };
  if (SITE_KEY) headers['x-site-key'] = SITE_KEY;

  const init = { method: METHOD, headers };
  if (METHOD !== 'GET' && METHOD !== 'HEAD') {
    init.body = JSON.stringify(buildPayload(index));
  }

  const start = performance.now();
  try {
    const res = await fetch(url, init);
    await res.text();
    const durationMs = performance.now() - start;
    return { ok: res.ok, status: res.status, durationMs };
  } catch (err) {
    const durationMs = performance.now() - start;
    return {
      ok: false,
      status: 0,
      durationMs,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main() {
  console.log('=== HelpDesk+ API Load Test (Task 6.13) ===');
  console.log({
    url: `${BASE_URL}${TARGET_ENDPOINT}`,
    method: METHOD,
    totalRequests: TOTAL_REQUESTS,
    concurrency: CONCURRENCY,
    slaMs: SLA_MS,
  });

  const results = [];
  let cursor = 0;
  const suiteStart = performance.now();

  async function worker() {
    while (cursor < TOTAL_REQUESTS) {
      const idx = ++cursor;
      const res = await runOne(idx);
      results.push(res);
    }
  }

  const workers = Array.from(
    { length: Math.min(CONCURRENCY, TOTAL_REQUESTS) },
    () => worker(),
  );
  await Promise.all(workers);

  const totalTimeSec = (performance.now() - suiteStart) / 1000;
  const durations = results.map((r) => r.durationMs).sort((a, b) => a - b);
  const successCount = results.filter((r) => r.ok).length;
  const failCount = results.length - successCount;
  const avgMs =
    durations.reduce((sum, d) => sum + d, 0) / Math.max(1, durations.length);
  const p95Ms = percentile(durations, 95);
  const p99Ms = percentile(durations, 99);
  const maxMs = durations[durations.length - 1] ?? 0;
  const rps = results.length / Math.max(0.001, totalTimeSec);
  const passSla = p95Ms < SLA_MS && failCount === 0 && rps >= MIN_RPS;

  const summary = {
    total: results.length,
    success: successCount,
    failed: failCount,
    totalTimeSec: Number(totalTimeSec.toFixed(2)),
    throughputRps: Number(rps.toFixed(2)),
    minRpsTarget: MIN_RPS,
    avgMs: Number(avgMs.toFixed(2)),
    p95Ms: Number(p95Ms.toFixed(2)),
    p99Ms: Number(p99Ms.toFixed(2)),
    maxMs: Number(maxMs.toFixed(2)),
    slaTargetMs: SLA_MS,
    passSla,
  };

  console.log('\n=== Ket qua do kiem ===');
  console.table([summary]);

  if (failCount > 0) {
    const sampleErrors = results.filter((r) => !r.ok).slice(0, 3);
    console.error('Mau loi:', sampleErrors);
  }

  if (!passSla) {
    process.exitCode = 1;
  }
}

await main();
