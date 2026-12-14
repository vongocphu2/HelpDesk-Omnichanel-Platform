import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  assertSafeImportUrl,
  extractSectionsFromHtml,
  isBlockedIpAddress,
} from './kb-url-importer.util.js';
import { KnowledgeBaseService } from './knowledge-base.service.js';

describe('KnowledgeBase SSRF protection, NFC & CRUD isolation', () => {
  it('chặn tuyệt đối 169.254.169.254 và các IP nội bộ (SSRF)', async () => {
    await expect(
      assertSafeImportUrl('http://169.254.169.254/latest/meta-data', true),
    ).rejects.toThrow(BadRequestException);

    await expect(
      assertSafeImportUrl('http://10.0.0.5/internal', true),
    ).rejects.toThrow(BadRequestException);

    await expect(
      assertSafeImportUrl('http://192.168.1.10/admin', true),
    ).rejects.toThrow(BadRequestException);

    expect(isBlockedIpAddress('::ffff:169.254.169.254', true)).toBe(true);
    expect(isBlockedIpAddress('127.0.0.1', false)).toBe(true);
    expect(isBlockedIpAddress('127.0.0.1', true)).toBe(false);
  });

  it('cắt đoạn theo tiêu đề HTML, chuẩn hóa NFC tiếng Việt và tự trích từ khóa', () => {
    const sampleHtml = `
      <html><head><title>NOAH Retail</title></head><body>
        <section>
          <h2>Chính sách bảo hành &amp; đổi trả</h2>
          <p>NOAH Retail áp dụng bảo hành chính hãng 12 tháng và đổi trả miễn phí trong 30 ngày cho mọi đơn hàng.</p>
        </section>
        <section>
          <h2>Giao hàng miễn phí</h2>
          <p>Miễn phí vận chuyển toàn quốc 0đ, hỗ trợ thanh toán khi nhận hàng COD.</p>
        </section>
      </body></html>
    `;
    const sections = extractSectionsFromHtml(sampleHtml, 'http://127.0.0.1:3105/');
    expect(sections).toHaveLength(2);
    expect(sections[0].title).toBe('Chính sách bảo hành & đổi trả');
    expect(sections[0].category).toBe('policy');
    expect(sections[0].keywords).toContain('bảo hành');
    expect(sections[0].keywords).toContain('đổi trả');
  });

  it('trả 404 khi xóa bài không tồn tại hoặc thuộc doanh nghiệp khác (cô lập tenant)', async () => {
    const query = vi.fn().mockResolvedValue([]);
    const dataSource = {
      transaction: vi.fn(async (cb: (m: unknown) => Promise<unknown>) =>
        cb({ query }),
      ),
    };
    const service = new KnowledgeBaseService({} as never, dataSource as never);

    await expect(
      service.remove(
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222',
      ),
    ).rejects.toThrow(NotFoundException);

    expect(query).toHaveBeenCalledWith(
      "SELECT set_config('app.current_tenant_id', $1, true)",
      ['11111111-1111-4111-8111-111111111111'],
    );
  });

  it('findRelevant chuẩn hóa NFD -> NFC và chỉ lọc bài đã duyệt (status = published)', async () => {
    const query = vi.fn().mockResolvedValue([]);
    const service = new KnowledgeBaseService({ query } as never);

    const nfdText = 'bảo hành'.normalize('NFD');
    await service.findRelevant('Hỏi', nfdText);

    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("kb.status = 'published'");
    expect(params[0]).toBe(`Hỏi ${'bảo hành'.normalize('NFC')}`);
  });
});
