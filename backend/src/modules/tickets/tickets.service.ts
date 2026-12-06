
import { Injectable, NotFoundException, ConflictException, BadRequestException, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { withTenant } from '../../database/with-tenant.js';
import { AI_JOB_TRIAGE, AI_QUEUE_NAME } from '../ai/ai.constants.js';

import {
  Ticket,
  User,
  Role,
  Channel,
  TicketMessage,
  TicketStatusHistory,
} from '../../database/entities/index.js';

import { CreateTicketDto } from './dto/create-ticket.dto.js';
import { QueryTicketDto } from './dto/query-ticket.dto.js';

import { UpdateTicketDto } from './dto/update-ticket.dto.js';
import { RoundRobinAssignmentService } from './round-robin-assignment.service.js';
import { TicketsGateway } from './tickets.gateway.js';
import { resolveVerifiedShopOrder } from './shop-order-lookup.js';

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
  private async enqueueAiTriage(ticket: Ticket): Promise<void> {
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
   * Tìm hoặc tạo kênh tiếp nhận.
   */
  private async getOrCreateChannel(
    channelType: string,
    manager?: EntityManager,
  ): Promise<Channel> {
    const channelRepo = manager
      ? manager.getRepository(Channel)
      : this.channelRepo;

    let channel = await channelRepo.findOne({
      where: { channel_type: channelType },
    });

    if (!channel) {
      const channelNameMap: Record<string, string> = {
        web: 'Web Form',
        email: 'Email Support',
        telegram: 'Telegram Bot',
      };

      channel = channelRepo.create({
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

    // 1. Xác định khách hàng theo kênh.
    let customer: User;

    if (dto.channel_type === 'telegram') {
      if (!manager || !telegramCustomerId) {
        throw new ConflictException(
          'Telegram phải xác định khách hàng trong transaction trước khi tạo ticket',
        );
      }

      const telegramCustomer = await userRepo.findOne({
        where: { user_id: telegramCustomerId },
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
      const existingCustomer = await userRepo.findOne({
        where: { email: dto.customer_email },
      });

      if (!existingCustomer) {
        const customerRole = await this.getOrCreateRole(
          'customer',
          manager,
        );

        customer = userRepo.create({
          full_name: dto.customer_name,
          email: dto.customer_email,
          phone: dto.customer_phone || null,
          role_id: customerRole.role_id,
          status: 'active',
        });

        customer = await userRepo.save(customer);
      } else {
        customer = existingCustomer;

        if (!customer.external_customer_id && dto.customer_name && customer.full_name !== dto.customer_name) {
          customer.full_name = dto.customer_name;
          if (dto.customer_phone) customer.phone = dto.customer_phone;
          await userRepo.save(customer);
        }
      }
    }

    // 2. Tìm đúng channel theo channelId (nếu có) và xác minh thuộc tenant, hoặc fallback getOrCreateChannel
    const channelType = dto.channel_type || 'web';

    let channel: Channel;
    if (channelId) {
      const targetChannel = await manager.getRepository(Channel).findOne({
        where: { channel_id: channelId },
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

    // 4. Tạo Ticket
    const ticket = ticketRepo.create({
      ticket_code: ticketCode,
      customer_id: customer.user_id,
      channel_id: channel.channel_id,
      subject: dto.subject,
      status: 'new',
      priority: dto.priority || 'medium',
      is_urgent_bumped: false,
      order_metadata: verifiedOrder,
    });

    const savedTicket = await ticketRepo.save(ticket);

    // 5. Lưu tin nhắn đầu tiên
    const initialMessage = messageRepo.create({
      ticket_id: savedTicket.ticket_id,
      sender_id: customer.user_id,
      sender_type: 'customer',
      content: dto.description,
      attachments: dto.attachment_url || null,
      is_ai_draft: false,
    });

    const savedMessage = await messageRepo.save(initialMessage);

    // Gắn mốc tin nhắn đầu vào để AI worker và kiểm tra chống ghi đè chạy đúng bản ghi
    savedTicket.ai_input_message_id = savedMessage.message_id;
    await ticketRepo.save(savedTicket);

    // 6. Lưu lịch sử trạng thái
    const statusHistory = statusHistoryRepo.create({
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

  publishCreatedTicket(ticket: Ticket): void {
    this.publishTicketUpdated(ticket);
    for (const message of ticket.messages ?? []) {
      this.gateway.emitNewMessage({
        ...(ticket.tenant_id ? { tenant_id: ticket.tenant_id } : {}),
        message_id: message.message_id,
        ticket_id: ticket.ticket_id,
        ticket_code: ticket.ticket_code,
        sender_type: message.sender_type,
        content: message.content,
        created_at: message.created_at,
        is_ai_draft: message.is_ai_draft,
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
  ): Promise<{ ticket: Ticket; message: TicketMessage } | null> {
    const ticketRepo = manager.getRepository(Ticket);
    const ticket = await ticketRepo.findOne({
      where: { ticket_code: ticketCode },
      lock: { mode: 'pessimistic_write' },
    });
    if (!ticket?.customer_id) return null;
    if (channelId && ticket.channel_id !== channelId) {
      this.logger.warn(
        `Email trả lời [${ticketCode}] thuộc channel ${ticket.channel_id}, không khớp channel nhận ${channelId} — bỏ qua nối hội thoại`,
      );
      return null;
    }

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
        ticket_id: ticket.ticket_id,
        sender_id: customer.user_id,
        sender_type: 'customer',
        content,
        attachments: null,
        is_ai_draft: false,
      }),
    );

    // Khách phản hồi lại thì mở lại ticket đang chờ/đã giải quyết/đã đóng
    // và đặt lại hàng đợi AI Triage nếu vé chưa từng được nâng khẩn cấp.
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
    if (shouldReopen || !ticket.is_urgent_bumped) {
      await ticketRepo.save(ticket);
    }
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
   * Nối tin nhắn tiếp theo của khách hàng trên Telegram vào ticket Telegram đang trao đổi.
   * Chỉ gộp khi:
   *  - Khách ghi rõ mã [TK-xxxx] trong tin nhắn, HOẶC
   *  - Khách có ticket Telegram đang mở ('open'/'pending') hoạt động trong vòng 2 giờ gần đây.
   * Các vé 'new' cũ từ nhiều ngày trước sẽ KHÔNG bị gộp nhầm để khách nhận được mã Ticket mới,
   * tin xác nhận ngay trên Telegram và luồng AI Auto-Pilot hoạt động chuẩn xác.
   */
  async appendCustomerTelegramReply(
    customerId: string,
    content: string,
    manager: EntityManager,
    channelId?: string,
  ): Promise<{ ticket: Ticket; message: TicketMessage } | null> {
    const ticketRepo = manager.getRepository(Ticket);
    const codeMatch = /\[\s*(TK-\d{4,})\s*\]|\b(TK-\d{4,})\b/i.exec(content);
    const explicitCode = (codeMatch?.[1] || codeMatch?.[2] || '').toUpperCase();

    let activeTicket: Ticket | null = null;
    if (explicitCode) {
      const qb = ticketRepo
        .createQueryBuilder('ticket')
        .innerJoin('ticket.channel', 'channel')
        .setLock('pessimistic_write')
        .where('ticket.customer_id = :customerId', { customerId })
        .andWhere('channel.channel_type = :ch', { ch: 'telegram' })
        .andWhere('ticket.ticket_code = :code', { code: explicitCode });
      if (channelId) {
        qb.andWhere('ticket.channel_id = :channelId', { channelId });
      }
      activeTicket = await qb.getOne();
    } else {
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
      const qb = ticketRepo
        .createQueryBuilder('ticket')
        .innerJoin('ticket.channel', 'channel')
        .setLock('pessimistic_write')
        .where('ticket.customer_id = :customerId', { customerId })
        .andWhere('channel.channel_type = :ch', { ch: 'telegram' })
        .andWhere('ticket.status IN (:...ongoingStatuses)', {
          ongoingStatuses: ['open', 'pending'],
        })
        .andWhere('ticket.created_at >= :since', { since: twoHoursAgo })
        .orderBy('ticket.created_at', 'DESC');
      if (channelId) {
        qb.andWhere('ticket.channel_id = :channelId', { channelId });
      }
      activeTicket = await qb.getOne();
    }

    if (!activeTicket) return null;

    const messageRepo = manager.getRepository(TicketMessage);
    const message = await messageRepo.save(
      messageRepo.create({
        ticket_id: activeTicket.ticket_id,
        sender_id: customerId,
        sender_type: 'customer',
        content,
        attachments: null,
        is_ai_draft: false,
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
    if (!activeTicket.is_urgent_bumped) {
      activeTicket.auto_pilot_action = null;
      activeTicket.ai_input_message_id = message.message_id;
      activeTicket.is_auto_resolved = false;
      activeTicket.ai_draft_reply = null;
      activeTicket.ai_status = 'pending';
      activeTicket.ai_attempts = 0;
      activeTicket.ai_next_attempt_at = null;
    }
    if (shouldReopen || !activeTicket.is_urgent_bumped) {
      await ticketRepo.save(activeTicket);
    }
    if (shouldReopen) {
      await manager.getRepository(TicketStatusHistory).save(
        manager.getRepository(TicketStatusHistory).create({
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
    this.publishTicketUpdated(ticket);
    this.gateway.emitNewMessage({
      ...(ticket.tenant_id ? { tenant_id: ticket.tenant_id } : {}),
      message_id: message.message_id,
      ticket_id: ticket.ticket_id,
      ticket_code: ticket.ticket_code,
      sender_type: message.sender_type,
      content: message.content,
      created_at: message.created_at,
      is_ai_draft: message.is_ai_draft,
    });
    void this.enqueueAiTriage(ticket);
  }

  private publishTicketUpdated(ticket: Ticket): void {
    this.gateway.emitTicketUpdated({
      ...(ticket.tenant_id ? { tenant_id: ticket.tenant_id } : {}),
      ticket_id: ticket.ticket_id,
      ticket_code: ticket.ticket_code,
      status: ticket.status,
      priority: ticket.priority,
      is_urgent_bumped: ticket.is_urgent_bumped,
      assigned_agent_id: ticket.assigned_agent_id,
    });
  }

  /**
   * TASK 2.2 - Danh sách Ticket có lọc và phân trang.
   */
  findAll(query: QueryTicketDto, tenantId: string) {
    return withTenant(this.ticketRepo.manager.dataSource, tenantId, (manager) =>
      this.listTickets(query, manager.getRepository(Ticket), tenantId),
    );
  }

  private async listTickets(query: QueryTicketDto, repository: Repository<Ticket>, tenantId: string): Promise<{
    total: number;
    page: number;
    limit: number;
    totalPages: number;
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

    if (query.assigned_agent_id) {
      filterQb.andWhere(
        'ticket.assigned_agent_id = :assigned_agent_id',
        { assigned_agent_id: query.assigned_agent_id },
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

    const total = await filterQb.getCount();
    if (total === 0) {
      return {
        total: 0,
        page,
        limit,
        totalPages: 0,
        data: [],
      };
    }

    // Luôn đẩy ticket URGENT (priority = 'urgent' hoặc is_urgent_bumped = true) lên đầu hàng đợi Shop
    const orderedIds = await filterQb
      .clone()
      .select('ticket.ticket_id', 'ticket_id')
      .addSelect(
        `CASE WHEN ticket.priority = 'urgent' OR ticket.is_urgent_bumped = true THEN 0 ELSE 1 END`,
        'urgent_sort_rank',
      )
      .orderBy('urgent_sort_rank', 'ASC')
      .addOrderBy('ticket.is_urgent_bumped', 'DESC')
      .addOrderBy('ticket.created_at', 'DESC')
      .addOrderBy('ticket.ticket_id', 'ASC')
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
        data: [],
      };
    }

    const tickets = await repository
      .createQueryBuilder('ticket')
      .leftJoinAndSelect('ticket.customer', 'customer')
      .leftJoinAndSelect('ticket.assigned_agent', 'assigned_agent')
      .leftJoinAndSelect('ticket.channel', 'channel')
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
      data,
    };
  }

  async update(
    identifier: string,
    dto: UpdateTicketDto,
    changedBy: string | null = null,
    tenantId?: string,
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
  findInboxTicket(identifier: string, tenantId: string) {
    return withTenant(this.ticketRepo.manager.dataSource, tenantId, (manager) =>
      this.findById(identifier, manager, tenantId),
    );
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
    let ticket: Ticket;
    if (tenantId && this.ticketRepo.manager?.dataSource) {
      ticket = await withTenant(
        this.ticketRepo.manager.dataSource,
        tenantId,
        async (manager) => {
          const assignedTicket = await this.roundRobinService.assignNextAgent(
            ticketId,
            manager,
            allowReassign,
          );
          return this.findById(assignedTicket.ticket_id, manager);
        },
      );
    } else {
      const assignedTicket = allowReassign
        ? await this.roundRobinService.assignNextAgent(ticketId, undefined, true)
        : await this.roundRobinService.assignNextAgent(ticketId);
      ticket = await this.findById(assignedTicket.ticket_id);
    }
    this.publishTicketUpdated(ticket);
    return ticket;
  }

  async assignTicket(
    ticketId: string,
    agentId: string,
    tenantId?: string,
  ): Promise<Ticket> {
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

      ticket.assigned_agent_id = agent.user_id;

      await ticketRepo.save(ticket);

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
    this.publishTicketUpdated(updated);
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
  ) {
    const ticket = await this.findInboxTicket(identifier, tenantId);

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
    }));

    return {
      ticket_id: ticket.ticket_id,
      ticket_code: ticket.ticket_code,
      subject: ticket.subject,
      channel: ticket.channel?.channel_type ?? null,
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
}
