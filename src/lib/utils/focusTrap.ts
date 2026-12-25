import { registerEscapeHandler } from "./escapeStack";

let focusTrapSeq = 0;

export interface FocusTrapOptions {
  active?: boolean;
  onEscape?: () => void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

export function focusTrap(
  node: HTMLElement,
  initialOptions: FocusTrapOptions = {},
): { update: (next: FocusTrapOptions) => void; destroy: () => void } {
  let active = initialOptions.active ?? true;
  let onEscape = initialOptions.onEscape;
  let previousFocus: HTMLElement | null = null;
  let activated = false;
  const trapId = `focus-trap-${++focusTrapSeq}`;
  let unregisterEscape: (() => void) | null = null;

  function focusInitial(): void {
    const autoTarget = node.querySelector<HTMLElement>("[data-autofocus]");
    if (autoTarget) {
      autoTarget.focus();
      return;
    }
    const items = getFocusableElements(node);
    const first = items[0] ?? node;
    first.focus();
  }

  function activate(): void {
    if (activated) return;
    activated = true;
    if (onEscape) {
      unregisterEscape = registerEscapeHandler(trapId, () => onEscape?.());
    }
    previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    queueMicrotask(() => {
      if (active) {
        focusInitial();
      }
    });
  }

  function restoreFocus(): void {
    if (!activated) return;
    activated = false;
    if (unregisterEscape) {
      unregisterEscape();
      unregisterEscape = null;
    }
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus();
    }
    previousFocus = null;
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (!active) return;

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onEscape?.();
      return;
    }

    if (event.key !== "Tab") return;

    const focusables = getFocusableElements(node);
    if (focusables.length === 0) {
      event.preventDefault();
      node.focus();
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const current = document.activeElement;

    if (event.shiftKey) {
      if (current === first || current === node || !node.contains(current)) {
        event.preventDefault();
        last?.focus();
      }
    } else if (current === last || !node.contains(current)) {
      event.preventDefault();
      first?.focus();
    }
  }

  node.addEventListener("keydown", handleKeydown);
  if (active) {
    activate();
  }

  return {
    update(next: FocusTrapOptions): void {
      onEscape = next.onEscape;
      const nextActive = next.active ?? true;
      if (nextActive && !active) {
        active = true;
        activate();
      } else if (!nextActive && active) {
        active = false;
        restoreFocus();
      }
    },
    destroy(): void {
      node.removeEventListener("keydown", handleKeydown);
      restoreFocus();
    },
  };
}
