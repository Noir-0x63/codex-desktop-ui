<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import type { ApprovalRequest } from "../types/domain";
  import Icon from "./Icon.svelte";

  interface Props {
    approval: ApprovalRequest;
  }

  let { approval }: Props = $props();
  let submitting = $state(false);
  let userAnswers = $state<Record<string, string>>({});
  let elicitationJson = $state("{}");
  let dynamicToolOutput = $state("");
  let cardEl = $state<HTMLDivElement | null>(null);

  $effect(() => {
    if (approval.payload.kind !== "userInput") return;
    for (const q of approval.payload.questions) {
      if (userAnswers[q.id] === undefined && q.options.length > 0 && !q.isOther) {
        userAnswers[q.id] = q.options[0]?.label ?? "";
      }
    }
  });

  async function decideCommand(decision: string): Promise<void> {
    if (submitting) return;
    submitting = true;
    await appStore.respondApproval(approval.requestId, {
      kind: "command",
      decision,
    });
    submitting = false;
  }

  async function decideFileChange(decision: string): Promise<void> {
    if (submitting) return;
    submitting = true;
    await appStore.respondApproval(approval.requestId, {
      kind: "fileChange",
      decision,
    });
    submitting = false;
  }

  async function decidePermissions(grant: boolean): Promise<void> {
    if (submitting) return;
    submitting = true;
    await appStore.respondApproval(approval.requestId, {
      kind: "permissions",
      permissions:
        grant && approval.payload.kind === "permissions" ? approval.payload.permissions : {},
      scope: "turn",
    });
    submitting = false;
  }

  async function submitUserInput(): Promise<void> {
    if (approval.payload.kind !== "userInput" || submitting) return;
    submitting = true;
    const formatted: Record<string, { answers: string[] }> = {};
    for (const q of approval.payload.questions) {
      const val = userAnswers[q.id] ?? q.options[0]?.label ?? "";
      formatted[q.id] = { answers: val ? [val] : [] };
    }
    await appStore.respondApproval(approval.requestId, {
      kind: "userInput",
      answers: formatted,
    });
    submitting = false;
  }

  async function decideMcpElicitation(action: "accept" | "decline" | "cancel"): Promise<void> {
    if (submitting) return;
    submitting = true;
    let parsed: unknown = null;
    if (action === "accept") {
      try {
        parsed = JSON.parse(elicitationJson || "{}");
      } catch {
        parsed = { response: elicitationJson };
      }
    }
    await appStore.respondApproval(approval.requestId, {
      kind: "mcpElicitation",
      action,
      content: parsed,
    });
    submitting = false;
  }

  async function decideDynamicToolCall(success: boolean): Promise<void> {
    if (submitting) return;
    submitting = true;
    await appStore.respondApproval(approval.requestId, {
      kind: "dynamicToolCall",
      success,
      outputText: dynamicToolOutput,
    });
    submitting = false;
  }

  function handleCardKeydown(event: KeyboardEvent): void {
    if (appStore.commandPaletteOpen || appStore.settingsOpen || appStore.diagnosticsOpen) return;
    const isFocused = Boolean(cardEl?.contains(document.activeElement));
    const isFirst = appStore.pendingApprovals[0]?.requestId === approval.requestId;
    if (!isFocused && !isFirst) return;
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !submitting) {
      event.preventDefault();
      if (approval.payload.kind === "commandExecution") {
        void decideCommand("accept");
      } else if (approval.payload.kind === "fileChange") {
        void decideFileChange("accept");
      } else if (approval.payload.kind === "permissions") {
        void decidePermissions(true);
      } else if (approval.payload.kind === "userInput") {
        void submitUserInput();
      }
    }
  }
</script>

<svelte:window onkeydown={handleCardKeydown} />

<div
  bind:this={cardEl}
  class="approval-card"
  role="region"
  aria-label="Approval required"
>
  <header class="approval-head">
    <div class="approval-title">
      <Icon name="shield" size={15} />
      <span>
        {#if approval.payload.kind === "commandExecution"}
          Command Approval Required
        {:else if approval.payload.kind === "fileChange"}
          File Write Approval Required
        {:else if approval.payload.kind === "permissions"}
          Permissions Request
        {:else if approval.payload.kind === "mcpElicitation"}
          MCP Input Requested ({approval.payload.serverName})
        {:else if approval.payload.kind === "dynamicToolCall"}
          Dynamic Tool Call ({approval.payload.tool})
        {:else}
          Input Requested
        {/if}
      </span>
    </div>
    <span class="pill">Ctrl+Enter to approve</span>
  </header>

  <div class="approval-body">
    {#if approval.payload.kind === "commandExecution"}
      <pre class="approval-cmd"><code>{approval.payload.command}</code></pre>
      <div class="approval-meta">
        <span>cwd: <code>{approval.payload.cwd || "(default)"}</code></span>
        {#if approval.payload.networkHost}
          <span>host: <code>{approval.payload.networkHost}</code></span>
        {/if}
      </div>
      {#if approval.payload.reason}
        <p class="approval-reason">{approval.payload.reason}</p>
      {/if}
      <div class="approval-actions">
        <button type="button" class="btn btn-primary" disabled={submitting} onclick={() => decideCommand("accept")}>
          Approve Once
        </button>
        <button type="button" class="btn" disabled={submitting} onclick={() => decideCommand("acceptForSession")}>
          Approve for Session
        </button>
        {#if approval.payload.hasExecpolicyAmendment}
          <button type="button" class="btn" disabled={submitting} onclick={() => decideCommand("acceptWithExecpolicyAmendment")}>
            Always Allow Similar
          </button>
        {/if}
        {#if approval.payload.networkHost}
          <button type="button" class="btn" disabled={submitting} onclick={() => decideCommand("applyNetworkPolicyAmendment")}>
            Allow Host
          </button>
        {/if}
        <button type="button" class="btn btn-ghost" disabled={submitting} onclick={() => decideCommand("decline")}>
          Decline
        </button>
      </div>
    {:else if approval.payload.kind === "fileChange"}
      {#if approval.payload.grantRoot}
        <div class="approval-meta">
          <span>Target root: <code>{approval.payload.grantRoot}</code></span>
        </div>
      {/if}
      {#if approval.payload.reason}
        <p class="approval-reason">{approval.payload.reason}</p>
      {/if}
      <div class="approval-actions">
        <button type="button" class="btn btn-primary" disabled={submitting} onclick={() => decideFileChange("accept")}>
          Approve Changes
        </button>
        <button type="button" class="btn" disabled={submitting} onclick={() => decideFileChange("acceptForSession")}>
          Approve for Session
        </button>
        <button type="button" class="btn btn-ghost" disabled={submitting} onclick={() => decideFileChange("decline")}>
          Decline
        </button>
      </div>
    {:else if approval.payload.kind === "permissions"}
      {#if approval.payload.reason}
        <p class="approval-reason">{approval.payload.reason}</p>
      {/if}
      <pre class="approval-cmd"><code>{JSON.stringify(approval.payload.permissions, null, 2)}</code></pre>
      <div class="approval-actions">
        <button type="button" class="btn btn-primary" disabled={submitting} onclick={() => decidePermissions(true)}>
          Grant
        </button>
        <button type="button" class="btn btn-ghost" disabled={submitting} onclick={() => decidePermissions(false)}>
          Deny
        </button>
      </div>
    {:else if approval.payload.kind === "userInput"}
      <form
        class="approval-form"
        onsubmit={(e) => {
          e.preventDefault();
          void submitUserInput();
        }}
      >
        <div class="questions-list">
          {#each approval.payload.questions as q}
            <div class="question-item">
              <label class="question-label" for={`q-${q.id}`}>{q.question}</label>
              {#if q.options.length > 0}
                <div class="question-options">
                  {#each q.options as opt}
                    <button
                      type="button"
                      class="option-btn"
                      class:selected={userAnswers[q.id] === opt.label}
                      onclick={() => (userAnswers[q.id] = opt.label)}
                    >
                      <span class="option-title">{opt.label}</span>
                      {#if opt.description}
                        <span class="option-desc">{opt.description}</span>
                      {/if}
                    </button>
                  {/each}
                </div>
              {/if}
              {#if q.options.length === 0 || q.isOther}
                <input
                  id={`q-${q.id}`}
                  type={q.isSecret ? "password" : "text"}
                  class="question-input"
                  placeholder="Enter response..."
                  bind:value={userAnswers[q.id]}
                />
              {/if}
            </div>
          {/each}
        </div>
        <div class="approval-actions">
          <button type="submit" class="btn btn-primary" disabled={submitting}>
            Submit Response
          </button>
        </div>
      </form>
    {:else if approval.payload.kind === "mcpElicitation"}
      <p class="approval-reason">{approval.payload.message}</p>
      {#if approval.payload.url}
        <div class="approval-actions">
          <button
            type="button"
            class="btn"
            onclick={() => approval.payload.kind === "mcpElicitation" && approval.payload.url && appStore.openExternalLink(approval.payload.url)}
          >
            Open Authorization URL
          </button>
        </div>
      {/if}
      {#if approval.payload.requestedSchema}
        <pre class="approval-cmd"><code>{JSON.stringify(approval.payload.requestedSchema, null, 2)}</code></pre>
      {/if}
      <input
        type="text"
        class="question-input"
        placeholder='JSON response (e.g. &#123;"key":"value"&#125;) or text...'
        bind:value={elicitationJson}
      />
      <div class="approval-actions">
        <button type="button" class="btn btn-primary" disabled={submitting} onclick={() => decideMcpElicitation("accept")}>
          Submit
        </button>
        <button type="button" class="btn btn-ghost" disabled={submitting} onclick={() => decideMcpElicitation("decline")}>
          Decline
        </button>
        <button type="button" class="btn btn-ghost" disabled={submitting} onclick={() => decideMcpElicitation("cancel")}>
          Cancel
        </button>
      </div>
    {:else if approval.payload.kind === "dynamicToolCall"}
      <pre class="approval-cmd"><code>{JSON.stringify(approval.payload.arguments, null, 2)}</code></pre>
      <input
        type="text"
        class="question-input"
        placeholder="Tool output text..."
        bind:value={dynamicToolOutput}
      />
      <div class="approval-actions">
        <button type="button" class="btn btn-primary" disabled={submitting} onclick={() => decideDynamicToolCall(true)}>
          Return Output
        </button>
        <button type="button" class="btn btn-ghost" disabled={submitting} onclick={() => decideDynamicToolCall(false)}>
          Reject Call
        </button>
      </div>
    {/if}
  </div>
</div>

<style>
  .approval-card {
    background: var(--bg-glass-strong);
    backdrop-filter: blur(22px);
    -webkit-backdrop-filter: blur(22px);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    padding: 14px 16px;
    box-shadow: var(--shadow-md), inset 0 1px 0 var(--glass-rim);
    animation: slide-up var(--dur-base) var(--ease-out);
  }

  .approval-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 10px;
  }

  .approval-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-sm);
    font-weight: 600;
    color: var(--text-primary);
  }

  .approval-body,
  .approval-form {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .approval-cmd {
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-code);
    border: 1px solid var(--border-subtle);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    overflow-x: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .approval-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .approval-meta code {
    font-family: var(--font-mono);
    color: var(--text-primary);
  }

  .approval-reason {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }

  .approval-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 2px;
  }

  .questions-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .question-item {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .question-label {
    font-size: var(--text-sm);
    font-weight: 500;
  }

  .question-options {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .option-btn {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 7px 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    color: var(--text-primary);
    text-align: left;
    transition:
      background var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .option-btn:hover {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }

  .option-btn.selected {
    background: var(--accent-solid);
    color: var(--text-inverse);
    border-color: transparent;
  }

  .option-title {
    font-size: var(--text-xs);
    font-weight: 500;
  }

  .option-desc {
    font-size: 0.7rem;
    opacity: 0.78;
  }

  .question-input {
    height: 34px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-code);
    font-size: var(--text-sm);
  }
</style>
