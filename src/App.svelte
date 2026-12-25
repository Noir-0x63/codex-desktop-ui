<script lang="ts">
  import { onMount } from "svelte";
  import ConversationView from "./lib/components/ConversationView.svelte";
  import Sidebar from "./lib/components/Sidebar.svelte";
  import TopBar from "./lib/components/TopBar.svelte";
  import { appStore } from "./lib/stores/app.svelte";
  import { dismissTopEscapeHandler } from "./lib/utils/escapeStack";

  let activityPanelPromise: Promise<typeof import("./lib/components/ActivityPanel.svelte")> | null = null;
  let commandPalettePromise: Promise<typeof import("./lib/components/CommandPalette.svelte")> | null = null;
  let settingsModalPromise: Promise<typeof import("./lib/components/SettingsModal.svelte")> | null = null;
  let diagnosticsModalPromise: Promise<typeof import("./lib/components/DiagnosticsModal.svelte")> | null = null;
  let workspaceHubPromise: Promise<typeof import("./lib/components/WorkspaceHubModal.svelte")> | null = null;
  let mediaPreviewPromise: Promise<typeof import("./lib/components/MediaPreviewModal.svelte")> | null = null;

  function loadActivityPanel() {
    if (!activityPanelPromise) {
      activityPanelPromise = import("./lib/components/ActivityPanel.svelte");
    }
    return activityPanelPromise;
  }

  function loadCommandPalette() {
    if (!commandPalettePromise) {
      commandPalettePromise = import("./lib/components/CommandPalette.svelte");
    }
    return commandPalettePromise;
  }

  function loadSettingsModal() {
    if (!settingsModalPromise) {
      settingsModalPromise = import("./lib/components/SettingsModal.svelte");
    }
    return settingsModalPromise;
  }

  function loadDiagnosticsModal() {
    if (!diagnosticsModalPromise) {
      diagnosticsModalPromise = import("./lib/components/DiagnosticsModal.svelte");
    }
    return diagnosticsModalPromise;
  }

  function loadWorkspaceHubModal() {
    if (!workspaceHubPromise) {
      workspaceHubPromise = import("./lib/components/WorkspaceHubModal.svelte");
    }
    return workspaceHubPromise;
  }

  function loadMediaPreviewModal() {
    if (!mediaPreviewPromise) {
      mediaPreviewPromise = import("./lib/components/MediaPreviewModal.svelte");
    }
    return mediaPreviewPromise;
  }

  onMount(() => {
    void appStore.bootstrap();
  });

  function closeAllModals(): void {
    appStore.commandPaletteOpen = false;
    appStore.settingsOpen = false;
    appStore.diagnosticsOpen = false;
    appStore.hubOpen = false;
    appStore.mediaPreview = null;
  }

  function handleGlobalKeydown(event: KeyboardEvent): void {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.shiftKey && event.key.toLowerCase() === "h") {
      event.preventDefault();
      const next = !appStore.hubOpen;
      closeAllModals();
      appStore.hubOpen = next;
      return;
    }
    if (mod && event.key.toLowerCase() === "k") {
      event.preventDefault();
      const next = !appStore.commandPaletteOpen;
      closeAllModals();
      appStore.commandPaletteOpen = next;
      return;
    }
    if (mod && event.key.toLowerCase() === "b") {
      event.preventDefault();
      void appStore.toggleSidebar();
      return;
    }
    if (mod && event.key.toLowerCase() === "j") {
      event.preventDefault();
      appStore.activityOpen = !appStore.activityOpen;
      return;
    }
    if (mod && event.key.toLowerCase() === "n") {
      event.preventDefault();
      void appStore.createThread();
      return;
    }
    if (mod && event.key.toLowerCase() === "o") {
      event.preventDefault();
      void appStore.pickProjectFolder();
      return;
    }
    if (mod && event.key === ",") {
      event.preventDefault();
      const next = !appStore.settingsOpen;
      closeAllModals();
      appStore.settingsOpen = next;
      return;
    }
    if (event.key === "Escape") {
      if (dismissTopEscapeHandler()) {
        event.preventDefault();
        return;
      }
      if (appStore.mediaPreview) {
        appStore.mediaPreview = null;
      } else if (appStore.commandPaletteOpen) {
        appStore.commandPaletteOpen = false;
      } else if (appStore.hubOpen) {
        appStore.hubOpen = false;
      } else if (appStore.settingsOpen) {
        appStore.settingsOpen = false;
      } else if (appStore.diagnosticsOpen) {
        appStore.diagnosticsOpen = false;
      } else if (
        appStore.activeTurn &&
        (appStore.activeTurn.state === "running" || appStore.activeTurn.state === "pending")
      ) {
        void appStore.interruptActiveTurn();
      }
    }
  }
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

<div class="app-shell">
  <TopBar />

  <div class="workspace-grid">
    <div
      class="drawer-left"
      class:open={appStore.sidebarOpen}
      inert={!appStore.sidebarOpen}
      aria-hidden={!appStore.sidebarOpen}
    >
      <Sidebar />
    </div>

    <ConversationView />

    <div
      class="drawer-right"
      class:open={appStore.activityOpen}
      inert={!appStore.activityOpen}
      aria-hidden={!appStore.activityOpen}
    >
      {#if appStore.activityOpen}
        {#await loadActivityPanel() then { default: ActivityPanel }}
          <ActivityPanel />
        {/await}
      {/if}
    </div>
  </div>
</div>

{#if appStore.commandPaletteOpen}
  {#await loadCommandPalette() then { default: CommandPalette }}
    <CommandPalette />
  {/await}
{/if}
{#if appStore.settingsOpen}
  {#await loadSettingsModal() then { default: SettingsModal }}
    <SettingsModal />
  {/await}
{/if}
{#if appStore.diagnosticsOpen}
  {#await loadDiagnosticsModal() then { default: DiagnosticsModal }}
    <DiagnosticsModal />
  {/await}
{/if}
{#if appStore.hubOpen}
  {#await loadWorkspaceHubModal() then { default: WorkspaceHubModal }}
    <WorkspaceHubModal />
  {/await}
{/if}
{#if appStore.mediaPreview}
  {#await loadMediaPreviewModal() then { default: MediaPreviewModal }}
    <MediaPreviewModal />
  {/await}
{/if}

<style>
  .app-shell {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--bg-canvas);
    overflow: hidden;
  }

  .workspace-grid {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .drawer-left,
  .drawer-right {
    overflow: hidden;
    flex-shrink: 0;
    contain: layout style;
    transition:
      opacity var(--dur-base) var(--ease-out),
      transform var(--dur-base) var(--ease-out),
      visibility var(--dur-base) var(--ease-out);
  }

  .drawer-left {
    width: 0;
    opacity: 0;
    visibility: hidden;
  }

  .drawer-left.open {
    width: 268px;
    opacity: 1;
    visibility: visible;
  }

  .drawer-right {
    width: 0;
    opacity: 0;
    visibility: hidden;
  }

  .drawer-right.open {
    width: 348px;
    opacity: 1;
    visibility: visible;
  }

  @media (max-width: 1040px) {
    .drawer-left {
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 268px;
      z-index: 32;
      transform: translateX(-100%);
      box-shadow: var(--shadow-lg);
      pointer-events: none;
    }

    .drawer-left.open {
      transform: translateX(0);
      pointer-events: auto;
    }

    .drawer-right {
      position: absolute;
      right: 0;
      top: 0;
      bottom: 0;
      width: 348px;
      max-width: calc(100vw - 24px);
      z-index: 32;
      transform: translateX(100%);
      box-shadow: var(--shadow-lg);
      pointer-events: none;
    }

    .drawer-right.open {
      transform: translateX(0);
      pointer-events: auto;
    }
  }
</style>
