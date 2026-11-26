<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import { basename } from "../utils/format";
  import Icon from "./Icon.svelte";

  let status = $derived(appStore.status);
  let needsAuth = $derived(
    Boolean(
      status?.accountSummary?.requiresOpenaiAuth && !status?.accountSummary?.authMode,
    ),
  );
</script>

<div class="empty-shell">
  {#if status && !status.installed}
    <div class="empty-card">
      <div class="empty-icon">
        <Icon name="warning" size={22} />
      </div>
      <h1>Codex CLI Not Detected</h1>
      <p class="empty-desc">
        This interface communicates with your local <code>codex app-server</code> process. Install
        Codex CLI and ensure <code>codex</code> is available on your <code>PATH</code>, or configure a
        custom binary path in Settings.
      </p>
      <div class="empty-actions">
        <button type="button" class="btn btn-primary" onclick={() => appStore.restartServer()}>
          <Icon name="refresh" size={14} />
          <span>Retry Detection</span>
        </button>
        <button type="button" class="btn" onclick={() => (appStore.settingsOpen = true)}>
          <Icon name="settings" size={14} />
          <span>Configure Path</span>
        </button>
      </div>
    </div>
  {:else if status && status.processState === "failed"}
    <div class="empty-card">
      <div class="empty-icon">
        <Icon name="warning" size={22} />
      </div>
      <h1>App Server Unavailable</h1>
      <p class="empty-desc">
        {status.lastError ?? "The local codex app-server process could not be started."}
      </p>
      <div class="empty-actions">
        <button type="button" class="btn btn-primary" onclick={() => appStore.restartServer()}>
          <Icon name="refresh" size={14} />
          <span>Restart App Server</span>
        </button>
        <button type="button" class="btn" onclick={() => appStore.loadDiagnostics()}>
          <Icon name="bug" size={14} />
          <span>Inspect Diagnostics</span>
        </button>
      </div>
    </div>
  {:else if needsAuth}
    <div class="empty-card">
      <div class="empty-icon">
        <Icon name="shield" size={22} />
      </div>
      <h1>Codex Authentication Required</h1>
      <p class="empty-desc">
        Sign in from your terminal using <code>codex login</code>, then click Retry below to
        connect your account.
      </p>
      <div class="empty-actions">
        <button type="button" class="btn btn-primary" onclick={() => appStore.restartServer()}>
          <Icon name="refresh" size={14} />
          <span>Retry Connection</span>
        </button>
      </div>
    </div>
  {:else if !appStore.settings.activeProject}
    <div class="empty-card">
      <div class="empty-icon">
        <Icon name="folder" size={22} />
      </div>
      <h1>Select a Project Workspace</h1>
      <p class="empty-desc">
        Choose a local directory to anchor Codex conversations, commands, and file diffs.
      </p>
      <div class="empty-actions">
        <button type="button" class="btn btn-primary" onclick={() => appStore.pickProjectFolder()}>
          <Icon name="folder" size={14} />
          <span>Open Project Folder</span>
        </button>
      </div>
      {#if appStore.settings.recentProjects.length > 0}
        <div class="recent-list">
          <div class="recent-label">Recent Projects</div>
          {#each appStore.settings.recentProjects.slice(0, 5) as proj}
            <button
              type="button"
              class="recent-item"
              onclick={() => appStore.selectProject(proj)}
            >
              <Icon name="folder" size={14} />
              <span class="recent-name">{basename(proj)}</span>
              <span class="recent-path">{proj}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {:else}
    <div class="empty-card quiet">
      <div class="empty-icon">
        <Icon name="sparkles" size={22} />
      </div>
      <h1>{basename(appStore.settings.activeProject)}</h1>
      <p class="empty-desc">
        Send a prompt below to start a new thread, or open an existing conversation from the sidebar.
      </p>
    </div>
  {/if}
</div>

<style>
  .empty-shell {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 32px 24px 128px;
    animation: fade-in var(--dur-base) var(--ease-out);
  }

  .empty-card {
    width: 100%;
    max-width: 480px;
    padding: 28px;
    border-radius: var(--radius-lg);
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 12px;
  }

  .empty-card.quiet {
    background: transparent;
    border-color: transparent;
  }

  .empty-icon {
    width: 44px;
    height: 44px;
    border-radius: 12px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-primary);
  }

  h1 {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: 600;
    letter-spacing: -0.015em;
  }

  .empty-desc {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-secondary);
    line-height: 1.55;
  }

  .empty-desc code {
    font-family: var(--font-mono);
    font-size: 0.85em;
    background: var(--accent-muted);
    padding: 1px 5px;
    border-radius: 4px;
  }

  .empty-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-top: 6px;
  }

  .recent-list {
    width: 100%;
    margin-top: 14px;
    padding-top: 14px;
    border-top: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 4px;
    text-align: left;
  }

  .recent-label {
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-muted);
    margin-bottom: 4px;
  }

  .recent-item {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .recent-item:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .recent-name {
    font-weight: 500;
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .recent-path {
    font-family: var(--font-mono);
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
