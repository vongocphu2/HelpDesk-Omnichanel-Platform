import type { DataSource } from 'typeorm';

export const DEFAULT_GEMINI_FALLBACK_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
] as const;

export type IncidentSource = 'system' | 'tenant_report';
export type IncidentSeverity = 'info' | 'warning' | 'critical';
export type IncidentCategory = 'ai_model' | 'channel' | 'widget' | 'other';

export interface SystemIncidentInput {
  tenantId?: string | null;
  severity: IncidentSeverity;
  category: IncidentCategory;
  errorCode?: string | null;
  title: string;
  details: string;
}

/**
 * Xây chuỗi model Gemini theo thứ tự ưu tiên:
 * model chính -> các model dự phòng cấu hình (LLM_FALLBACK_MODELS) -> mặc định an toàn.
 */
export function buildGeminiModelChain(
  primaryModel: string,
  configuredFallbacks?: string[] | string | null,
): string[] {
  const extras = Array.isArray(configuredFallbacks)
    ? configuredFallbacks
    : typeof configuredFallbacks === 'string'
      ? configuredFallbacks.split(',')
      : [...DEFAULT_GEMINI_FALLBACK_MODELS];

  const seen = new Set<string>();
  const chain: string[] = [];
  for (const candidate of [primaryModel, ...extras]) {
    const clean = String(candidate ?? '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    chain.push(clean);
  }
  return chain;
}

/**
 * Ghi nhận sự cố hệ thống tự động về Chủ nền tảng (Platform Admin).
 * Gộp trùng trong 15 phút theo (category, error_code, tenant_id) để tránh spam khi Google quá tải.
 * Không bao giờ ném lỗi ngược làm gián đoạn luồng xử lý ticket.
 */
export async function recordSystemIncident(
  dataSource: DataSource | undefined | null,
  input: SystemIncidentInput,
): Promise<void> {
  if (!dataSource || typeof dataSource.query !== 'function') return;

  const tenantId = input.tenantId?.trim() || null;
  const errorCode = input.errorCode?.trim()?.slice(0, 80) || null;
  const title = input.title.trim().slice(0, 200);
  const details = input.details.trim().slice(0, 2000);

  try {
    const existing: Array<{ incident_id: string }> = await dataSource.query(
      `SELECT incident_id
       FROM public.platform_incidents
       WHERE source = 'system'
         AND status = 'open'
         AND category = $1
         AND COALESCE(error_code, '') = COALESCE($2, '')
         AND COALESCE(tenant_id::text, '') = COALESCE($3::text, '')
         AND last_occurred_at >= NOW() - INTERVAL '15 minutes'
       ORDER BY last_occurred_at DESC
       LIMIT 1`,
      [input.category, errorCode, tenantId],
    );

    if (existing[0]?.incident_id) {
      await dataSource.query(
        `UPDATE public.platform_incidents
         SET occurrences = occurrences + 1,
             severity = CASE WHEN severity = 'critical' OR $2 = 'critical' THEN 'critical' ELSE $2 END,
             details = $3,
             last_occurred_at = NOW()
         WHERE incident_id = $1`,
        [existing[0].incident_id, input.severity, details],
      );
      return;
    }

    await dataSource.query(
      `INSERT INTO public.platform_incidents (
         tenant_id, source, severity, category, error_code, title, details, status
       )
       VALUES ($1::uuid, 'system', $2, $3, $4, $5, $6, 'open')`,
      [tenantId, input.severity, input.category, errorCode, title, details],
    );
  } catch {
    // Bỏ qua lỗi ghi cảnh báo (VD: chưa chạy migration hoặc unit test mock)
  }
}
