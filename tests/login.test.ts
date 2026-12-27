import { expect, test, vi } from "vite-plus/test";
import { getOpenAtLogin, setOpenAtLogin } from "../backend/login";
import type { LoginStatus } from "../shared/types";

/** macOS as Tor sees it: `refuses` is what set() throws */
function mac(status: LoginStatus, { refuses = "" } = {}) {
  const open = vi.fn(async () => true as const);
  const app = {
    launchAtLogin: {
      get: async () => status,
      set: async (enabled: boolean) => {
        if (refuses) throw new Error(refuses);
        return (status = enabled ? "enabled" : "disabled");
      },
    },
    shell: { open },
  } as unknown as Parameters<typeof setOpenAtLogin>[1];
  return { app, open, problem: vi.fn() };
}

test("turning it on and off gives macOS's answer", async () => {
  const { app, open, problem } = mac("disabled");
  expect(await setOpenAtLogin(true, app, problem)).toBe("enabled");
  expect(await getOpenAtLogin(app)).toBe("enabled");
  expect(await setOpenAtLogin(false, app, problem)).toBe("disabled");
  expect(open).not.toHaveBeenCalled();
  expect(problem).not.toHaveBeenCalled();
});

test("turned off in System Settings, it opens them to be allowed again", async () => {
  const { app, open, problem } = mac("requires-approval", { refuses: "Operation not permitted" });
  expect(await setOpenAtLogin(true, app, problem)).toBe("requires-approval");
  expect(open).toHaveBeenCalledWith(expect.stringContaining("LoginItems"));
  expect(problem).not.toHaveBeenCalled();
});

test("any other refusal is logged, and the switch shows what is still so", async () => {
  const { app, open, problem } = mac("enabled", { refuses: "no such service" });
  expect(await setOpenAtLogin(false, app, problem)).toBe("enabled");
  expect(open).not.toHaveBeenCalled();
  expect(problem).toHaveBeenCalledWith(expect.stringContaining("no such service"));
});
