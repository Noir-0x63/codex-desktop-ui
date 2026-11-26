<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import { focusTrap } from "../utils/focusTrap";
  import Icon from "./Icon.svelte";

  let copied = $state(false);

  function close(): void {
    appStore.diagnosticsOpen = false;
  }

  async function copyBundle(): Promise<void> {
    if (!appStore.diagnosticsBundle) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(appStore.diagnosticsBundle, null, 2));
      copied = true;
      setTimeout(() => {
        copied = false;
      }, 1500);
    } catch {
      copied = false;
    }
  }
</script>

{#if appStore.diagnosticsOpen && appStore.diagnosticsBundle}
  {@const bundle = appStore.diagnosticsBundle}
  <div class="modal-backdrop" role="presentation" onclick={close}>
    <div
      use:focusTrap={{ active: appStore.diagnosticsOpen, onEscape: close }}
      class="modal-panel diag-modal"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="diag-title"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <header class="modal-head">
        <h2 id="diag-title">Sanitized Diagnostics</h2>
        <button
          type="button"
          class="btn-icon"
          aria-label="Close diagnostics"
          onclick={close}
        >
          <Icon name="close" size={16} />
        </button>
      </header>

      <div class="diag-body">
        <p class="diag-note">
          Tokens, API keys, and home directory paths are redacted. Prompts and full message
          transcripts are excluded.
        </p>

        <div class="diag-grid">
          <div class="diag-kv"><span>App</span><code>{bundle.appVersion}</code></div>
          <div class="diag-kv"><span>Platform</span><code>{bundle.os} ({bundle.arch})</code></div>
          <div class="diag-kv"><span>Codex</span><code>{bundle.codexVersion ?? "unknown"}</code></div>
          <div class="diag-kv"><span>Process</span><code>{bundle.processState}</code></div>
          <div class="diag-kv"><span>Handshake</span><code>{appStore.status?.handshakeDurationMs ?? 0}ms</code></div>
        </div>

        <pre class="diag-logs"><code>{bundle.recentLogs.join("\n") || "No diagnostic logs recorded."}</code></pre>
      </div>

      <footer class="modal-foot">
        <button type="button" class="btn" onclick={copyBundle}>
          <Icon name={copied ? "check" : "copy"} size={14} />
          <span>{copied ? "Copied JSON" : "Copy Bundle"}</span>
        </button>
        <button type="button" class="btn btn-primary" onclick={close}>
          Done
        </button>
      </footer>
    </div>
  </div>
{/if}

<style>
  .diag-modal {
    max-width: 640px;
  }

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

  .diag-body {
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow: hidden;
  }

  .diag-note {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .diag-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 8px;
  }

  .diag-kv {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    display: flex;
    justify-content: space-between;
    font-size: var(--text-xs);
  }

  .diag-kv span {
    color: var(--text-muted);
  }

  .diag-logs {
    margin: 0;
    padding: 12px;
    max-height: 280px;
    overflow: auto;
    border-radius: var(--radius-md);
    background: var(--bg-code);
    border: 1px solid var(--border-subtle);
    font-family: var(--font-mono);
    font-size: 0.72rem;
    line-height: 1.5;
    color: var(--text-secondary);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .modal-foot {
    padding: 12px 18px;
    border-top: 1px solid var(--border-subtle);
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
