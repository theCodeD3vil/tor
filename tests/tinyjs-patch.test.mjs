import { runInNewContext } from "node:vm";
import { expect, test } from "vite-plus/test";
import { patchBridge, patchLauncher } from "../.github/scripts/tinyjs-patch.mjs";

// the lines of TinyJS 0.75.1 that the patches are made for
const bridge = `
        } else if (line === 'TRAYCLICK') {
          push('trayclick', {});
          fire('onTray', onTray, null, app);
        }`;
const launcher = `@implementation TinyMenuTarget
  sock_write_line("TRAYCLICK");
@end
    TinyWindow &tw = g_windows[req->id]; // create slot first (attach parks handler)
                  bool moved = n.name == NSWindowDidMoveNotification;
`;

test("a click on the menubar icon carries what the launcher said of it", () => {
  const received = [];
  const click = { rect: { x: 1, y: 0, width: 30, height: 24 }, closing: false };
  runInNewContext(`if (false) {${patchBridge(bridge)}`, {
    line: `TRAYCLICK ${JSON.stringify(click)}`,
    push: () => {},
    fire: (_name, _handler, ...args) => received.push(...args),
    onTray: null,
    app: "app",
  });
  expect(received).toEqual([null, "app", click]);
});

test("the launcher sends the click's details and watches the popover's keyboard", () => {
  const patched = patchLauncher(launcher);
  expect(patched).toContain('sock_write_line("TRAYCLICK " + tiny_tray_click_json(sender, ev));');
  expect(patched).toContain('id == "popover"');
  // set before the web view is made from its configuration
  expect(patched).toMatch(
    /== "popover"\)\s+cfg\.preferences\.inactiveSchedulingPolicy = WKIn.*None;/,
  );
  // macOS's own opening and closing animation stays as it is
  expect(patched).not.toContain("animationBehavior");
});

test("a TinyJS that no longer matches fails the build", () => {
  expect(() => patchBridge("something else")).toThrow("no longer matches");
  expect(() => patchBridge(bridge + bridge)).toThrow("no longer matches");
  expect(() => patchLauncher("something else")).toThrow("no longer matches");
  expect(() => patchLauncher(launcher.replace("bool moved", "bool moves"))).toThrow(
    "no longer matches",
  );
});
