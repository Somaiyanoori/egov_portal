import { Server as SocketServer, Socket } from 'socket.io';
import { Server as HttpServer } from 'http';
import { env } from './env.js';
import { logger } from './logger.js';
import { JwtService } from '../utils/jwt.js';
import { COOKIE_NAMES } from '../utils/constants.js';

interface AuthenticatedSocket extends Socket {
  userId?: string;
  userRole?: string;
}

function parseCookies(cookieHeader: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  cookieHeader.split(';').forEach((cookie) => {
    const parts = cookie.split('=');
    if (parts.length >= 2) {
      cookies[parts[0].trim()] = decodeURIComponent(parts.slice(1).join('=').trim());
    }
  });
  return cookies;
}

class SocketService {
  private io: SocketServer | null = null;

  initialize(httpServer: HttpServer): void {
    this.io = new SocketServer(httpServer, {
      cors: {
        origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
        credentials: true,
        methods: ['GET', 'POST'],
      },
      transports: ['websocket', 'polling'],
    });

    // JWT Authentication Middleware for WebSockets
    this.io.use((socket: AuthenticatedSocket, next) => {
      try {
        let token: string | undefined;

        if (socket.handshake.headers.cookie) {
          const cookies = parseCookies(socket.handshake.headers.cookie);
          token = cookies[COOKIE_NAMES.ACCESS_TOKEN];
        }

        if (!token && socket.handshake.auth?.token) {
          token = socket.handshake.auth.token;
        }

        if (!token && socket.handshake.headers.authorization?.startsWith('Bearer ')) {
          token = socket.handshake.headers.authorization.substring(7);
        }

        if (!token) return next(new Error('Authentication required'));

        const payload = JwtService.verifyAccessToken(token);
        socket.userId = payload.userId;
        socket.userRole = payload.role;
        next();
      } catch {
        next(new Error('Invalid or expired token'));
      }
    });

    this.io.on('connection', (socket: AuthenticatedSocket) => {
      const userId = socket.userId!;
      const role = socket.userRole!;

      // Join native Socket.io rooms
      socket.join(`user:${userId}`);
      if (role) socket.join(`role:${role}`);

      logger.info(`🔌 Socket connected: user ${userId} (${socket.id})`);

      socket.on('disconnect', (reason) => {
        logger.info(`🔌 Socket disconnected: user ${userId} (${reason})`);
      });

      socket.on('ping', () => socket.emit('pong', { timestamp: Date.now() }));
    });

    logger.info('✅ Socket.io initialized with Room Architecture');
  }

  emitToUser(userId: string, event: string, data: unknown): void {
    this.io?.to(`user:${userId}`).emit(event, data);
  }

  emitToRole(role: string, event: string, data: unknown): void {
    this.io?.to(`role:${role}`).emit(event, data);
  }

  broadcast(event: string, data: unknown): void {
    this.io?.emit(event, data);
  }

  getIO(): SocketServer | null {
    return this.io;
  }
}

export const socketService = new SocketService();
