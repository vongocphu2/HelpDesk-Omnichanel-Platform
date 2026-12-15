import { io } from 'socket.io-client';
import api from './api.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function resolveSocketOrigin() {
  const rawBase =
    api.defaults.baseURL ||
    import.meta.env.VITE_API_URL ||
    'http://localhost:3000/api/v1';
  try {
    const base =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'http://localhost:3000';
    const parsed = new URL(rawBase, base);
    return parsed.origin;
  } catch {
    return String(rawBase).replace(/\/api(?:\/v\d+)?\/?$/i, '');
  }
}

/**
 * Task 5.6 — Kết nối WebSocket Client (Socket.IO) tới namespace /ws của Backend
 * Phụ trách: Võ Hồng Phúc
 */
export function connectInboxSocket({
  token,
  onConnect,
  onDisconnect,
  onNewMessage,
  onTicketUpdated,
  onTriageCompleted,
  onTyping,
} = {}) {
  if (typeof window === 'undefined' || !token) {
    return {
      joinTicket: () => {},
      leaveTicket: () => {},
      emitTyping: () => {},
      disconnect: () => {},
      getSocket: () => null,
    };
  }

  const origin = resolveSocketOrigin();
  const socket = io(`${origin}/ws`, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });

  let activeTicketUuid = null;
  let hasConnectedBefore = false;

  socket.on('connect', () => {
    const isReconnect = hasConnectedBefore;
    hasConnectedBefore = true;
    if (activeTicketUuid && isValidUuid(activeTicketUuid)) {
      const target = activeTicketUuid;
      socket.emit('join:ticket', { ticket_id: target });
      setTimeout(() => {
        if (socket.connected && activeTicketUuid === target) {
          socket.emit('join:ticket', { ticket_id: target });
        }
      }, 250);
    }
    onConnect?.(isReconnect);
  });

  socket.on('disconnect', (reason) => {
    onDisconnect?.(reason);
  });

  socket.on('connect_error', () => {
    onDisconnect?.('connect_error');
  });

  socket.on('message:new', (payload) => {
    if (payload && typeof payload === 'object') {
      onNewMessage?.(payload);
    }
  });

  socket.on('ticket:updated', (payload) => {
    if (payload && typeof payload === 'object') {
      onTicketUpdated?.(payload);
    }
  });

  socket.on('triage:completed', (payload) => {
    if (payload && typeof payload === 'object') {
      onTriageCompleted?.(payload);
    }
  });

  socket.on('typing', (payload) => {
    if (payload && typeof payload === 'object') {
      onTyping?.(payload);
    }
  });

  return {
    emitTyping(ticketUuid, ticketCode, isTyping) {
      if (!socket.connected) return;
      socket.emit('typing', {
        ticket_id: ticketUuid || undefined,
        ticket_code: ticketCode || undefined,
        is_typing: Boolean(isTyping),
      });
    },
    joinTicket(ticketUuid) {
      if (!isValidUuid(ticketUuid)) return;
      const normalized = ticketUuid.trim();
      if (activeTicketUuid && activeTicketUuid !== normalized && socket.connected) {
        socket.emit('leave:ticket', { ticket_id: activeTicketUuid });
      }
      activeTicketUuid = normalized;
      if (socket.connected) {
        socket.emit('join:ticket', { ticket_id: normalized });
      }
    },
    leaveTicket(ticketUuid) {
      const target = isValidUuid(ticketUuid) ? ticketUuid.trim() : activeTicketUuid;
      if (target && socket.connected) {
        socket.emit('leave:ticket', { ticket_id: target });
      }
      if (!ticketUuid || activeTicketUuid === target) {
        activeTicketUuid = null;
      }
    },
    disconnect() {
      activeTicketUuid = null;
      socket.removeAllListeners();
      socket.disconnect();
    },
    getSocket() {
      return socket;
    },
  };
}
