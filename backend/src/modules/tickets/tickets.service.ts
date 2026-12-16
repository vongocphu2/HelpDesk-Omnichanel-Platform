
import { Injectable, NotFoundException, ConflictException, BadRequestException, ForbiddenException, Logger, Optional } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ModuleRef } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { withTenant } from '../../database/with-tenant.js';
import { assertPlanFeature } from '../../common/plans/plan-entitlements.js';
import { resolveSlaPolicyId } from '../../common/sla/sla.util.js';
import { AI_JOB_TRIAGE, AI_QUEUE_NAME } from '../ai/ai.constants.js';

import {
  Ticket,
  User,
  Role,
  Channel,
  TicketMessage,
  TicketStatusHistory,
  TicketCollaborator,
} from '../../database/entities/index.js';

import { CreateTicketDto } from './dto/create-ticket.dto.js';
import { QueryTicketDto } from './dto/query-ticket.dto.js';

import { UpdateTicketDto } from './dto/update-ticket.dto.js';
import { RoundRobinAssignmentService } from './round-robin-assignment.service.js';
import { TicketsGateway } from './tickets.gateway.js';
import { resolveVerifiedShopOrder } from './shop-order-lookup.js';

function normalizePhoneNumber(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, '');
  if (!digits) return null;
  if (digits.startsWith('+84') && digits.length >= 11) {
    return `0${digits.slice(3)}`;
  }
  if (digits.startsWith('84') && digits.length >= 10 && digits.length <= 12) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  constructor(
    @InjectRepository(Ticket)
    private readonly ticketRepo: Repository<Ticket>,

    @InjectRepository(User)
    private readonly userRepo: Repository<User>,

    @InjectRepository(Role)
    private readonly roleRepo: Repository<Role>,

    @InjectRepository(Channel)
    private readonly channelRepo: Repository<Channel>,

    @InjectRepository(TicketMessage)
    private readonly messageRepo: Repository<TicketMessage>,

    @InjectRepository(TicketStatusHistory)
    private readonly statusHistoryRepo: Repository<TicketStatusHistory>,
    private readonly roundRobinService: RoundRobinAssignmentService,
    private readonly gateway: TicketsGateway,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly config?: ConfigService,
  ) { }

  /**
   * Đưa ticket vào hàng đợi AI Copilot CHỈ SAU KHI transaction lưu dữ liệu đã commit.
   */
  async enqueueAiTriage(ticket: Pick<Ticket, 'tenant_id' | 'ticket_id' | 'ticket_code' | 'status' | 'ai_status' | 'ai_input_message_id'>): Promise<void> {
    if (
      !this.moduleRef ||
      !ticket.tenant_id ||
      ticket.ai_status !== 'pending' ||
      ['closed', 'resolved'].includes(ticket.status)
    ) {
      return;
    }
    if (
      !this.config?.get<boolean>('ai.enabled') ||
      this.config?.get<string>('ai.provider') !== 'gemini'
    ) {
      return;
    }
    try {
      const queue = this.moduleRef.get<Queue>(getQueueToken(AI_QUEUE_NAME), {
        strict: false,
      });
      if (!queue) return;
      await queue.add(
        AI_JOB_TRIAGE,
        {
          tenantId: ticket.tenant_id,
          ticketId: ticket.ticket_id,
          ticketCode: ticket.ticket_code,
          inputId: ticket.ai_input_message_id ?? null,
        },
        {
          jobId: `ai-triage-${ticket.tenant_id}-${ticket.ai_input_message_id ?? ticket.ticket_id}`,
        },
      );
    } catch (error) {
      this.logger.warn(
        `Không thể đưa ticket ${ticket.ticket_code} vào hàng đợi AI ngay (lượt quét phục hồi sẽ tự thử lại): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Sinh mã Ticket duy nhất dạng TK-xxxx.
   * Có thể sử dụng Repository thuộc transaction.
   */
  private async generateUniqueTicketCode(
    manager?: EntityManager,
  ): Promise<string> {
    const ticketRepo = manager
      ? manager.getRepository(Ticket)
      : this.ticketRepo;

    for (let attempts = 0; attempts < 10; attempts++) {
      const randomNum = Math.floor(
        1000 + Math.random() * 9000,
      );

      const code = `TK-${randomNum}`;

      const found = await ticketRepo.findOne({
        where: { ticket_code: code },
      });

      if (!found) {
        return code;
      }
    }

    throw new ConflictException(
      'Không thể sinh mã Ticket duy nhất',
    );
  }

  /**
   * Tìm hoặc tạo vai trò khách hàng.
   */
  private async getOrCreateRole(
    roleName: string,
    manager?: EntityManager,
  ): Promise<Role> {
    const roleRepo = manager
      ? manager.getRepository(Role)
      : this.roleRepo;

    let role = await roleRepo.findOne({
      where: { role_name: roleName },
    });

    if (!role) {
      role = roleRepo.create({
        role_name: roleName,
      });

      role = await roleRepo.save(role);
    }

    return role;
  }

  /**
   * Tìm hoặc tạo kênh tiếp nhận (luôn lọc đúng tenant_id nếu có ngữ cảnh Shop).
   */
  private async getOrCreateChannel(
    channelType: string,
    manager?: EntityManager,
    tenantId?: string | null,
  ): Promise<Channel> {
    const channelRepo = manager
      ? manager.getRepository(Channel)
      : this.channelRepo;

    let channel = await channelRepo.findOne({
      where: tenantId
        ? { channel_type: channelType, tenant_id: tenantId }
        : { channel_type: channelType },
    });

    if (!channel) {
      const channelNameMap: Record<string, string> = {
        web: 'Web Form',
        email: 'Email Support',
        telegram: 'Telegram Bot',
      };

      channel = channelRepo.create({
        ...(tenantId ? { tenant_id: tenantId } : {}),
        channel_name:
          channelNameMap[channelType] ||
          channelType.toUpperCase(),
        channel_type: channelType,
      });

      channel = await channelRepo.save(channel);
    }

    return channel;
  }

  /**
   * TASK 2.1 - Tạo Ticket từ Web Form.
   *
   * Khi manager không được truyền:
   * Sử dụng các Repository hiện tại.
   *
   * Khi manager được truyền:
   * Sử dụng các Repository thuộc transaction.
   */
  async createFromWebForm(
    dto: CreateTicketDto,
    manager?: EntityManager,
    telegramCustomerId?: string,
    channelId?: string,
  ): Promise<Ticket> {
    if (!manager) {
      const created = await this.ticketRepo.manager.transaction((transactionManager) =>
        this.createFromWebForm(dto, transactionManager, telegramCustomerId, channelId),
      );
      this.publishCreatedTicket(created);
      return created;
    }

    const userRepo = manager
      ? manager.getRepository(User)
      : this.userRepo;

    const ticketRepo = manager
      ? manager.getRepository(Ticket)
      : this.ticketRepo;

    const messageRepo = manager
      ? manager.getRepository(TicketMessage)
      : this.messageRepo;

    const statusHistoryRepo = manager
      ? manager.getRepository(TicketStatusHistory)
      : this.statusHistoryRepo;

    this.logger.log(
      `Tiếp nhận yêu cầu từ: ${dto.customer_email} - Tiêu đề: ${dto.subject}`,
    );

    // Lấy tenant_id hiện tại từ transaction context (defense-in-depth kể cả khi DB kết nối bằng superuser)
    let currentTenantId: string | null = null;
    try {
      const tenantRows: Array<{ tenant_id: string | null }> = await manager.query(
        `SELECT NULLIF(current_setting('app.current_tenant_id', true), '') AS tenant_id`,
      );
      currentTenantId = tenantRows[0]?.tenant_id ?? null;
    } catch {
      currentTenantId = null;
    }

    // 1. Xác định khách hàng theo kênh.
    let customer: User;

    if (dto.channel_type === 'telegram') {
      if (!manager || !telegramCustomerId) {
        throw new ConflictException(
          'Telegram phải xác định khách hàng trong transaction trước khi tạo ticket',
        );
      }

      const telegramCustomer = await userRepo.findOne({
        where: currentTenantId
          ? { user_id: telegramCustomerId, tenant_id: currentTenantId }
          : { user_id: telegramCustomerId },
      });

      if (
        !telegramCustomer ||
        !telegramCustomer.telegram_user_id ||
        telegramCustomer.status !== 'active'
      ) {
        throw new ConflictException(
          'Khách hàng Telegram không tồn tại hoặc không hoạt động',
        );
      }

      // Không tìm bằng email, không ghi đè hồ sơ tài khoản.
      customer = telegramCustomer;
    } else {
      const normalizedEmail = dto.customer_email.trim().toLowerCase();
      const normalizedPhone = normalizePhoneNumber(dto.customer_phone);
      const customerQuery = userRepo
        .createQueryBuilder('u')
        .where(
          normalizedPhone
            ? '(LOWER(u.email) = :email OR u.phone = :phone)'
            : 'LOWER(u.email) = :email',
          { email: normalizedEmail, ...(normalizedPhone ? { phone: normalizedPhone } : {}) },
        );
      if (currentTenantId) {
        customerQuery.andWhere('u.tenant_id = :tenantId', { tenantId: currentTenantId });
      }
      const existingCustomer = await customerQuery.getOne();

      if (!existingCustomer) {
        const customerRole = await this.getOrCreateRole(
          'customer',
          manager,
        );

        customer = userRepo.create({
          ...(currentTenantId ? { tenant_id: currentTenantId } : {}),
          full_name: dto.customer_name,
          email: normalizedEmail,
          phone: normalizedPhone,
          role_id: customerRole.role_id,
          status: 'active',
        });

        customer = await userRepo.save(customer);
      } else {
        customer = existingCustomer;
        let changed = false;
        if (!customer.email && normalizedEmail) {
          customer.email = normalizedEmail;
          changed = true;
        }
        if (!customer.phone && normalizedPhone) {
          customer.phone = normalizedPhone;
          changed = true;
        }
        if (!customer.external_customer_id && dto.customer_name && customer.full_name !== dto.customer_name) {
          customer.full_name = dto.customer_name;
          changed = true;
        }
        if (changed) {
          await userRepo.save(customer);
        }
      }
    }

    // 2. Tìm đúng channel theo channelId (nếu có) và xác minh thuộc tenant, hoặc fallback getOrCreateChannel
    const channelType = dto.channel_type || 'web';

    let channel: Channel;
    if (channelId) {
      const targetChannel = await manager.getRepository(Channel).findOne({
        where: currentTenantId
          ? { channel_id: channelId, tenant_id: currentTenantId }
          : { channel_id: channelId },
      });
      if (!targetChannel) {
        throw new NotFoundException(`Không tìm thấy kênh tiếp nhận: ${channelId}`);
      }
      if (targetChannel.channel_type !== channelType) {
        throw new BadRequestException(
          `Kênh ${channelId} không khớp loại ${channelType}`,
        );
      }
      if (
        customer.tenant_id &&
        targetChannel.tenant_id &&
        targetChannel.tenant_id !== customer.tenant_id
      ) {
        throw new ConflictException(
          `Kênh ${channelId} không thuộc Shop của khách hàng`,
        );
      }
      channel = targetChannel;
    } else {
      channel = await this.getOrCreateChannel(
        channelType,
        manager,
        currentTenantId,
      );
    }

    // 3. Sinh mã Ticket
    const ticketCode =
      await this.generateUniqueTicketCode(manager);

    const verifiedOrder = telegramCustomerId && customer.tenant_id && dto.channel_type === 'telegram'
      ? await resolveVerifiedShopOrder(
          manager, customer.tenant_id, customer.external_customer_id, `${dto.subject} ${dto.description}`,
        )
      : null;

    // 4. Tạo Ticket (gán chính sách SLA theo mức ưu tiên của doanh nghiệp)
    const initialPriority = dto.priority || 'medium';
    const resolvedSlaId = await resolveSlaPolicyId(
      manager,
      currentTenantId,
      initialPriority,
    );
    const ticket = ticketRepo.create({
      ...(currentTenantId ? { tenant_id: currentTenantId } : {}),
      ticket_code: ticketCode,
      customer_id: customer.user_id,
      channel_id: channel.channel_id,
      ...(resolvedSlaId ? { sla_id: resolvedSlaId } : {}),
      subject: dto.subject,
      status: 'new',
      priority: initialPriority,
      is_urgent_bumped: false,
      order_metadata: verifiedOrder,
      last_active_channel: channelType,
    });

    const savedTicket = await ticketRepo.save(ticket);

    // 5. Lưu tin nhắn đầu tiên
    const initialMessage = messageRepo.create({
      ...(currentTenantId ? { tenant_id: currentTenantId } : {}),
      ticket_id: savedTicket.ticket_id,
      sender_id: customer.user_id,
      sender_type: 'customer',
      content: dto.description,
      attachments: dto.attachment_url || null,
      is_ai_draft: false,
      source_channel: channelType,
    });

    const savedMessage = await messageRepo.save(initialMessage);

    // Gắn mốc tin nhắn đầu vào để AI worker và kiểm tra chống ghi đè chạy đúng bản ghi
    savedTicket.ai_input_message_id = savedMessage.message_id;
    await ticketRepo.save(savedTicket);

    // 6. Lưu lịch sử trạng thái
    const statusHistory = statusHistoryRepo.create({
      ...(currentTenantId ? { tenant_id: currentTenantId } : {}),
      ticket_id: savedTicket.ticket_id,
      old_status: null,
      new_status: 'new',
      changed_by: customer.user_id,
    });

    await statusHistoryRepo.save(statusHistory);

    // Lượt phân công tự động đầu tiên chuyển sang sau AI triage hoặc sau fallback (Task 6.5).
    this.logger.log(
      `Tạo Ticket thành công: ${savedTicket.ticket_code} - ${savedTicket.ticket_id}`,
    );

    // 7. Đọc lại Ticket bằng Repository cùng transaction
    return this.findById(savedTicket.ticket_id, manager);
  }

  async createFromWebFormForTenant(
    dto: CreateTicketDto,
    tenantId: string,
  ): Promise<Ticket> {
    const ticket = await withTenant(
      this.ticketRepo.manager.dataSource,
      tenantId,
      (manager) => this.createFromWebForm(dto, manager),
    );
    this.publishCreatedTicket(ticket);
    return ticket;
  }

  private getTicketParticipantIds(
    ticket: Pick<Ticket, 'assigned_agent_id' | 'collaborators'>,
    extraUserIds: Array<string | null | undefined> = [],
  ): string[] {
    const ids = new Set<string>();
    if (ticket.assigned_agent_id) ids.add(ticket.assigned_agent_id);
    for (const collab of ticket.collaborators ?? []) {
      if (collab?.user_id) ids.add(collab.user_id);
    }
    for (const extra of extraUserIds) {
      if (extra) ids.add(extra);
    }
    return Array.from(ids);
  }

  private assertActorCanAccessTicket(
    ticket: Pick<Ticket, 'assigned_agent_id' | 'collaborators'>,
    actor?: { userId?: string | null; role?: string | null },
  ): void {
    if (!actor?.role || actor.role.toLowerCase() !== 'agent') {
      return;
    }
    if (!actor.userId) {
      throw new ForbiddenException(
        'Bạn chỉ có quyền xem và hỗ trợ các yêu cầu được phân công hoặc đồng hỗ trợ.',
      );
    }
    const isPrimary = ticket.assigned_agent_id === actor.userId;
    const isCollaborator = (ticket.collaborators ?? []).some(
      (c) => c.user_id === actor.userId,
    );
    if (!isPrimary && !isCollaborator) {
      throw new ForbiddenException(
        'Bạn chỉ có quyền xem và hỗ trợ các yêu cầu được phân công hoặc đồng hỗ trợ.',
      );
    }
  }

  publishCreatedTicket(ticket: Ticket): void {
    const participantIds = this.getTicketParticipantIds(ticket);
    this.publishTicketUpdated(ticket);
    for (const message of ticket.messages ?? []) {
      this.gateway.emitNewMessage({
        ...(ticket.tenant_id ? { tenant_id: ticket.tenant_id } : {}),
        message_id: message.message_id,
        ticket_id: ticket.ticket_id,
        ticket_code: ticket.ticket_code,
        sender_type: message.sender_type,
        content: message.content,
        ...(message.attachments ? { attachments: message.attachments } : {}),
        created_at: message.created_at,
        is_ai_draft: message.is_ai_draft,
        ...(participantIds.length > 0 ? { participant_user_ids: participantIds } : {}),
      });
    }
    void this.enqueueAiTriage(ticket);
  }

  /**
   * Nâng cấp Task 2.4 — Nối email trả lời "Re: [TK-xxxx]" của khách vào ticket gốc.
   * Chỉ nối khi người gửi đúng là khách hàng của ticket; ngược lại trả về null
   * để luồng email tạo ticket mới như bình thường.
   */
  async appendCustomerEmailReply(
    ticketCode: string,
    fromEmail: string,
    content: string,
    manager: EntityManager,
    channelId?: string,
    attachmentUrl?: string | null,
  ): Promise<{ ticket: Ticket; message: TicketMessage } | null> {
    const ticketRepo = manager.getRepository(Ticket);
    const ticket = await ticketRepo.findOne({
      where: { ticket_code: ticketCode },
      lock: { mode: 'pessimistic_write' },
    });
    if (!ticket?.customer_id) return null;

    const customer = await manager
      .getRepository(User)
      .findOne({ where: { user_id: ticket.customer_id } });
    const sender = fromEmail.trim().toLowerCase();
    if (!customer?.email || customer.email.trim().toLowerCase() !== sender) {
      this.logger.warn(
        `Email trả lời [${ticketCode}] không đến từ khách hàng của ticket — tạo ticket mới`,
      );
      return null;
    }

    const messageRepo = manager.getRepository(TicketMessage);
    const message = await messageRepo.save(
      messageRepo.create({
        ...(ticket.tenant_id ? { tenant_id: ticket.tenant_id } : {}),
        ticket_id: ticket.ticket_id,
        sender_id: customer.user_id,
        sender_type: 'customer',
        content,
        attachments: attachmentUrl ?? null,
        is_ai_draft: false,
        source_channel: 'email',
      }),
    );

    // Khách phản hồi lại thì mở lại ticket đang chờ/đã giải quyết/đã đóng
    // và cập nhật kênh hoạt động gần nhất = email.
    ticket.last_active_channel = 'email';
    const shouldReopen = ['pending', 'resolved', 'closed'].includes(ticket.status);
    const oldStatus = ticket.status;
    if (shouldReopen) {
      ticket.status = 'open';
      ticket.closed_at = null;
    }
    if (!ticket.is_urgent_bumped) {
      ticket.auto_pilot_action = null;
      ticket.ai_input_message_id = message.message_id;
      ticket.is_auto_resolved = false;
      ticket.ai_draft_reply = null;
      ticket.ai_status = 'pending';
      ticket.ai_attempts = 0;
      ticket.ai_next_attempt_at = null;
    }
    await ticketRepo.save(ticket);
    if (shouldReopen) {
      await manager.getRepository(TicketStatusHistory).save(
        manager.getRepository(TicketStatusHistory).create({
          ticket_id: ticket.ticket_id,
          old_status: oldStatus,
          new_status: 'open',
          changed_by: customer.user_id,
        }),
      );
    }

    this.logger.log(`Đã nối email trả lời của khách vào Ticket ${ticketCode}`);
    return { ticket: await this.findById(ticket.ticket_id, manager), message };
  }

  /**
   * Tìm và nối tin nhắn mới của cùng 1 khách hàng vào phiên trò chuyện (Ticket) đang mở
   * xuyên suốt cả 3 kênh (Web / Email / Telegram).
   * Chỉ khi ticket đã đóng ('resolved' | 'closed') thì mới tạo phiên mới.
   */
  async appendToActiveCustomerTicket(
    customerId: string,
    content: string,
    sourceChannel: 'web' | 'email' | 'telegram',
    manager: EntityManager,
    attachmentUrl?: string | null,
  ): Promise<{ ticket: Ticket; message: TicketMessage } | null> {
    const ticketRepo = manager.getRepository(Ticket);
    const activeTicket = await ticketRepo
      .createQueryBuilder('ticket')
      .setLock('pessimistic_write')
      .where('ticket.customer_id = :customerId', { customerId })
      .andWhere('ticket.status IN (:...ongoingStatuses)', {
        ongoingStatuses: ['new', 'open', 'pending'],
      })
      .orderBy('ticket.created_at', 'DESC')
      .getOne();

    if (!activeTicket) return null;

    const messageRepo = manager.getRepository(TicketMessage);
    const message = await messageRepo.save(
      messageRepo.create({
        ...(activeTicket.tenant_id ? { tenant_id: activeTicket.tenant_id } : {}),
        ticket_id: activeTicket.ticket_id,
        sender_id: customerId,
        sender_type: 'customer',
        content,
        attachments: attachmentUrl ?? null,
        is_ai_draft: false,
        source_channel: sourceChannel,
      }),
    );

    const oldStatus = activeTicket.status;
    const shouldReopen = activeTicket.status === 'pending';
    if (shouldReopen) {
      activeTicket.status = 'open';
      activeTicket.closed_at = null;
    }
    activeTicket.last_active_channel = sourceChannel;

    const shouldRetriage = !activeTicket.ai_auto_reply_paused;
    if (shouldRetriage) {
      activeTicket.auto_pilot_action = null;
      activeTicket.ai_input_message_id = message.message_id;
      activeTicket.is_auto_resolved = false;
      activeTicket.ai_draft_reply = null;
      activeTicket.ai_status = 'pending';
      activeTicket.ai_attempts = 0;
      activeTicket.ai_next_attempt_at = null;
    }

    await ticketRepo.save(activeTicket);

    if (shouldReopen) {
      await manager.getRepository(TicketStatusHistory).save(
        manager.getRepository(TicketStatusHistory).create({
          ...(activeTicket.tenant_id ? { tenant_id: activeTicket.tenant_id } : {}),
          ticket_id: activeTicket.ticket_id,
          old_status: oldStatus,
          new_status: 'open',
          changed_by: customerId,
        }),
      );
    }

    this.logger.log(
      `[OMNICHANNEL MERGE] Nối tin nhắn từ kênh [${sourceChannel}] của customer=${customerId} vào Ticket ${activeTicket.ticket_code}`,
    );
    return {
      ticket: await this.findById(activeTicket.ticket_id, manager),
      message,
    };
  }

  /**
   * Tìm khách theo email (hoặc SĐT) trong tenant hiện tại rồi nối vào ticket đang mở (nếu có).
   */
  async appendActiveMessageByIdentity(
    identity: { email?: string | null; phone?: string | null },
    content: string,
    sourceChannel: 'web' | 'email' | 'telegram',
    manager: EntityManager,
    attachmentUrl?: string | null,
  ): Promise<{ ticket: Ticket; message: TicketMessage } | null> {
    const email = identity.email?.trim().toLowerCase() || null;
    const phone = normalizePhoneNumber(identity.phone);
    if (!email && !phone) return null;

    let currentTenantId: string | null = null;
    try {
      const rows: Array<{ tenant_id: string | null }> = await manager.query(
        `SELECT NULLIF(current_setting('app.current_tenant_id', true), '') AS tenant_id`,
      );
      currentTenantId = rows[0]?.tenant_id ?? null;
    } catch {
      currentTenantId = null;
    }

    const qb = manager.getRepository(User).createQueryBuilder('u');
    if (email && phone) {
      qb.where('(LOWER(u.email) = :email OR u.phone = :phone)', { email, phone });
    } else if (email) {
      qb.where('LOWER(u.email) = :email', { email });
    } else {
      qb.where('u.phone = :phone', { phone });
    }
    if (currentTenantId) {
      qb.andWhere('u.tenant_id = :tenantId', { tenantId: currentTenantId });
    }

    const customer = await qb.getOne();
    if (!customer) return null;

    return this.appendToActiveCustomerTicket(
      customer.user_id,
      content,
      sourceChannel,
      manager,
      attachmentUrl,
    );
  }

  /**
   * Nối tin nhắn tiếp theo của khách hàng trên Telegram vào phiên đang mở (xuyên suốt Web/Email/Telegram).
   * Chỉ khi ticket đã đóng ('resolved' | 'closed') thì tin nhắn mới (không ghi mã [TK-xxxx]) mới tạo phiên mới.
   */
  async appendCustomerTelegramReply(
    customerId: string,
    content: string,
    manager: EntityManager,
    _channelId?: string,
    attachmentUrl?: string | null,
  ): Promise<{ ticket: Ticket; message: TicketMessage } | null> {
    const ticketRepo = manager.getRepository(Ticket);
    const codeMatch = /\[\s*(TK-\d{4,})\s*\]|\b(TK-\d{4,})\b/i.exec(content);
    const explicitCode = (codeMatch?.[1] || codeMatch?.[2] || '').toUpperCase();

    if (!explicitCode) {
      return this.appendToActiveCustomerTicket(
        customerId,
        content,
        'telegram',
        manager,
        attachmentUrl,
      );
    }

    const activeTicket = await ticketRepo
      .createQueryBuilder('ticket')
      .setLock('pessimistic_write')
      .where('ticket.customer_id = :customerId', { customerId })
      .andWhere('ticket.ticket_code = :code', { code: explicitCode })
      .getOne();

    if (!activeTicket) return null;

    const messageRepo = manager.getRepository(TicketMessage);
    const message = await messageRepo.save(
      messageRepo.create({
        ...(activeTicket.tenant_id ? { tenant_id: activeTicket.tenant_id } : {}),
        ticket_id: activeTicket.ticket_id,
        sender_id: customerId,
        sender_type: 'customer',
        content,
        attachments: attachmentUrl ?? null,
        is_ai_draft: false,
        source_channel: 'telegram',
      }),
    );

    const oldStatus = activeTicket.status;
    const shouldReopen = ['pending', 'resolved', 'closed'].includes(
      activeTicket.status,
    );
    if (shouldReopen) {
      activeTicket.status = 'open';
      activeTicket.closed_at = null;
    }
    activeTicket.last_active_channel = 'telegram';
    const shouldRetriage = !activeTicket.ai_auto_reply_paused;
    if (shouldRetriage) {
      activeTicket.auto_pilot_action = null;
      activeTicket.ai_input_message_id = message.message_id;
      activeTicket.is_auto_resolved = false;
      activeTicket.ai_draft_reply = null;
      activeTicket.ai_status = 'pending';
      activeTicket.ai_attempts = 0;
      activeTicket.ai_next_attempt_at = null;
    }
    await ticketRepo.save(activeTicket);
    if (shouldReopen) {
      await manager.getRepository(TicketStatusHistory).save(
        manager.getRepository(TicketStatusHistory).create({
          ...(activeTicket.tenant_id ? { tenant_id: activeTicket.tenant_id } : {}),
          ticket_id: activeTicket.ticket_id,
          old_status: oldStatus,
          new_status: 'open',
          changed_by: customerId,
        }),
      );
    }

    this.logger.log(
      `Đã nối tin nhắn Telegram mới của khách vào Ticket ${activeTicket.ticket_code}`,
    );
    return {
      ticket: await this.findById(activeTicket.ticket_id, manager),
      message,
    };
  }

  /** Phát realtime sau khi transaction nối email trả lời đã commit. */
  publishCustomerReply(ticket: Ticket, message: TicketMessage): void {
    const participantIds = this.getTicketParticipantIds(ticket);
    this.publishTicketUpdated(ticket);
    this.gateway.emitNewMessage({
      ...(ticket.tenant_id ? { tenant_id: ticket.tenant_id } : {}),
      message_id: message.message_id,
      ticket_id: ticket.ticket_id,
      ticket_code: ticket.ticket_code,
      sender_type: message.sender_type,
      content: message.content,
      ...(message.attachments ? { attachments: message.attachments } : {}),
      created_at: message.created_at,
      is_ai_draft: message.is_ai_draft,
      source_channel:
        message.source_channel ??
        ticket.last_active_channel ??
        ticket.channel?.channel_type ??
        null,
      ...(participantIds.length > 0 ? { participant_user_ids: participantIds } : {}),
    });
    void this.enqueueAiTriage(ticket);
  }

  publishTicketUpdated(
    ticket: Ticket,
    extraNotifyUserIds: Array<string | null | undefined> = [],
  ): void {
    const participantIds = this.getTicketParticipantIds(ticket, extraNotifyUserIds);
    const collaboratorIds = (ticket.collaborators ?? [])
      .map((c) => c.user_id)
      .filter(Boolean);
    this.gateway.emitTicketUpdated({
      ...(ticket.tenant_id ? { tenant_id: ticket.tenant_id } : {}),
      ticket_id: ticket.ticket_id,
      ticket_code: ticket.ticket_code,
      status: ticket.status,
      priority: ticket.priority,
      is_urgent_bumped: ticket.is_urgent_bumped,
      assigned_agent_id: ticket.assigned_agent_id,
      ...(collaboratorIds.length > 0 || ticket.collaborators ? { collaborator_ids: collaboratorIds } : {}),
      ...(participantIds.length > 0 ? { participant_user_ids: participantIds } : {}),
      ...(ticket.csat_rating !== undefined ? { csat_rating: ticket.csat_rating } : {}),
    });
  }

  /**
   * TASK 2.2 - Danh sách Ticket có lọc và phân trang.
   * Khi userRole === 'agent': chỉ trả về ticket được phân công chính hoặc đồng hỗ trợ.
   */
  findAll(
    query: QueryTicketDto,
    tenantId: string,
    currentUserId?: string,
    userRole?: string,
  ) {
    return withTenant(this.ticketRepo.manager.dataSource, tenantId, (manager) =>
      this.listTickets(
        query,
        manager.getRepository(Ticket),
        tenantId,
        currentUserId,
        userRole,
      ),
    );
  }

  private async listTickets(
    query: QueryTicketDto,
    repository: Repository<Ticket>,
    tenantId: string,
    currentUserId?: string,
    userRole?: string,
  ): Promise<{
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    tab_counts?: { all: number; urgent: number; unassigned: number; mine: number };
    data: Ticket[];
  }> {
    const page =
      query.page && query.page > 0
        ? Number(query.page)
        : 1;

    const limit =
      query.limit && query.limit > 0
        ? Number(query.limit)
        : 10;

    const skip = (page - 1) * limit;

    const filterQb = repository
      .createQueryBuilder('ticket')
      .leftJoin('ticket.customer', 'customer')
      .leftJoin('ticket.channel', 'channel')
      .where('ticket.tenant_id = :tenantId', { tenantId });

    if (query.status) {
      filterQb.andWhere('ticket.status = :status', {
        status: query.status,
      });
    }

    if (query.priority) {
      filterQb.andWhere('ticket.priority = :priority', {
        priority: query.priority,
      });
    }

    if (query.channel_type) {
      filterQb.andWhere(
        'channel.channel_type = :channel_type',
        { channel_type: query.channel_type },
      );
    }

    if (query.sentiment_label) {
      filterQb.andWhere(
        'ticket.sentiment_label = :sentiment_label',
        { sentiment_label: query.sentiment_label },
      );
    }

    if (query.is_urgent_bumped !== undefined) {
      const isBumped =
        query.is_urgent_bumped === 'true' ||
        query.is_urgent_bumped === '1';

      filterQb.andWhere(
        'ticket.is_urgent_bumped = :isBumped',
        { isBumped },
      );
    }

    const isAgentScope =
      userRole?.toLowerCase() === 'agent' && Boolean(currentUserId);

    if (isAgentScope) {
      filterQb.andWhere(
        `(
          ticket.assigned_agent_id = :scopedAgentId
          OR EXISTS (
            SELECT 1
            FROM public.ticket_collaborators tc
            WHERE tc.ticket_id = ticket.ticket_id
              AND tc.tenant_id = :tenantId
              AND tc.user_id = :scopedAgentId
          )
        )`,
        { scopedAgentId: currentUserId, tenantId },
      );
    }

    if (query.assigned_agent_id) {
      filterQb.andWhere(
        `(
          ticket.assigned_agent_id = :assigned_agent_id
          OR EXISTS (
            SELECT 1
            FROM public.ticket_collaborators tc_filter
            WHERE tc_filter.ticket_id = ticket.ticket_id
              AND tc_filter.tenant_id = :tenantId
              AND tc_filter.user_id = :assigned_agent_id
          )
        )`,
        { assigned_agent_id: query.assigned_agent_id, tenantId },
      );
    }

    if (
      query.unassigned === 'true' ||
      query.unassigned === '1'
    ) {
      filterQb.andWhere('ticket.assigned_agent_id IS NULL');
    }

    if (query.search) {
      filterQb.andWhere(
        `(
          ticket.ticket_code ILIKE :search
          OR ticket.subject ILIKE :search
          OR customer.full_name ILIKE :search
        )`,
        { search: `%${query.search}%` },
      );
    }

    let tab_counts:
      | { all: number; urgent: number; unassigned: number; mine: number }
      | undefined;
    if (typeof repository.manager?.query === 'function') {
      try {
        const rows: Array<{
          all_count: string;
          urgent_count: string;
          unassigned_count: string;
          mine_count: string;
        }> = isAgentScope
          ? await repository.manager.query(
              `SELECT
                 COUNT(*) AS all_count,
                 COUNT(*) FILTER (WHERE t.priority = 'urgent' OR t.is_urgent_bumped = true) AS urgent_count,
                 0 AS unassigned_count,
                 COUNT(*) AS mine_count
               FROM public.tickets t
               WHERE t.tenant_id = $1
                 AND t.status NOT IN ('resolved', 'closed')
                 AND (
                   t.assigned_agent_id = $2::uuid
                   OR EXISTS (
                     SELECT 1 FROM public.ticket_collaborators tc
                     WHERE tc.ticket_id = t.ticket_id
                       AND tc.tenant_id = $1
                       AND tc.user_id = $2::uuid
                   )
                 )`,
              [tenantId, currentUserId],
            )
          : await repository.manager.query(
              `SELECT
                 COUNT(*) AS all_count,
                 COUNT(*) FILTER (WHERE t.priority = 'urgent' OR t.is_urgent_bumped = true) AS urgent_count,
                 COUNT(*) FILTER (WHERE t.assigned_agent_id IS NULL) AS unassigned_count,
                 COUNT(*) FILTER (
                   WHERE $2::uuid IS NOT NULL AND (
                     t.assigned_agent_id = $2::uuid
                     OR EXISTS (
                       SELECT 1 FROM public.ticket_collaborators tc
                       WHERE tc.ticket_id = t.ticket_id
                         AND tc.tenant_id = $1
                         AND tc.user_id = $2::uuid
                     )
                   )
                 ) AS mine_count
               FROM public.tickets t
               WHERE t.tenant_id = $1
                 AND t.status NOT IN ('resolved', 'closed')`,
              [tenantId, currentUserId ?? null],
            );
        const r = rows[0];
        if (r) {
          tab_counts = {
            all: Number(r.all_count ?? 0),
            urgent: Number(r.urgent_count ?? 0),
            unassigned: Number(r.unassigned_count ?? 0),
            mine: Number(r.mine_count ?? 0),
          };
        }
      } catch {
        // Bỏ qua nếu đang chạy mock repository trong unit test
      }
    }

    const total = await filterQb.getCount();
    if (total === 0) {
      return {
        total: 0,
        page,
        limit,
        totalPages: 0,
        tab_counts,
        data: [],
      };
    }

    const orderedQb = filterQb.clone().select('ticket.ticket_id', 'ticket_id');
    if (query.sort === 'latest') {
      orderedQb
        .orderBy('ticket.created_at', 'DESC')
        .addOrderBy('ticket.ticket_id', 'ASC');
    } else {
      // Mặc định: đẩy ticket URGENT lên đầu hàng đợi Shop
      orderedQb
        .addSelect(
          `CASE WHEN ticket.priority = 'urgent' OR ticket.is_urgent_bumped = true THEN 0 ELSE 1 END`,
          'urgent_sort_rank',
        )
        .orderBy('urgent_sort_rank', 'ASC')
        .addOrderBy('ticket.is_urgent_bumped', 'DESC')
        .addOrderBy('ticket.created_at', 'DESC')
        .addOrderBy('ticket.ticket_id', 'ASC');
    }

    const orderedIds = await orderedQb
      .offset(skip)
      .limit(limit)
      .getRawMany<{ ticket_id: string }>();

    const ticketIds = orderedIds.map((row) => row.ticket_id);
    if (ticketIds.length === 0) {
      return {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        tab_counts,
        data: [],
      };
    }

    const tickets = await repository
      .createQueryBuilder('ticket')
      .leftJoinAndSelect('ticket.customer', 'customer')
      .leftJoinAndSelect('ticket.assigned_agent', 'assigned_agent')
      .leftJoinAndSelect('ticket.collaborators', 'collaborators')
      .leftJoinAndSelect('collaborators.user', 'collaborator_user')
      .leftJoinAndSelect('ticket.channel', 'channel')
      .leftJoinAndSelect('ticket.sla', 'sla')
      .leftJoinAndSelect('ticket.messages', 'messages')
      .where('ticket.tenant_id = :tenantId', { tenantId })
      .andWhere('ticket.ticket_id IN (:...ticketIds)', { ticketIds })
      .getMany();

    const byId = new Map(tickets.map((t) => [t.ticket_id, t]));
    const data = ticketIds
      .map((id) => byId.get(id))
      .filter((t): t is Ticket => Boolean(t));

    return {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      tab_counts,
      data,
    };
  }

  async update(
    identifier: string,
    dto: UpdateTicketDto,
    changedBy: string | null = null,
    tenantId?: string,
    actorRole?: string,
  ): Promise<Ticket> {
    if (dto.status === undefined && dto.priority === undefined) {
      throw new BadRequestException(
        'Cần cung cấp status hoặc priority để cập nhật',
      );
    }

    const runInTx = async (manager: import('typeorm').EntityManager) => {
      const ticketRepo = manager.getRepository(Ticket);
      const historyRepo = manager.getRepository(TicketStatusHistory);

      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          identifier,
        );

      const ticket = await ticketRepo.findOne({
        where: isUuid
          ? { ticket_id: identifier, ...(tenantId ? { tenant_id: tenantId } : {}) }
          : { ticket_code: identifier, ...(tenantId ? { tenant_id: tenantId } : {}) },
        lock: { mode: 'pessimistic_write' },
      });

      if (!ticket) {
        throw new NotFoundException(
          `Không tìm thấy yêu cầu hỗ trợ với mã/ID: ${identifier}`,
        );
      }

      if (actorRole?.toLowerCase() === 'agent') {
        let isCollab = false;
        if (changedBy) {
          const collabRows: Array<{ id: string }> = await manager.query(
            `SELECT id FROM public.ticket_collaborators WHERE ticket_id = $1 AND user_id = $2 LIMIT 1`,
            [ticket.ticket_id, changedBy],
          );
          isCollab = collabRows.length > 0;
        }
        if (!changedBy || (ticket.assigned_agent_id !== changedBy && !isCollab)) {
          throw new ForbiddenException(
            'Bạn chỉ có quyền cập nhật các yêu cầu được phân công hoặc đồng hỗ trợ.',
          );
        }
      }

      const oldStatus = ticket.status;
      const statusChanged =
        dto.status !== undefined && dto.status !== oldStatus;
      const priorityChanged =
        dto.priority !== undefined && dto.priority !== ticket.priority;

      if (statusChanged) {
        ticket.status = dto.status!;
        ticket.closed_at =
          dto.status === 'closed' ? new Date() : null;
      }

      if (priorityChanged) {
        ticket.priority = dto.priority!;

        // Hạ priority thủ công phải gỡ cờ đẩy đầu hàng đợi.
        if (dto.priority !== 'urgent') {
          ticket.is_urgent_bumped = false;
        }
        const nextSlaId = await resolveSlaPolicyId(
          manager,
          ticket.tenant_id,
          ticket.priority,
        );
        if (nextSlaId) {
          ticket.sla_id = nextSlaId;
        }
      }

      if (statusChanged || priorityChanged) {
        await ticketRepo.save(ticket);
      }

      if (statusChanged) {
        await historyRepo.save(
          historyRepo.create({
            ticket_id: ticket.ticket_id,
            old_status: oldStatus,
            new_status: ticket.status,
            changed_by: changedBy,
          }),
        );
      }

      return this.findById(ticket.ticket_id, manager);
    };

    const updated =
      tenantId && this.ticketRepo.manager?.dataSource
        ? await withTenant(
            this.ticketRepo.manager.dataSource,
            tenantId,
            runInTx,
          )
        : await this.ticketRepo.manager.transaction(runInTx);
    this.publishTicketUpdated(updated);
    if (
      dto.status &&
      ['closed', 'resolved'].includes(dto.status) &&
      updated.tenant_id &&
      this.moduleRef
    ) {
      void import('../telegram/telegram.service.js')
        .then(({ TelegramService }) => {
          const tg = this.moduleRef?.get(TelegramService, { strict: false });
          return tg?.notifyTicketClosedWithCsat?.(
            updated.tenant_id!,
            updated.ticket_id,
          );
        })
        .catch(() => undefined);
    }
    return updated;
  }

  /**
   * TASK 2.2 - Xem chi tiết Ticket theo UUID hoặc mã Ticket.
   *
   * manager tùy chọn giúp đọc Ticket ngay trong transaction.
   */
  async findById(
    identifier: string,
    manager?: EntityManager,
    tenantId?: string,
  ): Promise<Ticket> {
    const ticketRepo = manager
      ? manager.getRepository(Ticket)
      : this.ticketRepo;

    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        identifier,
      );

    const qb = ticketRepo
      .createQueryBuilder('ticket')
      .leftJoinAndSelect('ticket.customer', 'customer')
      .leftJoinAndSelect(
        'ticket.assigned_agent',
        'assigned_agent',
      )
      .leftJoinAndSelect('ticket.collaborators', 'collaborators')
      .leftJoinAndSelect('collaborators.user', 'collaborator_user')
      .leftJoinAndSelect('ticket.team', 'team')
      .leftJoinAndSelect('ticket.channel', 'channel')
      .leftJoinAndSelect('ticket.sla', 'sla')
      .leftJoinAndSelect('ticket.messages', 'messages')
      .leftJoinAndSelect('messages.sender', 'sender')
      .leftJoinAndSelect(
        'ticket.status_history',
        'status_history',
      )
      .leftJoinAndSelect(
        'status_history.changer',
        'changer',
      );

    if (isUuid) {
      qb.where('ticket.ticket_id = :identifier', {
        identifier,
      });
    } else {
      qb.where('ticket.ticket_code = :identifier', {
        identifier,
      });
    }

    if (tenantId) qb.andWhere('ticket.tenant_id = :tenantId', { tenantId });
    qb.orderBy('messages.created_at', 'ASC');

    const ticket = await qb.getOne();

    if (!ticket) {
      throw new NotFoundException(
        `Không tìm thấy yêu cầu hỗ trợ với mã/ID: ${identifier}`,
      );
    }

    return ticket;
  }

  async findInboxTicket(
    identifier: string,
    tenantId: string,
    actor?: { userId?: string | null; role?: string | null },
  ): Promise<Ticket> {
    const ticket = await withTenant(
      this.ticketRepo.manager.dataSource,
      tenantId,
      (manager) => this.findById(identifier, manager, tenantId),
    );
    this.assertActorCanAccessTicket(ticket, actor);
    return ticket;
  }

  async assertAgentCanAccessTicket(
    identifier: string,
    tenantId: string,
    userId?: string | null,
    role?: string | null,
  ): Promise<void> {
    if (!role || role.toLowerCase() !== 'agent') return;
    await this.findInboxTicket(identifier, tenantId, { userId, role });
  }

  async getActiveAgents(tenantId: string) {
    const agents = await withTenant(this.ticketRepo.manager.dataSource, tenantId, (manager) =>
      manager.getRepository(User).createQueryBuilder('agent')
      .innerJoin('agent.role', 'role')
      .where('LOWER(role.role_name) = :role', { role: 'agent' })
      .andWhere('agent.tenant_id = :tenantId', { tenantId })
      .andWhere('LOWER(agent.status) = :status', { status: 'active' })
      .orderBy('agent.full_name', 'ASC')
      .getMany());
    return agents.map(({ user_id, full_name, email, team_id }) => ({
      user_id, full_name, email, team_id,
    }));
  }

  async assignTicketRoundRobin(
    ticketId: string,
    allowReassign = false,
    tenantId?: string,
  ): Promise<Ticket> {
    if (tenantId) {
      await assertPlanFeature(
        this.ticketRepo.manager?.dataSource,
        tenantId,
        'allowRoundRobin',
        'Phân công tự động Round-robin thuộc gói Plus trở lên. Vui lòng nâng cấp gói trong Cài đặt Doanh nghiệp.',
      );
    }
    let ticket: Ticket;
    let previousAssignedAgentId: string | null = null;
    if (tenantId && this.ticketRepo.manager?.dataSource) {
      ticket = await withTenant(
        this.ticketRepo.manager.dataSource,
        tenantId,
        async (manager) => {
          const prev = await manager
            .getRepository(Ticket)
            .createQueryBuilder('t')
            .where('(t.ticket_id::text = :id OR t.ticket_code = :id)', { id: ticketId })
            .andWhere('t.tenant_id = :tenantId', { tenantId })
            .select(['t.ticket_id', 't.assigned_agent_id'])
            .getOne();
          previousAssignedAgentId = prev?.assigned_agent_id ?? null;

          const assignedTicket = await this.roundRobinService.assignNextAgent(
            ticketId,
            manager,
            allowReassign,
          );
          if (assignedTicket.assigned_agent_id) {
            await manager
              .getRepository(TicketCollaborator)
              .delete({
                ticket_id: assignedTicket.ticket_id,
                user_id: assignedTicket.assigned_agent_id,
              })
              .catch(() => undefined);
          }
          return this.findById(assignedTicket.ticket_id, manager);
        },
      );
    } else {
      const assignedTicket = allowReassign
        ? await this.roundRobinService.assignNextAgent(ticketId, undefined, true)
        : await this.roundRobinService.assignNextAgent(ticketId);
      ticket = await this.findById(assignedTicket.ticket_id);
    }
    this.publishTicketUpdated(ticket, [previousAssignedAgentId]);
    return ticket;
  }

  async assignTicket(
    ticketId: string,
    agentId: string,
    tenantId?: string,
  ): Promise<Ticket> {
    let previousAssignedAgentId: string | null = null;
    const runInTx = async (manager: import('typeorm').EntityManager) => {
      const ticketRepo = manager.getRepository(Ticket);
      const userRepo = manager.getRepository(User);

      // Tìm Ticket thật trong PostgreSQL và khóa bản ghi
      // để tránh hai yêu cầu phân công đồng thời ghi đè nhau.
      const ticketQuery = ticketRepo
        .createQueryBuilder('ticket')
        .setLock('pessimistic_write')
        .where('(ticket.ticket_id::text = :id OR ticket.ticket_code = :id)', {
          id: ticketId,
        });
      if (tenantId) {
        ticketQuery.andWhere('ticket.tenant_id = :tenantId', { tenantId });
      }
      const ticket = await ticketQuery.getOne();

      if (!ticket) {
        throw new NotFoundException('Không tìm thấy Ticket');
      }

      // Kiểm tra Agent tồn tại, có vai trò Agent và đang hoạt động.
      const agentQuery = userRepo
        .createQueryBuilder('user')
        .innerJoin('user.role', 'role')
        .where('user.user_id = :agentId', { agentId })
        .andWhere('LOWER(role.role_name) = :roleName', {
          roleName: 'agent',
        })
        .andWhere('LOWER(user.status) = :status', {
          status: 'active',
        });
      if (tenantId) {
        agentQuery.andWhere('user.tenant_id = :tenantId', { tenantId });
      }
      const agent = await agentQuery.getOne();

      if (!agent) {
        throw new BadRequestException(
          'Agent không tồn tại, không có vai trò Agent hoặc không hoạt động',
        );
      }

      previousAssignedAgentId = ticket.assigned_agent_id;
      ticket.assigned_agent_id = agent.user_id;

      await ticketRepo.save(ticket);

      // Nếu nhân viên mới được gán chính trước đó là đồng hỗ trợ -> gỡ trùng
      try {
        await manager.getRepository(TicketCollaborator).delete({
          ticket_id: ticket.ticket_id,
          user_id: agent.user_id,
        });
      } catch {
        // Bỏ qua nếu mock transaction không đăng ký TicketCollaborator repo
      }

      this.logger.log(
        `Đã phân công Ticket ${ticket.ticket_code} cho Agent ${agent.user_id}`,
      );

      return this.findById(ticket.ticket_id, manager);
    };

    const updated =
      tenantId && this.ticketRepo.manager?.dataSource
        ? await withTenant(
            this.ticketRepo.manager.dataSource,
            tenantId,
            runInTx,
          )
        : await this.ticketRepo.manager.transaction(runInTx);
    this.publishTicketUpdated(updated, [previousAssignedAgentId]);
    return updated;
  }

  /**
   * Thêm nhân viên đồng hỗ trợ (Collaborator) vào ticket — chỉ Admin / Manager.
   */
  async addCollaborator(
    ticketId: string,
    agentId: string,
    addedBy: string | null,
    tenantId: string,
  ): Promise<Ticket> {
    await assertPlanFeature(
      this.ticketRepo.manager?.dataSource,
      tenantId,
      'allowCollaborators',
      'Thêm nhân viên đồng hỗ trợ (Collaborator) thuộc gói Plus trở lên. Vui lòng nâng cấp gói trong Cài đặt Doanh nghiệp.',
    );
    const updated = await withTenant(
      this.ticketRepo.manager.dataSource,
      tenantId,
      async (manager) => {
        const ticketRepo = manager.getRepository(Ticket);
        const userRepo = manager.getRepository(User);
        const collabRepo = manager.getRepository(TicketCollaborator);

        const ticket = await ticketRepo
          .createQueryBuilder('ticket')
          .setLock('pessimistic_write')
          .where('(ticket.ticket_id::text = :id OR ticket.ticket_code = :id)', {
            id: ticketId,
          })
          .andWhere('ticket.tenant_id = :tenantId', { tenantId })
          .getOne();

        if (!ticket) {
          throw new NotFoundException('Không tìm thấy Ticket');
        }

        const staff = await userRepo
          .createQueryBuilder('user')
          .innerJoin('user.role', 'role')
          .where('user.user_id = :agentId', { agentId })
          .andWhere('user.tenant_id = :tenantId', { tenantId })
          .andWhere('LOWER(role.role_name) IN (:...roles)', {
            roles: ['agent', 'manager', 'admin'],
          })
          .andWhere('LOWER(user.status) = :status', { status: 'active' })
          .getOne();

        if (!staff) {
          throw new BadRequestException(
            'Nhân viên không tồn tại trong doanh nghiệp, không có vai trò hỗ trợ hoặc không hoạt động',
          );
        }

        if (ticket.assigned_agent_id === staff.user_id) {
          throw new BadRequestException(
            'Nhân viên này đã là người phụ trách chính của yêu cầu hỗ trợ',
          );
        }

        const existing = await collabRepo.findOne({
          where: {
            tenant_id: tenantId,
            ticket_id: ticket.ticket_id,
            user_id: staff.user_id,
          },
        });

        if (!existing) {
          await collabRepo.save(
            collabRepo.create({
              tenant_id: tenantId,
              ticket_id: ticket.ticket_id,
              user_id: staff.user_id,
              added_by: addedBy,
            }),
          );
        }

        this.logger.log(
          `Đã thêm đồng hỗ trợ ${staff.user_id} vào Ticket ${ticket.ticket_code} (bởi ${addedBy ?? 'system'})`,
        );

        return this.findById(ticket.ticket_id, manager, tenantId);
      },
    );

    this.publishTicketUpdated(updated, [agentId]);
    return updated;
  }

  /**
   * Gỡ nhân viên đồng hỗ trợ (Collaborator) khỏi ticket — chỉ Admin / Manager.
   */
  async removeCollaborator(
    ticketId: string,
    collaboratorUserId: string,
    tenantId: string,
  ): Promise<Ticket> {
    const updated = await withTenant(
      this.ticketRepo.manager.dataSource,
      tenantId,
      async (manager) => {
        const ticketRepo = manager.getRepository(Ticket);
        const collabRepo = manager.getRepository(TicketCollaborator);

        const ticket = await ticketRepo
          .createQueryBuilder('ticket')
          .where('(ticket.ticket_id::text = :id OR ticket.ticket_code = :id)', {
            id: ticketId,
          })
          .andWhere('ticket.tenant_id = :tenantId', { tenantId })
          .getOne();

        if (!ticket) {
          throw new NotFoundException('Không tìm thấy Ticket');
        }

        const result = await collabRepo.delete({
          tenant_id: tenantId,
          ticket_id: ticket.ticket_id,
          user_id: collaboratorUserId,
        });

        if (!result.affected) {
          throw new NotFoundException(
            'Nhân viên này không nằm trong danh sách đồng hỗ trợ của yêu cầu',
          );
        }

        this.logger.log(
          `Đã gỡ đồng hỗ trợ ${collaboratorUserId} khỏi Ticket ${ticket.ticket_code}`,
        );

        return this.findById(ticket.ticket_id, manager, tenantId);
      },
    );

    this.publishTicketUpdated(updated, [collaboratorUserId]);
    return updated;
  }

  /**
   * Task 5.1 — Lịch sử hội thoại gộp kênh có phân trang
   */
  async getConversation(
    identifier: string,
    tenantId: string,
    page = 1,
    limit = 20,
    actor?: { userId?: string | null; role?: string | null },
  ) {
    const ticket = await this.findInboxTicket(identifier, tenantId, actor);

    const allMessages = [...(ticket.messages ?? [])].sort(
      (a, b) =>
        new Date(a.created_at).getTime() -
        new Date(b.created_at).getTime(),
    );

    const total = allMessages.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const safePage = Math.min(Math.max(page, 1), totalPages);
    const start = (safePage - 1) * limit;

    const messages = allMessages.slice(start, start + limit).map((message) => ({
      message_id: message.message_id,
      sender_type: message.sender_type,
      sender_name: message.sender?.full_name ?? null,
      content: message.content,
      attachments: message.attachments ?? null,
      created_at: message.created_at,
      is_ai_draft: message.is_ai_draft,
      source_channel: message.source_channel ?? ticket.channel?.channel_type ?? null,
    }));

    return {
      ticket_id: ticket.ticket_id,
      ticket_code: ticket.ticket_code,
      subject: ticket.subject,
      channel: ticket.channel?.channel_type ?? null,
      last_active_channel: ticket.last_active_channel ?? ticket.channel?.channel_type ?? null,
      status: ticket.status,
      priority: ticket.priority,
      sentiment_label: ticket.sentiment_label,
      is_urgent_bumped: ticket.is_urgent_bumped,
      messages,
      page: safePage,
      limit,
      total,
      totalPages,
    };
  }

  /**
   * Định kỳ mỗi 60 giây quét các ticket đang mở chưa có phản hồi nhân viên
   * và đã vượt hạn phản hồi SLA theo bảng public.sla_policies của từng shop.
   */
  @Interval(60_000)
  async checkSlaBreaches(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    const dataSource = this.ticketRepo?.manager?.dataSource;
    if (!dataSource?.isInitialized) return;

    try {
      const tenants: Array<{ tenant_id: string }> = await dataSource.query(
        `SELECT tenant_id FROM public.tenants WHERE status = 'active'`,
      );
      for (const { tenant_id: tenantId } of tenants) {
        const rawBreached = await withTenant(dataSource, tenantId, async (manager) =>
          manager.query(
            `UPDATE public.tickets t
             SET sla_breached_at = CURRENT_TIMESTAMP
             FROM public.sla_policies sp
             WHERE t.tenant_id = $1::uuid
               AND sp.tenant_id = t.tenant_id
               AND (
                 (t.sla_id IS NOT NULL AND sp.sla_id = t.sla_id)
                 OR (t.sla_id IS NULL AND LOWER(sp.priority) = LOWER(t.priority))
               )
               AND t.status NOT IN ('resolved', 'closed')
               AND t.sla_breached_at IS NULL
               AND sp.response_minutes > 0
               AND NOT EXISTS (
                 SELECT 1 FROM public.ticket_messages m
                 WHERE m.ticket_id = t.ticket_id
                   AND m.tenant_id = t.tenant_id
                   AND m.sender_type = 'agent'
               )
               AND LOCALTIMESTAMP > t.created_at + make_interval(mins => sp.response_minutes)
             RETURNING t.ticket_id, t.ticket_code, t.status, t.priority`,
            [tenantId],
          ),
        );

        // TypeORM PG driver trả về [rows, rowCount] cho câu lệnh UPDATE ... RETURNING
        const breachedRows: Array<{
          ticket_id: string;
          ticket_code: string;
          status: string;
          priority: string;
        }> = Array.isArray(rawBreached)
          ? Array.isArray(rawBreached[0])
            ? rawBreached[0]
            : rawBreached.filter(
                (item): item is { ticket_id: string; ticket_code: string; status: string; priority: string } =>
                  Boolean(item && typeof item === 'object' && 'ticket_id' in item),
              )
          : [];

        for (const row of breachedRows) {
          this.logger.warn(
            `[SLA BREACH] Ticket ${row.ticket_code} (tenant=${tenantId}) đã vượt hạn phản hồi SLA`,
          );
          this.gateway?.emitTicketUpdated({
            tenant_id: tenantId,
            ticket_id: row.ticket_id,
            ticket_code: row.ticket_code,
            status: row.status,
            priority: row.priority,
          });
        }
      }
    } catch (error) {
      this.logger.warn(
        `[SLA BREACH] Lỗi kiểm tra định kỳ SLA: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
