import { Server } from 'socket.io';
import { AuthSocket } from './index.js';
import { prisma } from '../lib/prisma.js';
import { z } from 'zod';
import { canFollowBus } from '../utils/accessScope.js';
import { sendBusNearNotification } from '../utils/busNotifications.js';

interface LiveLocation {
  busId: string;
  tripId: string;
  latitude: number;
  longitude: number;
  speed: number | null;
  heading: number | null;
  timestamp: number;
  driverId: string;
  schoolId: string;
  /** Sent over HTTP by the driver app, so its web socket closing says nothing about the bus. */
  viaHttp: boolean;
}

const liveLocations = new Map<string, LiveLocation>();

const BATCH_INTERVAL_MS = 30_000;
const pendingWrites: Array<{
  tripId: string;
  busId: string;
  latitude: number;
  longitude: number;
  speed: number | null;
  heading: number | null;
  recordedAt: Date;
}> = [];

let batchTimer: ReturnType<typeof setInterval> | null = null;

export function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function flushPendingWrites() {
  if (pendingWrites.length === 0) return;
  const batch = pendingWrites.splice(0, pendingWrites.length);
  try {
    await prisma.busLocation.createMany({ data: batch });
  } catch (err) {
    console.error('Failed to batch-write bus locations:', err);
  }
}

export function getLiveLocation(busId: string): LiveLocation | undefined {
  return liveLocations.get(busId);
}

export function getAllLiveLocations(schoolId: string): LiveLocation[] {
  return Array.from(liveLocations.values()).filter(
    (loc) => loc.schoolId === schoolId,
  );
}

/** A trip still open after this long was forgotten: no school run lasts half a day. */
const MAX_TRIP_MS = 12 * 60 * 60_000;
export const forgottenSince = () => new Date(Date.now() - MAX_TRIP_MS);

interface ActiveTrip {
  id: string;
  startedAt: Date;
  busId: string;
  routeId: string;
  driverId: string;
  stops: { id: string; name: string; latitude: number; longitude: number }[];
  /** Stops parents have already been told about on this trip. */
  notified: Set<string>;
}

const activeTrips = new Map<string, ActiveTrip>();

/** The trip, if it is in progress and really this driver's. Looked up once, then cached until it ends. */
async function activeTripOf(driverId: string, tripId: string, busId: string): Promise<ActiveTrip | null> {
  const cached = activeTrips.get(tripId);
  if (cached) {
    const usable = cached.driverId === driverId && cached.busId === busId && cached.startedAt > forgottenSince();
    return usable ? cached : null;
  }

  const trip = await prisma.trip.findFirst({
    where: { id: tripId, busId, driverId, status: 'IN_PROGRESS', startedAt: { gt: forgottenSince() } },
    select: { id: true, startedAt: true, busId: true, routeId: true, route: { select: { stops: { orderBy: { orderIndex: 'asc' } } } } },
  });
  if (!trip) return null;
  const active = {
    id: trip.id,
    startedAt: trip.startedAt ?? new Date(),
    busId: trip.busId,
    routeId: trip.routeId,
    driverId,
    stops: trip.route.stops,
    notified: new Set<string>(),
  };
  activeTrips.set(tripId, active);
  return active;
}

let server: Server | null = null;

/** Called when a trip ends, so the bus disappears from maps at once. */
export function finishTrip(tripId: string, busId: string) {
  activeTrips.delete(tripId);
  const loc = liveLocations.get(busId);
  if (loc?.tripId === tripId) {
    liveLocations.delete(busId);
    announceOffline(busId, loc.schoolId);
  }
}

/** Whether the bus has been to this stop on its current trip and driven on. */
export const hasPassedStop = (tripId: string, stopId: string, distanceKm: number): boolean =>
  distanceKm > PROXIMITY_THRESHOLD_KM && !!activeTrips.get(tripId)?.notified.has(stopId);

function announceOffline(busId: string, schoolId?: string) {
  const rooms = [`bus:${busId}`, ...(schoolId ? [`school-buses:${schoolId}`] : [])];
  server?.to(rooms).emit('bus:offline', { busId });
}

const locationUpdate = z.object({
  busId: z.string(),
  tripId: z.string(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  speed: z.number().min(0).max(300).nullish(),
  heading: z.number().min(0).max(360).nullish(),
});

const publicView = ({ driverId, schoolId, viaHttp, ...loc }: LiveLocation) => loc;

/**
 * Record and broadcast one position from a driver. False when it is malformed
 * or does not belong to a trip this driver has in progress.
 */
export async function recordDriverPosition(
  user: { id: string; schoolId: string },
  data: unknown,
  { viaHttp }: { viaHttp: boolean },
): Promise<boolean> {
  const parsed = locationUpdate.safeParse(data);
  if (!parsed.success) return false;
  const { busId, tripId, latitude, longitude } = parsed.data;

  const trip = await activeTripOf(user.id, tripId, busId);
  if (!trip) return false;

  const position = {
    busId,
    tripId,
    latitude,
    longitude,
    speed: parsed.data.speed ?? null,
    heading: parsed.data.heading ?? null,
  };
  const loc: LiveLocation = {
    ...position,
    timestamp: Date.now(),
    driverId: user.id,
    schoolId: user.schoolId,
    viaHttp,
  };
  liveLocations.set(busId, loc);
  pendingWrites.push({ ...position, recordedAt: new Date() });

  if (server) {
    server.to([`bus:${busId}`, `school-buses:${user.schoolId}`]).emit('bus:location', publicView(loc));
    checkStopProximity(server, trip, loc);
  }
  return true;
}

/** Long enough to ride out a tunnel, short enough that a dead phone isn't shown as a live bus. */
const STALE_AFTER_MS = 60_000;

/** HTTP has no disconnect event, so a bus sent that way goes offline by falling silent. */
export function dropStaleLocations(now = Date.now()) {
  for (const [busId, loc] of liveLocations.entries()) {
    if (loc.viaHttp && now - loc.timestamp > STALE_AFTER_MS) {
      liveLocations.delete(busId);
      announceOffline(busId, loc.schoolId);
    }
  }
}

export function setupBusTracking(io: Server) {
  server = io;
  if (!batchTimer) {
    batchTimer = setInterval(() => {
      dropStaleLocations();
      void flushPendingWrites();
    }, BATCH_INTERVAL_MS);
  }

  io.on('connection', (socket: AuthSocket) => {
    const user = socket.user!;

    /** Socket handlers have no error middleware, and a rejected promise here would stop the server. */
    const guarded = <T>(handler: (arg: T) => Promise<void>) => (arg: T) => {
      handler(arg).catch((err) => console.error('[socket] handler failed', err));
    };

    socket.on('driver:location-update', guarded(async (data: unknown) => {
      if (user.role !== 'DRIVER') return;
      await recordDriverPosition(user, data, { viaHttp: false });
    }));

    socket.on('subscribe:bus', guarded(async (busId: unknown) => {
      if (typeof busId !== 'string' || !(await canFollowBus(user, busId))) return;
      socket.join(`bus:${busId}`);
      const loc = liveLocations.get(busId);
      // Answer either way: the trip may have ended while this viewer was disconnected.
      if (loc) socket.emit('bus:location', publicView(loc));
      else socket.emit('bus:offline', { busId });
    }));

    socket.on('unsubscribe:bus', (busId: unknown) => {
      if (typeof busId === 'string') socket.leave(`bus:${busId}`);
    });

    socket.on('subscribe:school-buses', () => {
      const allowed =
        user.role === 'SUPER_ADMIN' ||
        user.role === 'SCHOOL_ADMIN' ||
        (user.role === 'SUB_ADMIN' &&
          ['manageTransport', 'viewBusTracking'].some((p) => user.permissions?.includes(p)));
      if (!allowed) return;
      socket.join(`school-buses:${user.schoolId}`);
      for (const loc of getAllLiveLocations(user.schoolId)) socket.emit('bus:location', publicView(loc));
    });

    socket.on('disconnect', () => {
      if (user.role !== 'DRIVER') return;
      for (const [busId, loc] of liveLocations.entries()) {
        if (loc.driverId === user.id && !loc.viaHttp) {
          liveLocations.delete(busId);
          announceOffline(busId, loc.schoolId);
        }
      }
    });
  });
}

const PROXIMITY_THRESHOLD_KM = 0.5;
/** Used for estimates while the bus is standing, crawling, or the phone reports no speed. */
const TYPICAL_SPEED_KMH = 30;
const CRAWLING_KMH = 10;

/** In a queue at 2 km/h the next stop is not an hour away. */
export const estimateMinutes = (distanceKm: number, speedKmh: number | null): number =>
  Math.round((distanceKm / (speedKmh && speedKmh > CRAWLING_KMH ? speedKmh : TYPICAL_SPEED_KMH)) * 60);

function checkStopProximity(io: Server, trip: ActiveTrip, loc: LiveLocation) {
  for (const stop of trip.stops) {
    if (trip.notified.has(stop.id)) continue;
    const dist = haversineDistance(loc.latitude, loc.longitude, stop.latitude, stop.longitude);
    if (dist > PROXIMITY_THRESHOLD_KM) continue;

    trip.notified.add(stop.id);
    const etaMinutes = estimateMinutes(dist, loc.speed);
    io.to(`bus:${trip.busId}`).emit('bus:near-stop', {
      busId: trip.busId,
      stopId: stop.id,
      stopName: stop.name,
      distanceKm: Math.round(dist * 100) / 100,
      etaMinutes,
    });
    void sendBusNearNotification(trip.busId, trip.routeId, stop.name, etaMinutes);
  }
}
