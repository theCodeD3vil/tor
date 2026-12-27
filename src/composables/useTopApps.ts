import { useQuery, useQueryClient } from "@tanstack/vue-query";
import { computed, onMounted, onUnmounted } from "vue";
import { appId, type AppsPayload, type Period, type TopApp } from "../../shared/types";
import { useTrafficStore } from "@/stores/traffic";

const key = (period: Period) => ["top-apps", period] as const;
const withoutIcon = ({ icon: _icon, ...app }: TopApp): TopApp => app; // icons are cached separately

// Connections for the selected period. Each period is cached by TanStack Query, so
// switching tabs shows the last result at once (and refetches when it is stale);
// the backend also pushes live updates for the visible tab straight into the cache.
export function useTopApps() {
  const traffic = useTrafficStore();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: computed(() => key(traffic.period)),
    queryFn: async ({ queryKey }) => {
      const { apps } = (await window.tiny.api.call("getApps", {
        period: queryKey[1],
      })) as AppsPayload;
      traffic.absorbIcons(apps);
      return apps.map(withoutIcon);
    },
    staleTime: 10_000,
  });

  function apply({ period, apps }: AppsPayload): void {
    traffic.absorbIcons(apps);
    queryClient.setQueryData(key(period), apps.map(withoutIcon));
  }

  let off: (() => void) | undefined;
  onMounted(() => {
    off = window.tiny?.api.on("apps", apply);
  });
  onUnmounted(() => off?.());

  const apps = computed(() =>
    (query.data.value ?? []).map((app) => ({ ...app, icon: traffic.icons[appId(app)] })),
  );
  return { apps, apply, isLoading: query.isPending };
}
