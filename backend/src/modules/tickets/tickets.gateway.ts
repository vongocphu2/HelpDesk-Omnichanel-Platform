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
import { ModuleRef } from '@nestjs/core';
import { Namespace, Socket } from 'socket.io';
import { DataSource } from 'typeorm';
import { Ticket } from '../../database/entities/index.js';
import { withTenant } from '../../database/with-tenant.js';
import { AuthService } from '../auth/auth.service.js';
import {
  isOriginAllowed,
  parseAllowedDomains,
  verifyVisitorToken,
} from '../integrations/widget-security.util.js';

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
    @Optional() private readonly moduleRef?: ModuleRef,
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
      const visitorToken =
        (client.handshake.auth?.visitorToken as string | undefined) ??
        (client.handshake.query['visitorToken'] as string | undefined);

      if (!siteKey || !visitorToken || !this.dataSource) {
        this.logger.debug(
          `[WS] Client ${client.id} thiếu token hoặc visitorToken widget — ngắt kết nối`,
        );
        client.disconnect();
        return;
      }

      try {
        const claims = await verifyVisitorToken(visitorToken);
        const tenants: Array<{ tenant_id: string }> =
          await this.dataSource.query(
            `SELECT tenant_id FROM public.tenants WHERE site_key = $1 AND status = 'active' LIMIT 1`,
            [siteKey],
          );
        const tenant = tenants[0];
        if (!tenant || tenant.tenant_id !== claims.tenant_id) {
          client.disconnect();
          return;
        }

        // Kiểm tra Origin theo Allowed Domains của doanh nghiệp cho kết nối WebSocket
        const originHeader =
          (client.handshake.headers.origin as string | undefined) ??
          (client.handshake.headers.referer as string | undefined);
        const channelRows: Array<{ config_json: string | null }> =
          await withTenant(this.dataSource, tenant.tenant_id, (manager) =>
            manager.query(
              `SELECT config_json FROM public.channels WHERE tenant_id = $1 AND channel_type = 'web' LIMIT 1`,
              [tenant.tenant_id],
            ),
          );
        let allowedDomains: string[] = [];
        if (channelRows[0]?.config_json) {
          try {
            const parsed = JSON.parse(channelRows[0].config_json) as Record<string, unknown>;
            allowedDomains = parseAllowedDomains(parsed.allowed_domains);
          } catch {
            allowedDomains = [];
          }
        }
        if (
          !isOriginAllowed(originHeader, allowedDomains, {
            requireAllowedDomains: process.env.REQUIRE_ALLOWED_DOMAINS === 'true',
            trustedOrigins: process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : [],
          })
        ) {
          this.logger.warn(
            `[WS] Chặn Widget ${client.id} từ origin không hợp lệ: ${originHeader ?? 'none'}`,
          );
          client.disconnect();
          return;
        }

        // Server tự xác định room từ visitorToken đã ký — không tin ticketId client gửi lên
        const ownedTicket = await withTenant(
          this.dataSource,
          tenant.tenant_id,
          (manager) =>
            manager.getRepository(Ticket).findOne({
              where: {
                ticket_id: claims.ticket_id,
                tenant_id: tenant.tenant_id,
                customer_id: claims.customer_id,
              },
              select: { ticket_id: true, ticket_code: true },
            }),
        );

        if (!ownedTicket) {
          this.logger.debug(
            `[WS] Widget ${client.id} không khớp ticket ${claims.ticket_code} — ngắt kết nối`,
          );
          client.disconnect();
          return;
        }

        client.data.widget = {
          tenantId: tenant.tenant_id,
          ticketId: ownedTicket.ticket_id,
          ticketCode: ownedTicket.ticket_code,
          customerId: claims.customer_id,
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
      // Ở production, kiểm tra Origin của kết nối Staff WS theo FRONTEND_URL / CORS_ALLOWED_ORIGINS
      if (process.env.NODE_ENV === 'production') {
        const originHeader = String(client.handshake.headers.origin || '')
          .trim()
          .replace(/\/+$/, '');
        if (originHeader) {
          const allowedOrigins = new Set(
            [
              process.env.FRONTEND_URL || '',
              ...(process.env.CORS_ALLOWED_ORIGINS || '').split(','),
            ]
              .map((o) => o.trim().replace(/\/+$/, ''))
              .filter(Boolean),
          );
          if (allowedOrigins.size > 0 && !allowedOrigins.has(originHeader)) {
            this.logger.warn(
              `[WS] Chặn Staff ${client.id} từ origin không hợp lệ: ${originHeader}`,
            );
            client.disconnect();
            return;
          }
        }
      }

      const user = await this.authService.authenticate(token);
      // Gắn user vào socket data để dùng sau
      client.data.user = user;
      if (user.tenant_id) {
        const userRoom = `user:${user.user_id}`;
        await client.join(userRoom);
        // Chỉ Admin & Manager vào room toàn doanh nghiệp; Agent chỉ nhận sự kiện của ticket mình phụ trách / đồng hỗ trợ
        const isSupervisor = user.role?.toLowerCase() !== 'agent';
        if (isSupervisor) {
          await client.join(`tenant:${user.tenant_id}`);
        }
        this.logger.debug(
          `[WS] Connected: ${client.id} user=${user.user_id} role=${user.role} rooms=${isSupervisor ? `tenant:${user.tenant_id},${userRoom}` : userRoom}`,
        );
      } else {
        await client.join('inbox');
        this.logger.debug(`[WS] Connected: ${client.id} user=${user.user_id} role=${user.role} room=inbox`);
      }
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
    const user = client.data?.user as
      | { user_id?: string; role?: string; tenant_id?: string | null }
      | undefined;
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
        const accessResult = await withTenant(
          this.dataSource,
          tenantId,
          async (manager) => {
            const ownedTicket = await manager.getRepository(Ticket).findOne({
              where: isUuid
                ? { ticket_id: ticketIdentifier }
                : { ticket_code: ticketIdentifier },
              select: { ticket_id: true, assigned_agent_id: true },
            });
            if (!ownedTicket) return null;

            if (user.role?.toLowerCase() === 'agent') {
              if (!user.user_id) return null;
              if (ownedTicket.assigned_agent_id !== user.user_id) {
                const collabRows: Array<{ id: string }> = await manager.query(
                  `SELECT id FROM public.ticket_collaborators WHERE ticket_id = $1 AND user_id = $2 LIMIT 1`,
                  [ownedTicket.ticket_id, user.user_id],
                );
                if (!Array.isArray(collabRows) || collabRows.length === 0) {
                  return null;
                }
              }
            }
            return ownedTicket;
          },
        );
        if (!accessResult) {
          this.logger.debug(
            `[WS] ${client.id} (tenant=${tenantId}, role=${user.role}) bị từ chối join ticket=${ticketIdentifier}`,
          );
          return;
        }
        const room = `ticket:${accessResult.ticket_id}`;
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

  @SubscribeMessage('typing')
  async handleTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data: { ticket_id?: string; ticket_code?: string; is_typing?: boolean },
  ): Promise<void> {
    const user = client.data?.user as
      | { user_id?: string; role?: string; tenant_id?: string | null; full_name?: string | null }
      | undefined;
    const isTyping = Boolean(data?.is_typing);

    if (user && (data?.ticket_id || data?.ticket_code)) {
      const tenantId = user.tenant_id ?? undefined;
      let ticketId = data.ticket_id?.trim() || '';
      let ticketCode = data.ticket_code?.trim() || '';

      if (tenantId && this.dataSource) {
        try {
          const isUuid =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              ticketId,
            );
          const owned = await withTenant(this.dataSource, tenantId, async (manager) => {
            const tk = await manager.getRepository(Ticket).findOne({
              where: isUuid
                ? { ticket_id: ticketId, tenant_id: tenantId }
                : { ticket_code: ticketCode || ticketId, tenant_id: tenantId },
              select: { ticket_id: true, ticket_code: true, assigned_agent_id: true },
            });
            if (!tk) return null;
            if (user.role?.toLowerCase() === 'agent') {
              if (!user.user_id) return null;
              if (tk.assigned_agent_id !== user.user_id) {
                const collabRows: Array<{ id: string }> = await manager.query(
                  `SELECT id FROM public.ticket_collaborators WHERE ticket_id = $1 AND user_id = $2 LIMIT 1`,
                  [tk.ticket_id, user.user_id],
                );
                if (!Array.isArray(collabRows) || collabRows.length === 0) {
                  return null;
                }
              }
            }
            return tk;
          });
          if (!owned) return;
          ticketId = owned.ticket_id;
          ticketCode = owned.ticket_code;
        } catch {
          return;
        }
      }

      if (!ticketId && !ticketCode) return;

      this.emitTyping({
        tenant_id: tenantId,
        ticket_id: ticketId,
        ticket_code: ticketCode,
        sender_type: 'agent',
        sender_name: user.full_name || 'Nhân viên CSKH',
        is_typing: isTyping,
      });

      if (isTyping && tenantId && ticketId && this.moduleRef) {
        void import('../telegram/telegram.service.js')
          .then(({ TelegramService }) => {
            const tg = this.moduleRef?.get(TelegramService, { strict: false });
            return tg?.sendTypingForTicket?.(tenantId, ticketId);
          })
          .catch(() => undefined);
      }
      return;
    }

    const widget = client.data?.widget as
      | { tenantId: string; ticketId: string; ticketCode: string }
      | undefined;
    if (widget) {
      this.emitTyping({
        tenant_id: widget.tenantId,
        ticket_id: widget.ticketId,
        ticket_code: widget.ticketCode,
        sender_type: 'customer',
        is_typing: isTyping,
      });
    }
  }

  // ─── Phát sóng từ service khác ───────────────────────────────────────────

  private buildStaffRooms(
    ticketId: string,
    tenantId?: string,
    participantUserIds?: string[],
    assignedAgentId?: string | null,
  ): string[] {
    const inboxRoom = tenantId ? `tenant:${tenantId}` : 'inbox';
    const rooms = [`ticket:${ticketId}`, inboxRoom];
    if (tenantId) {
      const userIds = new Set<string>();
      if (assignedAgentId) userIds.add(assignedAgentId);
      for (const uid of participantUserIds ?? []) {
        if (uid) userIds.add(uid);
      }
      for (const uid of userIds) {
        rooms.push(`user:${uid}`);
      }
    }
    return rooms;
  }

  /** Phát khi có tin nhắn mới trong ticket */
  emitNewMessage(payload: {
    tenant_id?: string;
    message_id: string;
    ticket_id: string;
    ticket_code: string;
    sender_type: string;
    content: string;
    attachments?: string | null;
    created_at: Date;
    is_ai_draft: boolean;
    source_channel?: string | null;
    participant_user_ids?: string[];
  }): void {
    const rooms = this.buildStaffRooms(
      payload.ticket_id,
      payload.tenant_id,
      payload.participant_user_ids,
    );
    this.server.to(rooms).emit('message:new', payload);
    if (payload.ticket_code) {
      this.server.to(`widget:${payload.ticket_code}`).emit('message:new', payload);
    }
  }

  /** Phát khi ticket được cập nhật (status, priority, assign, collaborators, csat_rating) */
  emitTicketUpdated(payload: {
    tenant_id?: string;
    ticket_id: string;
    ticket_code: string;
    status?: string;
    priority?: string;
    is_urgent_bumped?: boolean;
    assigned_agent_id?: string | null;
    collaborator_ids?: string[];
    participant_user_ids?: string[];
    csat_rating?: number | null;
  }): void {
    const rooms = this.buildStaffRooms(
      payload.ticket_id,
      payload.tenant_id,
      payload.participant_user_ids,
      payload.assigned_agent_id,
    );
    this.server.to(rooms).emit('ticket:updated', payload);
    if (payload.ticket_code) {
      this.server.to(`widget:${payload.ticket_code}`).emit('ticket:updated', payload);
    }
  }

  /** Phát trạng thái đang nhập (typing...) tới Web Widget và Unified Inbox */
  emitTyping(payload: {
    tenant_id?: string;
    ticket_id: string;
    ticket_code: string;
    sender_type: 'ai' | 'agent' | 'customer';
    sender_name?: string;
    is_typing: boolean;
    participant_user_ids?: string[];
  }): void {
    if (!this.server) return;
    const rooms = this.buildStaffRooms(
      payload.ticket_id,
      payload.tenant_id,
      payload.participant_user_ids,
    );
    this.server.to(rooms).emit('typing', payload);
    if (payload.ticket_code && payload.sender_type !== 'customer') {
      this.server.to(`widget:${payload.ticket_code}`).emit('typing', payload);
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
    assigned_agent_id?: string | null;
    participant_user_ids?: string[];
  }): void {
    const rooms = this.buildStaffRooms(
      payload.ticket_id,
      payload.tenant_id,
      payload.participant_user_ids,
      payload.assigned_agent_id,
    );
    this.server.to(rooms).emit('triage:completed', payload);
  }

  /** Ngắt ngay mọi kết nối WebSocket (staff + widget) của một doanh nghiệp khi bị khóa */
  disconnectTenant(tenantId: string): void {
    if (!this.server?.sockets) return;
    for (const socket of this.server.sockets.values()) {
      const userTenant = (socket.data?.user as { tenant_id?: string } | undefined)?.tenant_id;
      const widgetTenant = (socket.data?.widget as { tenantId?: string } | undefined)?.tenantId;
      if (userTenant === tenantId || widgetTenant === tenantId) {
        socket.disconnect(true);
      }
    }
    this.logger.log(`[WS] Đã ngắt toàn bộ kết nối realtime của tenant=${tenantId}`);
  }
}
