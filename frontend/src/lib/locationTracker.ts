import { CapacitorHttp, registerPlugin } from '@capacitor/core';
import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation';
import { useAuthStore } from '../store/authStore';
import { API_BASE_URL, isNativeApp } from './platform';

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

export interface TrackedPosition {
  lat: number;
  lng: number;
  /** km/h */
  speed: number | null;
  heading: number | null;
}

export type LocationProblem = 'denied' | 'unavailable';

/**
 * The running native tracker. A page reload (such as the redirect when a session
 * expires) discards our reference but not the tracker, which would go on
 * following a signed-out driver. Session storage outlives a reload and is
 * emptied with the app process, exactly as the tracker is.
 */
const WATCHER_KEY = 'location-watcher';

function removeWatcher(id: string) {
  if (sessionStorage.getItem(WATCHER_KEY) === id) sessionStorage.removeItem(WATCHER_KEY);
  BackgroundGeolocation.removeWatcher({ id }).catch((error) =>
    console.error('Could not stop location tracking', error),
  );
}

/** Stop a tracker left behind by a page reload. Call once, when the page starts. */
export function stopAbandonedTracking() {
  const id = isNativeApp && sessionStorage.getItem(WATCHER_KEY);
  if (id) removeWatcher(id);
}

/**
 * Send a position from the apps. It goes through the phone's own network stack:
 * Android cuts off the web view's, sockets included, after about five minutes in
 * the background.
 */
export async function sendPositionFromApp(position: {
  busId: string;
  tripId: string;
  latitude: number;
  longitude: number;
  speed?: number;
  heading?: number;
}): Promise<void> {
  try {
    await CapacitorHttp.post({
      url: `${API_BASE_URL}/trips/location`,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${useAuthStore.getState().token}`,
      },
      data: position,
      connectTimeout: 10000,
      readTimeout: 10000,
    });
  } catch (error) {
    // Out of coverage. The next position follows in seconds and replaces this one.
    console.warn('Position not sent', error);
  }
}

const toKmh = (metresPerSecond: number | null) => (metresPerSecond ? metresPerSecond * 3.6 : null);

/**
 * Follow the device's position until the returned function is called.
 *
 * In the apps this keeps running with the screen off or another app in front,
 * behind the notification the platform requires. A browser suspends it.
 */
export function trackLocation(
  onPosition: (position: TrackedPosition) => void,
  onProblem: (problem: LocationProblem) => void,
): () => void {
  if (!isNativeApp) {
    if (!navigator.geolocation) {
      onProblem('unavailable');
      return () => {};
    }
    const id = navigator.geolocation.watchPosition(
      ({ coords }) =>
        onPosition({
          lat: coords.latitude,
          lng: coords.longitude,
          speed: toKmh(coords.speed),
          heading: coords.heading,
        }),
      (error) => onProblem(error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }

  let stopped = false;
  let watcherId: string | null = null;

  (async () => {
    // Android 13+ hides the tracking notification without this. Tracking works
    // either way, so a refusal is not a problem to report.
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    await LocalNotifications.requestPermissions().catch(() => undefined);
    if (stopped) return;

    const id = await BackgroundGeolocation.addWatcher(
      {
        backgroundTitle: 'Trip in progress',
        backgroundMessage: 'Sharing the bus location with the school and parents.',
        requestPermissions: true,
        stale: false,
        distanceFilter: 0,
      },
      (location, error) => {
        if (stopped) return;
        if (error) {
          onProblem(error.code === 'NOT_AUTHORIZED' ? 'denied' : 'unavailable');
        } else if (location) {
          onPosition({
            lat: location.latitude,
            lng: location.longitude,
            speed: toKmh(location.speed),
            heading: location.bearing,
          });
        }
      },
    );
    // The trip may have ended while the watcher was still being set up.
    if (stopped) {
      removeWatcher(id);
    } else {
      watcherId = id;
      sessionStorage.setItem(WATCHER_KEY, id);
    }
  })().catch(() => {
    if (!stopped) onProblem('unavailable');
  });

  return () => {
    stopped = true;
    if (watcherId) removeWatcher(watcherId);
  };
}

/** The app's page in the phone's settings; only the apps can open it. */
export function openLocationSettings(): Promise<void> {
  return BackgroundGeolocation.openSettings();
}
