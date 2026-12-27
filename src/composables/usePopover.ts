import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import type { PopoverContent, PopoverDraw, PopoverShown } from "../../shared/types";

// macOS's own opening animation takes about 250 ms: the page's transitions stay out of it
const OPENING_MS = 300;

// The page's side of backend/popover.ts, which opens and closes the popover. While it is
// closed, this draws the snapshots the page is sent; once it is open, it lets the page animate.
export function usePopover(goHome: () => void, apply: (content: PopoverContent) => void) {
  // Off while hidden: transitions need animation frames, which a hidden page doesn't get, so
  // elements on their way out would pile up and all of it would play as the popover opens
  const animated = ref(!window.tiny);
  const viewKey = ref(0);
  // Plain CSS transitions as well (App.vue): one that began while hidden would start over as
  // the popover shows. Those still running end at once.
  watch(animated, (on) => document.documentElement.classList.toggle("no-transitions", !on), {
    immediate: true,
    flush: "sync",
  });

  /** Vue renders the live numbers in one pass and the query cache's in the next */
  async function rendered(): Promise<void> {
    await nextTick();
    await nextTick();
  }

  async function draw({ token, ...content }: PopoverDraw): Promise<void> {
    animated.value = false;
    goHome();
    apply(content);
    await rendered();
    // the popover closed just as these began to leave: only a new view gets rid of them
    if (document.querySelector('[class*="-leave-active"]')) {
      viewKey.value++;
      await rendered();
    }
    for (const el of document.querySelectorAll<HTMLElement>(".page")) el.scrollTop = 0;
    void document.body.offsetHeight; // lay it out now: hidden, nothing else would
    void window.tiny.api.call("popoverReady", { token });
  }

  let animateLater: ReturnType<typeof setTimeout> | undefined;
  function shown({ id, ...content }: PopoverShown): void {
    clearTimeout(animateLater);
    apply(content);
    // the second frame starts once the first is on screen
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        void window.tiny.api.call("popoverFirstFrame", { id });
        animateLater = setTimeout(() => (animated.value = true), OPENING_MS);
      }),
    );
  }

  let stop: (() => void)[] = [];
  onMounted(() => {
    if (!window.tiny) return;
    stop = [
      window.tiny.api.on("popover-draw", (snapshot: PopoverDraw) => {
        clearTimeout(animateLater);
        void draw(snapshot);
      }),
      window.tiny.api.on("popover-shown", shown),
    ];
  });
  onUnmounted(() => stop.forEach((off) => off()));

  return { animated, viewKey };
}
