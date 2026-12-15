import { SignJWT, jwtVerify } from 'jose';

const WIDGET_JWT_ISSUER = 'helpdesk-api';
const WIDGET_JWT_AUDIENCE = 'helpdesk-widget';
const WIDGET_TOKEN_TTL_SECONDS = 24 * 60 * 60; // 24h

export interface WidgetVisitorClaims {
  tenant_id: string;
  ticket_id: string;
  ticket_code: string;
  customer_id: string;
}

function getSigningKey(secret?: string): Uint8Array {
  const raw = secret?.trim() || process.env.JWT_SECRET?.trim() || '';
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return Buffer.from(raw || 'helpdesk-widget-dev-fallback-secret-32b', 'utf8');
}

export async function signVisitorToken(
  claims: WidgetVisitorClaims,
  secret?: string,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    tenant_id: claims.tenant_id,
    ticket_id: claims.ticket_id,
    ticket_code: claims.ticket_code,
    customer_id: claims.customer_id,
    scope: 'widget_visitor',
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.customer_id)
    .setIssuer(WIDGET_JWT_ISSUER)
    .setAudience(WIDGET_JWT_AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(now + WIDGET_TOKEN_TTL_SECONDS)
    .sign(getSigningKey(secret));
}

export async function verifyVisitorToken(
  token: string,
  secret?: string,
): Promise<WidgetVisitorClaims> {
  const { payload } = await jwtVerify(token, getSigningKey(secret), {
    algorithms: ['HS256'],
    issuer: WIDGET_JWT_ISSUER,
    audience: WIDGET_JWT_AUDIENCE,
    requiredClaims: ['sub', 'iat', 'exp'],
  });

  if (
    payload.scope !== 'widget_visitor' ||
    typeof payload.tenant_id !== 'string' ||
    typeof payload.ticket_id !== 'string' ||
    typeof payload.ticket_code !== 'string' ||
    typeof payload.customer_id !== 'string'
  ) {
    throw new Error('Invalid widget visitor token claims');
  }

  return {
    tenant_id: payload.tenant_id,
    ticket_id: payload.ticket_id,
    ticket_code: payload.ticket_code,
    customer_id: payload.customer_id,
  };
}

export function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    return parsed.origin.toLowerCase();
  } catch {
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
}

export function parseAllowedDomains(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Kiểm tra Origin của trình duyệt có nằm trong Allowed Domains của doanh nghiệp không.
 * - Các origin tin cậy của chính nền tảng (FRONTEND_URL cho /portal) luôn được cho phép.
 * - Nếu doanh nghiệp chưa cấu hình allowed_domains (rỗng):
 *   - Nếu requireAllowedDomains = true (production): chặn các website ngoài, buộc khai báo domain.
 *   - Mặc định (dev/tương thích ngược): cho phép mọi origin.
 * - Nếu đã cấu hình allowed_domains:
 *   - Nếu có Origin header: bắt buộc phải khớp danh sách (hoặc trustedOrigins).
 *   - Nếu không có Origin header: chỉ cho phép trong môi trường test (supertest), còn lại chặn.
 */
export function isOriginAllowed(
  originHeader: string | undefined,
  allowedDomains: string[],
  options?: {
    requireAllowedDomains?: boolean;
    trustedOrigins?: string[];
  },
): boolean {
  const rawOrigin = originHeader?.trim();
  const normalizedOrigin = rawOrigin ? normalizeOrigin(rawOrigin) : null;

  if (normalizedOrigin && options?.trustedOrigins?.length) {
    for (const trusted of options.trustedOrigins) {
      const normalizedTrusted = normalizeOrigin(trusted);
      if (normalizedTrusted && normalizedOrigin === normalizedTrusted) {
        return true;
      }
    }
  }

  if (!allowedDomains.length) {
    if (options?.requireAllowedDomains && process.env.NODE_ENV !== 'test') {
      return false;
    }
    return true;
  }

  if (!rawOrigin) {
    return process.env.NODE_ENV === 'test';
  }

  if (!normalizedOrigin) return false;

  let originHost = '';
  try {
    originHost = new URL(normalizedOrigin).hostname.toLowerCase();
  } catch {
    return false;
  }

  for (const entry of allowedDomains) {
    const clean = entry.trim().toLowerCase();
    if (!clean) continue;
    if (clean === '*') return true;

    // Hỗ trợ wildcard subdomain dạng *.novatech.vn
    if (clean.startsWith('*.')) {
      const suffix = clean.slice(1); // .novatech.vn
      if (originHost.endsWith(suffix) && originHost.length > suffix.length) {
        return true;
      }
      continue;
    }

    const normalizedAllowed = normalizeOrigin(clean);
    if (normalizedAllowed && normalizedAllowed === normalizedOrigin) {
      return true;
    }

    // Nếu người dùng chỉ nhập hostname (vd: localhost:4001 hoặc novatech.vn)
    if (!clean.includes('://')) {
      try {
        const parsedOrigin = new URL(normalizedOrigin);
        if (parsedOrigin.host.toLowerCase() === clean || parsedOrigin.hostname.toLowerCase() === clean) {
          return true;
        }
      } catch {
        // ignore
      }
    }
  }

  return false;
}
