import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { resolveUser } from '../middleware/auth.middleware.js';
import { setupBusTracking } from './busTracking.js';

export interface SocketUser {
  id: string;
  email: string;
  role: string;
  schoolId: string;
  permissions?: string[];
}

export interface AuthSocket extends Socket {
  user?: SocketUser;
}

let io: Server | null = null;

export function getIO(): Server {
  if (!io) throw new Error('Socket.io not initialized');
  return io;
}

export function initSocketServer(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: process.env.CORS_ORIGIN
        ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
        : '*',
      credentials: true,
    },
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  io.use(async (socket: AuthSocket, next) => {
    const token =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization?.replace('Bearer ', '');

    if (!token) {
      return next(new Error('Authentication required'));
    }

    try {
      // Checked against the database, as for HTTP: a signed token alone would keep
      // working after the account is deactivated or the password changed.
      socket.user = await resolveUser(token);
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  setupBusTracking(io);

  console.log('Socket.io server initialized');
  return io;
}
