import { createServer, Server as HttpServer } from 'http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import {
  initSocketServer,
  getIO,
  shutdownSocketServer,
  authMiddleware,
  handleConnection,
  emitFreightStatusChange,
  emitWagonLocationUpdate,
} from '../websocket/socketServer';
import FreightRequest from '../models/FreightRequest';
import Wagon from '../models/Wagon';
import env from '../config/env';

describe('F13 Critical Security: Socket.IO Authentication & Multi-Tenant Isolation', () => {
  let httpServer: HttpServer;
  const userAId = new mongoose.Types.ObjectId().toString();
  const userBId = new mongoose.Types.ObjectId().toString();
  const operatorId = new mongoose.Types.ObjectId().toString();

  let freightAId: string;
  let freightBId: string;
  let wagonAssignedToAId: string;
  let wagonUnassignedId: string;

  beforeAll(async () => {
    httpServer = createServer();
    initSocketServer(httpServer);
  });

  afterAll(async () => {
    await shutdownSocketServer();
    if (httpServer.listening) {
      httpServer.close();
    }
  });

  beforeEach(async () => {
    await FreightRequest.deleteMany({});
    await Wagon.deleteMany({});

    // Create wagons
    const wagon1 = await Wagon.create({
      wagonNumber: 'WAG-001',
      wagonType: 'BOXN',
      capacity: 60,
      currentLocation: 'NDLS',
      status: 'assigned',
    });
    wagonAssignedToAId = wagon1._id.toString();

    const wagon2 = await Wagon.create({
      wagonNumber: 'WAG-002',
      wagonType: 'BCN',
      capacity: 55,
      currentLocation: 'BCT',
      status: 'available',
    });
    wagonUnassignedId = wagon2._id.toString();

    // Create freight requests
    const freightA = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(userAId),
      commodityType: 'Coal',
      sourceStation: 'NDLS',
      destinationStation: 'CNB',
      quantity: 1500,
      unit: 'tonnes',
      preferredDate: new Date(),
      status: 'approved',
      assignedWagons: [wagon1._id],
      trackingEvents: [{ event: 'Approved', timestamp: new Date(), location: 'NDLS' }],
    });
    freightAId = freightA._id.toString();

    const freightB = await FreightRequest.create({
      userId: new mongoose.Types.ObjectId(userBId),
      commodityType: 'Steel',
      sourceStation: 'BCT',
      destinationStation: 'PUNE',
      quantity: 800,
      unit: 'tonnes',
      preferredDate: new Date(),
      status: 'approved',
      assignedWagons: [],
      trackingEvents: [{ event: 'Approved', timestamp: new Date(), location: 'BCT' }],
    });
    freightBId = freightB._id.toString();
  });

  // Helper to create mock Socket.IO socket
  function createMockSocket(token?: string) {
    const rooms = new Set<string>();
    const emittedEvents: Array<{ event: string; data: any }> = [];
    const eventHandlers: Record<string, (...args: any[]) => void> = {};

    const socket: any = {
      id: `sock_${Math.random().toString(36).substring(2, 9)}`,
      handshake: {
        auth: { token },
        headers: {},
        query: {},
      },
      data: {},
      join: jest.fn((room: string) => {
        rooms.add(room);
      }),
      leave: jest.fn((room: string) => {
        rooms.delete(room);
      }),
      emit: jest.fn((event: string, data: any) => {
        emittedEvents.push({ event, data });
      }),
      on: jest.fn((event: string, handler: (...args: any[]) => void) => {
        eventHandlers[event] = handler;
      }),
      disconnect: jest.fn(),
      rooms,
      emittedEvents,
      eventHandlers,
    };

    return socket;
  }

  describe('Critical Fix A: Socket.IO JWT Claim Extraction & Room Safety', () => {
    it('authenticates valid token with canonical "id" claim and attaches verified user data', async () => {
      const token = jwt.sign(
        { id: userAId, email: 'userA@logistics.com', role: 'industry' },
        env.JWT_SECRET,
        { expiresIn: '15m' }
      );
      const socket = createMockSocket(token);
      let nextCalled = false;
      let nextError: any = null;

      await authMiddleware(socket, (err) => {
        nextCalled = true;
        nextError = err;
      });

      expect(nextCalled).toBe(true);
      expect(nextError).toBeUndefined();
      expect(socket.data.userId).toBe(userAId);
      expect(socket.data.role).toBe('industry');
      expect(socket.data.email).toBe('userA@logistics.com');
    });

    it('joins verified user room and verified role room on connection', () => {
      const socket = createMockSocket();
      socket.data = {
        userId: userAId,
        role: 'industry',
        email: 'userA@logistics.com',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      handleConnection(socket);

      expect(socket.join).toHaveBeenCalledWith(`user:${userAId}`);
      expect(socket.join).toHaveBeenCalledWith('role:industry');
      expect(socket.rooms.has(`user:${userAId}`)).toBe(true);
      expect(socket.rooms.has('role:industry')).toBe(true);

      // Verify it NEVER joins undefined rooms
      expect(socket.rooms.has('user:undefined')).toBe(false);
      expect(socket.rooms.has('role:undefined')).toBe(false);
    });

    it('joins distinct rooms for two distinct users', () => {
      const socketA = createMockSocket();
      socketA.data = {
        userId: userAId,
        role: 'industry',
        email: 'userA@logistics.com',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      const socketB = createMockSocket();
      socketB.data = {
        userId: userBId,
        role: 'industry',
        email: 'userB@steelcorp.com',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      handleConnection(socketA);
      handleConnection(socketB);

      expect(socketA.rooms.has(`user:${userAId}`)).toBe(true);
      expect(socketA.rooms.has(`user:${userBId}`)).toBe(false);

      expect(socketB.rooms.has(`user:${userBId}`)).toBe(true);
      expect(socketB.rooms.has(`user:${userAId}`)).toBe(false);
    });

    it('rejects token missing user ID claim (neither id nor userId)', async () => {
      const token = jwt.sign(
        { email: 'missing-id@test.com', role: 'industry' },
        env.JWT_SECRET,
        { expiresIn: '15m' }
      );
      const socket = createMockSocket(token);
      let error: any = null;

      await authMiddleware(socket, (err) => {
        error = err;
      });

      expect(error).toBeDefined();
      expect(error.message).toMatch(/missing or malformed user ID/i);
    });

    it('rejects token with empty or "undefined" string as user ID', async () => {
      const token = jwt.sign(
        { id: 'undefined', email: 'undefined@test.com', role: 'industry' },
        env.JWT_SECRET,
        { expiresIn: '15m' }
      );
      const socket = createMockSocket(token);
      let error: any = null;

      await authMiddleware(socket, (err) => {
        error = err;
      });

      expect(error).toBeDefined();
      expect(error.message).toMatch(/missing or malformed user ID/i);
    });

    it('rejects token with unsupported role', async () => {
      const token = jwt.sign(
        { id: userAId, email: 'fake@test.com', role: 'superadmin' },
        env.JWT_SECRET,
        { expiresIn: '15m' }
      );
      const socket = createMockSocket(token);
      let error: any = null;

      await authMiddleware(socket, (err) => {
        error = err;
      });

      expect(error).toBeDefined();
      expect(error.message).toMatch(/unsupported user role/i);
    });

    it('rejects expired token', async () => {
      const token = jwt.sign(
        { id: userAId, email: 'expired@test.com', role: 'industry' },
        env.JWT_SECRET,
        { expiresIn: '-1s' }
      );
      const socket = createMockSocket(token);
      let error: any = null;

      await authMiddleware(socket, (err) => {
        error = err;
      });

      expect(error).toBeDefined();
      expect(error.message).toMatch(/Invalid authentication token/i);
    });

    it('rejects token signed with incorrect secret', async () => {
      const token = jwt.sign(
        { id: userAId, email: 'forged@test.com', role: 'industry' },
        'WRONG_SECRET_SIGNATURE_FORGERY_KEY_TEST_32_CHARS',
        { expiresIn: '15m' }
      );
      const socket = createMockSocket(token);
      let error: any = null;

      await authMiddleware(socket, (err) => {
        error = err;
      });

      expect(error).toBeDefined();
      expect(error.message).toMatch(/Invalid authentication token/i);
    });

    it('disconnects immediately if socket data lacks userId during handleConnection', () => {
      const socket = createMockSocket();
      socket.data = { userId: '', role: 'industry' } as any;

      handleConnection(socket);

      expect(socket.disconnect).toHaveBeenCalledWith(true);
      expect(socket.rooms.size).toBe(0);
    });
  });

  describe('Critical Fix B: WebSocket Tenant Isolation & Authorization', () => {
    it('prevents Industry User A from subscribing to Industry User B freight request', async () => {
      const socketA = createMockSocket();
      socketA.data = {
        userId: userAId,
        role: 'industry',
        email: 'userA@logistics.com',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      handleConnection(socketA);

      // User A attempts to subscribe to User B's freight
      await socketA.eventHandlers['subscribe:freight'](freightBId);

      // Verify User A was DENIED and did not join the room
      expect(socketA.rooms.has(`freight:${freightBId}`)).toBe(false);
      expect(socketA.data.subscriptions.freights.has(freightBId)).toBe(false);
    });

    it('rejects subscription to non-existent freight request', async () => {
      const socketA = createMockSocket();
      socketA.data = {
        userId: userAId,
        role: 'industry',
        email: 'userA@logistics.com',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      handleConnection(socketA);

      const fakeFreightId = new mongoose.Types.ObjectId().toString();
      await socketA.eventHandlers['subscribe:freight'](fakeFreightId);

      expect(socketA.rooms.has(`freight:${fakeFreightId}`)).toBe(false);
    });

    it('allows verified owner to subscribe to their own freight request', async () => {
      const socketA = createMockSocket();
      socketA.data = {
        userId: userAId,
        role: 'industry',
        email: 'userA@logistics.com',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      handleConnection(socketA);

      // User A subscribes to User A's freight
      await socketA.eventHandlers['subscribe:freight'](freightAId);

      expect(socketA.rooms.has(`freight:${freightAId}`)).toBe(true);
      expect(socketA.data.subscriptions.freights.has(freightAId)).toBe(true);
    });

    it('allows operator to subscribe to any freight request for operations management', async () => {
      const operatorSocket = createMockSocket();
      operatorSocket.data = {
        userId: operatorId,
        role: 'operator',
        email: 'op@railways.gov.in',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      handleConnection(operatorSocket);

      await operatorSocket.eventHandlers['subscribe:freight'](freightAId);
      await operatorSocket.eventHandlers['subscribe:freight'](freightBId);

      expect(operatorSocket.rooms.has(`freight:${freightAId}`)).toBe(true);
      expect(operatorSocket.rooms.has(`freight:${freightBId}`)).toBe(true);
    });

    it('rejects industry user subscription to unassigned wagon', async () => {
      const socketA = createMockSocket();
      socketA.data = {
        userId: userAId,
        role: 'industry',
        email: 'userA@logistics.com',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      handleConnection(socketA);

      // wagonUnassignedId is not assigned to any active freight owned by userA
      await socketA.eventHandlers['subscribe:wagon'](wagonUnassignedId);

      expect(socketA.rooms.has(`wagon:${wagonUnassignedId}`)).toBe(false);
    });

    it('allows industry user subscription to wagon assigned to their active freight', async () => {
      const socketA = createMockSocket();
      socketA.data = {
        userId: userAId,
        role: 'industry',
        email: 'userA@logistics.com',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      handleConnection(socketA);

      // wagonAssignedToAId is assigned to freightA (owned by userA, status approved)
      await socketA.eventHandlers['subscribe:wagon'](wagonAssignedToAId);

      expect(socketA.rooms.has(`wagon:${wagonAssignedToAId}`)).toBe(true);
      expect(socketA.data.subscriptions.wagons.has(wagonAssignedToAId)).toBe(true);
    });

    it('allows operator to subscribe to any wagon', async () => {
      const operatorSocket = createMockSocket();
      operatorSocket.data = {
        userId: operatorId,
        role: 'operator',
        email: 'op@railways.gov.in',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      handleConnection(operatorSocket);

      await operatorSocket.eventHandlers['subscribe:wagon'](wagonUnassignedId);
      expect(operatorSocket.rooms.has(`wagon:${wagonUnassignedId}`)).toBe(true);
    });

    it('enforces alert subscriptions based on verified role rather than client argument', () => {
      const socketA = createMockSocket();
      socketA.data = {
        userId: userAId,
        role: 'industry',
        email: 'userA@logistics.com',
        subscriptions: { wagons: new Set(), freights: new Set(), alerts: false, simulations: new Set() },
      };

      handleConnection(socketA);

      // Client passes targetRole = 'operator', but server ignores it because token role is 'industry'
      socketA.eventHandlers['subscribe:alerts']('operator');

      expect(socketA.rooms.has(`alerts:user:${userAId}`)).toBe(true);
      expect(socketA.rooms.has('alerts:all')).toBe(false);
      expect(socketA.rooms.has('alerts:user:undefined')).toBe(false);
    });

    it('emitFreightStatusChange delivers strictly to owner and operators, NEVER to role:industry broadcast', async () => {
      const io = getIO();
      expect(io).toBeDefined();

      const targetedRooms: string[] = [];
      const emitSpy = jest.fn();

      // Spy on io.to() to inspect exactly which rooms receive the event
      const spyTo = jest.spyOn(io!, 'to').mockImplementation(((room: any) => {
        targetedRooms.push(room);
        return { emit: emitSpy } as any;
      }) as any);

      try {
        await emitFreightStatusChange({
          freightRequestId: freightAId,
          requestId: 'REQ-A1',
          oldStatus: 'pending',
          newStatus: 'approved',
          commodity: 'Coal',
          source: 'NDLS',
          destination: 'CNB',
          updatedAt: new Date(),
          userId: userAId,
        });

        // Targeted rooms MUST be:
        // 1. freight:<freightAId>
        // 2. user:<userAId>
        // 3. role:operator
        // 4. role:admin
        expect(targetedRooms).toContain(`freight:${freightAId}`);
        expect(targetedRooms).toContain(`user:${userAId}`);
        expect(targetedRooms).toContain('role:operator');
        expect(targetedRooms).toContain('role:admin');

        // CRITICAL CHECK: Must NEVER target role:industry or user:userB
        expect(targetedRooms).not.toContain('role:industry');
        expect(targetedRooms).not.toContain(`user:${userBId}`);
        expect(targetedRooms).not.toContain('user:undefined');
      } finally {
        spyTo.mockRestore();
      }
    });

    it('emitFreightStatusChange resolves owner userId from database if omitted by caller', async () => {
      const io = getIO();
      const targetedRooms: string[] = [];
      const emitSpy = jest.fn();

      const spyTo = jest.spyOn(io!, 'to').mockImplementation(((room: any) => {
        targetedRooms.push(room);
        return { emit: emitSpy } as any;
      }) as any);

      try {
        // userId omitted
        await emitFreightStatusChange({
          freightRequestId: freightAId,
          requestId: 'REQ-A1',
          oldStatus: 'pending',
          newStatus: 'approved',
          commodity: 'Coal',
          source: 'NDLS',
          destination: 'CNB',
          updatedAt: new Date(),
        });

        expect(targetedRooms).toContain(`user:${userAId}`);
        expect(targetedRooms).not.toContain('role:industry');
        expect(targetedRooms).not.toContain('user:undefined');
      } finally {
        spyTo.mockRestore();
      }
    });
  });
});
