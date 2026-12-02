import { afterEach, describe, expect, it, vi } from 'vitest';
import { SmartReplyService } from './smart-reply.service.js';
import { TriageProviderService } from './triage-provider.service.js';
import { ConfigService } from '@nestjs/config';

afterEach(() => vi.unstubAllGlobals());

function service(provider: string, enabled = true) {
  const config = new ConfigService({
    ai: {
      enabled,
      provider,
      apiKey: 'test-key',
      model: provider === 'gemini' ? 'gemini-test' : 'gpt-4.1-mini',
      timeoutMs: 1000,
    },
  });
  return new SmartReplyService(
    {
      findOne: async () => ({
        ticket_id: 'id',
        ticket_code: 'TK-1001',
        subject: 'Support',
        channel: { channel_type: 'web' },
      }),
    } as never,
    {
      find: async () => [{ sender_type: 'customer', content: 'Please help' }],
    } as never,
    new TriageProviderService(config),
    config,
  );
}

describe('Smart Reply provider integration', () => {
  it('uses OpenAI configuration and reads Responses API text', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        status: 'completed',
        output: [
          {
            type: 'message',
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: 'Xin chào' }],
          },
        ],
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await service('openai').generateDraft('TK-1001')).draft).toBe(
      'Xin chào',
    );
    const [url, request] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.openai.com/v1/responses');
    const body = JSON.parse(request.body as string);
    expect(body).toMatchObject({
      model: 'gpt-4.1-mini',
      store: false,
      instructions: expect.stringContaining('lịch sự'),
    });
    expect(JSON.parse(body.input)).toEqual({
      subject: 'Support',
      channel: 'web',
      messages: [{ sender: 'customer', content: 'Please help' }],
    });
  });
  it('continues supporting Gemini', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: 'Nội dung suy luận', thought: true }, { text: 'Xin chào' }] },
            },
          ],
        }),
      })),
    );
    expect((await service('gemini').generateDraft('TK-1001')).draft).toBe(
      'Xin chào',
    );
  });
  it.each(['openai', 'gemini'])(
    'rejects incomplete output from %s',
    async (provider) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          ok: true,
          json: async () => ({
            status: 'incomplete',
            candidates: [
              {
                finishReason: 'MAX_TOKENS',
                content: { parts: [{ text: 'partial' }] },
              },
            ],
          }),
        })),
      );
      await expect(service(provider).generateDraft('TK-1001')).rejects.toMatchObject({ status: 502 });
    },
  );

  it('returns 503 without making a request when AI is disabled', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(service('openai', false).generateDraft('TK-1001')).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 504 on provider timeout', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('test timeout', 'TimeoutError')));

    await expect(service('openai').generateDraft('TK-1001')).rejects.toMatchObject({ status: 504 });
  });
});
