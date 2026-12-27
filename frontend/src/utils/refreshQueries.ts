import type { QueryClient } from '@tanstack/react-query';

/**
 * Reload lists after a change. Invalidating alone is not enough: if a list's very
 * first request is still on its way, React Query keeps waiting for that answer,
 * which was read before the change, and the new record never appears.
 */
export async function refreshQueries(queryClient: QueryClient, ...keys: string[]): Promise<void> {
  await Promise.all(keys.map((key) => queryClient.cancelQueries({ queryKey: [key] })));
  await Promise.all(keys.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}
