import { useAuthStore } from '../store/authStore';
import { unsubscribeFromPush } from '../utils/pushNotifications';

/**
 * Signs out. This browser stops receiving the account's notifications first,
 * while the token is still valid — on a shared device the next person would
 * otherwise see them. Never held up for long by a slow or absent network.
 */
export async function signOut(): Promise<void> {
  await Promise.race([
    unsubscribeFromPush(),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
  useAuthStore.getState().logout();
}
