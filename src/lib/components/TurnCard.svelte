<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import type { TurnRecord } from "../types/domain";
  import { basename } from "../utils/format";
  import ConfirmModal from "./ConfirmModal.svelte";
  import Icon from "./Icon.svelte";
  import MarkdownBlock from "./MarkdownBlock.svelte";
  import ToolCallCard from "./ToolCallCard.svelte";

  interface Props {
    turn: TurnRecord;
    index: number;
  }

  let { turn, index }: Props = $props();
  let confirmRevert = $state(false);

  let isActive = $derived(
    turn.state === "running" || turn.state === "pending" || turn.state === "waitingApproval",
  );

  let isInterruptedOrFailed = $derived(
    turn.state === "interrupted" || turn.state === "failed",
  );

  let activeLabel = $derived.by(() => {
    if (turn.state === "waitingApproval") return "Waiting for approval";
    if (turn.state === "pending") return "Starting...";
    return "Working...";
  });

  let firstUserItemIndex = $derived(turn.items.findIndex((i) => i.kind === "userMessage"));
</script>

<article class="turn-card" aria-label={`Turn ${index + 1}`}>
  {#if turn.planSteps.length > 0 && firstUserItemIndex < 0}
    <ToolCallCard
      planSteps={turn.planSteps}
      planExplanation={turn.planExplanation}
      turnActive={isActive}
    />
  {/if}

  {#each turn.items as item, idx (item.id)}
    {#if item.kind === "userMessage"}
      <div class="user-bubble">
        <div class="user-text">{item.text}</div>
        {#if item.attachments.length > 0}
          <div class="user-attachments">
            {#each item.attachments as att}
              <button
                type="button"
                class="att-chip"
                title={att}
                onclick={() => void appStore.openLocalMedia(att, basename(att))}
              >
                {basename(att)}
              </button>
            {/each}
          </div>
        {/if}
      </div>
      {#if turn.planSteps.length > 0 && idx === firstUserItemIndex}
        <ToolCallCard
          planSteps={turn.planSteps}
          planExplanation={turn.planExplanation}
          turnActive={isActive}
        />
      {/if}
    {:else if item.kind === "agentMessage"}
      <div class="agent-block">
        <MarkdownBlock content={item.text} collapsible={true} streaming={isActive && idx === turn.items.length - 1} />
      </div>
    {:else if item.kind !== "unknownItem"}
      <ToolCallCard {item} turnActive={isActive} />
    {/if}
  {/each}

  {#if isActive}
    <div class="turn-live-bar" role="status">
      <span class="turn-live-meta">
        <span class="live-dot" aria-hidden="true"></span>
        <span>{activeLabel}</span>
      </span>
      <button
        type="button"
        class="stop-btn"
        onclick={() => appStore.interruptActiveTurn()}
        aria-label="Stop active turn"
      >
        <Icon name="stop" size={11} />
        <span>Stop</span>
      </button>
    </div>
  {:else if isInterruptedOrFailed || turn.errorMessage}
    <div class="turn-notice" role="status">
      <Icon name="warning" size={13} />
      <span>
        {turn.errorMessage || (turn.state === "interrupted" ? "Turn interrupted." : "Turn failed.")}
      </span>
    </div>
  {/if}

  {#if !isActive && appStore.activeThread}
    <div class="turn-hover-actions">
      <button
        type="button"
        class="turn-revert-btn"
        title="Revert conversation history before this turn"
        onclick={() => (confirmRevert = true)}
      >
        <Icon name="refresh" size={11} />
        <span>Revert before turn</span>
      </button>
    </div>
  {/if}
</article>

<ConfirmModal
  open={confirmRevert}
  title="Revert Conversation"
  message="Remove this turn and all later turns from persisted conversation history? Local file edits are not reverted."
  confirmLabel="Revert"
  onConfirm={() => {
    const tid = appStore.activeThread?.summary.id;
    confirmRevert = false;
    if (tid) void appStore.revertThread(tid, turn.id);
  }}
  onCancel={() => (confirmRevert = false)}
/>

<style>
  .turn-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px 0;
    animation: slide-up var(--dur-base) var(--ease-out);
  }

  .user-bubble {
    align-self: flex-end;
    max-width: 80%;
    padding: 10px 15px;
    border-radius: 16px 16px 4px 16px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    color: var(--text-primary);
    white-space: pre-wrap;
    word-break: break-word;
    line-height: 1.55;
  }

  .user-attachments {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 8px;
  }

  .att-chip {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 8px;
    border-radius: var(--radius-pill);
    font-size: 0.72rem;
    color: var(--text-secondary);
    background: var(--accent-muted);
    border: 1px solid var(--border-subtle);
    cursor: pointer;
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .att-chip:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .agent-block {
    padding: 2px 0;
  }

  .turn-live-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 4px 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .turn-live-meta {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }

  .live-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--text-primary);
    animation: pulse-dot 1.3s ease-in-out infinite;
  }

  .stop-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 24px;
    padding: 0 9px;
    border-radius: var(--radius-pill);
    font-size: 0.72rem;
    font-weight: 500;
    color: var(--text-secondary);
    border: 1px solid var(--border-subtle);
    background: transparent;
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out);
  }

  .stop-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
    border-color: var(--border-default);
  }

  .turn-notice {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 11px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-default);
    background: var(--bg-surface);
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .turn-hover-actions {
    display: flex;
    justify-content: flex-end;
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--dur-fast) var(--ease-out);
  }

  .turn-card:hover .turn-hover-actions,
  .turn-card:focus-within .turn-hover-actions {
    opacity: 1;
    pointer-events: auto;
  }

  .turn-revert-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 22px;
    padding: 0 8px;
    border-radius: var(--radius-pill);
    font-size: var(--text-xs);
    color: var(--text-muted);
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .turn-revert-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
</style>
