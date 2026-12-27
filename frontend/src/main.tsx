import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import './index.css';
import { useAuthStore } from './store/authStore';

/**
 * If a list's very first request is still under way, React Query answers an
 * invalidation with that same request, which was read before the change: the new
 * record is saved but never appears. Start such a request again instead.
 */
class AppQueryClient extends QueryClient {
  async invalidateQueries(...args: Parameters<QueryClient['invalidateQueries']>) {
    const [filters] = args;
    await this.cancelQueries({
      ...filters,
      predicate: (query) => query.state.data === undefined && (filters?.predicate?.(query) ?? true),
    });
    return super.invalidateQueries(...args);
  }
}

const queryClient = new AppQueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 5 * 60 * 1000, // 5 minutes
      gcTime: 10 * 60 * 1000, // 10 minutes (formerly cacheTime)
    },
    mutations: {
      retry: 0,
    },
  },
});

// Cached data belongs to the account that loaded it. Drop it when the account
// changes, or the next person to sign in here would see it.
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id) queryClient.clear();
});

// Service worker is auto-registered by vite-plugin-pwa
// The plugin automatically injects the registration code during build

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>
);

