import { describe, expect, it } from 'vitest';
import { extractTicketCode, stripQuotedReply } from './email-reply.util.js';

describe('extractTicketCode', () => {
  it('reads the ticket code from a reply subject', () => {
    expect(extractTicketCode('Re: [TK-5114] Taoo cần hỗ trợ gấpppppp')).toBe('TK-5114');
    expect(extractTicketCode('RE: Fwd: [ tk-1234 ] hello')).toBe('TK-1234');
  });

  it('returns null without a bracketed code', () => {
    expect(extractTicketCode('Thanh toán bị lỗi TK-5114')).toBeNull();
    expect(extractTicketCode('')).toBeNull();
    expect(extractTicketCode(undefined)).toBeNull();
  });
});

describe('stripQuotedReply', () => {
  it('removes a Gmail Vietnamese quote header split over two lines', () => {
    const body = [
      'Tôi không biết',
      '',
      'Vào Th 6, 27 thg 11, 2026 lúc 16:36 HelpDesk+ Support Team <',
      'vongocphu136@gmail.com> đã viết:',
      '',
      '> Chào bạn,',
      '> HelpDesk+ rất tiếc vì sự cố thanh toán.',
    ].join('\n');
    expect(stripQuotedReply(body)).toBe('Tôi không biết');
  });

  it('removes an English Gmail quote header', () => {
    const body = 'Still broken.\n\nOn Fri, Nov 27, 2026 at 4:36 PM Support <a@b.c> wrote:\n> old';
    expect(stripQuotedReply(body)).toBe('Still broken.');
  });

  it('removes lines starting with >', () => {
    expect(stripQuotedReply('Mã đơn là HD-01\r\n> trích dẫn cũ')).toBe('Mã đơn là HD-01');
  });

  it('removes an Outlook original message block', () => {
    const body = 'Đã gửi ảnh.\n\n-----Original Message-----\nFrom: Support\nSubject: x';
    expect(stripQuotedReply(body)).toBe('Đã gửi ảnh.');
  });

  it('keeps the original text when everything would be removed', () => {
    expect(stripQuotedReply('> chỉ có trích dẫn')).toBe('> chỉ có trích dẫn');
  });
});
