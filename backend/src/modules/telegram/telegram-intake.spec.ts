import { describe, expect, it, vi } from 'vitest';
import { TelegramService } from './telegram.service.js';
import { TelegramProcessedUpdate } from './telegram-processed-update.entity.js';
import { formatTelegramHtml } from './telegram-ui.util.js';

describe('Telegram intake commit boundary', () => {
  it.each([false, true])(
    'publishes only after commit (rollback=%s)',
    async (rollback) => {
      const ticket = {
        ticket_id: 'id',
        ticket_code: 'TK-1001',
        subject: 'test',
      };
      const tickets = {
        createFromWebForm: vi.fn(async () => ticket),
        publishCreatedTicket: vi.fn(),
      };
      const processed = {
        createQueryBuilder: () => ({
          insert() {
            return this;
          },
          values() {
            return this;
          },
          orIgnore() {
            return this;
          },
          returning() {
            return this;
          },
          execute: async () => ({ raw: [{ id: 'processed' }] }),
        }),
        update: vi.fn(),
      };
      const users = {
        findOne: async () => ({ user_id: 'customer', status: 'active' }),
      };
      const database = {
        transaction: async (
          callback: (manager: unknown) => Promise<unknown>,
        ) => {
          const result = await callback({
            getRepository: (entity: unknown) =>
              entity === TelegramProcessedUpdate ? processed : users,
          });
          expect(tickets.publishCreatedTicket).not.toHaveBeenCalled();
          if (rollback) throw new Error('rollback');
          return result;
        },
      };
      const service = new TelegramService(
        tickets as never,
        database as never,
        { get: () => undefined } as never,
      );
      const result = service.handleUpdate({
        update_id: 1,
        message: {
          message_id: 1,
          text: 'Need support urgently',
          chat: { id: 123, type: 'private' },
          from: { id: 123, first_name: 'Customer' },
        },
      });
      if (rollback) {
        await expect(result).rejects.toThrow('rollback');
        expect(tickets.publishCreatedTicket).not.toHaveBeenCalled();
      } else {
        await result;
        expect(tickets.publishCreatedTicket).toHaveBeenCalledWith(ticket);
      }
    },
  );

  it('asks unlinked Telegram customer for their email after creating a ticket', async () => {
    const ticket = {
      ticket_id: 't-1',
      ticket_code: 'TK-2001',
      subject: 'Yêu cầu hỗ trợ Telegram - Tai nghe bảo hành bao lâu?',
    };
    const tickets = {
      createFromWebForm: vi.fn(async () => ticket),
      publishCreatedTicket: vi.fn(),
    };
    const processed = {
      createQueryBuilder: () => ({
        insert() { return this; },
        values() { return this; },
        orIgnore() { return this; },
        returning() { return this; },
        execute: async () => ({ raw: [{ id: 'p-1' }] }),
      }),
      update: vi.fn(),
    };
    const users = {
      findOne: async () => ({ user_id: 'cust-1', email: null, phone: null, status: 'active' }),
    };
    const database = {
      transaction: async (callback: (manager: unknown) => Promise<unknown>) =>
        callback({
          getRepository: (entity: unknown) =>
            entity === TelegramProcessedUpdate ? processed : users,
        }),
    };
    const service = new TelegramService(
      tickets as never,
      database as never,
      { get: () => 'fake-bot-token' } as never,
    );
    const sendSpy = vi.spyOn(service, 'sendTelegramMessage').mockResolvedValue(undefined);

    await service.handleUpdate({
      update_id: 2,
      message: {
        message_id: 2,
        text: 'Tai nghe bảo hành bao lâu?',
        chat: { id: 456, type: 'private' },
        from: { id: 456, first_name: 'An' },
      },
    });

    expect(sendSpy).toHaveBeenCalledWith(
      'fake-bot-token',
      456,
      expect.stringContaining('địa chỉ Email'),
      expect.objectContaining({ keyboard: expect.any(Array) }),
    );
  });

  it('links plain email reply directly without creating a spam ticket', async () => {
    const tickets = {
      createFromWebForm: vi.fn(),
      publishCreatedTicket: vi.fn(),
    };
    const userRepo = {
      findOne: vi.fn().mockResolvedValue({ user_id: 'tg-u1', email: null, phone: null, status: 'active' }),
      update: vi.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: () => ({
        innerJoin() { return this; },
        where() { return this; },
        andWhere() { return this; },
        getOne: vi.fn().mockResolvedValue(null),
      }),
    };
    const database = {
      transaction: async (callback: (manager: unknown) => Promise<unknown>) =>
        callback({
          getRepository: () => userRepo,
          query: vi.fn().mockResolvedValue([{ ticket_code: 'TK-6653' }]),
        }),
    };
    const service = new TelegramService(
      tickets as never,
      database as never,
      { get: () => 'fake-bot-token' } as never,
    );
    const sendSpy = vi.spyOn(service, 'sendTelegramMessage').mockResolvedValue(undefined);

    await service.handleUpdate({
      update_id: 3,
      message: {
        message_id: 3,
        text: 'thôi tôi dùng email này nè\n\nphivo2005kk@gmail.com',
        chat: { id: 456, type: 'private' },
        from: { id: 456, first_name: 'An' },
      },
    });

    expect(tickets.createFromWebForm).not.toHaveBeenCalled();
    expect(userRepo.update).toHaveBeenCalledWith(
      { user_id: 'tg-u1' },
      expect.objectContaining({ email: 'phivo2005kk@gmail.com' }),
    );
    expect(sendSpy).toHaveBeenCalledWith(
      'fake-bot-token',
      456,
      expect.stringContaining('TK-6653'),
      { remove_keyboard: true },
    );
  });

  it('formats Telegram HTML safely (escapes tags and renders bold/code)', () => {
    const out = formatTelegramHtml('Xin chào **NOAH <Retail>** mã `NH-001` & hỗ trợ');
    expect(out).toBe('Xin chào <b>NOAH &lt;Retail&gt;</b> mã <code>NH-001</code> &amp; hỗ trợ');
  });

  it('handles /menu command with inline menu and persistent reply keyboard', async () => {
    const tickets = { createFromWebForm: vi.fn(), publishCreatedTicket: vi.fn() };
    const service = new TelegramService(
      tickets as never,
      {} as never,
      { get: () => 'fake-bot-token' } as never,
    );
    const sendSpy = vi.spyOn(service, 'sendTelegramMessage').mockResolvedValue(undefined);

    await service.handleUpdate(
      {
        update_id: 4,
        message: {
          message_id: 4,
          text: '/menu',
          chat: { id: 789, type: 'private' },
          from: { id: 789, first_name: 'Linh' },
        },
      },
      {
        botToken: 'fake-bot-token',
        channelConfig: {
          telegram_shop_url: 'https://noahretail.vn',
          telegram_menu_buttons: [
            { label: '🛡️ Bảo hành NOAH', prompt: 'Bảo hành bao lâu?' },
          ],
        },
      },
    );

    expect(sendSpy).toHaveBeenCalledTimes(2);
    expect(sendSpy.mock.calls[0][3]).toEqual(
      expect.objectContaining({ inline_keyboard: expect.any(Array) }),
    );
    expect(sendSpy.mock.calls[1][3]).toEqual(
      expect.objectContaining({ keyboard: expect.any(Array), is_persistent: true }),
    );
  });

  it('handles callback_query CSAT 5-star rating and edits the rating message', async () => {
    const publishTicketUpdated = vi.fn();
    const tickets = {
      findById: vi.fn().mockResolvedValue({
        ticket_id: 't-55',
        ticket_code: 'TK-5555',
        status: 'resolved',
      }),
      publishTicketUpdated,
    };
    const database = {
      query: vi.fn().mockResolvedValue([{ name: 'NOAH Retail' }]),
      transaction: async (cb: (m: unknown) => Promise<unknown>) =>
        cb({
          getRepository: () => ({
            findOne: vi.fn().mockResolvedValue({ user_id: 'u-1' }),
          }),
          query: vi.fn().mockResolvedValue([{ ticket_id: 't-55', ticket_code: 'TK-5555' }]),
        }),
    };
    const service = new TelegramService(
      tickets as never,
      database as never,
      { get: () => 'fake-bot-token' } as never,
    );
    vi.spyOn(service, 'answerCallbackQuery').mockResolvedValue(undefined);
    const editSpy = vi.spyOn(service, 'editMessageText').mockResolvedValue(undefined);

    await service.handleUpdate(
      {
        update_id: 5,
        callback_query: {
          id: 'cq-1',
          data: 'hd:rate:t-55:5',
          from: { id: 789, first_name: 'Linh' },
          message: { message_id: 99, chat: { id: 789, type: 'private' } },
        },
      },
      { botToken: 'fake-bot-token', tenantId: 'tenant-1' },
    );

    expect(publishTicketUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ ticket_code: 'TK-5555', status: 'resolved' }),
    );
    expect(editSpy).toHaveBeenCalledWith(
      'fake-bot-token',
      789,
      99,
      expect.stringContaining('5/5'),
    );
  });

  it('sendTelegramPhoto uploads inline PNG to /sendPhoto and never leaks token on failure', async () => {
    const service = new TelegramService(
      {} as never,
      {} as never,
      { get: () => undefined } as never,
    );
    const pngDataUri =
      'data:image/png;base64,' +
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]).toString('base64');

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const urlStr = String(url);
      if (urlStr.includes('/sendChatAction')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (urlStr.includes('/sendPhoto')) {
        return new Response(JSON.stringify({ ok: true, result: { message_id: 10 } }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 500 });
    });

    await service.sendTelegramPhoto(
      'SECRET_TOKEN_XYZ',
      12345,
      pngDataUri,
      '[TK-9001] Ảnh hướng dẫn bảo hành',
    );

    const photoCall = fetchMock.mock.calls.find(([u]) =>
      String(u).includes('/sendPhoto'),
    );
    expect(photoCall).toBeDefined();
    expect(photoCall?.[1]?.body).toBeInstanceOf(FormData);

    fetchMock.mockRejectedValue(new Error('network error SECRET_TOKEN_XYZ'));
    await expect(
      service.sendTelegramPhoto('SECRET_TOKEN_XYZ', 12345, pngDataUri, 'test'),
    ).rejects.toThrow('TELEGRAM_DELIVERY_FAILED');
    fetchMock.mockRestore();
  });

  it('preserves inbound Telegram photo even when caption is shorter than 5 chars', async () => {
    const createdTicket = {
      ticket_id: 'tk-img-1',
      ticket_code: 'TK-8080',
      subject: 'Yêu cầu hỗ trợ Telegram - Khách hàng gửi hình ảnh đính kèm: lỗi',
    };
    const tickets = {
      createFromWebForm: vi.fn().mockResolvedValue(createdTicket),
      publishCreatedTicket: vi.fn(),
    };
    const processedRepo = {
      createQueryBuilder: () => ({
        insert: () => ({
          values: () => ({
            orIgnore: () => ({
              returning: () => ({
                execute: async () => ({ raw: [{ id: 'proc-img-1' }] }),
              }),
            }),
          }),
        }),
      }),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const userRepo = {
      findOne: vi.fn().mockResolvedValue({
        user_id: 'u-tg-img',
        email: 'khach@example.com',
        status: 'active',
      }),
    };
    const database = {
      query: vi.fn().mockResolvedValue([{ name: 'NOAH Retail' }]),
      transaction: async (cb: (m: unknown) => Promise<unknown>) =>
        cb({
          getRepository: (entity: { name?: string }) =>
            entity?.name === 'TelegramProcessedUpdate' ? processedRepo : userRepo,
        }),
    };
    const service = new TelegramService(
      tickets as never,
      database as never,
      { get: () => 'fake-bot-token' } as never,
    );
    vi.spyOn(service, 'sendChatAction').mockResolvedValue(undefined);
    vi.spyOn(service, 'sendTelegramMessage').mockResolvedValue(undefined);

    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('/getFile')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: { file_path: 'photos/file_1.png', file_size: pngBytes.length },
          }),
          { status: 200 },
        );
      }
      return new Response(pngBytes, { status: 200 });
    });

    await service.handleUpdate({
      update_id: 99,
      message: {
        message_id: 99,
        caption: 'lỗi',
        photo: [{ file_id: 'AgAC123', width: 800, height: 600, file_size: pngBytes.length }],
        chat: { id: 555, type: 'private' },
        from: { id: 555, first_name: 'Minh' },
      },
    });

    expect(tickets.createFromWebForm).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Khách hàng gửi hình ảnh đính kèm: lỗi',
        attachment_url: `data:image/png;base64,${pngBytes.toString('base64')}`,
      }),
      expect.anything(),
      'u-tg-img',
      undefined,
    );
    fetchMock.mockRestore();
  });
});
