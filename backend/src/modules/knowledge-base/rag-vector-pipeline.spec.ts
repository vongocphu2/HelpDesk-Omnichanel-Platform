import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chunkKnowledgeArticle,
  computeCosineSimilarity,
  extractTextFromUploadedDocument,
  l2Normalize,
} from './kb-chunker.util.js';
import {
  buildContextualRagQuery,
  classifyPreRagIntent,
} from '../ai/intent-router.util.js';
import { AutoPilotService } from '../ai/auto-pilot.service.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RAG Vector Pipeline — Chunker, L2 Normalization & Intent Router', () => {
  it('cắt chunk có overlap, gắn tiêu đề bài và chuẩn hóa NFC + content_hash ổn định', () => {
    const longParagraph = Array.from(
      { length: 28 },
      (_, i) => `Điều khoản bảo hành số ${i + 1}: áp dụng 12 tháng chính hãng cho tai nghe và phụ kiện.`,
    ).join(' ');

    const chunks = chunkKnowledgeArticle('Chính sách bảo hành', longParagraph, {
      targetChars: 450,
      maxChars: 600,
      overlapRatio: 0.14,
    });

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < chunks.length; i += 1) {
      expect(chunks[i].chunk_index).toBe(i);
      expect(chunks[i].content.startsWith('[Chính sách bảo hành]\n')).toBe(true);
      expect(chunks[i].content_hash).toHaveLength(64);
    }

    // Kiểm tra chuẩn hóa NFC (cùng tiếng Việt tổ hợp và dựng sẵn cho ra cùng content_hash)
    const nfc = chunkKnowledgeArticle('Bảo hành', 'Đổi mới trong 30 ngày'.normalize('NFC'));
    const nfd = chunkKnowledgeArticle('Bảo hành', 'Đổi mới trong 30 ngày'.normalize('NFD'));
    expect(nfc[0].content_hash).toBe(nfd[0].content_hash);
  });

  it('chuẩn hóa vector L2 về độ dài đơn vị và tính Cosine Similarity chính xác', () => {
    const a = l2Normalize([3, 4, 0]);
    const b = l2Normalize([0.6, 0.8, 0]);
    const c = l2Normalize([0, 0, 5]);

    const normA = Math.sqrt(a.reduce((s, v) => s + v * v, 0));
    expect(normA).toBeCloseTo(1.0, 6);
    expect(computeCosineSimilarity(a, b)).toBeCloseTo(1.0, 6);
    expect(computeCosineSimilarity(a, c)).toBeCloseTo(0.0, 6);
  });

  it('trích xuất văn bản từ file .txt/.md và từ chối định dạng lạ', () => {
    const txt = extractTextFromUploadedDocument(
      'chinh-sach.md',
      'text/markdown',
      Buffer.from('# Đổi trả\nMiễn phí đổi mới trong 30 ngày.', 'utf8'),
    );
    expect(txt).toContain('Miễn phí đổi mới trong 30 ngày');

    expect(() =>
      extractTextFromUploadedDocument('virus.exe', 'application/octet-stream', Buffer.from('abc')),
    ).toThrow();
  });

  it('Intent Router phân tách chính xác chào hỏi, cảm ơn, đơn hàng, khẩn cấp và FAQ RAG', () => {
    expect(classifyPreRagIntent('Hỗ trợ', 'Xin chào shop ơi').intent).toBe('greeting');
    expect(classifyPreRagIntent('Hỗ trợ', 'Cảm ơn shop nhiều nhé').intent).toBe('closing');
    expect(classifyPreRagIntent('Hỗ trợ', 'Đơn hàng NH-123456 của tôi đâu rồi?').intent).toBe(
      'order_lookup',
    );
    expect(
      classifyPreRagIntent('Thanh toán', 'Tôi chuyển khoản bị trừ tiền 2 lần xử lý gấp!').intent,
    ).toBe('urgent_handoff');
    expect(
      classifyPreRagIntent('Hỏi đáp', 'Tai nghe hỏng có được sửa miễn phí không?').intent,
    ).toBe('faq_rag');

    // Ghép 1-2 lượt trước cho câu hỏi nối tiếp ngắn
    const contextual = buildContextualRagQuery(
      'Hỏi đáp',
      'còn phụ kiện thì sao?',
      [
        { sender_type: 'customer', content: 'Tai nghe bảo hành bao lâu?' },
        { sender_type: 'ai', content: 'Tai nghe được bảo hành 12 tháng chính hãng.' },
      ],
    );
    expect(contextual).toContain('Tai nghe bảo hành bao lâu?');
    expect(contextual).toContain('còn phụ kiện thì sao?');
  });
});

describe('RAG 2-Layer Anti-Hallucination Gate (AutoPilotService)', () => {
  function makePilot() {
    const config = {
      get: vi.fn((k: string) =>
        ({
          'ai.provider': 'gemini',
          'ai.apiKey': 'test-key',
          'ai.model': 'gemini-2.5-flash',
        })[k],
      ),
    };
    const kbService = { findRelevant: vi.fn().mockResolvedValue([]) };
    return new AutoPilotService(config as never, kbService as never);
  }

  it('Lớp 1: chặn ngay (không gọi LLM) khi Cosine Similarity thấp hơn ngưỡng của Tenant', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const pilot = makePilot();
    const res = await pilot.analyze('t-1', 'Hỏi ngoài lề', 'Shop có bán tủ lạnh Samsung không?', {
      ragRetrieval: {
        mode: 'vector',
        threshold_used: 0.65,
        top_score: 0.41,
        meets_threshold: false,
        chunks: [
          {
            chunk_id: 'chunk-1',
            kb_id: 'kb-1',
            title: 'Chính sách bảo hành tai nghe',
            category: 'policy',
            content: 'Bảo hành 12 tháng',
            score: 0.41,
          },
        ],
        embedding_model: 'gemini-embedding-001',
        embedding_dim: 768,
        query_cache_hit: false,
      },
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.can_auto_resolve).toBe(false);
    expect(res.rag_audit?.rag_mode).toBe('vector');
    expect(res.rag_audit?.rag_top_score).toBe(0.41);
    expect(res.rag_audit?.rag_threshold_used).toBe(0.65);
    expect(res.reason).toContain('Lớp 1 RAG');
  });

  it('Lớp 2: ép chuyển nhân viên nếu LLM tự khai can_auto_resolve=true nhưng không có used_chunk_ids hợp lệ', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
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
                      category: 'faq',
                      sentiment: 'neutral',
                      is_urgent: false,
                      confidence_score: 0.92,
                      can_auto_resolve: true,
                      used_chunk_ids: ['hallucinated-fake-id'],
                      draft_reply: 'Shop bảo hành 99 năm nha bạn!',
                      reason: 'Tự suy diễn',
                    }),
                  },
                ],
              },
            },
          ],
        }),
      }),
    );

    const pilot = makePilot();
    const res = await pilot.analyze('t-2', 'Bảo hành', 'Thời gian bảo hành bao lâu?', {
      ragRetrieval: {
        mode: 'vector',
        threshold_used: 0.65,
        top_score: 0.84,
        meets_threshold: true,
        chunks: [
          {
            chunk_id: 'chunk-real-1',
            kb_id: 'kb-1',
            title: 'Chính sách bảo hành',
            category: 'policy',
            content: 'Bảo hành chính hãng 12 tháng.',
            score: 0.84,
          },
        ],
        embedding_model: 'gemini-embedding-001',
        embedding_dim: 768,
        query_cache_hit: false,
      },
    });

    expect(res.can_auto_resolve).toBe(false);
    expect(res.used_chunk_ids).toEqual([]);
    expect(res.reason).toContain('Lớp 2 chặn chống bịa');
  });

  it('Lớp 2: cho phép tự trả lời khi Cosine >= ngưỡng VÀ used_chunk_ids khớp Top-K', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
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
                      category: 'faq',
                      sentiment: 'neutral',
                      is_urgent: false,
                      confidence_score: 0.94,
                      can_auto_resolve: true,
                      used_chunk_ids: ['chunk-real-1'],
                      draft_reply: 'Sản phẩm của shop được bảo hành chính hãng 12 tháng ạ.',
                      reason: 'Khớp trực tiếp chính sách bảo hành',
                    }),
                  },
                ],
              },
            },
          ],
        }),
      }),
    );

    const pilot = makePilot();
    const res = await pilot.analyze('t-3', 'Bảo hành', 'Tai nghe hư có sửa miễn phí không?', {
      ragRetrieval: {
        mode: 'vector',
        threshold_used: 0.65,
        top_score: 0.86,
        meets_threshold: true,
        chunks: [
          {
            chunk_id: 'chunk-real-1',
            kb_id: 'kb-1',
            title: 'Chính sách bảo hành',
            category: 'policy',
            content: 'Bảo hành chính hãng 12 tháng miễn phí lỗi nhà sản xuất.',
            score: 0.86,
          },
        ],
        embedding_model: 'gemini-embedding-001',
        embedding_dim: 768,
        query_cache_hit: true,
      },
    });

    expect(res.can_auto_resolve).toBe(true);
    expect(res.used_chunk_ids).toEqual(['chunk-real-1']);
    expect(res.rag_audit?.matched_chunks[0].used).toBe(true);
  });
});
