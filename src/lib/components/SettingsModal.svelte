<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import type { TextSize, ThemeMode } from "../types/domain";
  import { focusTrap } from "../utils/focusTrap";
  import Icon from "./Icon.svelte";

  let theme = $state<ThemeMode>("dark");
  let textSize = $state<TextSize>("default");
  let binaryPath = $state("");
  let experimental = $state(false);
  let reducedMotion = $state(false);
  let wasOpen = false;

  $effect(() => {
    if (appStore.settingsOpen && !wasOpen) {
      theme = appStore.settings.theme;
      textSize = appStore.settings.textSize;
      binaryPath = appStore.settings.codexBinaryOverride ?? "";
      experimental = appStore.settings.experimentalFeatures;
      reducedMotion = appStore.settings.reducedMotion;
    }
    wasOpen = appStore.settingsOpen;
  });

  function close(): void {
    appStore.settingsOpen = false;
  }

  async function save(): Promise<void> {
    const prevBinary = appStore.settings.codexBinaryOverride ?? null;
    const nextBinary = binaryPath.trim() || null;
    await appStore.saveSettings({
      ...appStore.settings,
      theme,
      textSize,
      codexBinaryOverride: nextBinary,
      experimentalFeatures: experimental,
      reducedMotion,
    });
    appStore.settingsOpen = false;
    if (prevBinary !== nextBinary) {
      await appStore.restartServer();
    }
  }
</script>

{#if appStore.settingsOpen}
  <div class="modal-backdrop" role="presentation" onclick={close}>
    <div
      use:focusTrap={{ active: appStore.settingsOpen, onEscape: close }}
      class="modal-panel"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="settings-title"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <header class="modal-head">
        <h2 id="settings-title">Settings</h2>
        <button
          type="button"
          class="btn-icon"
          aria-label="Close settings"
          onclick={close}
        >
          <Icon name="close" size={16} />
        </button>
      </header>

      <div class="modal-body">
        <div class="setting-row">
          <div>
            <div class="setting-title">Theme</div>
            <div class="setting-sub">Monochrome carbon dark, light, or system preference.</div>
          </div>
          <select class="setting-select" aria-label="Theme" bind:value={theme}>
            <option value="dark">Carbon Dark</option>
            <option value="light">Light</option>
            <option value="system">System</option>
          </select>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Text Size</div>
            <div class="setting-sub">Scales interface and conversation typography.</div>
          </div>
          <select class="setting-select" aria-label="Text Size" bind:value={textSize}>
            <option value="small">Small</option>
            <option value="default">Default</option>
            <option value="large">Large</option>
          </select>
        </div>

        <label class="setting-row check-row">
          <div>
            <div class="setting-title">Reduced Motion</div>
            <div class="setting-sub">Minimize transitions and animations across the UI.</div>
          </div>
          <input type="checkbox" bind:checked={reducedMotion} />
        </label>

        <label class="setting-row check-row">
          <div>
            <div class="setting-title">Experimental App Server Features</div>
            <div class="setting-sub">Surface experimental subagent and process metadata.</div>
          </div>
          <input type="checkbox" bind:checked={experimental} />
        </label>

        <div class="setting-col">
          <label class="setting-title" for="codex-bin-input">Codex Binary Override (optional)</label>
          <input
            id="codex-bin-input"
            type="text"
            class="setting-input"
            placeholder="/usr/local/bin/codex"
            bind:value={binaryPath}
          />
          <div class="setting-sub">
            Detected: <code>{appStore.status?.binaryPath ?? "not found"}</code>
            {#if appStore.status?.version}
              ({appStore.status.version})
            {/if}
          </div>
        </div>
      </div>

      <footer class="modal-foot">
        <button type="button" class="btn btn-ghost" onclick={close}>
          Cancel
        </button>
        <button type="button" class="btn btn-primary" onclick={save}>Save</button>
      </footer>
    </div>
  </div>
{/if}

<style>
  .modal-head {
    padding: 14px 18px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .modal-head h2 {
    margin: 0;
    font-size: var(--text-md);
    font-weight: 600;
  }

  .modal-body {
    padding: 16px 18px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
  }

  .check-row {
    cursor: pointer;
  }

  .setting-col {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .setting-title {
    font-size: var(--text-sm);
    font-weight: 500;
  }

  .setting-sub {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .setting-select,
  .setting-input {
    height: 32px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-code);
    border: 1px solid var(--border-default);
    font-size: var(--text-xs);
  }

  .modal-foot {
    padding: 12px 18px;
    border-top: 1px solid var(--border-subtle);
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
