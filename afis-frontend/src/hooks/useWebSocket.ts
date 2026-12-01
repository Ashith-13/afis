/**
 * useWebSocket.ts
 * React hook for Socket.io connection with auto-reconnect and token refresh
 * Provides event subscription management for real-time updates
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';

interface UseWebSocketOptions {
  token?: string;
  autoConnect?: boolean;
  reconnectAttempts?: number;
  reconnectInterval?: number;
  onConnect?: () => void;
  onDisconnect?: (reason: string) => void;
  onError?: (error: Error) => void;
}

interface WebSocketState {
  connected: boolean;
  connecting: boolean;
  error: Error | null;
  lastMessage: any;
}

interface Subscription {
  type: 'wagon' | 'freight' | 'alerts' | 'simulation';
  id: string;
}

export function useWebSocket(options: UseWebSocketOptions = {}) {
  const {
    token,
    autoConnect = true,
    reconnectAttempts = 10,
    reconnectInterval = 3000,
    onConnect,
    onDisconnect,
    onError,
  } = options;

  const socketRef = useRef<Socket | null>(null);
  const [state, setState] = useState<WebSocketState>({
    connected: false,
    connecting: false,
    error: null,
    lastMessage: null,
  });
  const subscriptionsRef = useRef<Set<string>>(new Set());
  const reconnectCountRef = useRef(0);
  const tokenRef = useRef(token);

  // Update token ref when token changes
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  const connect = useCallback(() => {
    if (socketRef.current?.connected) return;

    setState(prev => ({ ...prev, connecting: true, error: null }));

    const socketUrl = import.meta.env.VITE_API_URL?.replace('/api', '') || 'http://localhost:5000';

    const socket = io(socketUrl, {
      auth: { token: tokenRef.current },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: reconnectAttempts,
      reconnectionDelay: reconnectInterval,
      reconnectionDelayMax: 10000,
      timeout: 20000,
      autoConnect: true,
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      console.log('[WebSocket] Connected:', socket.id);
      setState(prev => ({ ...prev, connected: true, connecting: false, error: null }));
      reconnectCountRef.current = 0;

      // Re-subscribe to previous subscriptions
      subscriptionsRef.current.forEach(sub => {
        const [type, id] = sub.split(':');
        switch (type) {
          case 'wagon':
            socket.emit('subscribe:wagon', id);
            break;
          case 'freight':
            socket.emit('subscribe:freight', id);
            break;
          case 'alerts':
            socket.emit('subscribe:alerts', id as 'operator' | 'industry');
            break;
          case 'simulation':
            socket.emit('subscribe:simulation', id);
            break;
        }
      });

      onConnect?.();
    });

    socket.on('disconnect', (reason) => {
      console.log('[WebSocket] Disconnected:', reason);
      setState(prev => ({ ...prev, connected: false, connecting: false }));
      onDisconnect?.(reason);
    });

    socket.on('connect_error', (error) => {
      console.error('[WebSocket] Connection error:', error);
      setState(prev => ({ ...prev, connecting: false, error }));
      onError?.(error);
    });

    socket.on('reconnect_attempt', (attemptNumber) => {
      console.log('[WebSocket] Reconnection attempt:', attemptNumber);
      reconnectCountRef.current = attemptNumber;
      setState(prev => ({ ...prev, connecting: true }));
    });

    socket.on('reconnect', (attemptNumber) => {
      console.log('[WebSocket] Reconnected after', attemptNumber, 'attempts');
      setState(prev => ({ ...prev, connected: true, connecting: false, error: null }));
      reconnectCountRef.current = 0;
      onConnect?.();
    });

    socket.on('reconnect_failed', () => {
      console.error('[WebSocket] Reconnection failed');
      setState(prev => ({ ...prev, connecting: false, error: new Error('Reconnection failed') }));
    });

    // Generic event handler for all server events
    const serverEvents = [
      'wagon:location-update',
      'freight:status-change',
      'alert:new',
      'simulation:progress',
      'rake:formation-complete',
      'connection:status',
      'pong',
    ];

    serverEvents.forEach(event => {
      socket.on(event, (data) => {
        setState(prev => ({ ...prev, lastMessage: { event, data, timestamp: new Date() } }));
      });
    });
  }, [reconnectAttempts, reconnectInterval, onConnect, onDisconnect, onError]);

  const disconnect = useCallback(() => {
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    setState({ connected: false, connecting: false, error: null, lastMessage: null });
    subscriptionsRef.current.clear();
  }, []);

  const subscribe = useCallback((type: Subscription['type'], id: string) => {
    const key = `${type}:${id}`;
    subscriptionsRef.current.add(key);

    if (socketRef.current?.connected) {
      switch (type) {
        case 'wagon':
          socketRef.current.emit('subscribe:wagon', id);
          break;
        case 'freight':
          socketRef.current.emit('subscribe:freight', id);
          break;
        case 'alerts':
          socketRef.current.emit('subscribe:alerts', id as 'operator' | 'industry');
          break;
        case 'simulation':
          socketRef.current.emit('subscribe:simulation', id);
          break;
      }
    }
  }, []);

  const unsubscribe = useCallback((type: Subscription['type'], id: string) => {
    const key = `${type}:${id}`;
    subscriptionsRef.current.delete(key);

    if (socketRef.current?.connected) {
      switch (type) {
        case 'wagon':
          socketRef.current.emit('unsubscribe:wagon', id);
          break;
        case 'freight':
          socketRef.current.emit('unsubscribe:freight', id);
          break;
        // No explicit unsubscribe for alerts/simulation on server side
      }
    }
  }, []);

  const sendPing = useCallback(() => {
    socketRef.current?.emit('ping');
  }, []);

  // Auto-connect on mount
  useEffect(() => {
    if (autoConnect && tokenRef.current) {
      connect();
    }

    return () => {
      disconnect();
    };
  }, [autoConnect, connect, disconnect]);

  // Reconnect when token changes
  useEffect(() => {
    if (tokenRef.current && socketRef.current?.connected) {
      // Update auth and reconnect
      socketRef.current.io.opts.auth = { token: tokenRef.current };
      socketRef.current.disconnect();
      connect();
    }
  }, [token, connect]);

  return {
    // State
    connected: state.connected,
    connecting: state.connecting,
    error: state.error,
    lastMessage: state.lastMessage,

    // Actions
    connect,
    disconnect,
    subscribe,
    unsubscribe,
    sendPing,

    // Socket instance (for advanced usage)
    socket: socketRef.current,
  };
}

// Specialized hooks for common use cases

export function useWagonTracking(wagonId: string, enabled = true) {
  const { subscribe, unsubscribe, connected, lastMessage } = useWebSocket();

  useEffect(() => {
    if (enabled && wagonId && connected) {
      subscribe('wagon', wagonId);
      return () => unsubscribe('wagon', wagonId);
    }
  }, [enabled, wagonId, connected, subscribe, unsubscribe]);

  const wagonUpdate = lastMessage?.event === 'wagon:location-update' ? lastMessage.data : null;

  return { wagonUpdate, connected };
}

export function useFreightTracking(freightId: string, enabled = true) {
  const { subscribe, unsubscribe, connected, lastMessage } = useWebSocket();

  useEffect(() => {
    if (enabled && freightId && connected) {
      subscribe('freight', freightId);
      return () => unsubscribe('freight', freightId);
    }
  }, [enabled, freightId, connected, subscribe, unsubscribe]);

  const freightUpdate = lastMessage?.event === 'freight:status-change' ? lastMessage.data : null;

  return { freightUpdate, connected };
}

export function useAlerts(role: 'operator' | 'industry' = 'industry', enabled = true) {
  const { subscribe, connected, lastMessage } = useWebSocket();
  const [alerts, setAlerts] = useState<any[]>([]);

  useEffect(() => {
    if (enabled && connected) {
      subscribe('alerts', role);
    }
  }, [enabled, role, connected, subscribe]);

  useEffect(() => {
    if (lastMessage?.event === 'alert:new') {
      setAlerts(prev => [lastMessage.data, ...prev.slice(0, 99)]); // Keep last 100
    }
  }, [lastMessage]);

  const clearAlerts = useCallback(() => setAlerts([]), []);

  return { alerts, clearAlerts, connected };
}

export function useSimulation(simulationId: string, enabled = true) {
  const { subscribe, connected, lastMessage } = useWebSocket();
  const [progress, setProgress] = useState<any>(null);

  useEffect(() => {
    if (enabled && simulationId && connected) {
      subscribe('simulation', simulationId);
    }
  }, [enabled, simulationId, connected, subscribe]);

  useEffect(() => {
    if (lastMessage?.event === 'simulation:progress') {
      setProgress(lastMessage.data);
    }
  }, [lastMessage]);

  return { progress, connected };
}

export function useRakeFormation(freightId: string, enabled = true) {
  const { connected, lastMessage } = useWebSocket();
  const [formation, setFormation] = useState<any>(null);

  useEffect(() => {
    if (lastMessage?.event === 'rake:formation-complete' && lastMessage.data.freightRequestId === freightId) {
      setFormation(lastMessage.data);
    }
  }, [lastMessage, freightId]);

  return { formation, connected };
}