<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import {
    isUpwardScrollKey,
    transitionOnJumpToBottom,
    transitionOnScrollPosition,
    transitionOnThreadChanged,
    transitionOnUserUpwardIntent,
    type ScrollPinMode,
  } from "../utils/scrollPin";
  import ApprovalBanner from "./ApprovalBanner.svelte";
  import Composer from "./Composer.svelte";
  import Icon from "./Icon.svelte";
  import OnboardingEmpty from "./OnboardingEmpty.svelte";
  import TurnCard from "./TurnCard.svelte";

  let scrollEl = $state<HTMLDivElement | null>(null);
  let turnsInnerEl = $state<HTMLDivElement | null>(null);
  let scrollMode = $state<ScrollPinMode>("pinned");
  let lastThreadId = $state<string | undefined>(undefined);
  let lastScrollTop = 0;
  let pendingPinRaf: number | null = null;

  let activeThreadApprovals = $derived(
    appStore.pendingApprovals.filter(
      (a) => !appStore.activeThread || a.threadId === appStore.activeThread.summary.id,
    ),
  );

  let showComposer = $derived(
    Boolean(appStore.status?.installed && appStore.settings.activeProject),
  );

  function prefersReducedMotion(): boolean {
    if (typeof document === "undefined") return false;
    if (document.documentElement.getAttribute("data-reduced-motion") === "true") return true;
    return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function cancelPendingPin(): void {
    if (pendingPinRaf !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(pendingPinRaf);
      pendingPinRaf = null;
    }
  }

  function schedulePinToBottom(): void {
    if (scrollMode !== "pinned" || !scrollEl) return;
    if (pendingPinRaf !== null) return;
    if (typeof requestAnimationFrame !== "function") {
      scrollEl.scrollTop = scrollEl.scrollHeight;
      lastScrollTop = scrollEl.scrollTop;
      return;
    }
    pendingPinRaf = requestAnimationFrame(() => {
      pendingPinRaf = null;
      if (scrollMode !== "pinned" || !scrollEl) return;
      scrollEl.scrollTop = scrollEl.scrollHeight;
      lastScrollTop = scrollEl.scrollTop;
    });
  }

  function detachByUserIntent(): void {
    cancelPendingPin();
    scrollMode = transitionOnUserUpwardIntent();
  }

  function handleScroll(): void {
    if (!scrollEl) return;
    const currentTop = scrollEl.scrollTop;
    const deltaY = currentTop - lastScrollTop;
    lastScrollTop = currentTop;
    const distance = scrollEl.scrollHeight - currentTop - scrollEl.clientHeight;
    scrollMode = transitionOnScrollPosition(scrollMode, distance, deltaY);
  }

  function jumpToBottom(): void {
    if (!scrollEl) return;
    cancelPendingPin();
    scrollMode = transitionOnJumpToBottom();
    const reduced = prefersReducedMotion();
    scrollEl.scrollTo({
      top: scrollEl.scrollHeight,
      behavior: reduced ? "auto" : "smooth",
    });
  }

  $effect(() => {
    const el = scrollEl;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        detachByUserIntent();
      }
    };

    const onTouchStart = () => {
      detachByUserIntent();
    };

    const onPointerDown = (event: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      if (event.clientX >= rect.right - 20) {
        detachByUserIntent();
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (isUpwardScrollKey(event.key, event.shiftKey)) {
        detachByUserIntent();
      }
    };

    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("pointerdown", onPointerDown, { passive: true });
    el.addEventListener("keydown", onKeyDown);

    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("keydown", onKeyDown);
      cancelPendingPin();
    };
  });

  $effect(() => {
    const currentId = appStore.activeThread?.summary.id;
    if (currentId !== lastThreadId) {
      lastThreadId = currentId;
      scrollMode = transitionOnThreadChanged();
      lastScrollTop = 0;
      schedulePinToBottom();
    }
  });

  $effect(() => {
    const el = turnsInnerEl;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (scrollMode === "pinned") {
        schedulePinToBottom();
      }
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  });
</script>

<main class="conversation-pane">
  {#if appStore.uiError}
    <div class="error-banner" role="alert">
      <div class="error-content">
        <Icon name="warning" size={15} />
        <div>
          <div class="error-msg">{appStore.uiError.message}</div>
          <div class="error-hint">{appStore.uiError.recoveryHint}</div>
        </div>
      </div>
      <div class="error-actions">
        <button type="button" class="btn" onclick={() => appStore.restartServer()}>
          Restart Server
        </button>
        <button
          type="button"
          class="btn-icon"
          aria-label="Dismiss error"
          onclick={() => (appStore.uiError = null)}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
    </div>
  {/if}

  <div class="scroll-stage">
    {#if appStore.threadLoading && appStore.activeThread}
      <div class="thread-loading-bar" role="status" aria-live="polite">
        <span class="thread-loading-pulse" aria-hidden="true"></span>
        <span>
          {appStore.threadLoadKind === "create"
            ? "Creating thread..."
            : appStore.threadLoadKind === "fork"
              ? "Forking thread..."
              : "Loading thread..."}
        </span>
      </div>
    {/if}

    {#if !appStore.activeThread && appStore.threadLoading}
      <div class="thread-skeleton" role="status" aria-live="polite" aria-label="Loading thread">
        <div class="skeleton-line short"></div>
        <div class="skeleton-line"></div>
        <div class="skeleton-line medium"></div>
      </div>
    {:else if !appStore.activeThread}
      <OnboardingEmpty />
    {:else}
      <div
        class="turns-scroll"
        class:with-composer={showComposer}
        bind:this={scrollEl}
        onscroll={handleScroll}
      >
        <div class="turns-inner" bind:this={turnsInnerEl}>
          {#if appStore.activeThread.turns.length === 0}
            <div class="thread-start-empty">
              Send a prompt below to start working in <code>{appStore.activeThread.summary.cwd}</code>.
            </div>
          {/if}

          {#each appStore.activeThread.turns as turn, idx (turn.id)}
            <TurnCard {turn} index={idx} />
          {/each}
        </div>
      </div>

      {#if scrollMode === "userDetached"}
        <button
          type="button"
          class="jump-pill"
          class:above-composer={showComposer}
          onclick={jumpToBottom}
          aria-label="Jump to latest message"
        >
          <Icon name="arrow-down" size={13} />
          <span>Latest</span>
        </button>
      {/if}
    {/if}

    {#if showComposer}
      <div class="bottom-fade" aria-hidden="true"></div>
      <div class="floating-composer">
        <Composer />
      </div>
    {/if}
  </div>

  {#if appStore.activeThread && activeThreadApprovals.length > 0}
    <div class="approval-dock" role="region" aria-label="Pending approvals">
      <div class="approval-dock-inner">
        {#each activeThreadApprovals as approval (approval.requestId)}
          <ApprovalBanner {approval} />
        {/each}
      </div>
    </div>
  {/if}
</main>

<style>
  .conversation-pane {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--bg-canvas);
    overflow: hidden;
  }

  .scroll-stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .error-banner {
    margin: 10px 20px 0;
    padding: 10px 14px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    animation: slide-up var(--dur-fast) var(--ease-out);
  }

  .error-content {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    min-width: 0;
  }

  .error-msg {
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--text-primary);
  }

  .error-hint {
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .error-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .turns-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 8px 20px 28px;
  }

  .turns-scroll.with-composer {
    padding-bottom: 144px;
  }

  .turns-inner {
    max-width: 820px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
  }

  .thread-start-empty {
    padding: 48px 16px;
    text-align: center;
    font-size: var(--text-sm);
    color: var(--text-muted);
  }

  .thread-start-empty code {
    font-family: var(--font-mono);
    color: var(--text-secondary);
  }

  .bottom-fade {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 112px;
    background: linear-gradient(to top, var(--bg-canvas) 22%, transparent 100%);
    pointer-events: none;
    z-index: 15;
  }

  .floating-composer {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    z-index: 25;
    pointer-events: none;
  }

  .approval-dock {
    flex-shrink: 0;
    max-height: 40vh;
    overflow-y: auto;
    padding: 10px 20px 14px;
    border-top: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    z-index: 26;
  }

  .approval-dock-inner {
    max-width: 820px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .jump-pill {
    position: absolute;
    bottom: 18px;
    left: 0;
    right: 0;
    margin-inline: auto;
    width: fit-content;
    height: 30px;
    padding: 0 12px;
    border-radius: var(--radius-pill);
    background: var(--bg-glass-strong);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    border: 1px solid var(--border-default);
    box-shadow: var(--shadow-md);
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--text-xs);
    color: var(--text-primary);
    z-index: 26;
    animation: pop-in var(--dur-fast) var(--ease-out);
  }

  .jump-pill.above-composer {
    bottom: 124px;
  }
  .thread-loading-bar {
    position: absolute;
    top: 10px;
    right: 20px;
    z-index: 6;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    pointer-events: none;
  }

  .thread-loading-pulse {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--text-primary);
    animation: pulse-dot 1.1s ease-in-out infinite;
  }

  .thread-skeleton {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 12px;
    max-width: 680px;
    width: 100%;
    margin: 0 auto;
    padding: 32px 24px;
  }

  .skeleton-line {
    height: 12px;
    width: 100%;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    opacity: 0.7;
  }

  .skeleton-line.short {
    width: 38%;
  }

  .skeleton-line.medium {
    width: 66%;
  }
</style>
