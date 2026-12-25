import { describe, expect, it } from "vitest";
import {
  isUpwardScrollKey,
  SCROLL_REPIN_THRESHOLD_PX,
  transitionOnJumpToBottom,
  transitionOnScrollPosition,
  transitionOnThreadChanged,
  transitionOnUserUpwardIntent,
} from "../src/lib/utils/scrollPin";

describe("scrollPin deterministic state machine", () => {
  it("detaches immediately on user upward intent and never re-pins while away from bottom", () => {
    let mode = transitionOnThreadChanged();
    expect(mode).toBe("pinned");

    mode = transitionOnUserUpwardIntent();
    expect(mode).toBe("userDetached");

    mode = transitionOnScrollPosition(mode, 420, 0);
    expect(mode).toBe("userDetached");

    mode = transitionOnScrollPosition(mode, 180, 40);
    expect(mode).toBe("userDetached");
  });

  it("stays pinned when content grows downward without upward scroll delta", () => {
    let mode = transitionOnThreadChanged();
    mode = transitionOnScrollPosition(mode, 120, 0);
    expect(mode).toBe("pinned");
    mode = transitionOnScrollPosition(mode, 240, 15);
    expect(mode).toBe("pinned");
  });

  it("detaches if pinned and scrolled upward past threshold, then re-pins at bottom", () => {
    let mode = transitionOnThreadChanged();
    mode = transitionOnScrollPosition(mode, SCROLL_REPIN_THRESHOLD_PX + 20, -12);
    expect(mode).toBe("userDetached");

    mode = transitionOnScrollPosition(mode, SCROLL_REPIN_THRESHOLD_PX, 20);
    expect(mode).toBe("pinned");
  });

  it("recognizes upward navigation keys and jump/thread transitions", () => {
    expect(isUpwardScrollKey("PageUp", false)).toBe(true);
    expect(isUpwardScrollKey("ArrowUp", false)).toBe(true);
    expect(isUpwardScrollKey("Home", false)).toBe(true);
    expect(isUpwardScrollKey(" ", true)).toBe(true);
    expect(isUpwardScrollKey(" ", false)).toBe(false);
    expect(isUpwardScrollKey("ArrowDown", false)).toBe(false);
    expect(transitionOnJumpToBottom()).toBe("pinned");
  });
});
