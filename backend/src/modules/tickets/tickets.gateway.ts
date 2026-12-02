import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { Logger, Optional } from '@nestjs/common';
import { Namespace, Socket } from 'socket.io';
import { DataSource } from 'typeorm';
import { Ticket } from '../../database/entities/index.js';
import { withTenant } from '../../database/with-tenant.js';
import { AuthService } from '../auth/auth.service.js';

/**
 * Task 5.3 — Socket.IO Realtime Gateway
 *
 * Events (server → client):
 *   ticket:updated   { ticket_id, ticket_code, status, priority, assigned_agent_id }
 *   message:new      { message_id, ticket_id, ticket_code, sender_type, content, created_at, is_ai_draft }
 *   triage:completed { ticket_id, ticket_code, sentiment_label, urgency_score, is_urgent_bumped }
 *
 * Events (client → server):
 *   join:ticket  { ticket_id }  — subscribe to a ticket room
 *   leave:ticket { ticket_id }  — unsubscribe
 */
@WebSocketGateway({
  cors: { origin: '*', credentials: false },
  namespace: '/ws',
})
export class TicketsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Namespace;

  private readonly logger = new Logger(TicketsGateway.name);

  constructor(
    private readonly authService: AuthService,
    @Optional() private readonly dataSource?: DataSource,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    // Xác thực JWT từ query param hoặc Authorization header
    const token =
      (client.handshake.auth?.token as string | undefined) ??
      (client.handshake.query['token'] as string | undefined) ??
      (client.handshake.headers.authorization?.replace(/^Bearer /i, '') ?? '');

    if (!token) {
      const siteKey =
        (client.handshake.auth?.siteKey as string | undefined) ??
        (client.handshake.query['siteKey'] as string | undefined) ??
        (client.handshake.headers['x-site-key'] as string | undefined);
      const ticketCode =
        (client.handshake.auth?.ticketCode as string | undefined) ??
        (client.handshake.query['ticketCode'] as string | undefined);
      const customerId =
        (client.handshake.auth?.customerId as string | undefined) ??
        (client.handshake.query['customerId'] as string | undefined);

      if (!siteKey || !ticketCode || !customerId || !this.dataSource) {
        this.logger.debug(
          `[WS] Client ${client.id} thiếu token hoặc thông tin xác thực widget — ngắt kết nối`,
        );
        client.disconnect();
        return;
      }

      try {
        const tenants: Array<{ tenant_id: string }> =
          await this.dataSource.query(
            `SELECT tenant_id FROM public.tenants WHERE site_key = $1 AND status = 'active' LIMIT 1`,
            [siteKey],
          );
        const tenant = tenants[0];
        if (!tenant) {
          client.disconnect();
          return;
        }

        const ownedTicket = await withTenant(
          this.dataSource,
          tenant.tenant_id,
          (manager) =>
            manager
              .getRepository(Ticket)
              .createQueryBuilder('ticket')
              .innerJoin('ticket.customer', 'customer')
              .where('ticket.ticket_code = :ticketCode', { ticketCode })
              .andWhere(
                '(customer.external_customer_id = :customerId OR customer.user_id::text = :customerId)',
                { customerId },
              )
              .select(['ticket.ticket_id', 'ticket.ticket_code'])
              .getOne(),
        );

        if (!ownedTicket) {
          this.logger.debug(
            `[WS] Widget ${client.id} không khớp chủ sở hữu ticket ${ticketCode} — ngắt kết nối`,
          );
          client.disconnect();
          return;
        }

        client.data.widget = {
          tenantId: tenant.tenant_id,
          ticketCode: ownedTicket.ticket_code,
          customerId,
        };
        const widgetRoom = `widget:${ownedTicket.ticket_code}`;
        await client.join(widgetRoom);
        this.logger.debug(
          `[WS] Widget connected: ${client.id} tenant=${tenant.tenant_id} room=${widgetRoom}`,
        );
        return;
      } catch {
        this.logger.debug(
          `[WS] Widget ${client.id} xác thực thất bại — ngắt kết nối`,
        );
        client.disconnect();
        return;
      }
    }

    try {
      const user = await this.authService.authenticate(token);
      // Gắn user vào socket data để dùng sau
      client.data.user = user;
      const inboxRoom = user.tenant_id ? `tenant:${user.tenant_id}` : 'inbox';
      await client.join(inboxRoom);
      this.logger.debug(`[WS] Connected: ${client.id} user=${user.user_id} role=${user.role} room=${inboxRoom}`);
    } catch {
      this.logger.debug(`[WS] Client ${client.id} token không hợp lệ — ngắt kết nối`);
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.debug(`[WS] Disconnected: ${client.id}`);
  }

  @SubscribeMessage('join:ticket')
  async handleJoinTicket(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { ticket_id: string },
  ): Promise<void> {
    const user = client.data?.user as { tenant_id?: string | null } | undefined;
    if (!user || typeof data?.ticket_id !== 'string' || !data.ticket_id.trim()) {
      return;
    }

    const ticketIdentifier = data.ticket_id.trim();
    const tenantId = user.tenant_id ?? null;

    if (tenantId) {
      if (!this.dataSource) {
        return;
      }
      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          ticketIdentifier,
        );
      try {
        const ownedTicket = await withTenant(
          this.dataSource,
          tenantId,
          (manager) =>
            manager.getRepository(Ticket).findOne({
              where: isUuid
                ? { ticket_id: ticketIdentifier }
                : { ticket_code: ticketIdentifier },
              select: { ticket_id: true },
            }),
        );
        if (!ownedTicket) {
          this.logger.debug(
            `[WS] ${client.id} (tenant=${tenantId}) bị từ chối join ticket=${ticketIdentifier}`,
          );
          return;
        }
        const room = `ticket:${ownedTicket.ticket_id}`;
        await client.join(room);
        this.logger.debug(`[WS] ${client.id} joined ${room}`);
        return;
      } catch {
        return;
      }
    }

    const room = `ticket:${ticketIdentifier}`;
    await client.join(room);
    this.logger.debug(`[WS] ${client.id} joined ${room}`);
  }

  @SubscribeMessage('leave:ticket')
  handleLeaveTicket(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { ticket_id: string },
  ): void {
    if (!client.data?.user || typeof data?.ticket_id !== 'string') return;
    const room = `ticket:${data.ticket_id}`;
    void client.leave(room);
    this.logger.debug(`[WS] ${client.id} left ${room}`);
  }

  // ─── Phát sóng từ service khác ───────────────────────────────────────────

  /** Phát khi có tin nhắn mới trong ticket */
  emitNewMessage(payload: {
    tenant_id?: string;
    message_id: string;
    ticket_id: string;
    ticket_code: string;
    sender_type: string;
    content: string;
    created_at: Date;
    is_ai_draft: boolean;
  }): void {
    const inboxRoom = payload.tenant_id ? `tenant:${payload.tenant_id}` : 'inbox';
    this.server
      .to([`ticket:${payload.ticket_id}`, inboxRoom])
      .emit('message:new', payload);
    if (payload.ticket_code) {
      this.server.to(`widget:${payload.ticket_code}`).emit('message:new', payload);
    }
  }

  /** Phát khi ticket được cập nhật (status, priority, assign) */
  emitTicketUpdated(payload: {
    tenant_id?: string;
    ticket_id: string;
    ticket_code: string;
    status?: string;
    priority?: string;
    is_urgent_bumped?: boolean;
    assigned_agent_id?: string | null;
  }): void {
    const inboxRoom = payload.tenant_id ? `tenant:${payload.tenant_id}` : 'inbox';
    this.server
      .to([`ticket:${payload.ticket_id}`, inboxRoom])
      .emit('ticket:updated', payload);
    if (payload.ticket_code) {
      this.server.to(`widget:${payload.ticket_code}`).emit('ticket:updated', payload);
    }
  }

  /** Phát khi AI Triage hoàn tất */
  emitTriageCompleted(payload: {
    tenant_id?: string;
    ticket_id: string;
    ticket_code: string;
    sentiment_label: string | null;
    urgency_score: number | null;
    is_urgent_bumped: boolean;
  }): void {
    const inboxRoom = payload.tenant_id ? `tenant:${payload.tenant_id}` : 'inbox';
    this.server
      .to([`ticket:${payload.ticket_id}`, inboxRoom])
      .emit('triage:completed', payload);
  }
}
