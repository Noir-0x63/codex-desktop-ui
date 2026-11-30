<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import { focusTrap } from "../utils/focusTrap";
  import Icon from "./Icon.svelte";

  let query = $state("");
  let activeIndex = $state(0);
  let itemEls: Record<number, HTMLButtonElement | null> = {};

  interface PaletteAction {
    id: string;
    label: string;
    hint?: string;
    run: () => void;
  }

  let actions = $derived<PaletteAction[]>([
    {
      id: "new-thread",
      label: "New Thread",
      hint: "Ctrl+N",
      run: () => void appStore.createThread(),
    },
    {
      id: "open-project",
      label: "Open Project Folder...",
      hint: "Ctrl+O",
      run: () => void appStore.pickProjectFolder(),
    },
    {
      id: "toggle-sidebar",
      label: "Toggle Sidebar",
      hint: "Ctrl+B",
      run: () => void appStore.toggleSidebar(),
    },
    {
      id: "toggle-activity",
      label: "Toggle Activity Panel",
      hint: "Ctrl+J",
      run: () => (appStore.activityOpen = !appStore.activityOpen),
    },
    {
      id: "interrupt",
      label: "Interrupt Active Turn",
      hint: "Esc",
      run: () => void appStore.interruptActiveTurn(),
    },
    {
      id: "restart",
      label: "Restart Codex App Server",
      run: () => void appStore.restartServer(),
    },
    {
      id: "diagnostics",
      label: "Export Sanitized Diagnostics",
      run: () => void appStore.loadDiagnostics(),
    },
    {
      id: "hub-open",
      label: "Open Codex Workspace Hub",
      hint: "Ctrl+Shift+H",
      run: () => (appStore.hubOpen = true),
    },
    {
      id: "hub-account",
      label: "Workspace Hub: Account, Auth & Rate Limits",
      run: () => {
        appStore.hubTab = "account";
        appStore.hubOpen = true;
      },
    },
    {
      id: "hub-skills",
      label: "Workspace Hub: Skills, Hooks & Apps",
      run: () => {
        appStore.hubTab = "skills";
        appStore.hubOpen = true;
      },
    },
    {
      id: "hub-mcp",
      label: "Workspace Hub: MCP Servers & Plugins",
      run: () => {
        appStore.hubTab = "mcp";
        appStore.hubOpen = true;
      },
    },
    {
      id: "hub-config",
      label: "Workspace Hub: Config & Experimental Features",
      run: () => {
        appStore.hubTab = "config";
        appStore.hubOpen = true;
      },
    },
    {
      id: "review-uncommitted",
      label: "Review Uncommitted Changes",
      run: () => void appStore.startReview({ type: "uncommittedChanges" }),
    },
    {
      id: "compact-thread",
      label: "Compact Active Thread Context",
      run: () => {
        const tid = appStore.activeThread?.summary.id;
        if (tid) {
          void appStore.compactThread(tid);
        }
      },
    },
    {
      id: "summarize-thread",
      label: "Summarize Active Thread",
      run: () => {
        const tid = appStore.activeThread?.summary.id;
        if (tid) {
          void appStore.summarizeThread(tid);
        }
      },
    },
    {
      id: "diff-remote",
      label: "Diff Workspace vs Remote Branch",
      run: () => {
        appStore.activityTab = "diffs";
        appStore.activityOpen = true;
        void appStore.fetchGitDiffToRemote();
      },
    },
    {
      id: "browse-files",
      label: "Browse Workspace Files",
      run: () => {
        appStore.activityTab = "files";
        appStore.activityOpen = true;
      },
    },
    {
      id: "preview-artifacts",
      label: "Open Artifact Preview",
      run: () => {
        appStore.activityTab = "preview";
        appStore.activityOpen = true;
      },
    },
    {
      id: "exec-panel",
      label: "Open Shell & Command Exec Runner",
      run: () => {
        appStore.activityTab = "subagents";
        appStore.activityOpen = true;
      },
    },
    {
      id: "settings",
      label: "Open Settings",
      hint: "Ctrl+,",
      run: () => (appStore.settingsOpen = true),
    },
    {
      id: "theme-dark",
      label: "Theme: Carbon Dark",
      run: () => void appStore.setTheme("dark"),
    },
    {
      id: "theme-light",
      label: "Theme: Light",
      run: () => void appStore.setTheme("light"),
    },
    {
      id: "theme-system",
      label: "Theme: System",
      run: () => void appStore.setTheme("system"),
    },
  ]);

  let filtered = $derived(
    actions.filter((a) => a.label.toLowerCase().includes(query.trim().toLowerCase())),
  );

  let activeItem = $derived(filtered[activeIndex]);

  $effect(() => {
    if (!appStore.commandPaletteOpen) {
      query = "";
      activeIndex = 0;
    }
  });

  $effect(() => {
    if (filtered.length === 0) {
      activeIndex = 0;
    } else if (activeIndex >= filtered.length) {
      activeIndex = filtered.length - 1;
    }
  });

  function close(): void {
    appStore.commandPaletteOpen = false;
    query = "";
    activeIndex = 0;
  }

  function execute(action: PaletteAction): void {
    close();
    action.run();
  }

  function registerItem(node: HTMLButtonElement, idx: number): { destroy: () => void } {
    itemEls[idx] = node;
    return {
      destroy: () => {
        if (itemEls[idx] === node) {
          delete itemEls[idx];
        }
      },
    };
  }

  function handleInputKeydown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length > 0) {
        activeIndex = (activeIndex + 1) % filtered.length;
        itemEls[activeIndex]?.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) {
        activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
        itemEls[activeIndex]?.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      activeIndex = 0;
      itemEls[0]?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      if (filtered.length > 0) {
        activeIndex = filtered.length - 1;
        itemEls[activeIndex]?.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const target = filtered[activeIndex] ?? filtered[0];
      if (target) execute(target);
    }
  }
</script>

{#if appStore.commandPaletteOpen}
  <div class="modal-backdrop" role="presentation" onclick={close}>
    <div
      use:focusTrap={{ active: appStore.commandPaletteOpen, onEscape: close }}
      class="modal-panel palette-panel"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-label="Command palette"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <div class="palette-search">
        <Icon name="search" size={15} />
        <input
          data-autofocus
          type="text"
          class="palette-input"
          placeholder="Type a command..."
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-listbox"
          aria-activedescendant={activeItem ? `palette-opt-${activeItem.id}` : undefined}
          bind:value={query}
          oninput={() => (activeIndex = 0)}
          onkeydown={handleInputKeydown}
        />
      </div>
      <div id="palette-listbox" class="palette-list" role="listbox">
        {#each filtered as item, idx (item.id)}
          <button
            use:registerItem={idx}
            id={`palette-opt-${item.id}`}
            type="button"
            role="option"
            aria-selected={activeIndex === idx}
            class="palette-item"
            class:active={activeIndex === idx}
            onmouseenter={() => (activeIndex = idx)}
            onclick={() => execute(item)}
          >
            <span>{item.label}</span>
            {#if item.hint}
              <kbd class="palette-kbd">{item.hint}</kbd>
            {/if}
          </button>
        {/each}
        {#if filtered.length === 0}
          <div class="palette-empty">No matching commands</div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .palette-panel {
    max-width: 500px;
    align-self: flex-start;
    margin-top: 10vh;
  }

  .palette-search {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border-subtle);
    color: var(--text-muted);
  }

  .palette-input {
    width: 100%;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-size: var(--text-sm);
  }

  .palette-input:focus {
    outline: none;
  }

  .palette-list {
    max-height: 320px;
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .palette-item {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    color: var(--text-primary);
    text-align: left;
    transition: background var(--dur-fast) var(--ease-out);
  }

  .palette-item:hover,
  .palette-item.active {
    background: var(--bg-hover);
  }

  .palette-kbd {
    font-family: var(--font-mono);
    font-size: 0.7rem;
    padding: 2px 6px;
    border-radius: 4px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    color: var(--text-muted);
  }

  .palette-empty {
    padding: 20px;
    text-align: center;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
</style>
