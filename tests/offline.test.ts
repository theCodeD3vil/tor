import { MutationObserver, onlineManager } from "@tanstack/vue-query";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { createQueryClient } from "../src/lib/queryClient";

const offline = (): Promise<never> => Promise.reject(new Error("offline"));

beforeEach(() => {
  onlineManager.setOnline(false);
  vi.stubGlobal("tjs", { exePath: "/Applications/Tor.app/Contents/MacOS/tjs" });
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
  vi.resetModules();
});

test("the page keeps asking the backend while the Mac is offline", async () => {
  const client = createQueryClient();
  const queryFn = async () => "stats";
  expect(await client.fetchQuery({ queryKey: ["stats"], queryFn })).toBe("stats");
  const onError = vi.fn();
  const install = new MutationObserver<void, Error, void>(client, { mutationFn: offline, onError });
  await expect(install.mutate()).rejects.toThrow("offline");
  expect(onError).toHaveBeenCalledOnce();
});

test("checking for and installing an update offline fail, and can be tried again", async () => {
  const { checkForUpdates, installUpdate, loadUpdateState } = await import("../backend/updates");
  const update = { available: true, current: "1.0.0", latest: "1.1.0", notes: "New" };
  const app = {
    store: { get: async () => null, set: async () => {} },
    info: async () => ({ version: "1.0.0" }),
    update: { check: vi.fn(async () => update), install: vi.fn(offline) },
  };
  type App = Parameters<typeof checkForUpdates>[0];
  const tiny = app as unknown as App;
  const fetchBefore = globalThis.fetch;
  await loadUpdateState(tiny);
  await checkForUpdates(tiny, true, () => {});

  for (let i = 1; i <= 2; i++) {
    await expect(installUpdate(tiny, () => {})).rejects.toThrow("offline");
    expect(app.update.install).toHaveBeenCalledTimes(i);
    expect(globalThis.fetch).toBe(fetchBefore);
  }

  app.update.check.mockImplementation(offline);
  const status = await checkForUpdates(tiny, true, () => {});
  expect(status).toMatchObject({ state: "error", latest: null, notes: null });
});
