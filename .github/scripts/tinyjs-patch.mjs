// What TinyJS lacks for backend/popover.ts to open the popover in the right place, and to
// tell the click that closes it from the one that opens it:
// - WebKit suspends a page 240 s after it was last on screen and hides what it drew, so
//   the popover would open as an empty panel: its page is left running
// - a click says where the icon was. Each display draws its own copy of the icon, and
//   tray.position() knows one of them only
// - a click says whether its own press already closed the popover. The press takes the
//   keyboard from it, which hides it; the release is the click, and must not open it again
// Remove this when the pinned TinyJS covers these.

/** Patch pinned TinyJS source, or fail when it no longer reads as expected. */
function replaceOnce(source, from, to) {
  if (source.split(from).length !== 2)
    throw new Error("The pinned TinyJS source no longer matches the patch");
  return source.replace(from, () => to);
}

const clickHelpers = `// --- Tor: what a click on the menu bar icon was

// When the mouse button last went down, in seconds since the Mac started
static double tiny_last_press() {
  return [NSProcessInfo processInfo].systemUptime -
         CGEventSourceSecondsSinceLastEventType(
             kCGEventSourceStateCombinedSessionState, kCGEventLeftMouseDown);
}

// The last press as the popover lost the keyboard. A click is told by comparing it
// with its own press: a quick tap is over before macOS reports the keyboard gone, so
// whether the button is still down says nothing.
static double g_popover_blur_press = -1;

static std::string tiny_rect_json(NSRect f) {
  CGFloat top = NSMaxY([[NSScreen screens][0] frame]);
  char buf[128];
  std::snprintf(buf, sizeof(buf),
                "{\\"x\\":%d,\\"y\\":%d,\\"width\\":%d,\\"height\\":%d}",
                (int)f.origin.x, (int)(top - NSMaxY(f)), (int)f.size.width,
                (int)f.size.height);
  return buf;
}

static std::string tiny_tray_click_json(id sender, NSEvent *ev) {
  NSWindow *icon = [(NSView *)sender window];
  NSRect rect = icon ? icon.frame : NSZeroRect;
  CGEventRef raw = ev && ev.type == NSEventTypeLeftMouseUp ? ev.CGEvent : NULL;
  if (raw) {
    CGPoint at = CGEventGetLocation(raw);
    NSPoint p =
        NSMakePoint(at.x, NSMaxY([[NSScreen screens][0] frame]) - at.y);
    // The frame is one display's copy of the icon: on another display, the click
    // itself says where the icon is
    if (!NSPointInRect(p, NSInsetRect(rect, -2, -2))) {
      for (NSScreen *screen in [NSScreen screens]) {
        if (!NSPointInRect(p, NSInsetRect(screen.frame, -2, -2)))
          continue;
        CGFloat bar = MAX(NSMaxY(screen.frame) - NSMaxY(screen.visibleFrame),
                          [NSStatusBar systemStatusBar].thickness);
        rect = NSMakeRect(p.x, NSMaxY(screen.frame) - bar, 0, bar);
        break;
      }
    }
  }
  // VoiceOver clicks without a press, so there is none to compare
  bool closing = raw && g_popover_blur_press >= 0 &&
                 std::fabs(tiny_last_press() - g_popover_blur_press) < 0.02;
  return std::string("{\\"rect\\":") +
         (NSHeight(rect) > 0 ? tiny_rect_json(rect) : "null") +
         ",\\"closing\\":" + (closing ? "true" : "false") + "}";
}

`;

/** native/launcher-macos.cc */
export function patchLauncher(source) {
  let patched = replaceOnce(
    source,
    "@implementation TinyMenuTarget\n",
    `${clickHelpers}@implementation TinyMenuTarget\n`,
  );
  patched = replaceOnce(
    patched,
    `  sock_write_line("TRAYCLICK");\n`,
    `  sock_write_line("TRAYCLICK " + tiny_tray_click_json(sender, ev));\n`,
  );
  patched = replaceOnce(
    patched,
    "    TinyWindow &tw = g_windows[req->id]; // create slot first (attach parks handler)\n",
    `    if (req->id == "popover")
      cfg.preferences.inactiveSchedulingPolicy = WKInactiveSchedulingPolicyNone;
    TinyWindow &tw = g_windows[req->id]; // create slot first (attach parks handler)
`,
  );
  return replaceOnce(
    patched,
    "                  bool moved = n.name == NSWindowDidMoveNotification;\n",
    `                  bool moved = n.name == NSWindowDidMoveNotification;
                  if (id == "popover" &&
                      n.name == NSWindowDidResignKeyNotification)
                    g_popover_blur_press = tiny_last_press();
`,
  );
}

/** runtime/bridge.js */
export function patchBridge(source) {
  return replaceOnce(
    source,
    `        } else if (line === 'TRAYCLICK') {
          push('trayclick', {});
          fire('onTray', onTray, null, app);`,
    `        } else if (line.startsWith('TRAYCLICK ')) {
          push('trayclick', {});
          fire('onTray', onTray, null, app, JSON.parse(line.slice(10)));`,
  );
}
