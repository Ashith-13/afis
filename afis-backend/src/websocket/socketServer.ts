/**
 * socketServer.ts
 * Socket.io Server with Redis Adapter for Horizontal Scaling
 * Real-time events for: wagon tracking, freight status, alerts, simulation, rake formation
 */

import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket, Namespace } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/User';
import FreightRequest from '../models/FreightRequest';
import logger from '../utils/logger';
import env from '../config/env';

// Event types for type safety
export interface WagonLocationUpdate {
  wagonId: string;
  wagonNumber: string;
  location: {
    lat: number | null;
    lon: number | null;
    station?: string;
    source?: string;
  };
  speed: number | null;
  heading: number | null;
  timestamp: Date;
}

export interface FreightStatusChange {
  freightRequestId: string;
  requestId: string; // Short ID for UI
  oldStatus: string;
  newStatus: string;
  commodity: string;
  source: string;
  destination: string;
  updatedAt: Date;
  updatedBy?: string;
  userId?: string;
}

export interface AlertEvent {
  alertId: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  createdAt: Date;
}

export interface SimulationProgress {
  simulationId: string;
  step: number;
  totalSteps: number;
  currentStation?: string;
  status: 'running' | 'completed' | 'failed' | 'paused';
  progress: number; // 0-100
  message: string;
  data?: any;
}

export interface RakeFormationComplete {
  rakeId: string;
  rakeNumber: string;
  freightRequestId: string;
  wagonCount: number;
  source: string;
  destination: string;
  estimatedDeparture: Date;
  status: 'formed' | 'departed';
  createdAt: Date;
}

// Union type for all server-to-client events
export type ServerEvents = {
  'wagon:location-update': (data: WagonLocationUpdate) => void;
  'freight:status-change': (data: FreightStatusChange) => void;
  'alert:new': (data: AlertEvent) => void;
  'simulation:progress': (data: SimulationProgress) => void;
  'rake:formation-complete': (data: RakeFormationComplete) => void;
  'connection:status': (data: { connected: boolean; message?: string }) => void;
  'pong': (data: { timestamp: string }) => void;
};

// Client-to-server events
export type ClientEvents = {
  'subscribe:wagon': (wagonId: string) => void;
  'unsubscribe:wagon': (wagonId: string) => void;
  'subscribe:freight': (freightId: string) => void;
  'unsubscribe:freight': (freightId: string) => void;
  'subscribe:alerts': (role: 'operator' | 'industry') => void;
  'subscribe:simulation': (simulationId: string) => void;
  'ping': () => void;
};

// Inter-server events (for Redis adapter)
export type InterServerEvents = {
  // No inter-server events for now
};

// Socket data (attached to each socket)
export interface SocketData {
  userId: string;
  role: 'industry' | 'operator' | 'admin';
  email: string;
  subscriptions: {
    wagons: Set<string>;
    freights: Set<string>;
    alerts: boolean;
    simulations: Set<string>;
  };
}

let io: SocketIOServer<
  ClientEvents,
  ServerEvents,
  InterServerEvents,
  SocketData
> | null = null;

let redisPubClient: Redis | null = null;
let redisSubClient: Redis | null = null;

/**
 * Initialize Socket.io server with Redis adapter
 */
export function initSocketServer(httpServer: HttpServer): SocketIOServer<
  ClientEvents,
  ServerEvents,
  InterServerEvents,
  SocketData
> {
  io = new SocketIOServer<
    ClientEvents,
    ServerEvents,
    InterServerEvents,
    SocketData
  >(httpServer, {
    cors: {
      origin: (origin: string | undefined, callback: (err: Error | null, allowed?: boolean) => void) => {
        if (!origin) return callback(null, true);
        const allowed = [
          'http://localhost:8080',
          'http://localhost:5173',
          'http://localhost:3000',
          'http://localhost:4173',
          env.FRONTEND_URL,
        ].filter(Boolean) as string[];

        if (allowed.includes(origin)) {
          callback(null, true);
        } else {
          logger.warn(`Socket.io CORS blocked: ${origin}`);
          callback(new Error('CORS not allowed'));
        }
      },
      credentials: true,
      methods: ['GET', 'POST'],
    },
    pingTimeout: 60000,
    pingInterval: 25000,
    transports: ['websocket', 'polling'],
  });

  // Initialize Redis adapter for horizontal scaling (if configured)
  initializeRedisAdapter();

  // Authentication middleware
  io.use(authMiddleware);

  // Connection handler
  io.on('connection', (socket: Socket<ClientEvents, ServerEvents, InterServerEvents, SocketData>) => {
    handleConnection(socket);
  });

  logger.info('Socket.io server initialized');
  return io;
}

/**
 * Initialize Redis adapter for multi-instance scaling
 *
 * NOTE ON REDIS & SINGLE-INSTANCE LIMIT:
 * Redis is optional. If REDIS_URL is not set or Redis is unreachable,
 * Socket.io operates using its default in-memory adapter.
 * Single-instance limit: broadcast events are delivered to clients connected to this
 * Node process only. Cross-server pub/sub requires a running Redis instance.
 */
async function initializeRedisAdapter(): Promise<void> {
  if (!io) return;

  if (!env.REDIS_URL) {
    logger.info('REDIS_URL not configured — Socket.io running in single-instance in-memory mode');
    return;
  }

  try {
    const redisUrl = env.REDIS_URL;

    redisPubClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      lazyConnect: true,
    });

    redisSubClient = redisPubClient.duplicate();

    await Promise.all([
      redisPubClient.connect(),
      redisSubClient.connect(),
    ]);

    io.adapter(createAdapter(redisPubClient, redisSubClient));
    logger.info('Socket.io Redis adapter initialized');
  } catch (err) {
    logger.warn('Redis adapter not available, running in single-instance in-memory mode:', err);
    redisPubClient = null;
    redisSubClient = null;
  }
}

/**
 * JWT authentication middleware for Socket.io
 */
export async function authMiddleware(
  socket: Socket<ClientEvents, ServerEvents, InterServerEvents, SocketData>,
  next: (err?: Error) => void
): Promise<void> {
  try {
    const rawAuthToken = socket.handshake.auth?.token;
    const rawHeader = socket.handshake.headers?.authorization;
    const rawQuery = socket.handshake.query?.token;

    let token: string | undefined;
    if (typeof rawAuthToken === 'string' && rawAuthToken.trim()) {
      token = rawAuthToken.trim();
    } else if (typeof rawHeader === 'string' && rawHeader.trim()) {
      token = rawHeader.replace(/^Bearer\s+/i, '').trim();
    } else if (typeof rawQuery === 'string' && rawQuery.trim()) {
      token = rawQuery.trim();
    }

    if (!token) {
      return next(new Error('Authentication token required'));
    }

    const jwtSecret = env.JWT_SECRET;
    const decoded = jwt.verify(token, jwtSecret) as {
      id?: string;
      userId?: string;
      role?: string;
      email?: string;
    };

    // Extract user ID safely from canonical AFIS token payload (id) or fallback (userId)
    const rawUserId = decoded.id || decoded.userId;

    if (
      !rawUserId ||
      typeof rawUserId !== 'string' ||
      rawUserId.trim() === '' ||
      rawUserId === 'undefined' ||
      rawUserId === 'null'
    ) {
      return next(new Error('Invalid token: missing or malformed user ID'));
    }

    // Validate supported application roles
    const supportedRoles: Array<'industry' | 'operator' | 'admin'> = ['industry', 'operator', 'admin'];
    if (!decoded.role || !supportedRoles.includes(decoded.role as any)) {
      return next(new Error('Invalid token: unsupported user role'));
    }

    // Attach validated identity to socket
    socket.data = {
      userId: rawUserId.trim(),
      role: decoded.role as 'industry' | 'operator' | 'admin',
      email: typeof decoded.email === 'string' ? decoded.email : '',
      subscriptions: {
        wagons: new Set(),
        freights: new Set(),
        alerts: false,
        simulations: new Set(),
      },
    };

    logger.debug(`Socket authenticated: ${socket.data.email} (${socket.data.role}) [${socket.data.userId}]`);
    next();
  } catch (err: any) {
    logger.warn(`Socket authentication failed: ${err?.message || err}`);
    next(new Error('Invalid authentication token'));
  }
}

/**
 * Handle new socket connection
 */
export function handleConnection(
  socket: Socket<ClientEvents, ServerEvents, InterServerEvents, SocketData>
): void {
  const { userId, role, email } = socket.data;

  if (!userId || userId === 'undefined') {
    logger.error(`Attempted connection with invalid userId: ${userId}`);
    socket.disconnect(true);
    return;
  }

  logger.info(`Socket connected: ${email} (${role}) [${socket.id}] [user:${userId}]`);

  // Join verified role and user rooms
  socket.join(`role:${role}`);
  socket.join(`user:${userId}`);

  // Customers also join their company room; membership is read from the database, never the client.
  const companyReady: Promise<string | undefined> =
    role === 'industry' && mongoose.Types.ObjectId.isValid(userId)
      ? Promise.resolve(
          (User as any).findById(userId).select('companyId membershipStatus')
        )
          .then((u: any) => {
            if (!u?.companyId || u.membershipStatus === 'removed') return undefined;
            const companyId = String(u.companyId);
            socket.join(`company:${companyId}`);
            return companyId;
          })
          .catch((err: any) => {
            logger.warn(`Could not resolve company for socket user ${userId}: ${err?.message || err}`);
            return undefined;
          })
      : Promise.resolve(undefined);

  // Send connection confirmation
  socket.emit('connection:status', {
    connected: true,
    message: `Connected as ${role}`,
  });

  // Subscription handlers with strict server-side authorization
  socket.on('subscribe:wagon', async (wagonId: string) => {
    if (!wagonId || typeof wagonId !== 'string') {
      return;
    }

    // Operators and admins manage the entire rolling stock fleet
    if (role === 'operator' || role === 'admin') {
      socket.join(`wagon:${wagonId}`);
      socket.data.subscriptions.wagons.add(wagonId);
      logger.debug(`${email} (operator/admin) subscribed to wagon ${wagonId}`);
      return;
    }

    // Industry users: can only subscribe if wagon is assigned to their active freight request
    try {
      if (mongoose.Types.ObjectId.isValid(wagonId) && mongoose.Types.ObjectId.isValid(userId)) {
        const isAssigned = await FreightRequest.exists({
          userId: new mongoose.Types.ObjectId(userId),
          assignedWagons: new mongoose.Types.ObjectId(wagonId),
          status: { $in: ['approved', 'in-transit'] },
        });

        if (!isAssigned) {
          logger.warn(`Unauthorized wagon subscription: ${email} (${userId}) denied for wagon ${wagonId}`);
          return;
        }

        socket.join(`wagon:${wagonId}`);
        socket.data.subscriptions.wagons.add(wagonId);
        logger.debug(`${email} subscribed to assigned wagon ${wagonId}`);
      }
    } catch (err) {
      logger.error(`Error verifying wagon subscription for ${wagonId}:`, err);
    }
  });

  socket.on('unsubscribe:wagon', (wagonId: string) => {
    socket.leave(`wagon:${wagonId}`);
    socket.data.subscriptions.wagons.delete(wagonId);
    logger.debug(`${email} unsubscribed from wagon ${wagonId}`);
  });

  socket.on('subscribe:freight', async (freightId: string) => {
    if (!freightId || typeof freightId !== 'string') {
      return;
    }

    // Operators and admins have full oversight of all freight requests
    if (role === 'operator' || role === 'admin') {
      socket.join(`freight:${freightId}`);
      socket.data.subscriptions.freights.add(freightId);
      logger.debug(`${email} (operator/admin) subscribed to freight ${freightId}`);
      return;
    }

    // Industry users may only subscribe to their own freight requests
    try {
      if (mongoose.Types.ObjectId.isValid(freightId)) {
        const freight = await FreightRequest.findById(freightId).select('userId companyId');
        if (!freight) {
          logger.warn(`Subscription denied: non-existent freight ${freightId} requested by ${email}`);
          return;
        }

        const ownerId = freight.userId?.toString();
        const companyId = await companyReady;
        const sameCompany = Boolean(freight.companyId && companyId && String(freight.companyId) === companyId);
        if (ownerId !== userId && !sameCompany) {
          logger.warn(`Unauthorized freight subscription: ${email} (${userId}) denied for freight ${freightId} owned by ${ownerId}`);
          return;
        }

        socket.join(`freight:${freightId}`);
        socket.data.subscriptions.freights.add(freightId);
        logger.debug(`${email} subscribed to own freight ${freightId}`);
      }
    } catch (err) {
      logger.error(`Error verifying freight subscription for ${freightId}:`, err);
    }
  });

  socket.on('unsubscribe:freight', (freightId: string) => {
    socket.leave(`freight:${freightId}`);
    socket.data.subscriptions.freights.delete(freightId);
    logger.debug(`${email} unsubscribed from freight ${freightId}`);
  });

  socket.on('subscribe:alerts', () => {
    // Role is strictly derived from the verified token, never client-supplied arguments
    if (role === 'operator' || role === 'admin') {
      socket.join('alerts:all');
    } else {
      socket.join(`alerts:user:${userId}`);
    }
    socket.data.subscriptions.alerts = true;
    logger.debug(`${email} subscribed to alerts (${role})`);
  });

  socket.on('subscribe:simulation', (simulationId: string) => {
    if (role === 'operator' || role === 'admin') {
      socket.join(`simulation:${simulationId}`);
      socket.data.subscriptions.simulations.add(simulationId);
      logger.debug(`${email} subscribed to simulation ${simulationId}`);
    }
  });

  // Heartbeat
  socket.on('ping', () => {
    socket.emit('pong', { timestamp: new Date().toISOString() });
  });

  // Disconnect handler
  socket.on('disconnect', (reason) => {
    logger.info(`Socket disconnected: ${email} (${role}) [${socket.id}] - ${reason}`);
  });

  // Error handler
  socket.on('error', (error) => {
    logger.error(`Socket error for ${email}:`, error);
  });
}

/**
 * Get Socket.io server instance
 */
export function getIO(): SocketIOServer<
  ClientEvents,
  ServerEvents,
  InterServerEvents,
  SocketData
> | null {
  return io;
}

/**
 * Emit wagon location update to subscribers
 */
export function emitWagonLocationUpdate(data: WagonLocationUpdate): void {
  if (!io) return;

  io.to(`wagon:${data.wagonId}`).emit('wagon:location-update', data);
  // Also emit to operator and admin rooms for fleet overview
  io.to('role:operator').emit('wagon:location-update', data);
  io.to('role:admin').emit('wagon:location-update', data);
}

/**
 * Emit freight status change strictly to authorized recipients:
 * - The dedicated freight room (authorized subscribers only)
 * - The verified owner user room
 * - Operator and Admin roles
 * NEVER broadcast private freight details to role:industry
 */
export async function emitFreightStatusChange(data: FreightStatusChange): Promise<void> {
  if (!io) return;

  // 1. Emit to specific freight room (accessible only to authorized owner and operators)
  io.to(`freight:${data.freightRequestId}`).emit('freight:status-change', data);

  // 2. Resolve owner userId if not already provided in event data
  let targetUserId = data.userId;
  if (!targetUserId && mongoose.Types.ObjectId.isValid(data.freightRequestId)) {
    try {
      const freight = await FreightRequest.findById(data.freightRequestId).select('userId');
      if (freight?.userId) {
        targetUserId = freight.userId.toString();
      }
    } catch (lookupErr) {
      logger.warn(`Could not resolve owner for freight ${data.freightRequestId}:`, lookupErr);
    }
  }

  // 3. Emit strictly to the verified owner's personal room
  if (targetUserId && targetUserId !== 'undefined') {
    io.to(`user:${targetUserId}`).emit('freight:status-change', data);
  }

  // 3b. Emit to the owning company's room (all members of that company only)
  if (mongoose.Types.ObjectId.isValid(data.freightRequestId)) {
    try {
      const owner = await FreightRequest.findById(data.freightRequestId).select('companyId');
      if (owner?.companyId) io.to(`company:${String(owner.companyId)}`).emit('freight:status-change', data);
    } catch (lookupErr) {
      logger.warn(`Could not resolve company for freight ${data.freightRequestId}:`, lookupErr);
    }
  }

  // 4. Emit to authorized operator and admin fleet rooms
  io.to('role:operator').emit('freight:status-change', data);
  io.to('role:admin').emit('freight:status-change', data);

  // NOTE: Private freight movements are NEVER broadcast to 'role:industry'
}

/**
 * Emit new alert to relevant subscribers
 */
export function emitAlert(data: AlertEvent): void {
  if (!io) return;

  // Critical alerts go to all operators
  if (data.severity === 'critical') {
    io.to('role:operator').emit('alert:new', data);
  }

  // All alerts go to alerts:all room (operators)
  io.to('alerts:all').emit('alert:new', data);

  // Industry users get alerts relevant to their freight
  if (data.relatedEntityType === 'freight' && data.relatedEntityId) {
    io.to(`freight:${data.relatedEntityId}`).emit('alert:new', data);
  }
}

/**
 * Emit simulation progress
 */
export function emitSimulationProgress(data: SimulationProgress): void {
  if (!io) return;

  io.to(`simulation:${data.simulationId}`).emit('simulation:progress', data);
}

/**
 * Emit rake formation complete
 */
export function emitRakeFormationComplete(data: RakeFormationComplete): void {
  if (!io) return;

  io.to(`freight:${data.freightRequestId}`).emit('rake:formation-complete', data);
  io.to('role:operator').emit('rake:formation-complete', data);
}

/**
 * Get connected clients count
 */
export function getConnectedClients(): { total: number; byRole: Record<string, number> } {
  if (!io) return { total: 0, byRole: {} };

  const sockets = io.sockets.sockets;
  const byRole: Record<string, number> = {};

  for (const [, socket] of sockets) {
    const role = socket.data?.role || 'unknown';
    byRole[role] = (byRole[role] || 0) + 1;
  }

  return { total: sockets.size, byRole };
}

/**
 * Get socket server stats for health checks
 */
export function getSocketStats(): { connectedClients: number; rooms: number } {
  if (!io) return { connectedClients: 0, rooms: 0 };

  const sockets = io.sockets.sockets;
  const rooms = io.sockets.adapter.rooms.size;

  return { connectedClients: sockets.size, rooms };
}

/**
 * Graceful shutdown
 */
export async function shutdownSocketServer(): Promise<void> {
  if (io) {
    if (typeof io.close === 'function') {
      io.close();
    }
    io = null;
    logger.info('Socket.io server closed');
  }

  if (redisPubClient) {
    await redisPubClient.quit();
  }
  if (redisSubClient) {
    await redisSubClient.quit();
  }
}

export default {
  initSocketServer,
  getIO,
  authMiddleware,
  handleConnection,
  emitWagonLocationUpdate,
  emitFreightStatusChange,
  emitAlert,
  emitSimulationProgress,
  emitRakeFormationComplete,
  getConnectedClients,
  shutdownSocketServer,
};