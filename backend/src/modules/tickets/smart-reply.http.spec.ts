import { Test } from '@nestjs/testing';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { SmartReplyService } from '../ai/smart-reply.service.js';
import { AuthService } from '../auth/auth.service.js';
import { OutboundDispatcherService } from './outbound-dispatcher.service.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';

it('returns a draft only to staff and leaves delivery untouched', async () => {
  const draft = 'Chào bạn, chúng tôi sẽ kiểm tra giao dịch bị trừ hai lần.';
  const generateDraft = vi.fn().mockResolvedValue({ draft, model: 'test-model' });
  const sendReply = vi.fn();
  const module = await Test.createTestingModule({
    controllers: [TicketsController],
    providers: [
      { provide: TicketsService, useValue: {} },
      { provide: SmartReplyService, useValue: { generateDraft } },
      { provide: OutboundDispatcherService, useValue: { sendReply } },
      {
        provide: AuthService,
        useValue: { authenticate: async (token: string) => ({ role: token }) },
      },
    ],
  }).compile();
  const app = module.createNestApplication({ logger: false });
  app.setGlobalPrefix('api/v1');
  try {
    await app.listen(0, '127.0.0.1');
    const api = request(await app.getUrl());
    const endpoint = '/api/v1/tickets/TK-1001/smart-reply';
    await api.get(endpoint).expect(401);
    await api.get(endpoint).set('Authorization', 'Bearer customer').expect(403);
    expect(generateDraft).not.toHaveBeenCalled();

    await api.get(endpoint).set('Authorization', 'Bearer agent')
      .expect(200).expect('Cache-Control', 'no-store')
      .expect(({ body }) => expect(body.data.draft).toBe(draft));
    expect(generateDraft).toHaveBeenCalledExactlyOnceWith('TK-1001');
    expect(sendReply).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
