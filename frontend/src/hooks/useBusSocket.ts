import { useEffect, useRef, useCallback, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { SOCKET_ORIGIN, SOCKET_PATH } from '../lib/platform';
import { useAuthStore } from '../store/authStore';
import { useBusTrackingStore } from '../store/busTrackingStore';

export function useBusSocket() {
  const { token } = useAuthStore();
  const socketRef = useRef<Socket | null>(null);
  /** What this page follows. The server forgets it when the connection drops, so it is asked for again on every connect. */
  const followedRef = useRef(new Set<string>());
  const schoolWideRef = useRef(false);
  const [connected, setConnected] = useState(false);
  const { updateLocation, setBusOffline, addNearStop } = useBusTrackingStore();

  useEffect(() => {
    if (!token) return;

    const socket = io(SOCKET_ORIGIN, {
      path: SOCKET_PATH,
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 2000,
      // Keep trying: a bus route can be out of coverage for longer than any fixed
      // number of attempts, and giving up would end sharing for the whole trip.
      reconnectionAttempts: Infinity,
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      followedRef.current.forEach((busId) => socket.emit('subscribe:bus', busId));
      if (schoolWideRef.current) socket.emit('subscribe:school-buses');
    });
    socket.on('disconnect', () => setConnected(false));

    socket.on('bus:location', (data: {
      busId: string;
      tripId: string;
      latitude: number;
      longitude: number;
      speed: number | null;
      heading: number | null;
      timestamp: number;
    }) => {
      updateLocation(data.busId, data);
    });

    socket.on('bus:offline', (data: { busId: string }) => {
      setBusOffline(data.busId);
    });

    socket.on('bus:near-stop', (data: {
      busId: string;
      stopId: string;
      stopName: string;
      distanceKm: number;
      etaMinutes: number;
    }) => {
      addNearStop(data);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      setConnected(false);
    };
  }, [token, updateLocation, setBusOffline, addNearStop]);

  const subscribeToBus = useCallback((busId: string) => {
    followedRef.current.add(busId);
    if (socketRef.current?.connected) socketRef.current.emit('subscribe:bus', busId);
  }, []);

  const unsubscribeFromBus = useCallback((busId: string) => {
    followedRef.current.delete(busId);
    if (socketRef.current?.connected) socketRef.current.emit('unsubscribe:bus', busId);
  }, []);

  const subscribeToSchoolBuses = useCallback(() => {
    schoolWideRef.current = true;
    if (socketRef.current?.connected) socketRef.current.emit('subscribe:school-buses');
  }, []);

  const sendLocationUpdate = useCallback(
    (data: {
      busId: string;
      tripId: string;
      latitude: number;
      longitude: number;
      speed?: number;
      heading?: number;
    }) => {
      // Volatile: out of coverage a position is dropped, not queued. The queue would
      // replay the bus's old positions as current ones on reconnecting.
      socketRef.current?.volatile.emit('driver:location-update', data);
    },
    [],
  );

  return {
    connected,
    subscribeToBus,
    unsubscribeFromBus,
    subscribeToSchoolBuses,
    sendLocationUpdate,
    socket: socketRef.current,
  };
}
