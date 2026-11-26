<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import Icon from "./Icon.svelte";

  let processLabel = $derived(appStore.status?.processState ?? "stopped");
  let isReady = $derived(processLabel === "ready");
  let isBusy = $derived(
    processLabel === "starting" ||
      processLabel === "initializing" ||
      processLabel === "restarting",
  );
  let threadTitle = $derived(
    appStore.activeThread?.summary.name?.trim() ||
      appStore.activeThread?.summary.preview?.trim() ||
      "Codex",
  );
  let diffCount = $derived(appStore.diffFileCount);

  function toggleInspector(): void {
    if (!appStore.activityOpen && diffCount > 0) {
      appStore.activityTab = "diffs";
    }
    appStore.activityOpen = !appStore.activityOpen;
  }

  function openPalette(): void {
    appStore.settingsOpen = false;
    appStore.diagnosticsOpen = false;
    appStore.hubOpen = false;
    appStore.commandPaletteOpen = true;
  }

  function openHub(): void {
    appStore.commandPaletteOpen = false;
    appStore.diagnosticsOpen = false;
    appStore.settingsOpen = false;
    appStore.hubOpen = true;
  }

  function openSettings(): void {
    appStore.commandPaletteOpen = false;
    appStore.diagnosticsOpen = false;
    appStore.hubOpen = false;
    appStore.settingsOpen = true;
  }
</script>

<header class="topbar">
  <div class="topbar-left">
    <button
      type="button"
      class="btn-icon"
      title="Toggle sidebar (Ctrl+B)"
      aria-label="Toggle sidebar"
      aria-pressed={appStore.sidebarOpen}
      onclick={() => void appStore.toggleSidebar()}
    >
      <Icon name="sidebar" size={16} />
    </button>

    <span class="bar-title">{threadTitle}</span>
  </div>

  <div class="topbar-right">
    <button
      type="button"
      class="status-indicator"
      title={`App Server: ${processLabel} — click to restart`}
      aria-label={`App Server status: ${processLabel}. Click to restart.`}
      onclick={() => appStore.restartServer()}
    >
      <span
        class="status-dot"
        class:ready={isReady}
        class:busy={isBusy}
        aria-hidden="true"
      ></span>
      {#if !isReady}
        <span class="status-text">{processLabel}</span>
      {/if}
    </button>

    <button
      type="button"
      class="inspector-btn"
      class:active={appStore.activityOpen}
      title="Diffs & Inspector (Ctrl+J)"
      aria-label={diffCount > 0
        ? `Toggle Diffs and Inspector (${diffCount} changed files)`
        : "Toggle Diffs and Inspector"}
      aria-pressed={appStore.activityOpen}
      onclick={toggleInspector}
    >
      <Icon name="activity" size={15} />
      <span class="inspector-label">Inspector</span>
      <span
        class="inspector-badge"
        class:empty={diffCount === 0}
        aria-hidden={diffCount === 0}
      >
        {diffCount}
      </span>
    </button>

    <button
      type="button"
      class="btn-icon"
      title="Command palette (Ctrl+K)"
      aria-label="Command palette"
      onclick={openPalette}
    >
      <Icon name="command" size={15} />
    </button>

    <button
      type="button"
      class="btn-icon"
      title="Workspace Hub (Ctrl+Shift+H)"
      aria-label="Workspace Hub"
      aria-pressed={appStore.hubOpen}
      onclick={openHub}
    >
      <Icon name="sparkles" size={15} />
    </button>

    <button
      type="button"
      class="btn-icon"
      title="Settings (Ctrl+,)"
      aria-label="Settings"
      onclick={openSettings}
    >
      <Icon name="settings" size={15} />
    </button>
  </div>
</header>

<style>
  .topbar {
    height: 46px;
    flex-shrink: 0;
    padding: 0 12px;
    border-bottom: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .topbar-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1;
  }

  .bar-title {
    font-size: var(--text-sm);
    font-weight: 500;
    letter-spacing: -0.01em;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .topbar-right {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .status-indicator {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    color: var(--text-muted);
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .status-indicator:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--text-muted);
    opacity: 0.6;
  }

  .status-dot.ready {
    background: var(--text-primary);
    opacity: 0.85;
  }

  .status-dot.busy {
    background: var(--text-secondary);
    opacity: 1;
    animation: pulse-dot 1.2s ease-in-out infinite;
  }

  .status-text {
    font-size: 0.72rem;
    letter-spacing: 0.01em;
  }

  .inspector-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 9px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-secondary);
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .inspector-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .inspector-btn.active {
    background: var(--bg-active);
    color: var(--text-primary);
  }

  .inspector-badge {
    min-width: 18px;
    height: 17px;
    padding: 0 5px;
    border-radius: var(--radius-pill);
    background: var(--accent-muted);
    border: 1px solid var(--border-default);
    font-family: var(--font-mono);
    font-size: 0.66rem;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-primary);
  }

  .inspector-badge.empty {
    visibility: hidden;
  }
</style>
