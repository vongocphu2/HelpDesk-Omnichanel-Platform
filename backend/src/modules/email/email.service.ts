
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { Interval } from '@nestjs/schedule';
import * as nodemailer from 'nodemailer';
import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { NormalizedEmail } from './normalized-email.interface.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { EmailProcessedMessage } from './email-processed.entity.js';
import { extractTicketCode, stripQuotedReply } from './email-reply.util.js';
import { Channel } from '../../database/entities/index.js';
import { withTenant } from '../../database/with-tenant.js';

export interface EmailSmtpOverride {
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  pass?: string;
  from?: string;
  fromName?: string;
}

export interface EmailImapOverride {
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  pass?: string;
}

interface EmailSyncState {
  uidValidity: string | null;
  lastProcessedUid: number | null;
  failedUids: number[];
}
@Injectable()
export class EmailService implements OnModuleDestroy {
  private persistentImapClient: ImapFlow | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly ticketsService: TicketsService,
    @InjectRepository(EmailProcessedMessage)
    private readonly processedEmailRepo: Repository<EmailProcessedMessage>,
    private readonly dataSource: DataSource,
  ) {}

  async onModuleDestroy(): Promise<void> {
    if (this.persistentImapClient) {
      const client = this.persistentImapClient;
      this.persistentImapClient = null;
      await this.closeImapClient(client).catch(() => undefined);
    }
  }

  private async withPersistentImapClient<T>(
    operation: (client: ImapFlow) => Promise<T>,
  ): Promise<T> {
    if (!this.persistentImapClient || !this.persistentImapClient.usable) {
      if (this.persistentImapClient) {
        await this.closeImapClient(this.persistentImapClient).catch(() => undefined);
      }
      const fresh = this.createImapClient();
      fresh.on?.('error', () => {
        if (this.persistentImapClient === fresh) {
          this.persistentImapClient = null;
        }
      });
      await fresh.connect();
      this.persistentImapClient = fresh;
    }
    try {
      return await operation(this.persistentImapClient);
    } catch (err) {
      const broken = this.persistentImapClient;
      this.persistentImapClient = null;
      if (broken) {
        await this.closeImapClient(broken).catch(() => undefined);
      }
      throw err;
    }
  }

  private async withImapClient<T>(
    imapOverride: EmailImapOverride | undefined,
    operation: (client: ImapFlow) => Promise<T>,
  ): Promise<T> {
    if (!imapOverride) {
      return this.withPersistentImapClient(operation);
    }

    const client = this.createImapClient(imapOverride);
    try {
      await client.connect();
      return await operation(client);
    } finally {
      await this.closeImapClient(client);
    }
  }

  // Hàm 1: Lấy cấu hình IMAP từ Shop hoặc file .env
  getImapConfig(imapOverride?: EmailImapOverride) {
    const port =
      imapOverride?.port ??
      Number(this.configService.get<string>('EMAIL_IMAP_PORT'));
    return {
      host:
        imapOverride?.host ||
        this.configService.get<string>('EMAIL_IMAP_HOST'),
      port,
      secure: imapOverride?.secure ?? this.getImapSecure(port),
      user:
        imapOverride?.user || this.configService.get<string>('EMAIL_USER'),
    };
  }

  // Hàm 2: Kiểm tra kết nối Gmail qua IMAP (hỗ trợ config từng Shop)
  async testImapConnection(imapOverride?: EmailImapOverride): Promise<boolean> {
    const client = this.createImapClient(imapOverride);

    try {
      await client.connect();

      console.log('Kết nối Gmail IMAP thành công!');
      return true;
    } catch {
      console.error('Kết nối Gmail IMAP thất bại.');
      return false;
    } finally {
      await this.closeImapClient(client);
    }
  }

  // Hàm 3: Đọc thông tin tối đa 5 email cuối trong INBOX
  async readInboxEmails() {
    const client = this.createImapClient();

    try {
      // Bước 1: Kết nối Gmail
      await client.connect();

      // Bước 2: Mở hộp thư INBOX
      const lock = await client.getMailboxLock('INBOX');

      try {
        const mailbox = client.mailbox;

        if (!mailbox) {
          throw new Error('Không thể mở hộp thư INBOX');
        }

        // Bước 3: Lấy tổng số email
        const total = mailbox.exists;

        if (total === 0) {
          console.log('Hộp thư INBOX hiện không có email.');
          return [];
        }

        // Bước 4: Xác định tối đa 5 email cuối
        const start = Math.max(1, total - 4);

        const emails: {
          uid: number;
          subject: string;
          from: string;
          date: Date | null;
        }[] = [];

        // Bước 5: Đọc thông tin email
        for await (const message of client.fetch(
          `${start}:${total}`,
          {
            envelope: true,
            uid: true,
          },
        )) {
          const rawDate = message.envelope?.date;
          const date = rawDate == null ? null : new Date(rawDate);

          emails.push({
            uid: message.uid,
            subject:
              message.envelope?.subject ?? '(Không có tiêu đề)',
            from:
              message.envelope?.from?.[0]?.address ??
              '(Không rõ người gửi)',
            date: date && !Number.isNaN(date.getTime()) ? date : null,
          });
        }

        return emails;
      } finally {
        // Bước 6: Giải phóng khóa INBOX
        lock.release();
      }
    } finally {
      // Bước 7: Đóng kết nối IMAP
      await this.closeImapClient(client);
    }
  }
  
  // Hàm 4: Đọc nội dung của một email theo UID (tái sử dụng kết nối IMAP bền bỉ)
  async readEmailContent(uid: number, imapOverride?: EmailImapOverride) {
    if (!Number.isSafeInteger(uid) || uid <= 0) {
      throw new Error('UID email không hợp lệ');
    }

    return this.withImapClient(imapOverride, async (client) => {
      const lock = await client.getMailboxLock('INBOX');
      try {
        const message = await client.fetchOne(
          uid,
          { source: true },
          { uid: true },
        );

        if (!message || !message.source) {
          throw new Error('Không tìm thấy email trong INBOX');
        }

        const parsed = await simpleParser(message.source);

        return {
          uid: uid,
          messageId: parsed.messageId ?? null,
          subject: parsed.subject ?? '(Không có tiêu đề)',
          from: parsed.from?.value?.[0]?.address ?? '',
          text: parsed.text ?? '',
          date: parsed.date ?? null,
        };
      } finally {
        lock.release();
      }
    });
  }
  
  // Chuẩn hóa email thành dữ liệu dùng cho Ticket Service
  async normalizeEmail(
    uid: number,
    imapOverride?: EmailImapOverride,
  ): Promise<NormalizedEmail> {
    // Đọc nội dung email từ Gmail
    const email = await this.readEmailContent(uid, imapOverride);

    // Lấy địa chỉ email người gửi
    const fromEmail = email.from?.trim() ?? '';

    // Không xử lý email thiếu người gửi
    if (!fromEmail) {
      throw new Error(
        `Email UID ${uid} không có thông tin người gửi`,
      );
    }

    return {
      messageId: email.messageId?.trim() || null,
      subject: email.subject?.trim() || '(Không có tiêu đề)',
      fromEmail,
      content: email.text?.trim() || '',
      receivedAt: email.date ?? null,
      imapUid: uid,
      channel: 'EMAIL',
    };
  }
  
async createTicketFromEmail(email: NormalizedEmail) {
  const subject =
    email.subject.trim().length >= 5
      ? email.subject.trim()
      : `Email: ${email.subject.trim() || 'Không có tiêu đề'}`;

  const description =
    email.content.trim().length >= 10
      ? email.content.trim()
      : email.content.trim() ||
        'Khách hàng gửi email không có nội dung.';

  return this.ticketsService.createFromWebForm({
    customer_name:
      email.fromEmail.split('@')[0] || 'Email Customer',
    customer_email: email.fromEmail,
    subject,
    description,
    channel_type: 'email',
    priority: 'medium',
  });
}


  // Tự động kiểm tra Gmail mỗi 1 phút
  private isCheckingEmail = false;
  
 
private async processEmailWithTransaction(
  email: NormalizedEmail,
  uidValidity: string,
  options?: { mailbox?: string; tenantId?: string; channelId?: string },
): Promise<void> {
  const mailbox = (
    options?.mailbox ?? this.configService.getOrThrow<string>('EMAIL_USER')
  )
    .trim()
    .toLowerCase();

  const runInTransaction = async (manager: import('typeorm').EntityManager) => {
    const processedRepo = manager.getRepository(EmailProcessedMessage);

    // Khóa duy nhất ngăn đăng ký trùng một email.
    const inserted = await processedRepo
      .createQueryBuilder()
      .insert()
      .values({
        mailbox,
        uidValidity,
        imapUid: email.imapUid,
        messageId: email.messageId,
        ticketId: null,
        status: 'processing',
      })
      .orIgnore()
      .returning(['id'])
      .execute();

    // Email đã được xử lý trong một transaction trước đó.
    if (inserted.raw.length === 0) {
      console.log('[EMAIL SKIPPED - DUPLICATE]', {
        imapUid: email.imapUid,
      });
      return;
    }

    // Email trả lời "Re: [TK-xxxx]" từ đúng khách hàng: nối vào ticket gốc.
    const replyCode = extractTicketCode(email.subject);
    if (replyCode) {
      const reply = await this.ticketsService.appendCustomerEmailReply(
        replyCode,
        email.fromEmail,
        stripQuotedReply(email.content) ||
          'Khách hàng gửi email trả lời không có nội dung.',
        manager,
      );
      if (reply) {
        await processedRepo.update(
          { id: inserted.identifiers[0].id as string },
          { ticketId: reply.ticket.ticket_id, status: 'completed' },
        );
        console.log('[EMAIL REPLY THREADED]', {
          imapUid: email.imapUid,
          ticketCode: reply.ticket.ticket_code,
        });
        return { kind: 'reply' as const, ...reply };
      }
    }

    // Tạo Ticket bằng cùng EntityManager (truyền đúng channelId nếu có).
    const ticket = await this.ticketsService.createFromWebForm(
      {
        customer_name:
          email.fromEmail.split('@')[0] || 'Email Customer',
        customer_email: email.fromEmail,
        subject:
          email.subject.trim().length >= 5
            ? email.subject.trim()
            : `Email: ${email.subject.trim() || 'Không có tiêu đề'}`,
        description:
          email.content.trim().length >= 10
            ? email.content.trim()
            : email.content.trim() ||
              'Khách hàng gửi email không có nội dung.',
        channel_type: 'email',
        priority: 'medium',
      },
      manager,
      undefined,
      options?.channelId,
    );

    // Đánh dấu hoàn tất trong cùng transaction.
    await processedRepo.update(
      { id: inserted.identifiers[0].id as string },
      {
        ticketId: ticket.ticket_id,
        status: 'completed',
      },
    );

    console.log('[EMAIL TICKET CREATED]', {
      imapUid: email.imapUid,
      ticketId: ticket.ticket_id,
      ticketCode: ticket.ticket_code,
    });
    return { kind: 'created' as const, ticket };
  };

  const created = options?.tenantId
    ? await withTenant(this.dataSource, options.tenantId, runInTransaction)
    : await this.dataSource.transaction(runInTransaction);
  // Chỉ phát realtime sau khi transaction đã commit.
  if (created?.kind === 'reply') {
    this.ticketsService.publishCustomerReply(created.ticket, created.message);
  } else if (created?.kind === 'created') {
    this.ticketsService.publishCreatedTicket(created.ticket);
  }
}


  
  
  @Interval(8000)
  async checkNewEmailsAutomatically(): Promise<void> {
    // Tránh chạy chồng hai lần kiểm tra
    if (this.isCheckingEmail) {
      return;
    }

    this.isCheckingEmail = true;

    try {
      const polledMailboxes = new Set<string>();
      const hasRealDbQuery = typeof this.dataSource?.query === 'function';

      // 1. Lấy danh sách Shop active (public.tenants không bật RLS) rồi query channels trong withTenant
      try {
        if (hasRealDbQuery) {
          const tenants: Array<{ tenant_id: string }> =
            await this.dataSource.query(
              `SELECT tenant_id FROM public.tenants WHERE status = 'active'`,
            );

          for (const row of tenants) {
            const emailChannels = await withTenant(
              this.dataSource,
              row.tenant_id,
              (manager) =>
                manager.getRepository(Channel).find({
                  where: { channel_type: 'email' },
                }),
            );

            for (const ch of emailChannels) {
              if (!ch.config_json) continue;
              let cfg: Record<string, unknown> = {};
              try {
                const parsed = JSON.parse(ch.config_json) as unknown;
                if (typeof parsed === 'object' && parsed !== null) {
                  cfg = parsed as Record<string, unknown>;
                }
              } catch {
                continue;
              }

              const imapHost =
                typeof cfg.imap_host === 'string' ? cfg.imap_host.trim() : '';
              const imapUser =
                typeof cfg.imap_user === 'string'
                  ? cfg.imap_user.trim()
                  : typeof cfg.email_user === 'string'
                    ? cfg.email_user.trim()
                    : '';
              const imapPass =
                typeof cfg.imap_pass === 'string'
                  ? cfg.imap_pass
                  : typeof cfg.email_password === 'string'
                    ? cfg.email_password
                    : '';

              if (!imapHost || !imapUser || !imapPass) continue;

              const imapPort =
                typeof cfg.imap_port === 'number' ? cfg.imap_port : 993;
              const imapSecure =
                typeof cfg.imap_secure === 'boolean'
                  ? cfg.imap_secure
                  : imapPort === 993;

              polledMailboxes.add(imapUser.toLowerCase());
              await this.syncMailbox(
                {
                  host: imapHost,
                  port: imapPort,
                  secure: imapSecure,
                  user: imapUser,
                  pass: imapPass,
                },
                {
                  stateKey: `channel-${ch.channel_id}`,
                  mailbox: imapUser,
                  tenantId: ch.tenant_id ?? row.tenant_id,
                  channelId: ch.channel_id,
                },
              );
            }
          }
        }
      } catch (err) {
        console.warn(
          '[EMAIL AUTO CHECK] Không thể đọc danh sách channel email theo tenant:',
          err instanceof Error ? err.message : String(err),
        );
      }

      // 2. Fallback hộp thư .env: bắt buộc có ánh xạ rõ ràng EMAIL_TENANT_ID (+ channel thuộc tenant) khi chạy DB thật
      const host = this.configService.get<string>('EMAIL_IMAP_HOST');
      const user = this.configService.get<string>('EMAIL_USER');
      if (
        host &&
        user &&
        !user.includes('example.com') &&
        !user.includes('your_helpdesk') &&
        !polledMailboxes.has(user.trim().toLowerCase())
      ) {
        if (!hasRealDbQuery) {
          await this.syncMailbox();
        } else {
          const envTenantId =
            this.configService.get<string>('EMAIL_TENANT_ID')?.trim();
          const envChannelId =
            this.configService.get<string>('EMAIL_CHANNEL_ID')?.trim();

          if (!envTenantId) {
            console.error(
              `[EMAIL AUTO CHECK] Hộp thư .env (${user}) thiếu ánh xạ EMAIL_TENANT_ID; bỏ qua đồng bộ.`,
            );
          } else {
            const mappedChannel = await withTenant(
              this.dataSource,
              envTenantId,
              (manager) =>
                manager.getRepository(Channel).findOne({
                  where: envChannelId
                    ? { channel_id: envChannelId, channel_type: 'email' }
                    : { channel_type: 'email' },
                }),
            );
            if (!mappedChannel) {
              console.error(
                `[EMAIL AUTO CHECK] Không tìm thấy channel email thuộc tenant ${envTenantId} cho hộp thư .env (${user}); bỏ qua đồng bộ.`,
              );
            } else {
              await this.syncMailbox(undefined, {
                tenantId: envTenantId,
                channelId: mappedChannel.channel_id,
              });
            }
          }
        }
      }
    } finally {
      this.isCheckingEmail = false;
    }
  }

  private async syncMailbox(
    imapOverride?: EmailImapOverride,
    options?: {
      stateKey?: string;
      mailbox?: string;
      tenantId?: string;
      channelId?: string;
    },
  ): Promise<void> {
    try {
      // Đọc trạng thái đã lưu từ JSON
      const state = await this.loadEmailSyncState(options?.stateKey);

      // Lấy UIDVALIDITY và mốc UID hiện tại từ Gmail
      const inboxInfo = await this.getInboxSyncInfo(imapOverride);

      // Lần chạy đầu tiên: bỏ qua email cũ (phương án A)
      if (
        state.uidValidity === null &&
        state.lastProcessedUid === null
      ) {
        await this.saveEmailSyncState(
          {
            uidValidity: inboxInfo.uidValidity,
            lastProcessedUid: inboxInfo.lastUid,
            failedUids: [],
          },
          options?.stateKey,
        );

        console.log(
          `[EMAIL AUTO CHECK] Khởi tạo trạng thái${options?.mailbox ? ` (${options.mailbox})` : ''}: UID ${inboxInfo.lastUid}`,
        );

        return;
      }

      // Không tự đặt lại trạng thái khi UIDVALIDITY thay đổi
      if (state.uidValidity !== inboxInfo.uidValidity) {
        throw new Error(
          'UIDVALIDITY đã thay đổi. Cần kiểm tra trạng thái đồng bộ.',
        );
      }

      if (state.lastProcessedUid === null) {
        throw new Error('Trạng thái UID chưa hợp lệ');
      }

      // Nếu không có UID mới và không có UID lỗi tồn đọng thì kết thúc ngay lập tức (~100ms)
      if (
        state.lastProcessedUid >= inboxInfo.lastUid &&
        state.failedUids.length === 0
      ) {
        return;
      }

      // Tìm các email mới
      const newUids =
        state.lastProcessedUid < inboxInfo.lastUid
          ? await this.getNewEmailUids(state.lastProcessedUid, imapOverride)
          : [];

      // Retry failed messages even after the cursor has advanced or the app restarts.
      const pendingUids = new Set(state.failedUids);
      const uids = [...new Set([...state.failedUids, ...newUids])]
        .sort((a, b) => a - b);

      if (uids.length === 0) {
        console.log('[EMAIL AUTO CHECK] Không có email mới.');
        return;
      }

      console.log(
        `[EMAIL AUTO CHECK] Xử lý ${uids.length} email mới hoặc cần thử lại.`,
      );

      for (const uid of uids) {
        try {
          const email = await this.normalizeEmail(uid, imapOverride);

          console.log('[EMAIL NORMALIZED]', {
            imapUid: email.imapUid,
            messageIdPresent: email.messageId !== null,
            subjectPresent: email.subject.length > 0,
            fromEmailPresent: email.fromEmail.length > 0,
            contentLength: email.content.length,
            receivedAt: email.receivedAt,
            channel: email.channel,
          });

          await this.processEmailWithTransaction(email, state.uidValidity, {
            mailbox: options?.mailbox,
            tenantId: options?.tenantId,
            channelId: options?.channelId,
          });
          pendingUids.delete(uid);
        } catch (error) {
          pendingUids.add(uid);
          console.error(
            `[EMAIL AUTO CHECK] UID ${uid} thất bại; sẽ thử lại ở lượt sau:`,
            error instanceof Error ? error.message : 'Lỗi không xác định',
          );
        }

        // Persist the cursor and retry list together. A disk failure aborts this
        // poll; the DB's unique key makes replaying a committed ticket safe.
        await this.saveEmailSyncState(
          {
            uidValidity: state.uidValidity,
            lastProcessedUid: Math.max(state.lastProcessedUid, uid),
            failedUids: [...pendingUids].sort((a, b) => a - b),
          },
          options?.stateKey,
        );
        state.lastProcessedUid = Math.max(state.lastProcessedUid, uid);
      }
    } catch (error) {
      console.error(
        `[EMAIL AUTO CHECK] Lỗi đồng bộ${options?.mailbox ? ` (${options.mailbox})` : ''}:`,
        error instanceof Error
          ? error.message
          : 'Lỗi không xác định',
      );
    }
  }

  // Lấy UID của các email có UID lớn hơn lastUid (tái sử dụng kết nối IMAP bền bỉ)
  async getNewEmailUids(
    lastUid: number,
    imapOverride?: EmailImapOverride,
  ): Promise<number[]> {
    if (!Number.isSafeInteger(lastUid) || lastUid < 0) {
      throw new Error('lastUid không hợp lệ');
    }

    return this.withImapClient(imapOverride, async (client) => {
      const lock = await client.getMailboxLock('INBOX');
      try {
        const messages = client.fetch(
          `${lastUid + 1}:*`,
          { uid: true },
          { uid: true },
        );

        const uids: number[] = [];

        for await (const message of messages) {
          if (message.uid > lastUid) {
            uids.push(message.uid);
          }
        }

        return uids.sort((a, b) => a - b);
      } finally {
        lock.release();
      }
    });
  }
  
  // Gửi email thông qua SMTP (ưu tiên cấu hình Shop nếu có, fallback về .env)
  async sendEmail(
    to: string,
    subject: string,
    text: string,
    html?: string,
    smtpOverride?: EmailSmtpOverride,
  ): Promise<string> {
    const host =
      smtpOverride?.host ||
      this.configService.get<string>('EMAIL_SMTP_HOST');
    const port =
      smtpOverride?.port ??
      Number(this.configService.get<string>('EMAIL_SMTP_PORT'));
    const secure =
      smtpOverride?.secure ??
      this.configService.get<string>('EMAIL_SMTP_SECURE') === 'true';

    const user =
      smtpOverride?.user || this.configService.get<string>('EMAIL_USER');
    const pass =
      smtpOverride?.pass || this.configService.get<string>('EMAIL_PASSWORD');
    const fromName =
      smtpOverride?.fromName ||
      this.configService.get<string>('EMAIL_FROM_NAME');
    const rawFrom =
      smtpOverride?.from ||
      this.configService.get<string>('EMAIL_FROM') ||
      user;
    const from = fromName && rawFrom ? `"${fromName}" <${rawFrom}>` : rawFrom;

    // Kiểm tra cấu hình SMTP
    if (
      !host ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      !user ||
      !pass ||
      !from
    ) {
      throw new Error('Cấu hình SMTP chưa đầy đủ hoặc không hợp lệ');
    }

    if (!to?.trim() || !subject?.trim()) {
      throw new Error('Thiếu người nhận hoặc tiêu đề email');
    }

    // Tạo kết nối SMTP
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: {
        user,
        pass,
      },
    });

    // Gửi email
    const info = await transporter.sendMail({
      from,
      to,
      subject,
      text,
      html,
    });

    return info.messageId;
  }
  
  // Đọc trạng thái đồng bộ email từ file JSON
  private async loadEmailSyncState(stateKey?: string): Promise<EmailSyncState> {
    const dirPath = join(
      process.cwd(),
      'data',
    );
    const fileName = stateKey
      ? `email-sync-state-${stateKey}.json`
      : 'email-sync-state.json';
    const filePath = join(
      dirPath,
      fileName,
    );

    try {
      const fileContent = await readFile(filePath, 'utf8');

      const state: unknown = JSON.parse(fileContent);

      // Kiểm tra cấu trúc dữ liệu trước khi sử dụng
      if (
        typeof state !== 'object' ||
        state === null ||
        !('uidValidity' in state) ||
        !('lastProcessedUid' in state)
      ) {
        throw new Error('File trạng thái email không hợp lệ');
      }

      const { uidValidity, lastProcessedUid } = state;
      // Older state files do not have a retry list.
      const failedUids = 'failedUids' in state ? state.failedUids : [];

      if (
        !(
          uidValidity === null ||
          typeof uidValidity === 'string'
        ) ||
        !(
          lastProcessedUid === null ||
          (
            typeof lastProcessedUid === 'number' &&
            Number.isSafeInteger(lastProcessedUid) &&
            lastProcessedUid >= 0
          )
        )
      ) {
        throw new Error('Dữ liệu trạng thái email không hợp lệ');
      }

      if (
        !Array.isArray(failedUids) ||
        !failedUids.every((uid: unknown) =>
          typeof uid === 'number' && Number.isSafeInteger(uid) && uid > 0,
        )
      ) {
        throw new Error('Danh sách UID cần thử lại không hợp lệ');
      }

      return {
        uidValidity,
        lastProcessedUid,
        failedUids: [...new Set<number>(failedUids)],
      };
    } catch (error: unknown) {
      const isEnoent =
        error instanceof Error &&
        'code' in error &&
        (error as { code: string }).code === 'ENOENT';

      if (isEnoent) {
        const defaultState: EmailSyncState = {
          uidValidity: null,
          lastProcessedUid: null,
          failedUids: [],
        };

        // Tự động tạo thư mục data và file trạng thái ban đầu khi project mới clone
        await mkdir(dirPath, { recursive: true });
        await writeFile(
          filePath,
          JSON.stringify(defaultState, null, 2),
          'utf8',
        );

        return defaultState;
      }

      throw error;
    }
  }
  
  // Lưu trạng thái đồng bộ IMAP vào file JSON
  private async saveEmailSyncState(
    state: EmailSyncState,
    stateKey?: string,
  ): Promise<void> {
    const dirPath = join(
      process.cwd(),
      'data',
    );
    const fileName = stateKey
      ? `email-sync-state-${stateKey}.json`
      : 'email-sync-state.json';
    const filePath = join(
      dirPath,
      fileName,
    );

    const tempPath = `${filePath}.tmp`;

    const content = JSON.stringify(state, null, 2);

    await mkdir(dirPath, { recursive: true });

    try {
      // Ghi trạng thái mới vào file tạm
      await writeFile(tempPath, content, 'utf8');

      // Thay thế file chính bằng file tạm
      await rename(tempPath, filePath);
    } catch (error) {
      // Dọn file tạm nếu quá trình ghi thất bại
      await rm(tempPath, { force: true }).catch(() => undefined);

      throw error;
    }
  }
  
  // Lấy thông tin đồng bộ của hộp thư INBOX (tái sử dụng kết nối IMAP bền bỉ)
  async getInboxSyncInfo(imapOverride?: EmailImapOverride): Promise<{
    uidValidity: string;
    lastUid: number;
  }> {
    return this.withImapClient(imapOverride, async (client) => {
      const lock = await client.getMailboxLock('INBOX');
      try {
        const mailbox = client.mailbox;

        if (!mailbox) {
          throw new Error('Không thể mở hộp thư INBOX');
        }

        const uidValidity = String(mailbox.uidValidity);
        const uidNext = mailbox.uidNext;

        if (
          !uidValidity ||
          uidValidity === 'undefined' ||
          !Number.isSafeInteger(uidNext) ||
          uidNext < 1
        ) {
          throw new Error('Thông tin đồng bộ INBOX không hợp lệ');
        }

        return {
          uidValidity,
          lastUid: uidNext - 1,
        };
      } finally {
        lock.release();
      }
    });
  }

  private getImapSecure(port: number): boolean {
    const configured = this.configService.get<string>('EMAIL_IMAP_SECURE');
    return configured === undefined || configured === ''
      ? port === 993
      : configured === 'true';
  }

  // Hàm hỗ trợ: Tạo kết nối IMAP (ưu tiên config từng Shop, fallback về .env)
  private createImapClient(imapOverride?: EmailImapOverride): ImapFlow {
    const host =
      imapOverride?.host ||
      this.configService.getOrThrow<string>('EMAIL_IMAP_HOST');

    const port =
      imapOverride?.port ??
      Number(this.configService.getOrThrow<string>('EMAIL_IMAP_PORT'));

    const secure = imapOverride?.secure ?? this.getImapSecure(port);

    const user =
      imapOverride?.user ||
      this.configService.getOrThrow<string>('EMAIL_USER');

    const pass =
      imapOverride?.pass ||
      this.configService.getOrThrow<string>('EMAIL_PASSWORD');

    return new ImapFlow({
      host,
      port,
      secure,
      auth: {
        user,
        pass,
      },
      logger: false,
    });
  }

  // Hàm hỗ trợ: Đóng kết nối IMAP
  private async closeImapClient(client: ImapFlow): Promise<void> {
    if (client.usable) {
      await client.logout();
    } else {
      client.close();
    }
  }
}
