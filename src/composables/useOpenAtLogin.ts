import { useMutation, useQuery, useQueryClient } from "@tanstack/vue-query";
import { computed } from "vue";
import type { LoginStatus } from "../../shared/types";

const KEY = ["open-at-login"];

/** whether macOS opens Tor at login; read again each time the settings are shown */
export function useOpenAtLogin() {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: KEY,
    queryFn: async () => (await window.tiny.api.call("getOpenAtLogin")) as LoginStatus,
    staleTime: 0,
  });
  const change = useMutation({
    mutationFn: async (enabled: boolean) => {
      // a read still on its way would bring the old answer back
      await queryClient.cancelQueries({ queryKey: KEY });
      return (await window.tiny.api.call("setOpenAtLogin", { enabled })) as LoginStatus;
    },
    onSuccess: (next) => queryClient.setQueryData(KEY, next),
    onError: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  return {
    status: status.data,
    // the switch moves at once, then shows what macOS answered
    enabled: computed({
      get: () =>
        change.isPending.value ? change.variables.value === true : status.data.value === "enabled",
      set: (value: boolean) => change.mutate(value),
    }),
  };
}
