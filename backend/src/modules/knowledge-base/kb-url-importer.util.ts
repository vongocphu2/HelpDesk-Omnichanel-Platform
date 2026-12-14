import { BadRequestException } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_BODY_BYTES = 1_048_576; // 1MB / trang
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;
const MAX_PAGES = 6;

const POLICY_KEYWORD_BANK = [
  'bảo hành',
  'đổi trả',
  'đổi mới',
  'hoàn tiền',
  'giao hàng',
  'vận chuyển',
  'miễn phí',
  'thanh toán',
  'cod',
  'chuyển khoản',
  'lắp đặt',
  'tra cứu',
  'đơn hàng',
  'hotline',
  'liên hệ',
  'hỗ trợ',
  'chính sách',
  'sản phẩm',
  'tai nghe',
  'loa',
  'bàn phím',
  'chuột',
  'laptop',
  'phụ kiện',
];

export interface ExtractedKbSection {
  title: string;
  category: 'faq' | 'policy' | 'product' | 'technical' | 'billing' | 'account';
  content: string;
  keywords: string[];
  source_url: string;
}

function isDevLoopbackAllowed(): boolean {
  return process.env.NODE_ENV !== 'production';
}

function isBlockedIpv4(ip: string, allowLoopback: boolean): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  // 0.0.0.0/8 (this network)
  if (a === 0) return true;
  // 127.0.0.0/8 (loopback) — chỉ mở ở dev để test local storefront như NOAH (127.0.0.1:3105)
  if (a === 127) return !allowLoopback;
  // 169.254.0.0/16 (link-local & AWS/GCP/Azure metadata 169.254.169.254) — LUÔN CHẶN
  if (a === 169 && b === 254) return true;
  // 10.0.0.0/8 (private RFC1918) — LUÔN CHẶN
  if (a === 10) return true;
  // 172.16.0.0/12 (private RFC1918) — LUÔN CHẶN
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16 (private RFC1918) — LUÔN CHẶN
  if (a === 192 && b === 168) return true;
  // 100.64.0.0/10 (CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // Multicast / reserved >= 224
  if (a >= 224) return true;
  return false;
}

export function isBlockedIpAddress(ip: string, allowLoopback = isDevLoopbackAllowed()): boolean {
  const clean = ip.trim().toLowerCase();
  const ver = isIP(clean);
  if (ver === 4) {
    return isBlockedIpv4(clean, allowLoopback);
  }
  if (ver === 6) {
    if (clean === '::1') return !allowLoopback;
    if (clean === '::') return true;
    // IPv4-mapped IPv6 (vd ::ffff:169.254.169.254)
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice('::ffff:'.length);
      if (isIP(mapped) === 4) return isBlockedIpv4(mapped, allowLoopback);
    }
    // Unique local fc00::/7 & link-local fe80::/10
    if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true;
    }
    return false;
  }
  return true;
}

export async function assertSafeImportUrl(
  rawUrl: string,
  allowLoopback = isDevLoopbackAllowed(),
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new BadRequestException('URL không hợp lệ. Vui lòng nhập đầy đủ http:// hoặc https://');
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new BadRequestException('Chỉ hỗ trợ giao thức http:// hoặc https://');
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestException('URL không được chứa thông tin đăng nhập.');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    throw new BadRequestException('Thiếu tên miền trong URL.');
  }

  if (isIP(host)) {
    if (isBlockedIpAddress(host, allowLoopback)) {
      throw new BadRequestException(
        `Từ chối truy cập địa chỉ nội bộ hoặc metadata bị chặn (${host}).`,
      );
    }
    return parsed;
  }

  if (host === 'localhost' || host.endsWith('.localhost')) {
    if (!allowLoopback) {
      throw new BadRequestException('Không cho phép quét localhost ở môi trường production.');
    }
    return parsed;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new BadRequestException(`Không phân giải được tên miền: ${host}`);
  }

  if (!addresses.length) {
    throw new BadRequestException(`Không tìm thấy địa chỉ IP cho tên miền: ${host}`);
  }

  for (const addr of addresses) {
    if (isBlockedIpAddress(addr.address, allowLoopback)) {
      throw new BadRequestException(
        `Từ chối truy cập tên miền trỏ về IP nội bộ/metadata (${addr.address}).`,
      );
    }
  }

  return parsed;
}

export async function safeFetchHtml(
  rawUrl: string,
  allowLoopback = isDevLoopbackAllowed(),
): Promise<{ finalUrl: string; html: string }> {
  let currentUrl = (await assertSafeImportUrl(rawUrl, allowLoopback)).toString();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        'User-Agent': 'HelpDeskPlus-KB-Importer/1.0',
        Accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.8',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new BadRequestException('Trang web chuyển hướng nhưng thiếu header Location.');
      }
      if (hop === MAX_REDIRECTS) {
        throw new BadRequestException('Trang web chuyển hướng quá nhiều lần.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafeImportUrl(nextUrl, allowLoopback)).toString();
      continue;
    }

    if (!response.ok) {
      throw new BadRequestException(
        `Không thể tải trang web (HTTP ${response.status}).`,
      );
    }

    const contentLength = Number(response.headers.get('content-length') ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      throw new BadRequestException('Trang web vượt quá dung lượng tối đa 1MB.');
    }

    const reader = response.body?.getReader();
    if (!reader) {
      return { finalUrl: currentUrl, html: await response.text() };
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new BadRequestException('Nội dung trang web vượt quá giới hạn 1MB.');
        }
        chunks.push(value);
      }
    }

    const combined = Buffer.concat(chunks);
    return { finalUrl: currentUrl, html: combined.toString('utf8') };
  }

  throw new BadRequestException('Không thể hoàn tất tải trang web.');
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&middot;/gi, '·')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—');
}

function stripTagsToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/(p|div|li|tr|h1|h2|h3|h4|section|article|br|dt|dd)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .normalize('NFC');
}

function inferCategory(
  title: string,
  content: string,
): ExtractedKbSection['category'] {
  const lower = `${title} ${content}`.toLowerCase().normalize('NFC');
  if (/(thanh toán|cod|chuyển khoản|hóa đơn|hoàn tiền)/i.test(lower)) return 'billing';
  if (/(bảo hành|đổi trả|chính sách|vận chuyển|giao hàng|cam kết)/i.test(lower)) return 'policy';
  if (/(sản phẩm|tai nghe|loa|bàn phím|chuột|laptop|giá|danh mục)/i.test(lower)) return 'product';
  return 'faq';
}

export function extractKeywords(title: string, content: string): string[] {
  const normalized = `${title} ${content}`.toLowerCase().normalize('NFC');
  const found = new Set<string>();

  for (const kw of POLICY_KEYWORD_BANK) {
    if (normalized.includes(kw.normalize('NFC'))) {
      found.add(kw.normalize('NFC'));
    }
  }

  // Bổ sung cụm từ có nghĩa từ tiêu đề
  const titleWords = title
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  for (const word of titleWords.slice(0, 6)) {
    found.add(word);
  }

  return Array.from(found).slice(0, 15);
}

export function extractSectionsFromHtml(
  html: string,
  sourceUrl: string,
): ExtractedKbSection[] {
  const cleanedHtml = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  const pageTitleMatch = cleanedHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = pageTitleMatch
    ? stripTagsToText(pageTitleMatch[1]).slice(0, 120)
    : new URL(sourceUrl).hostname;

  const sections: ExtractedKbSection[] = [];
  const seenTitles = new Set<string>();

  // 1. Cắt đoạn theo thẻ <section> hoặc <dialog> có chứa tiêu đề <h1>-<h3>
  const blockRegex = /<(section|article|dialog)[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(cleanedHtml)) !== null) {
    const inner = match[2];
    const headingMatch = inner.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
    const title = headingMatch
      ? stripTagsToText(headingMatch[1]).slice(0, 200)
      : '';
    const text = stripTagsToText(inner);
    if (text.length < 40) continue;

    const finalTitle = (title || `${pageTitle} — Thông tin chung`).normalize('NFC');
    const titleKey = finalTitle.toLowerCase();
    if (seenTitles.has(titleKey)) continue;
    seenTitles.add(titleKey);

    const clipped = text.slice(0, 2500);
    sections.push({
      title: finalTitle,
      category: inferCategory(finalTitle, clipped),
      content: clipped,
      keywords: extractKeywords(finalTitle, clipped),
      source_url: sourceUrl,
    });
  }

  // 2. Bổ sung phần thông báo đầu trang (nếu có nhiều chính sách ngắn gọn)
  if (sections.length === 0) {
    const fullText = stripTagsToText(cleanedHtml);
    if (fullText.length < 50) {
      return [];
    }
    const clipped = fullText.slice(0, 3000);
    sections.push({
      title: pageTitle.normalize('NFC'),
      category: inferCategory(pageTitle, clipped),
      content: clipped,
      keywords: extractKeywords(pageTitle, clipped),
      source_url: sourceUrl,
    });
  }

  return sections.slice(0, 10);
}

export function extractSameOriginLinks(html: string, baseUrl: string): string[] {
  const base = new URL(baseUrl);
  const links = new Set<string>();
  const hrefRegex = /href\s*=\s*["']([^"'#]+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRegex.exec(html)) !== null) {
    const raw = match[1].trim();
    if (!raw || raw.startsWith('mailto:') || raw.startsWith('tel:') || raw.startsWith('javascript:')) {
      continue;
    }
    try {
      const resolved = new URL(raw, base);
      if (resolved.origin !== base.origin) continue;
      if (/\.(css|js|png|jpg|jpeg|gif|svg|ico|webp|woff2?|pdf|zip)$/i.test(resolved.pathname)) {
        continue;
      }
      resolved.hash = '';
      const clean = resolved.toString();
      if (clean !== base.toString()) {
        links.add(clean);
      }
    } catch {
      // ignore invalid href
    }
    if (links.size >= MAX_PAGES - 1) break;
  }
  return Array.from(links);
}
