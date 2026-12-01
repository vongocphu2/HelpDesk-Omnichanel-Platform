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
import { Namespace, Socket } from 'socket.io';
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

  constructor(private readonly authService: AuthService) {}

  async handleConnection(client: Socket): Promise<void> {
    // Xác thực JWT từ query param hoặc Authorization header
    const token =
      (client.handshake.auth?.token as string | undefined) ??
      (client.handshake.query['token'] as string | undefined) ??
      (client.handshake.headers.authorization?.replace(/^Bearer /i, '') ?? '');

    if (!token) {
      this.logger.debug(`[WS] Client ${client.id} không có token — ngắt kết nối`);
      client.disconnect();
      return;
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
  handleJoinTicket(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { ticket_id: string },
  ): void {
    if (!client.data?.user || typeof data?.ticket_id !== 'string') return;
    const room = `ticket:${data.ticket_id}`;
    void client.join(room);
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
