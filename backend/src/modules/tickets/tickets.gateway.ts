import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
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
  server!: Server;

  private readonly logger = new Logger(TicketsGateway.name);

  constructor(private readonly authService: AuthService) {}

  async handleConnection(client: Socket): Promise<void> {
    // Xác thực JWT từ query param hoặc Authorization header
    const token =
      (client.handshake.query['token'] as string | undefined) ??
      (client.handshake.headers.authorization?.replace(/^Bearer /i, '') ?? '');

    // Hỗ trợ kết nối Web Widget (khách chat từ storefront kèm siteKey / ticketCode)
    const siteKey =
      (client.handshake.query['siteKey'] as string | undefined) ??
      (client.handshake.headers['x-site-key'] as string | undefined);
    const widgetTicketCode = client.handshake.query['ticketCode'] as
      | string
      | undefined;

    if (!token) {
      if (siteKey || widgetTicketCode) {
        client.data.widget = {
          siteKey: siteKey ?? null,
          ticketCode: widgetTicketCode ?? null,
        };
        if (widgetTicketCode) {
          void client.join(`widget:${widgetTicketCode}`);
        }
        this.logger.debug(
          `[WS] Widget connected: ${client.id}${widgetTicketCode ? ` room=widget:${widgetTicketCode}` : ''}`,
        );
        return;
      }

      this.logger.debug(`[WS] Client ${client.id} không có token — ngắt kết nối`);
      client.disconnect();
      return;
    }

    try {
      const user = await this.authService.authenticate(token);
      // Gắn user vào socket data để dùng sau
      client.data.user = user;

      // Task 6.2 — Tự động đưa staff vào phòng riêng của Shop (tenant_id)
      const tenantId =
        (user as typeof user & { tenant_id?: string | null }).tenant_id ?? null;
      if (tenantId) {
        void client.join(`tenant:${tenantId}`);
        void client.join(`inbox:${tenantId}`);
      }

      this.logger.debug(
        `[WS] Connected: ${client.id} user=${user.user_id} role=${user.role}${tenantId ? ` tenant=${tenantId}` : ''}`,
      );
    } catch {
      this.logger.debug(`[WS] Client ${client.id} token không hợp lệ — ngắt kết nối`);
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.debug(`[WS] Disconnected: ${client.id}`);
  }

  @SubscribeMessage('join:ticket')
  handleJoinTicket(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { ticket_id: string },
  ): void {
    if (!data?.ticket_id) return;
    const room = `ticket:${data.ticket_id}`;
    void client.join(room);
    this.logger.debug(`[WS] ${client.id} joined ${room}`);
  }

  @SubscribeMessage('leave:ticket')
  handleLeaveTicket(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { ticket_id: string },
  ): void {
    if (!data?.ticket_id) return;
    const room = `ticket:${data.ticket_id}`;
    void client.leave(room);
    this.logger.debug(`[WS] ${client.id} left ${room}`);
  }

  /** Task 6.2 — Tham gia phòng riêng của Shop (tenant) */
  @SubscribeMessage('join:tenant')
  handleJoinTenant(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { tenant_id: string },
  ): void {
    if (!data?.tenant_id) return;
    void client.join(`tenant:${data.tenant_id}`);
    void client.join(`inbox:${data.tenant_id}`);
    this.logger.debug(`[WS] ${client.id} joined tenant:${data.tenant_id}`);
  }

  /** Task 6.2 — Rời phòng riêng của Shop (tenant) */
  @SubscribeMessage('leave:tenant')
  handleLeaveTenant(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { tenant_id: string },
  ): void {
    if (!data?.tenant_id) return;
    void client.leave(`tenant:${data.tenant_id}`);
    void client.leave(`inbox:${data.tenant_id}`);
    this.logger.debug(`[WS] ${client.id} left tenant:${data.tenant_id}`);
  }

  /** Task 6.2 — Tham gia phòng Unified Inbox (theo tenant_id nếu có) */
  @SubscribeMessage('join:inbox')
  handleJoinInbox(
    @ConnectedSocket() client: Socket,
    @MessageBody() data?: { tenant_id?: string },
  ): void {
    const room = data?.tenant_id ? `inbox:${data.tenant_id}` : 'inbox';
    void client.join(room);
    this.logger.debug(`[WS] ${client.id} joined ${room}`);
  }

  /** Task 6.2 — Khách Web Widget tham gia phòng riêng theo ticketCode */
  @SubscribeMessage('join:widget')
  handleJoinWidget(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { ticket_code: string },
  ): void {
    if (!data?.ticket_code) return;
    const room = `widget:${data.ticket_code}`;
    void client.join(room);
    this.logger.debug(`[WS] ${client.id} joined ${room}`);
  }

  /** Task 6.2 — Khách Web Widget rời phòng */
  @SubscribeMessage('leave:widget')
  handleLeaveWidget(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { ticket_code: string },
  ): void {
    if (!data?.ticket_code) return;
    const room = `widget:${data.ticket_code}`;
    void client.leave(room);
    this.logger.debug(`[WS] ${client.id} left ${room}`);
  }

  // ─── Phát sóng từ service khác ───────────────────────────────────────────

  private emitToTicketAndInbox(
    event: string,
    payload: { ticket_id: string; ticket_code?: string; tenant_id?: string | null },
  ): void {
    this.server.to(`ticket:${payload.ticket_id}`).emit(event, payload);

    // Phát tới phòng riêng của Web Widget nếu có ticket_code (cho khách hàng đang mở chat)
    if (payload.ticket_code && event !== 'triage:completed') {
      this.server.to(`widget:${payload.ticket_code}`).emit(event, payload);
    }

    // Nếu có tenant_id → chỉ phát tới phòng của Shop đó để cô lập dữ liệu Multi-Tenant
    if (payload.tenant_id) {
      this.server.to(`inbox:${payload.tenant_id}`).emit(event, payload);
      return;
    }

    // Fallback cho dữ liệu cũ chưa có tenant_id
    this.server.to('inbox').emit(event, payload);
  }

  /** Phát khi có tin nhắn mới trong ticket */
  emitNewMessage(payload: {
    message_id: string;
    ticket_id: string;
    ticket_code: string;
    sender_type: string;
    content: string;
    created_at: Date;
    is_ai_draft: boolean;
    tenant_id?: string | null;
  }): void {
    this.emitToTicketAndInbox('message:new', payload);
  }

  /** Phát khi ticket được cập nhật (status, priority, assign) */
  emitTicketUpdated(payload: {
    ticket_id: string;
    ticket_code: string;
    status?: string;
    priority?: string;
    is_urgent_bumped?: boolean;
    assigned_agent_id?: string | null;
    tenant_id?: string | null;
  }): void {
    this.emitToTicketAndInbox('ticket:updated', payload);
  }

  /** Phát khi AI Triage hoàn tất */
  emitTriageCompleted(payload: {
    ticket_id: string;
    ticket_code: string;
    sentiment_label: string | null;
    urgency_score: number | null;
    is_urgent_bumped: boolean;
    tenant_id?: string | null;
  }): void {
    this.emitToTicketAndInbox('triage:completed', payload);
  }
}
