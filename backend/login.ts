// Opening Tor when the user logs in. macOS keeps the choice, not Tor's settings: it can also
// be changed in System Settings, and a copy of our own would then be wrong.
import type { LoginStatus } from "../shared/types";

const LOGIN_ITEMS = "x-apple.systempreferences:com.apple.LoginItems-Settings.extension";

export function getOpenAtLogin(app: TinyApp): Promise<LoginStatus> {
  return app.launchAtLogin.get();
}

/** → what macOS made of it */
export async function setOpenAtLogin(
  enabled: boolean,
  app: TinyApp,
  onProblem: (message: string) => void,
): Promise<LoginStatus> {
  let status: LoginStatus;
  try {
    status = await app.launchAtLogin.set(enabled);
  } catch (err) {
    // turned off in System Settings, Tor can't turn itself back on: macOS refuses, and the
    // status then says so
    status = await app.launchAtLogin.get();
    if (status !== "requires-approval")
      onProblem(`could not change opening at login: ${String(err)}`);
  }
  if (enabled && status === "requires-approval")
    await app.shell
      .open(LOGIN_ITEMS)
      .catch((err) => onProblem(`could not open System Settings: ${String(err)}`));
  return status;
}
