import { describe, expect, it, vi } from "vitest";
import {
  clearEscapeStack,
  dismissTopEscapeHandler,
  getEscapeStackSize,
  registerEscapeHandler,
} from "../src/lib/utils/escapeStack";

describe("escapeStack LIFO overlay coordination", () => {
  it("dismisses overlays in strict LIFO order and returns false when empty", () => {
    clearEscapeStack();
    const order: string[] = [];
    registerEscapeHandler("modal", () => order.push("modal"));
    registerEscapeHandler("popover", () => order.push("popover"));
    expect(getEscapeStackSize()).toBe(2);

    expect(dismissTopEscapeHandler()).toBe(true);
    expect(order).toEqual(["popover"]);
    expect(dismissTopEscapeHandler()).toBe(true);
    expect(order).toEqual(["popover", "modal"]);
    expect(dismissTopEscapeHandler()).toBe(false);
  });

  it("supports explicit unregistering and re-registering existing ids to top", () => {
    clearEscapeStack();
    const first = vi.fn();
    const second = vi.fn();
    const unregisterFirst = registerEscapeHandler("a", first);
    registerEscapeHandler("b", second);
    unregisterFirst();

    expect(getEscapeStackSize()).toBe(1);
    expect(dismissTopEscapeHandler()).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});
