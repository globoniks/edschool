import { prisma } from '../lib/prisma.js';
import { appUrl, APP_ROUTES } from './appUrl.js';
import { sendPushToUsers } from './pushNotification.js';

const same = (a: string | null, b: string) => a?.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Tells parents the bus is close to a stop.
 *
 * Pick-up and drop points are free text. A parent whose points name stops on the
 * route hears only about those; one whose points match no stop hears about every
 * stop, since we can't tell which is theirs.
 */
export async function sendBusNearNotification(
  busId: string,
  routeId: string,
  stopName: string,
  etaMinutes: number
): Promise<void> {
  try {
    const route = await prisma.route.findUnique({
      where: { id: routeId },
      select: {
        bus: { select: { busNumber: true } },
        stops: { select: { name: true } },
        studentTransports: {
          where: { transportMode: 'BUS' },
          select: {
            pickupPoint: true,
            dropPoint: true,
            student: { select: { parents: { select: { parent: { select: { userId: true } } } } } },
          },
        },
      },
    });
    if (!route) return;

    const userIds = route.studentTransports
      .filter((t) => {
        const known = route.stops.filter((s) => same(t.pickupPoint, s.name) || same(t.dropPoint, s.name));
        return known.length === 0 || known.some((s) => same(s.name, stopName));
      })
      .flatMap((t) => t.student.parents.map((p) => p.parent.userId))
      .filter((id): id is string => id !== null);

    await sendPushToUsers(userIds, {
      title: `Bus ${route.bus?.busNumber ?? ''} nearby`.replace('  ', ' '),
      body: etaMinutes > 0 ? `Approaching ${stopName} — about ${etaMinutes} min away` : `Arriving at ${stopName}`,
      url: appUrl(APP_ROUTES.parentBus),
    });
  } catch (err) {
    console.error(`Bus notification error (bus ${busId}):`, err);
  }
}
