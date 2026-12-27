import { notifyManager, QueryClient } from "@tanstack/vue-query";

// By default the cache tells the page of a change through a timer, and macOS holds a hidden
// page's timers back: the popover would open on the old rows
notifyManager.setScheduler(queueMicrotask);

export function createQueryClient(): QueryClient {
  // Everything is asked of our own backend, on this Mac. By default queries and mutations
  // wait for the network to come back.
  const networkMode = "always";
  return new QueryClient({
    defaultOptions: {
      queries: { gcTime: 30 * 60_000, refetchOnWindowFocus: false, retry: 1, networkMode },
      mutations: { networkMode },
    },
  });
}
