import { Capacitor } from '@capacitor/core';

/** True inside the Android/iOS app, false in any browser (including the installed PWA). */
export const isNativeApp = Capacitor.isNativePlatform();

/**
 * Absolute in the apps, where pages are served from the phone itself and a
 * relative "/api" would point back at the phone. `vite build --mode native`
 * refuses to run without it.
 */
export const API_BASE_URL: string = import.meta.env.VITE_API_URL || '/api';

/** Where the API server is mounted: "" at the root, "/edschool" behind a sub-path, a full address in the apps. */
const API_MOUNT = API_BASE_URL.replace(/\/api\/?$/, '');

const mountUrl = new URL(`${API_MOUNT}/`, window.location.origin);
/** Live updates are served beside the API, so they follow it to another host or sub-path. */
export const SOCKET_ORIGIN = mountUrl.origin;
export const SOCKET_PATH = `${mountUrl.pathname}socket.io`;

/**
 * URL for an uploaded file. The API stores these as "/uploads/...", which only
 * resolves when the page and the API share an origin. Use it when rendering;
 * keep sending the stored value back to the API.
 */
export function assetUrl(url: string): string;
export function assetUrl(url: string | null | undefined): string | undefined;
export function assetUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  return url.startsWith('/uploads/') ? `${API_MOUNT}${url}` : url;
}
