import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { createPopover, popoverPosition, type Opening, type TrayClick } from "../backend/popover";
import type { PopoverContent } from "../shared/types";

type App = Parameters<typeof createPopover>[0];
type Screens = Parameters<typeof popoverPosition>[2];

const icon = { x: 1000, y: 0, width: 40, height: 24 };
const click: TrayClick = { rect: icon, closing: false };
// its press took the keyboard from the popover (.github/scripts/tinyjs-patch.mjs)
const closingClick: TrayClick = { rect: icon, closing: true };

// a 1500 wide screen with a menubar, and a taller one to its right with the cursor on it
const screens = [
  { id: 7, x: 0, y: 0, width: 1500, height: 930 },
  { id: 8, x: 1500, y: -200, width: 2000, height: 1330 },
].map((s) => ({ ...s, visible: { ...s, y: s.y + 30, height: s.height - 30 } })) as Screens;
const mouse = { x: 2400, y: 500, screen: { id: 8 } };

const content = { traffic: {}, apps: { period: "today", apps: [] } } as unknown as PopoverContent;

function setup({ pageAnswers = true } = {}) {
  const calls: string[] = [];
  const openings: Opening[] = [];
  const problems: string[] = [];
  const state = { exists: true, visible: false, place: null as number[] | null };
  const page = { answers: pageAnswers, asked: [] as number[] };
  const keyboard = (focused: boolean) => popover.keyboardChanged(focused);
  const win = {
    getState: async () => (state.exists ? { visible: state.visible } : null),
    setPosition: (x: number, y: number) => {
      state.place = [x, y];
    },
    show: () => {
      state.visible = true;
      calls.push("show");
      keyboard(true);
    },
    hide: () => {
      state.visible = false;
      calls.push("hide");
      keyboard(false);
    },
    close: () => {
      state.visible = false;
      calls.push("close");
    },
    push: (event: string, data: { token?: number; id?: number }) => {
      calls.push(event);
      if (event === "popover-draw") {
        page.asked.push(data.token!);
        if (page.answers) queueMicrotask(() => popover.drawn(data.token));
      } else if (page.answers) queueMicrotask(() => popover.firstFrame(data.id));
    },
    setAllSpaces: () => {},
    setLevel: () => {},
  };
  const app = {
    window: () => win,
    win: { open: (_id: string, options: { show: boolean }) => calls.push(`open:${options.show}`) },
    mousePosition: vi.fn(async () => mouse),
    screens: vi.fn(async () => screens),
  };
  const popover = createPopover(app as unknown as App, {
    window: {},
    content: () => content,
    onOpening: (opening) => openings.push(opening),
    onProblem: (problem) => problems.push(problem),
  });
  return { popover, app, calls, openings, problems, state, page, keyboard };
}
const draws = (calls: string[]) => calls.filter((call) => call === "popover-draw").length;
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** open for a while already, past the time of a double click */
async function opened(options?: Parameters<typeof setup>[0]) {
  const popover = setup(options);
  popover.popover.refresh();
  await pass(0);
  await popover.popover.toggle(click);
  await pass(1000);
  popover.calls.length = 0;
  return popover;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("where the popover opens", () => {
  test("under the icon that was clicked", () => {
    expect(popoverPosition(icon, mouse, screens)).toEqual({ x: 830, y: 28 });
  });
  test("under the click, on a display with its own copy of the icon", () => {
    const rect = { x: 3000, y: -200, width: 0, height: 30 };
    expect(popoverPosition(rect, mouse, screens)).toEqual({ x: 2810, y: -166 });
  });
  test("8 points from the edge of the display the icon is on", () => {
    expect(popoverPosition({ ...icon, x: 1440 }, mouse, screens)?.x).toBe(1500 - 380 - 8);
    expect(popoverPosition({ ...icon, x: 1500, y: -200 }, mouse, screens)?.x).toBe(1508);
  });
  test("under the cursor when the icon's place isn't known", () => {
    expect(popoverPosition(null, mouse, screens)).toEqual({ x: 2210, y: -166 });
  });
  test("where it last was when finding the place fails", async () => {
    const { popover, app, state, problems } = setup();
    app.screens.mockRejectedValue(new Error("no screens"));
    await popover.toggle(click);
    expect(state).toMatchObject({ visible: true, place: null });
    expect(problems).toHaveLength(1);
  });
});

describe("opening", () => {
  test("at once when the page drew less than 10 s ago", async () => {
    const { popover, calls, openings } = setup();
    popover.refresh();
    await pass(9000);
    calls.length = 0;
    await popover.toggle(click);
    expect(calls).toEqual(["popover-shown", "show"]);
    await pass(0);
    expect(openings).toEqual([{ shownMs: 0, firstFrameMs: 0, page: "ready", sinceLastMs: null }]);
  });

  test("after a new snapshot when the last one is older", async () => {
    const { popover, calls, openings } = setup();
    popover.refresh();
    await pass(10_000);
    calls.length = 0;
    await popover.toggle(click);
    expect(calls).toEqual(["popover-draw", "popover-shown", "show"]);
    await pass(0);
    expect(openings[0].page).toBe("waited");
  });

  test("after 200 ms at most when the page doesn't answer", async () => {
    const { popover, state, openings } = setup({ pageAnswers: false });
    void popover.toggle(click);
    await pass(199);
    expect(state.visible).toBe(false);
    await pass(1);
    expect(state.visible).toBe(true);
    await pass(5000);
    expect(openings[0]).toMatchObject({ firstFrameMs: null, page: "late" });
  });

  test("a second click during the wait doesn't cancel it", async () => {
    const { popover, state } = setup({ pageAnswers: false });
    void popover.toggle(click);
    await pass(100);
    void popover.toggle(click);
    await pass(5000);
    expect(state.visible).toBe(true);
  });
});

describe("closing", () => {
  test("a click elsewhere closes it, and the page goes back to the start", async () => {
    const { keyboard, calls } = await opened();
    keyboard(false);
    await pass(0);
    expect(calls).toEqual(["hide", "popover-draw"]);
  });

  test("a click on the icon closes it, once", async () => {
    const { popover, keyboard, calls, state } = await opened();
    keyboard(false); // the press
    await popover.toggle(closingClick); // the release
    expect(state.visible).toBe(false);
    expect(calls).toEqual(["hide", "popover-draw"]);
  });

  test("a click that didn't take the keyboard closes it too", async () => {
    const { popover, state } = await opened();
    await popover.toggle(click);
    expect(state.visible).toBe(false);
  });

  test("a click right after closing opens it again", async () => {
    const { popover, keyboard, state } = await opened();
    keyboard(false);
    await popover.toggle(closingClick);
    await pass(50);
    await popover.toggle(click);
    expect(state.visible).toBe(true);
    await pass(5000);
    expect(state.visible).toBe(true);
  });

  test.each([60, 250, 450])("a double click %i ms apart leaves it open", async (apart) => {
    const { popover, keyboard, state } = setup();
    await popover.toggle(click);
    await pass(apart);
    keyboard(false);
    await popover.toggle(closingClick);
    await pass(5000);
    expect(state.visible).toBe(true);
    // and it still notices a click elsewhere
    keyboard(false);
    expect(state.visible).toBe(false);
  });

  test("a click elsewhere right after opening closes it once it can't be a double click", async () => {
    const { popover, keyboard, state } = setup();
    await popover.toggle(click);
    await pass(100);
    keyboard(false);
    expect(state.visible).toBe(true);
    await pass(400);
    expect(state.visible).toBe(false);
  });

  test("a late page can't close a new opening or vouch for old numbers", async () => {
    const { popover, keyboard, page, state, openings } = await opened();
    page.answers = false;
    keyboard(false); // asks for a snapshot, and gets no answer yet
    void popover.toggle(click);
    await pass(200);
    expect(state.visible).toBe(true);
    popover.drawn(page.asked.at(-1));
    popover.firstFrame(1); // of the opening before
    await pass(5000);
    expect(state.visible).toBe(true);
    expect(openings.at(-1)).toMatchObject({ page: "late", firstFrameMs: null });
  });
});

describe("snapshots while closed", () => {
  test("one at a time", async () => {
    const { popover, page, calls } = setup({ pageAnswers: false });
    for (let i = 0; i < 100; i++) popover.refresh();
    expect(draws(calls)).toBe(1);
    popover.drawn(page.asked[0] + 1); // not what was asked
    popover.refresh();
    expect(draws(calls)).toBe(1);
    popover.drawn(page.asked[0]);
    popover.refresh();
    expect(draws(calls)).toBe(2);
  });

  test("none while open", async () => {
    const { popover, calls } = await opened();
    popover.refresh();
    expect(calls).toEqual([]);
  });

  test("after sleep, what was drawn or asked for before doesn't count", async () => {
    const { popover, page, calls, openings } = setup({ pageAnswers: false });
    popover.refresh();
    popover.invalidate(); // the Mac woke up
    popover.refresh();
    expect(draws(calls)).toBe(1);
    void popover.toggle(click);
    await pass(50);
    popover.drawn(page.asked[0]); // from before
    await pass(50);
    expect(calls).toEqual(["popover-draw", "popover-draw"]);
    popover.drawn(page.asked[1]);
    await pass(0);
    expect(calls.slice(2)).toEqual(["popover-shown", "show"]);
    await pass(5000);
    expect(openings[0].page).toBe("waited");
  });

  test("a page that loaded again is asked anew", async () => {
    const { popover, calls } = setup({ pageAnswers: false });
    popover.refresh();
    popover.pageLoaded();
    expect(draws(calls)).toBe(2);
  });
});

describe("the page crashing", () => {
  test("a new window is opened, hidden, once the old one is gone", async () => {
    const { popover, calls } = await opened();
    void popover.crashed();
    await pass(0);
    popover.refresh();
    expect(calls).toEqual(["close"]);
    popover.windowClosed();
    expect(calls).toEqual(["close", "open:false"]);
    expect(popover.isOpen()).toBe(false);
  });

  test("a click meanwhile opens the new page", async () => {
    const { popover, state, calls } = await opened();
    void popover.crashed();
    await pass(0);
    await popover.toggle(click);
    expect(calls).toEqual(["close"]);
    popover.windowClosed();
    popover.pageLoaded();
    await pass(0);
    expect(state.visible).toBe(true);
  });

  test("three times a minute at most", async () => {
    const { popover, calls } = setup();
    const crash = async () => {
      void popover.crashed();
      await pass(0);
      if (calls.at(-1) === "close") popover.windowClosed();
    };
    for (let i = 0; i < 5; i++) await crash();
    expect(calls.filter((call) => call === "open:false")).toHaveLength(3);
    await pass(60_000);
    expect(calls.at(-1)).toBe("close");
  });
});
