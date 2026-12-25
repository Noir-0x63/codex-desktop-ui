<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import type { ThreadSummary } from "../types/domain";
  import { basename, formatRelativeTime } from "../utils/format";
  import { focusTrap } from "../utils/focusTrap";
  import ConfirmModal from "./ConfirmModal.svelte";
  import Icon from "./Icon.svelte";

  let projectMenuOpen = $state(false);
  let openThreadMenuId = $state<string | null>(null);
  let menuCoords = $state<{ top: number; left: number; flipUp: boolean }>({
    top: 0,
    left: 0,
    flipUp: false,
  });
  let editingThreadId = $state<string | null>(null);
  let editingName = $state("");
  let renameInputEl = $state<HTMLInputElement | null>(null);
  let deleteTarget = $state<ThreadSummary | null>(null);
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let showNewSectionInput = $state(false);
  let newSectionName = $state("");
  let goalModalThread = $state<ThreadSummary | null>(null);
  let goalObjective = $state("");
  let goalTokenBudget = $state("");
  let sectionPickerThread = $state<ThreadSummary | null>(null);

  let visibleThreads = $derived(
    appStore.activeSectionFilter
      ? appStore.threads.filter((t) => t.sectionId === appStore.activeSectionFilter)
      : appStore.threads,
  );

  function openGoalModal(t: ThreadSummary): void {
    const existing = appStore.threadGoals[t.id];
    goalObjective = existing?.objective ?? "";
    goalTokenBudget = existing?.tokenBudget ? String(existing.tokenBudget) : "";
    goalModalThread = t;
  }

  async function saveThreadGoal(): Promise<void> {
    if (!goalModalThread) return;
    const tid = goalModalThread.id;
    const objective = goalObjective.trim();
    const parsedBudget = Number.parseInt(goalTokenBudget.trim(), 10);
    const budget = Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : null;
    goalModalThread = null;
    if (objective) {
      await appStore.setThreadGoal(tid, objective, budget);
    } else {
      await appStore.clearThreadGoal(tid);
    }
  }

  async function submitNewSection(): Promise<void> {
    const name = newSectionName.trim();
    showNewSectionInput = false;
    newSectionName = "";
    if (!name) return;
    await appStore.createSection(name);
  }

  $effect(() => {
    if (editingThreadId && renameInputEl) {
      queueMicrotask(() => renameInputEl?.focus());
    }
  });

  function onSearchInput(val: string): void {
    appStore.searchQuery = val;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      void appStore.refreshThreads(true);
    }, 240);
  }

  function startRename(t: ThreadSummary): void {
    openThreadMenuId = null;
    editingThreadId = t.id;
    editingName = t.name ?? t.preview;
  }

  async function commitRename(): Promise<void> {
    if (!editingThreadId) return;
    const id = editingThreadId;
    const name = editingName;
    editingThreadId = null;
    await appStore.renameThread(id, name);
  }

  function threadTitle(t: ThreadSummary): string {
    return t.name?.trim() || t.preview?.trim() || "Untitled thread";
  }

  function toggleThreadMenu(threadId: string, event: MouseEvent): void {
    event.stopPropagation();
    if (openThreadMenuId === threadId) {
      openThreadMenuId = null;
      return;
    }
    const btn = event.currentTarget as HTMLElement;
    const rect = btn.getBoundingClientRect();
    const menuWidth = 180;
    const menuHeight = 290;
    const flipUp = rect.bottom + menuHeight + 8 > window.innerHeight;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const top = flipUp ? Math.max(8, rect.top - menuHeight - 4) : rect.bottom + 4;
    menuCoords = { top, left, flipUp };
    openThreadMenuId = threadId;
  }
</script>

<svelte:window
  onclick={(e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest(".project-switcher")) {
      projectMenuOpen = false;
    }
    if (!target?.closest(".thread-menu-anchor") && !target?.closest(".thread-context-menu")) {
      openThreadMenuId = null;
    }
  }}
  onkeydown={(e) => {
    if (e.key === "Escape") {
      projectMenuOpen = false;
      openThreadMenuId = null;
    }
  }}
/>

<aside class="sidebar" aria-label="Workspace and threads">
  <div class="sidebar-top">
    <div class="project-switcher">
      <button
        type="button"
        class="project-btn"
        onclick={() => (projectMenuOpen = !projectMenuOpen)}
        aria-expanded={projectMenuOpen}
      >
        <Icon name="folder" size={14} />
        <span class="project-name">
          {appStore.settings.activeProject
            ? basename(appStore.settings.activeProject)
            : "Select project"}
        </span>
        <Icon name="chevron-down" size={12} />
      </button>

      {#if projectMenuOpen}
        <div class="dropdown-menu project-menu" role="menu">
          <button
            type="button"
            class="menu-item"
            onclick={() => {
              projectMenuOpen = false;
              void appStore.pickProjectFolder();
            }}
          >
            <Icon name="plus" size={13} />
            <span>Open folder...</span>
          </button>
          {#if appStore.settings.recentProjects.length > 0}
            <div class="menu-divider"></div>
            <div class="menu-caption">Recent</div>
            {#each appStore.settings.recentProjects as proj}
              <button
                type="button"
                class="menu-item"
                class:active={appStore.settings.activeProject === proj}
                onclick={() => {
                  projectMenuOpen = false;
                  void appStore.selectProject(proj);
                }}
              >
                <Icon name="folder" size={13} />
                <span class="menu-path" title={proj}>{basename(proj)}</span>
              </button>
            {/each}
          {/if}
        </div>
      {/if}
    </div>

    <button
      type="button"
      class="btn-icon"
      title="New thread"
      aria-label="New thread"
      disabled={appStore.threadLoading && appStore.threadLoadKind === "create"}
      aria-busy={appStore.threadLoading && appStore.threadLoadKind === "create"}
      onclick={() => appStore.createThread()}
    >
      <Icon name="plus" size={16} />
    </button>
  </div>

  <div class="search-row">
    <div class="search-box">
      <Icon name="search" size={13} />
      <input
        type="search"
        class="search-input"
        placeholder="Search threads..."
        value={appStore.searchQuery}
        oninput={(e) => onSearchInput((e.target as HTMLInputElement).value)}
        aria-label="Search threads"
      />
    </div>
    <button
      type="button"
      class="btn-icon"
      class:active-filter={showNewSectionInput}
      title="New thread section"
      aria-label="New thread section"
      onclick={() => (showNewSectionInput = !showNewSectionInput)}
    >
      <Icon name="folder" size={14} />
    </button>
    <button
      type="button"
      class="btn-icon"
      class:active-filter={appStore.showArchived}
      title={appStore.showArchived ? "Showing archived" : "Show archived"}
      aria-label="Toggle archived threads"
      onclick={() => {
        appStore.showArchived = !appStore.showArchived;
        void appStore.refreshThreads(true);
      }}
    >
      <Icon name="archive" size={14} />
    </button>
  </div>

  {#if showNewSectionInput || appStore.sections.length > 0}
    <div class="sections-bar">
      {#if showNewSectionInput}
        <form
          class="new-section-form"
          onsubmit={(e) => {
            e.preventDefault();
            void submitNewSection();
          }}
        >
          <input
            type="text"
            class="new-section-input"
            placeholder="Section name..."
            bind:value={newSectionName}
          />
          <button type="submit" class="section-pill">Add</button>
        </form>
      {/if}
      {#if appStore.sections.length > 0}
        <div class="section-pills">
          <button
            type="button"
            class="section-pill"
            class:active={appStore.activeSectionFilter === null}
            onclick={() => void appStore.setSectionFilter(null)}
          >
            All
          </button>
          {#each appStore.sections as sec (sec.id)}
            <div class="section-chip" class:active={appStore.activeSectionFilter === sec.id}>
              <button
                type="button"
                class="section-chip-btn"
                onclick={() => void appStore.setSectionFilter(appStore.activeSectionFilter === sec.id ? null : sec.id)}
              >
                {sec.name}
              </button>
              <button
                type="button"
                class="section-chip-del"
                title="Delete section"
                aria-label="Delete section"
                onclick={() => void appStore.deleteSection(sec.id)}
              >
                ×
              </button>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  <div class="thread-list" role="list" onscroll={() => (openThreadMenuId = null)}>
    {#if visibleThreads.length === 0 && appStore.threadsLoading}
      <div class="thread-empty" role="status">Loading matching threads...</div>
    {:else if visibleThreads.length === 0}
      <div class="thread-empty">
        {appStore.showArchived ? "No archived threads" : "No threads match"}
      </div>
    {/if}

    {#each visibleThreads as thread (thread.id)}
      {@const isSelected = appStore.activeThread?.summary.id === thread.id}
      {@const isLoading = appStore.threadLoading && appStore.loadingThreadId === thread.id}
      {@const menuOpen = openThreadMenuId === thread.id}
      {@const goal = appStore.threadGoals[thread.id]}
      {@const summary = appStore.threadSummaries[thread.id]}
      <div
        class="thread-item"
        class:selected={isSelected}
        class:loading={isLoading}
        class:menu-open={menuOpen}
        aria-busy={isLoading}
        role="listitem"
      >
        {#if editingThreadId === thread.id}
          <input
            bind:this={renameInputEl}
            type="text"
            class="rename-input"
            bind:value={editingName}
            onkeydown={(e) => {
              if (e.key === "Enter") void commitRename();
              if (e.key === "Escape") editingThreadId = null;
            }}
            onblur={() => void commitRename()}
          />
        {:else}
          <button
            type="button"
            class="thread-select"
            title={summary ?? goal?.objective ?? undefined}
            onclick={() => appStore.openThread(thread.id)}
          >
            <div class="thread-title">{threadTitle(thread)}</div>
            <div class="thread-sub">
              <span>{formatRelativeTime(thread.updatedAt)}</span>
              {#if thread.sectionName}
                <span class="thread-tag">{thread.sectionName}</span>
              {/if}
              {#if goal}
                <span class="thread-tag">Goal</span>
              {/if}
              {#if isLoading}
                <span class="thread-loading-badge" role="status">
                  {appStore.threadLoadKind === "fork" ? "Forking..." : "Opening..."}
                </span>
              {/if}
              {#if thread.state === "active"}
                <span class="thread-live-dot" title="Active" aria-label="Active"></span>
              {/if}
            </div>
            {#if summary}
              <div class="thread-summary-line">{summary}</div>
            {/if}
          </button>

          <div class="thread-menu-anchor">
            <button
              type="button"
              class="btn-icon thread-more-btn"
              title="Thread actions"
              aria-label="Thread actions"
              aria-expanded={menuOpen}
              onclick={(e) => toggleThreadMenu(thread.id, e)}
            >
              <Icon name="more" size={14} />
            </button>
          </div>
        {/if}
      </div>
    {/each}

    {#if appStore.threadsCursor}
      <button
        type="button"
        class="btn load-more"
        disabled={appStore.threadsLoading}
        onclick={() => void appStore.loadMoreThreads()}
      >
        {appStore.threadsLoading ? "Loading..." : "Load more"}
      </button>
    {/if}
  </div>
</aside>

{#if openThreadMenuId}
  {@const targetThread = appStore.threads.find((t) => t.id === openThreadMenuId)}
  {#if targetThread}
    <div
      class="dropdown-menu thread-context-menu"
      class:flip-up={menuCoords.flipUp}
      style={`top: ${menuCoords.top}px; left: ${menuCoords.left}px;`}
      role="menu"
    >
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onclick={() => startRename(targetThread)}
      >
        <Icon name="edit" size={13} />
        <span>Rename</span>
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onclick={() => {
          openThreadMenuId = null;
          void appStore.forkThread(targetThread.id);
        }}
      >
        <Icon name="fork" size={13} />
        <span>Fork</span>
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onclick={() => {
          openThreadMenuId = null;
          void appStore.compactThread(targetThread.id);
        }}
      >
        <Icon name="sparkles" size={13} />
        <span>Compact context</span>
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onclick={() => {
          openThreadMenuId = null;
          void appStore.summarizeThread(targetThread.id);
        }}
      >
        <Icon name="file" size={13} />
        <span>Summarize</span>
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onclick={() => {
          openThreadMenuId = null;
          openGoalModal(targetThread);
        }}
      >
        <Icon name="cpu" size={13} />
        <span>Set goal...</span>
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onclick={() => {
          openThreadMenuId = null;
          sectionPickerThread = targetThread;
        }}
      >
        <Icon name="folder" size={13} />
        <span>Move to section...</span>
      </button>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onclick={() => {
          openThreadMenuId = null;
          void appStore.archiveThread(targetThread.id, !appStore.showArchived);
        }}
      >
        <Icon name="archive" size={13} />
        <span>{appStore.showArchived ? "Unarchive" : "Archive"}</span>
      </button>
      <div class="menu-divider"></div>
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onclick={() => {
          openThreadMenuId = null;
          deleteTarget = targetThread;
        }}
      >
        <Icon name="trash" size={13} />
        <span>Delete</span>
      </button>
    </div>
  {/if}
{/if}

<ConfirmModal
  open={Boolean(deleteTarget)}
  title="Delete Thread"
  message={`Permanently delete "${deleteTarget ? threadTitle(deleteTarget) : ""}"? This cannot be undone.`}
  confirmLabel="Delete"
  onConfirm={() => {
    if (deleteTarget) {
      void appStore.deleteThread(deleteTarget.id);
    }
    deleteTarget = null;
  }}
  onCancel={() => (deleteTarget = null)}
/>

{#if goalModalThread}
  <div class="modal-backdrop" role="presentation" onclick={() => (goalModalThread = null)}>
    <div
      use:focusTrap={{ active: Boolean(goalModalThread), onEscape: () => (goalModalThread = null) }}
      class="modal-panel sidebar-modal"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="goal-modal-title"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <header class="sidebar-modal-head">
        <h3 id="goal-modal-title">Thread Goal</h3>
        <button type="button" class="btn-icon" aria-label="Close" onclick={() => (goalModalThread = null)}>
          <Icon name="close" size={15} />
        </button>
      </header>
      <div class="sidebar-modal-body">
        <label class="modal-field">
          <span>Objective (leave blank to clear)</span>
          <textarea
            rows="3"
            class="goal-input"
            placeholder="Define target milestone for this thread..."
            bind:value={goalObjective}
          ></textarea>
        </label>
        <label class="modal-field">
          <span>Token budget (optional)</span>
          <input
            type="number"
            min="0"
            class="goal-input"
            placeholder="e.g. 200000"
            bind:value={goalTokenBudget}
          />
        </label>
      </div>
      <footer class="sidebar-modal-foot">
        <button type="button" class="btn btn-ghost" onclick={() => (goalModalThread = null)}>Cancel</button>
        <button type="button" class="btn btn-primary" onclick={() => void saveThreadGoal()}>Save</button>
      </footer>
    </div>
  </div>
{/if}

{#if sectionPickerThread}
  <div class="modal-backdrop" role="presentation" onclick={() => (sectionPickerThread = null)}>
    <div
      use:focusTrap={{ active: Boolean(sectionPickerThread), onEscape: () => (sectionPickerThread = null) }}
      class="modal-panel sidebar-modal"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="section-modal-title"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <header class="sidebar-modal-head">
        <h3 id="section-modal-title">Move to Section</h3>
        <button type="button" class="btn-icon" aria-label="Close" onclick={() => (sectionPickerThread = null)}>
          <Icon name="close" size={15} />
        </button>
      </header>
      <div class="sidebar-modal-body">
        <button
          type="button"
          class="menu-item"
          onclick={() => {
            const tid = sectionPickerThread!.id;
            sectionPickerThread = null;
            void appStore.moveThreadToSection(tid, null);
          }}
        >
          <span>No section (Unassigned)</span>
        </button>
        {#each appStore.sections as sec (sec.id)}
          <button
            type="button"
            class="menu-item"
            class:active={sectionPickerThread.sectionId === sec.id}
            onclick={() => {
              const tid = sectionPickerThread!.id;
              sectionPickerThread = null;
              void appStore.moveThreadToSection(tid, sec.id);
            }}
          >
            <Icon name="folder" size={13} />
            <span>{sec.name}</span>
          </button>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  .sidebar {
    width: 268px;
    flex-shrink: 0;
    height: 100%;
    background: var(--bg-surface);
    border-right: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .sidebar-top {
    height: 46px;
    padding: 0 10px 0 12px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .project-switcher {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .project-btn {
    width: 100%;
    height: 30px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-primary);
    transition: background var(--dur-fast) var(--ease-out);
  }

  .project-btn:hover {
    background: var(--bg-hover);
  }

  .project-name {
    flex: 1;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .project-menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    width: 240px;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .menu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    text-align: left;
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .menu-item:hover,
  .menu-item.active {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .menu-path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .menu-divider {
    height: 1px;
    background: var(--border-subtle);
    margin: 4px 0;
  }

  .menu-caption {
    padding: 2px 9px;
    font-size: 0.6875rem;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .search-row {
    padding: 10px 10px 6px;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .search-box {
    flex: 1;
    height: 30px;
    padding: 0 9px;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-muted);
  }

  .search-input {
    width: 100%;
    border: none;
    background: transparent;
    font-size: var(--text-xs);
    color: var(--text-primary);
  }

  .search-input:focus {
    outline: none;
  }

  .active-filter {
    background: var(--bg-active);
    color: var(--text-primary);
  }

  .thread-list {
    flex: 1;
    overflow-y: auto;
    padding: 8px 10px 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .thread-empty {
    padding: 24px 12px;
    text-align: center;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .thread-item {
    position: relative;
    display: flex;
    align-items: center;
    min-height: 52px;
    border-radius: var(--radius-md);
    transition: background var(--dur-fast) var(--ease-out);
  }

  .thread-item:hover,
  .thread-item.menu-open {
    background: var(--bg-hover);
  }

  .thread-item.selected {
    background: var(--bg-active);
  }

  .thread-select {
    flex: 1;
    min-width: 0;
    padding: 9px 10px;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .thread-title {
    font-size: 0.8125rem;
    font-weight: 500;
    line-height: 1.35;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .thread-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.7rem;
    color: var(--text-muted);
  }

  .thread-live-dot {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--text-primary);
    animation: pulse-dot 1.4s ease-in-out infinite;
  }

  .thread-menu-anchor {
    position: relative;
    display: flex;
    align-items: center;
    padding-right: 4px;
  }

  .thread-more-btn {
    opacity: 0;
    width: 26px;
    height: 26px;
    transition:
      opacity var(--dur-fast) var(--ease-out),
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .thread-item:hover .thread-more-btn,
  .thread-item:focus-within .thread-more-btn,
  .thread-item.menu-open .thread-more-btn {
    opacity: 1;
  }

  .thread-context-menu {
    position: fixed;
    width: 156px;
    z-index: 55;
    display: flex;
    flex-direction: column;
    gap: 2px;
    transform-origin: top right;
  }

  .thread-context-menu.flip-up {
    transform-origin: bottom right;
    animation: pop-up var(--dur-fast) var(--ease-out);
  }

  .rename-input {
    width: calc(100% - 12px);
    height: 36px;
    margin: 8px 6px;
    padding: 0 9px;
    border-radius: var(--radius-sm);
    background: var(--bg-code);
    border: 1px solid var(--border-strong);
    font-size: var(--text-xs);
  }

  .load-more {
    margin-top: 8px;
    width: 100%;
  }

  .sections-bar {
    padding: 6px 10px 4px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .new-section-form {
    display: flex;
    gap: 4px;
  }

  .new-section-input {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    font-size: var(--text-xs);
    color: var(--text-primary);
  }

  .section-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .section-pill,
  .section-chip {
    display: inline-flex;
    align-items: center;
    height: 22px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    font-size: 0.7rem;
    color: var(--text-secondary);
    transition:
      background var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out);
  }

  .section-pill {
    padding: 0 8px;
  }

  .section-chip {
    padding: 0 6px 0 8px;
    gap: 3px;
  }

  .section-pill.active,
  .section-chip.active {
    background: var(--bg-active);
    border-color: var(--border-strong);
    color: var(--text-primary);
  }

  .section-chip-del {
    opacity: 0;
    font-size: 0.85rem;
    line-height: 1;
    color: var(--text-muted);
    transition: opacity var(--dur-fast) var(--ease-out);
  }

  .section-chip:hover .section-chip-del {
    opacity: 0.85;
  }

  .thread-tag {
    padding: 0 5px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-subtle);
    font-size: 0.65rem;
    color: var(--text-muted);
  }

  .thread-summary-line {
    font-size: 0.69rem;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sidebar-modal {
    width: min(400px, 90vw);
    overflow: hidden;
  }

  .sidebar-modal-head {
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .sidebar-modal-head h3 {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: 600;
  }

  .sidebar-modal-body {
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .modal-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .goal-input {
    width: 100%;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: var(--text-xs);
  }

  .sidebar-modal-foot {
    padding: 10px 16px;
    border-top: 1px solid var(--border-subtle);
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .thread-item.loading {
    opacity: 0.72;
  }

  .thread-loading-badge {
    font-size: 10px;
    color: var(--text-primary);
    background: var(--bg-active);
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    padding: 0 6px;
    line-height: 1.5;
  }
</style>
