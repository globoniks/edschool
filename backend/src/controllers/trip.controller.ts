import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { canFollowBus } from '../utils/accessScope.js';
import {
  estimateMinutes, finishTrip, forgottenSince, getAllLiveLocations, getLiveLocation, hasPassedStop, haversineDistance, recordDriverPosition,
} from '../socket/busTracking.js';

/** 404 rather than 403, so ids of other schools' buses can't be probed. */
async function requireBusAccess(req: AuthRequest, busId: string) {
  if (!(await canFollowBus(req.user!, busId))) throw new AppError('Bus not found', 404);
}

/**
 * Close trips the driver forgot to end. Left open, opening the app the next day
 * would share the driver's position from home as if the bus were running.
 */
async function closeForgottenTrips(driverId: string) {
  const trips = await prisma.trip.findMany({
    where: { driverId, status: 'IN_PROGRESS', startedAt: { lte: forgottenSince() } },
    select: {
      id: true, busId: true, startedAt: true,
      locations: { orderBy: { recordedAt: 'desc' }, take: 1, select: { recordedAt: true } },
    },
  });
  for (const trip of trips) {
    await prisma.trip.update({
      where: { id: trip.id },
      data: { status: 'COMPLETED', endedAt: trip.locations[0]?.recordedAt ?? trip.startedAt },
    });
    finishTrip(trip.id, trip.busId);
  }
}

const startTripSchema = z.object({
  busId: z.string(),
  routeId: z.string(),
});

export const startTrip = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const driverId = req.user!.id;
    const schoolId = req.user!.schoolId;
    const data = startTripSchema.parse(req.body);

    const bus = await prisma.bus.findFirst({
      where: { id: data.busId, schoolId, driverId, isActive: true },
    });
    if (!bus) throw new AppError('Bus not found or not assigned to you', 404);

    const route = await prisma.route.findFirst({
      where: { id: data.routeId, schoolId, busId: data.busId, isActive: true },
    });
    if (!route) throw new AppError('Route not found for this bus', 404);

    await closeForgottenTrips(driverId);
    const activeTrip = await prisma.trip.findFirst({
      where: { driverId, status: 'IN_PROGRESS' },
    });
    if (activeTrip) throw new AppError('You already have an active trip. End it first.', 400);

    // The bus was handed over while its previous driver's trip was still open.
    const leftOpen = await prisma.trip.findMany({ where: { busId: data.busId, status: 'IN_PROGRESS' }, select: { id: true } });
    for (const { id } of leftOpen) {
      await prisma.trip.update({ where: { id }, data: { status: 'COMPLETED', endedAt: new Date() } });
      finishTrip(id, data.busId);
    }

    const trip = await prisma.trip.create({
      data: {
        schoolId,
        busId: data.busId,
        routeId: data.routeId,
        driverId,
        status: 'IN_PROGRESS',
        startedAt: new Date(),
      },
      include: {
        bus: true,
        route: { include: { stops: { orderBy: { orderIndex: 'asc' } } } },
      },
    });

    res.status(201).json(trip);
  } catch (error) {
    next(error);
  }
};

export const endTrip = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const driverId = req.user!.id;
    const { id } = req.params;

    const trip = await prisma.trip.findFirst({
      where: { id, driverId, status: 'IN_PROGRESS' },
    });
    if (!trip) throw new AppError('Active trip not found', 404);

    const updated = await prisma.trip.update({
      where: { id },
      data: { status: 'COMPLETED', endedAt: new Date() },
      include: { bus: true, route: true },
    });
    finishTrip(updated.id, updated.busId);

    res.json(updated);
  } catch (error) {
    next(error);
  }
};

/**
 * A position from the driver app. It uses HTTP because phones suspend a web
 * view's socket after a few minutes in the background.
 */
export const postDriverLocation = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const recorded = await recordDriverPosition(req.user!, req.body, { viaHttp: true });
    if (!recorded) throw new AppError('No matching trip in progress', 409);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
};

export const getActiveTrip = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const driverId = req.user!.id;
    await closeForgottenTrips(driverId);

    const trip = await prisma.trip.findFirst({
      where: { driverId, status: 'IN_PROGRESS' },
      include: {
        bus: true,
        route: { include: { stops: { orderBy: { orderIndex: 'asc' } } } },
      },
    });

    res.json(trip);
  } catch (error) {
    next(error);
  }
};

export const getDriverBuses = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const driverId = req.user!.id;
    const schoolId = req.user!.schoolId;

    const buses = await prisma.bus.findMany({
      where: { driverId, schoolId, isActive: true },
      include: {
        routes: {
          where: { isActive: true },
          include: { stops: { orderBy: { orderIndex: 'asc' } } },
        },
      },
    });

    res.json(buses);
  } catch (error) {
    next(error);
  }
};

export const getTripHistory = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const driverId = req.user!.id;
    const limit = Math.min(Math.max(1, parseInt(req.query.limit as string, 10) || 20), 100);

    const trips = await prisma.trip.findMany({
      where: { driverId },
      include: { bus: true, route: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    res.json(trips);
  } catch (error) {
    next(error);
  }
};

export const getLiveBusLocation = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { busId } = req.params;
    await requireBusAccess(req, busId);
    const loc = getLiveLocation(busId);

    if (!loc) {
      res.json({ online: false, busId });
      return;
    }

    res.json({ online: true, ...loc });
  } catch (error) {
    next(error);
  }
};

export const getAllLiveBuses = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = req.user!.schoolId;
    const locations = getAllLiveLocations(schoolId);

    const busIds = locations.map((l) => l.busId);
    const buses = busIds.length
      ? await prisma.bus.findMany({
          where: { id: { in: busIds } },
          select: { id: true, busNumber: true, driverName: true },
        })
      : [];

    const busMap = new Map(buses.map((b) => [b.id, b]));
    const result = locations.map((loc) => ({
      ...loc,
      busNumber: busMap.get(loc.busId)?.busNumber ?? '',
      driverName: busMap.get(loc.busId)?.driverName ?? '',
    }));

    res.json(result);
  } catch (error) {
    next(error);
  }
};

export const getStudentsOnBus = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = req.user!.schoolId;
    const { busId } = req.params;

    const bus = await prisma.bus.findFirst({ where: { id: busId, schoolId } });
    if (!bus) throw new AppError('Bus not found', 404);

    const routes = await prisma.route.findMany({
      where: { busId, schoolId },
      select: { id: true },
    });
    const routeIds = routes.map((r) => r.id);

    const assignments = await prisma.studentTransport.findMany({
      where: { routeId: { in: routeIds }, transportMode: 'BUS' },
      include: {
        student: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            admissionNumber: true,
            photo: true,
            class: { select: { name: true, section: true } },
            parents: {
              select: {
                parent: {
                  select: { firstName: true, lastName: true, phone: true },
                },
              },
            },
          },
        },
        route: { select: { routeNumber: true } },
      },
    });

    const students = assignments.map((a) => ({
      ...a.student,
      routeNumber: a.route?.routeNumber,
      pickupPoint: a.pickupPoint,
      dropPoint: a.dropPoint,
    }));

    res.json({ busNumber: bus.busNumber, students });
  } catch (error) {
    next(error);
  }
};

export const addBusStops = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = req.user!.schoolId;
    const { routeId } = req.params;

    const route = await prisma.route.findFirst({ where: { id: routeId, schoolId } });
    if (!route) throw new AppError('Route not found', 404);

    const stopsSchema = z.array(
      z.object({
        name: z.string().min(1),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        orderIndex: z.number().int().min(0),
      }),
    );

    const stops = stopsSchema.parse(req.body);

    // Together, so a failure can't leave the route with no stops.
    await prisma.$transaction([
      prisma.busStop.deleteMany({ where: { routeId } }),
      prisma.busStop.createMany({ data: stops.map((s) => ({ ...s, routeId })) }),
    ]);

    const result = await prisma.busStop.findMany({
      where: { routeId },
      orderBy: { orderIndex: 'asc' },
    });

    res.json(result);
  } catch (error) {
    next(error);
  }
};

export const getRouteStops = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { routeId } = req.params;
    const route = await prisma.route.findFirst({ where: { id: routeId, schoolId: req.user!.schoolId } });
    if (!route) throw new AppError('Route not found', 404);
    const stops = await prisma.busStop.findMany({
      where: { routeId },
      orderBy: { orderIndex: 'asc' },
    });
    res.json(stops);
  } catch (error) {
    next(error);
  }
};

export const assignDriverToBus = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const schoolId = req.user!.schoolId;
    const { busId } = req.params;
    const { driverId } = req.body;

    const bus = await prisma.bus.findFirst({ where: { id: busId, schoolId } });
    if (!bus) throw new AppError('Bus not found', 404);

    if (driverId) {
      const driver = await prisma.user.findFirst({
        where: { id: driverId, schoolId, role: 'DRIVER', isActive: true },
        include: { profile: true },
      });
      if (!driver) throw new AppError('Driver not found or inactive', 404);

      const updated = await prisma.bus.update({
        where: { id: busId },
        data: {
          driverId,
          driverName: driver.profile
            ? `${driver.profile.firstName} ${driver.profile.lastName}`
            : driver.email,
          driverPhone: driver.profile?.phone ?? bus.driverPhone,
        },
        include: { driver: { select: { id: true, email: true, profile: true } } },
      });
      res.json(updated);
    } else {
      const updated = await prisma.bus.update({
        where: { id: busId },
        data: { driverId: null },
      });
      res.json(updated);
    }
  } catch (error) {
    next(error);
  }
};

export const getETA = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { busId } = req.params;
    await requireBusAccess(req, busId);
    const loc = getLiveLocation(busId);

    if (!loc) {
      res.json({ online: false, busId, stops: [] });
      return;
    }

    const trip = await prisma.trip.findFirst({
      where: { id: loc.tripId },
      select: {
        route: {
          select: {
            stops: { orderBy: { orderIndex: 'asc' } },
          },
        },
      },
    });

    if (!trip?.route?.stops?.length) {
      res.json({ online: true, busId, stops: [] });
      return;
    }

    const stops = trip.route.stops.map((stop) => {
      const dist = haversineDistance(loc.latitude, loc.longitude, stop.latitude, stop.longitude);
      return {
        id: stop.id,
        name: stop.name,
        latitude: stop.latitude,
        longitude: stop.longitude,
        orderIndex: stop.orderIndex,
        distanceKm: Math.round(dist * 100) / 100,
        etaMinutes: estimateMinutes(dist, loc.speed),
        passed: hasPassedStop(loc.tripId, stop.id, dist),
      };
    });

    res.json({ online: true, busId, latitude: loc.latitude, longitude: loc.longitude, stops });
  } catch (error) {
    next(error);
  }
};
