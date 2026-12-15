import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutoPilotService } from './auto-pilot.service.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function createService(configMap: Record<string, unknown> = {}) {
  const config = {
    get: vi.fn((key: string) => configMap[key]),
  };
  const kbService = {
    findRelevant: vi.fn().mockResolvedValue([]),
  };
  return {
    service: new AutoPilotService(config as never, kbService as never),
    kbService,
  };
}

describe('AutoPilotService (Task 6.5 AI Copilot + Order Context)', () => {
  it('marks urgent and produces a polite verified-order fallback draft for "Đơn DH-901 giao nhầm size, tôi cần đổi gấp"', async () => {
    const { service, kbService } = createService({
      'ai.provider': 'gemini',
      'ai.apiKey': undefined,
      'ai.model': undefined,
    });

    const result = await service.analyze(
      'ticket-1',
      'Đổi size gấp',
      'Đơn DH-901 giao nhầm size, tôi cần đổi gấp',
      {
        kbArticles: [],
        orderMetadata: {
          external_order_id: 'DH-901',
          product_name: 'Áo Blazer đen XL',
          quantity: 1,
          total_amount: 450000,
          currency: 'VND',
          order_status: 'PENDING',
        },
      },
    );

    expect(kbService.findRelevant).not.toHaveBeenCalled();
    expect(result.is_urgent).toBe(true);
    expect(result.sentiment).toBe('frustrated');
    expect(result.can_auto_resolve).toBe(false);
    expect(result.draft_reply).toContain('DH-901');
    expect(result.draft_reply).toContain('Áo Blazer đen XL');
    expect(result.draft_reply.toLowerCase()).toContain('size');
  });

  it('asks for order code politely when no verified order metadata is attached', async () => {
    const { service } = createService({
      'ai.provider': 'gemini',
      'ai.apiKey': undefined,
      'ai.model': undefined,
    });

    const result = await service.analyze(
      'ticket-2',
      'Hỏi về đơn hàng',
      'Đơn của tôi giao nhầm size, cần đổi gấp',
      { kbArticles: [], orderMetadata: null },
    );

    expect(result.is_urgent).toBe(true);
    expect(result.draft_reply.toLowerCase()).toContain('mã đơn hàng');
  });

  it('injects verified order context into Gemini prompt and forces can_auto_resolve=false', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    category: 'complaint',
                    sentiment: 'frustrated',
                    is_urgent: true,
                    confidence_score: 0.92,
                    can_auto_resolve: true,
                    draft_reply:
                      'Em đã ghi nhận yêu cầu đổi size cho đơn DH-901 (Áo Blazer đen XL). Anh/chị cho em xin size mong muốn để bên em kiểm tra phương án hỗ trợ ạ.',
                    reason: 'Khách báo giao nhầm size và cần đổi gấp',
                  }),
                },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const { service } = createService({
      'ai.provider': 'gemini',
      'ai.apiKey': 'test-gemini-key',
      'ai.model': 'gemini-2.5-flash',
    });

    const result = await service.analyze(
      'ticket-3',
      'Giao nhầm size',
      'Đơn DH-901 giao nhầm size, tôi cần đổi gấp',
      {
        kbArticles: [],
        orderMetadata: {
          external_order_id: 'DH-901',
          product_name: 'Áo Blazer đen XL',
          order_status: 'PENDING',
        },
      },
    );

    const bodySent = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(bodySent.contents[0].parts[0].text).toContain('DH-901');
    expect(bodySent.contents[0].parts[0].text).toContain('Áo Blazer đen XL');
    expect(result.is_urgent).toBe(true);
    expect(result.can_auto_resolve).toBe(false);
    expect(result.draft_reply).toContain('DH-901');
  });

  it('rethrows transient Gemini 503 errors so BullMQ retries and falls back to CSKH', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
      }),
    );

    const { service } = createService({
      'ai.provider': 'gemini',
      'ai.apiKey': 'test-gemini-key',
      'ai.model': 'gemini-2.5-flash',
    });

    await expect(
      service.analyze('ticket-4', 'Hỏi đơn', 'Đơn DH-901 giao nhầm size, tôi cần đổi gấp', {
        kbArticles: [],
      }),
    ).rejects.toThrow('AI_HTTP_503');
  });

  it('automatically falls back to backup Gemini model when primary returns HTTP 503', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      category: 'faq',
                      sentiment: 'neutral',
                      is_urgent: false,
                      confidence_score: 0.92,
                      can_auto_resolve: true,
                      used_chunk_ids: ['chunk-1'],
                      draft_reply: 'Sản phẩm được bảo hành chính hãng 12 tháng ạ.',
                      reason: 'Khớp chính sách bảo hành',
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const { service } = createService({
      'ai.provider': 'gemini',
      'ai.apiKey': 'test-gemini-key',
      'ai.model': 'gemini-3.5-flash-lite',
      'ai.fallbackModels': ['gemini-3.1-flash-lite'],
    });

    const result = await service.analyze('ticket-5', 'Bảo hành', 'Chính sách bảo hành bao lâu?', {
      kbArticles: [
        {
          kb_id: 'kb-1',
          chunk_id: 'chunk-1',
          title: 'Bảo hành 12 tháng',
          category: 'faq',
          content: 'Bảo hành chính hãng 12 tháng.',
          keywords: ['bảo hành'],
          score: 0.88,
        },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('gemini-3.5-flash-lite');
    expect(String(fetchMock.mock.calls[1][0])).toContain('gemini-3.1-flash-lite');
    expect(result.model_used).toBe('gemini-3.1-flash-lite');
    expect(result.can_auto_resolve).toBe(true);
    expect(result.draft_reply).toContain('12 tháng');
  });
});
