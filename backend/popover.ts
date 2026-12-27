// Opens and closes the popover. The backend alone does this, not the page: macOS slows a
// hidden page down, so nothing may wait on it for long once the user has clicked. While the
// popover is closed the page is sent a snapshot every few seconds and draws it, so opening
// only puts on screen what is already there.
import type { PopoverContent, PopoverDraw, PopoverShown } from "../shared/types";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** what a click on the menubar icon carries (.github/scripts/tinyjs-patch.mjs) */
export interface TrayClick {
  /** the icon clicked; no width when only the place of the click itself is known */
  rect: Rect | null;
  /** pressing the button took the keyboard from the popover, which closed it */
  closing: boolean;
}

/** Whether the page had drawn recent numbers when the icon was clicked, drew them while the
 *  popover waited, or was too late */
export type PageState = "ready" | "waited" | "late";
export interface Opening {
  /** from the click to the popover being shown */
  shownMs: number;
  /** from the click to the page's first frame; null if it never said so */
  firstFrameMs: number | null;
  page: PageState;
  /** since the opening before this one; null for the first */
  sinceLastMs: number | null;
}

export const POPOVER = { id: "popover", width: 380, height: 800 };
const EDGE = 8; // kept free on either side of the screen
const GAP = 4; // between the menubar and the popover

const FRESH_MS = 10_000; // a drawn snapshot older than this is replaced before showing
// The page normally drew long before the click. When it didn't, wait this long at most:
// it may be frozen, or have crashed.
const DRAW_WAIT_MS = 200;
// A second click this soon after opening is a double click (macOS's default), not a close
const DOUBLE_CLICK_MS = 500;
// A launcher that stops answering must not block later clicks
const ANSWER_WAIT_MS = 1000;
const FIRST_FRAME_WAIT_MS = 5000; // how long to listen for the page's first frame, for the log
const MAX_CRASHES = 3; // within CRASH_WINDOW_MS; after that, reopening waits its turn
const CRASH_WINDOW_MS = 60_000;
const KEEP_CLICK_MS = 2000; // a click during a crash opens the new page, unless it's long past

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const within = <T>(promise: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([promise, wait(ms).then(() => undefined)]);

/** Under the icon that was clicked, or under the cursor when its place isn't known. */
export function popoverPosition(
  icon: Rect | null,
  mouse: { x: number; screen: { id: number } },
  screens: TinyScreen[],
): { x: number; y: number } | null {
  const centerX = icon ? icon.x + icon.width / 2 : mouse.x;
  const screen =
    screens.find((s) =>
      icon
        ? centerX >= s.x && centerX < s.x + s.width && icon.y >= s.y && icon.y < s.y + s.height
        : s.id === mouse.screen.id,
    ) ?? screens[0];
  if (!screen) return null;
  const minX = screen.x + EDGE;
  const maxX = screen.x + screen.width - POPOVER.width - EDGE;
  return {
    x: Math.max(minX, Math.min(Math.round(centerX - POPOVER.width / 2), maxX)),
    y: Math.round(icon ? icon.y + icon.height : screen.visible.y) + GAP,
  };
}

export interface Popover {
  /** create the window, hidden */
  create(): void;
  /** the menubar icon was clicked */
  toggle(click?: TrayClick): Promise<void>;
  close(): void;
  isOpen(): boolean;
  /** draw the current numbers on the hidden page (called every few seconds) */
  refresh(): void;
  /** what the page drew is out of date whatever its age: the Mac slept */
  invalidate(): void;
  /** the page (re)loaded: it has drawn nothing yet */
  pageLoaded(): void;
  /** the page has drawn the snapshot with this token */
  drawn(token: unknown): void;
  /** the page's first frame since opening `id` is on screen */
  firstFrame(id: unknown): void;
  keyboardChanged(focused: boolean): void;
  crashed(): Promise<void>;
  windowClosed(): void;
}

export function createPopover(
  app: TinyApp,
  {
    window,
    content,
    onOpening = () => {},
    onProblem = () => {},
  }: {
    /** how the window is opened, again after a crash */
    window: TinyOpenWindowOptions;
    /** what the page shows right now */
    content: () => PopoverContent;
    onOpening?: (opening: Opening) => void;
    onProblem?: (message: string) => void;
  },
): Popover {
  const win = app.window(POPOVER.id);
  let open = false;
  let hasKeyboard = false;
  let shownAt = Number.NEGATIVE_INFINITY;
  let toggling = false;

  // ── what the page has drawn ──
  // One snapshot at a time: a hidden page is slow, and more would pile up behind it
  let token = 0;
  let unconfirmed: { token: number; sentAt: number; valid: boolean } | undefined;
  let drawnAt: number | null = null; // when the snapshot the page has drawn was taken
  let drawAgain = false;
  let onDrawn: (() => void) | undefined;

  const isFresh = () => drawnAt !== null && performance.now() - drawnAt < FRESH_MS;

  function draw(): void {
    if (unconfirmed) {
      if (!unconfirmed.valid) drawAgain = true;
      return;
    }
    drawAgain = false;
    unconfirmed = { token: ++token, sentAt: performance.now(), valid: true };
    win.push("popover-draw", { ...content(), token } satisfies PopoverDraw);
  }

  function invalidate(): void {
    drawnAt = null;
    if (unconfirmed) unconfirmed.valid = false;
  }

  function forgetPage(): void {
    drawnAt = null;
    unconfirmed = undefined;
    drawAgain = false;
  }

  function drawn(confirmed: unknown): void {
    if (!unconfirmed || confirmed !== unconfirmed.token) return;
    if (unconfirmed.valid) drawnAt = unconfirmed.sentAt;
    unconfirmed = undefined;
    if (drawAgain && !open) draw();
    if (drawnAt !== null) onDrawn?.();
  }

  async function pageReady(): Promise<PageState> {
    if (isFresh()) return "ready";
    const ready = new Promise<PageState>((resolve) => {
      onDrawn = () => resolve("waited");
    });
    draw();
    const state = await within(ready, DRAW_WAIT_MS);
    onDrawn = undefined;
    return state ?? "late";
  }

  // ── opening and closing ──
  let openingId = 0;
  let lastOpening: number | null = null; // wall clock: it has to count the time asleep
  let onFirstFrame: (() => void) | undefined;

  async function findPlace(click?: TrayClick): Promise<{ x: number; y: number } | null> {
    try {
      const answers = Promise.all([app.mousePosition(), app.screens()]);
      const found = await within(answers, ANSWER_WAIT_MS);
      if (!found) throw new Error("no answer");
      return popoverPosition(click?.rect ?? null, ...found);
    } catch (err) {
      onProblem(`could not place the popover: ${String(err)}`);
      return null;
    }
  }

  const tellShown = (): void =>
    win.push("popover-shown", { ...content(), id: openingId } satisfies PopoverShown);

  async function show(clickedAt: number, click?: TrayClick): Promise<void> {
    const elapsed = () => Math.round(performance.now() - clickedAt);
    const [place, page] = await Promise.all([findPlace(click), pageReady()]);
    if (reopening) return keepClick(click); // the page crashed meanwhile
    openingId++;
    const firstFrame = new Promise<number>((resolve) => {
      onFirstFrame = () => resolve(elapsed());
    });
    // before the window shows, so that its first frame already has the latest numbers
    tellShown();
    // opening where it last was beats not opening
    if (place) win.setPosition(place.x, place.y);
    win.show();
    open = true;
    shownAt = performance.now();
    const shownMs = elapsed();

    const now = Date.now();
    const sinceLastMs = lastOpening === null ? null : now - lastOpening;
    lastOpening = now;
    void within(firstFrame, FIRST_FRAME_WAIT_MS).then((ms) =>
      onOpening({ shownMs, firstFrameMs: ms ?? null, page, sinceLastMs }),
    );
  }

  function close(): void {
    open = false;
    shownAt = Number.NEGATIVE_INFINITY;
    win.hide({ app: false });
    // back to the home page, drawn while hidden: reopening never shows the old one
    invalidate();
    draw();
  }

  async function toggle(click?: TrayClick): Promise<void> {
    if (toggling) return; // a second click while the first opens it: a double click
    if (reopening) return keepClick(click);
    toggling = true;
    const clickedAt = performance.now();
    try {
      if (clickedAt - shownAt < DOUBLE_CLICK_MS) {
        // The click took the keyboard, without which the popover wouldn't notice a click
        // elsewhere: give it back
        win.show();
        return;
      }
      const state = await within(win.getState(), ANSWER_WAIT_MS);
      if (state?.visible) close();
      else if (!click?.closing) await show(clickedAt, click);
    } finally {
      toggling = false;
    }
  }

  // The popover closes when it loses the keyboard: a click elsewhere, or the press of a
  // click on the menubar icon
  async function keyboardLost(): Promise<void> {
    // It may be the second press of a double click, which gives the keyboard back
    const opening = shownAt;
    const doubleClickLeft = opening + DOUBLE_CLICK_MS - performance.now();
    if (doubleClickLeft > 0) {
      await wait(doubleClickLeft);
      if (hasKeyboard || shownAt !== opening) return;
    }
    if (open) close();
  }

  // ── the page crashing ──
  // The page also draws the menubar icon, so a crash left alone freezes that too
  let crashes: number[] = [];
  let reopening = false;
  let keptClick: { at: number; click?: TrayClick } | undefined;

  function keepClick(click?: TrayClick): void {
    keptClick = { at: performance.now(), click };
  }

  function pageLoaded(): void {
    forgetPage();
    const kept = keptClick;
    keptClick = undefined;
    if (open) tellShown();
    else if (kept && performance.now() - kept.at < KEEP_CLICK_MS) void toggle(kept.click);
    else draw();
  }

  function create(): void {
    app.win.open(POPOVER.id, { ...window, show: false });
    // open on the current Space, over full-screen apps too, instead of switching Spaces
    win.setAllSpaces(true);
    // stay above other apps' windows until hidden: a normal-level panel can drop behind the
    // app that just took focus
    win.setLevel("floating");
  }

  function reopen(): void {
    if (!reopening) return;
    reopening = false;
    create();
  }

  async function crashed(): Promise<void> {
    if (reopening) return;
    reopening = true;
    open = false;
    shownAt = Number.NEGATIVE_INFINITY;
    forgetPage();
    const now = performance.now();
    crashes = crashes.filter((at) => now - at < CRASH_WINDOW_MS);
    onProblem("the popover's page crashed");
    if (crashes.length >= MAX_CRASHES) await wait(crashes[0] + CRASH_WINDOW_MS - now);
    crashes.push(performance.now());
    // Opening an id that still exists only brings that window to the front: the new one is
    // opened by windowClosed()
    win.close();
  }

  return {
    create,
    toggle,
    close,
    isOpen: () => open,
    refresh: () => {
      if (!open && !toggling && !reopening) draw();
    },
    invalidate,
    pageLoaded,
    drawn,
    firstFrame: (id) => {
      if (id === openingId) onFirstFrame?.();
    },
    keyboardChanged: (focused) => {
      hasKeyboard = focused;
      if (!focused && open) void keyboardLost();
    },
    crashed,
    windowClosed: reopen,
  };
}
