export type ScrollPinMode = "pinned" | "userDetached";

export const SCROLL_REPIN_THRESHOLD_PX = 24;

const UPWARD_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);

export function isUpwardScrollKey(key: string, shiftKey: boolean): boolean {
  if (UPWARD_KEYS.has(key)) return true;
  if (key === " " && shiftKey) return true;
  return false;
}

export function transitionOnUserUpwardIntent(): ScrollPinMode {
  return "userDetached";
}

export function transitionOnJumpToBottom(): ScrollPinMode {
  return "pinned";
}

export function transitionOnThreadChanged(): ScrollPinMode {
  return "pinned";
}

export function transitionOnScrollPosition(
  current: ScrollPinMode,
  distanceFromBottom: number,
  scrollDeltaY: number,
): ScrollPinMode {
  if (distanceFromBottom <= SCROLL_REPIN_THRESHOLD_PX) {
    return "pinned";
  }
  if (current === "pinned" && scrollDeltaY < 0) {
    return "userDetached";
  }
  return current;
}
