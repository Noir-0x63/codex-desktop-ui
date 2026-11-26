<script lang="ts">
  import { focusTrap } from "../utils/focusTrap";

  interface Props {
    open: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    onConfirm: () => void;
    onCancel: () => void;
  }

  let { open, title, message, confirmLabel = "Confirm", onConfirm, onCancel }: Props = $props();
</script>

{#if open}
  <div class="modal-backdrop" role="presentation" onclick={onCancel}>
    <div
      use:focusTrap={{ active: open, onEscape: onCancel }}
      class="modal-panel confirm-box"
      role="alertdialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="confirm-title"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <header class="confirm-head">
        <h2 id="confirm-title">{title}</h2>
      </header>
      <p class="confirm-msg">{message}</p>
      <footer class="confirm-actions">
        <button type="button" class="btn btn-ghost" onclick={onCancel}>Cancel</button>
        <button type="button" class="btn btn-primary" onclick={onConfirm}>{confirmLabel}</button>
      </footer>
    </div>
  </div>
{/if}

<style>
  .confirm-box {
    max-width: 420px;
    padding: 18px 20px;
    gap: 12px;
  }

  .confirm-head h2 {
    margin: 0;
    font-size: var(--text-md);
    font-weight: 600;
  }

  .confirm-msg {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }

  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 6px;
  }
</style>
