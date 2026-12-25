<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import type { PlanStepEntry, TurnItem } from "../types/domain";
  import { parseUnifiedDiff, type ParsedDiffFile } from "../utils/diff";
  import { basename, formatDurationMs, isPreviewableArtifact } from "../utils/format";
  import DiffViewer from "./DiffViewer.svelte";
  import Icon from "./Icon.svelte";
  import MarkdownBlock from "./MarkdownBlock.svelte";

  interface Props {
    item?: TurnItem;
    planSteps?: PlanStepEntry[];
    planExplanation?: string | null;
    turnActive?: boolean;
  }

  let {
    item,
    planSteps = [],
    planExplanation = null,
    turnActive = false,
  }: Props = $props();

  let userToggled = $state<boolean | null>(null);
  let outputViewportEl = $state<HTMLPreElement | null>(null);
  let stickOutputBottom = $state(true);
  let loadedGenImageUrl = $state<string | null>(null);

  function isPreviewablePath(path: string): boolean {
    return isPreviewableArtifact(path);
  }

  function formatImageResultUrl(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("data:") || trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return trimmed;
    }
    return `data:image/png;base64,${trimmed}`;
  }

  let generatedImageSrc = $derived.by(() => {
    if (!item || item.kind !== "imageGeneration") return null;
    return formatImageResultUrl(item.result) ?? loadedGenImageUrl;
  });

  $effect(() => {
    if (!item || item.kind !== "imageGeneration") return;
    if (item.result || !item.savedPath || loadedGenImageUrl) return;
    const saved = item.savedPath;
    const ext = saved.split(".").pop()?.toLowerCase() ?? "png";
    const mime =
      ext === "jpg" || ext === "jpeg"
        ? "image/jpeg"
        : ext === "webp"
          ? "image/webp"
          : ext === "gif"
            ? "image/gif"
            : ext === "svg"
              ? "image/svg+xml"
              : "image/png";
    void appStore.readLocalFileDataUrl(saved, mime).then((url) => {
      if (url) loadedGenImageUrl = url;
    });
  });

  interface WebEvidenceView {
    actionLabel: string | null;
    queries: string[];
    actionUrl: string | null;
    pattern: string | null;
    results: Array<{ title: string; url: string | null; snippet: string | null }>;
  }

  let webEvidence = $derived.by<WebEvidenceView | null>(() => {
    if (!item || item.kind !== "webSearch") return null;
    const act =
      item.action && typeof item.action === "object"
        ? (item.action as Record<string, unknown>)
        : null;
    const actionType = typeof act?.type === "string" ? act.type : null;
    const queries = Array.isArray(act?.queries)
      ? act.queries.filter((q): q is string => typeof q === "string" && q.trim().length > 0)
      : [];
    const actionUrl = typeof act?.url === "string" ? act.url : null;
    const pattern = typeof act?.pattern === "string" ? act.pattern : null;
    const rawResults = Array.isArray(item.results) ? item.results : [];
    const results: Array<{ title: string; url: string | null; snippet: string | null }> = [];
    for (const r of rawResults) {
      if (!r || typeof r !== "object") continue;
      const obj = r as Record<string, unknown>;
      const url =
        typeof obj.url === "string"
          ? obj.url
          : typeof obj.link === "string"
            ? obj.link
            : null;
      const title =
        typeof obj.title === "string"
          ? obj.title
          : typeof obj.name === "string"
            ? obj.name
            : url ?? "Source";
      const snippet =
        typeof obj.snippet === "string"
          ? obj.snippet
          : typeof obj.summary === "string"
            ? obj.summary
            : typeof obj.text === "string"
              ? obj.text
              : null;
      results.push({ title, url, snippet });
    }
    if (!actionType && queries.length === 0 && !actionUrl && !pattern && results.length === 0) {
      return null;
    }
    return { actionLabel: actionType, queries, actionUrl, pattern, results };
  });

  function isStatusRunning(status: string): boolean {
    const s = status.toLowerCase();
    return s === "inprogress" || s === "in_progress" || s === "running" || s === "pending";
  }

  let isCommandRunning = $derived.by(() => {
    if (!item || item.kind !== "commandExecution") return false;
    return turnActive && item.completedAtMs === null && isStatusRunning(item.status);
  });

  let isCommandFailed = $derived.by(() => {
    if (!item || item.kind !== "commandExecution") return false;
    return item.exitCode !== null && item.exitCode !== 0;
  });

  let isReasoningActive = $derived.by(() => {
    if (!item || item.kind !== "reasoning") return false;
    return turnActive && item.completedAtMs === null;
  });

  let isFileChangeRunning = $derived.by(() => {
    if (!item || item.kind !== "fileChange") return false;
    return turnActive && item.completedAtMs === null && isStatusRunning(item.status);
  });

  let isMcpRunning = $derived.by(() => {
    if (!item || item.kind !== "mcpToolCall") return false;
    return turnActive && isStatusRunning(item.status);
  });

  let isCollabRunning = $derived.by(() => {
    if (!item || item.kind !== "collabAgentCall") return false;
    return turnActive && isStatusRunning(item.status);
  });

  let commandExpanded = $derived(
    userToggled !== null ? userToggled : isCommandRunning || isCommandFailed,
  );

  let simpleExpanded = $derived(userToggled ?? false);

  let commandLineCount = $derived.by(() => {
    if (!item || item.kind !== "commandExecution" || !item.output) return 0;
    const trimmed = item.output.replace(/\n$/, "");
    if (!trimmed) return 0;
    return trimmed.split("\n").length;
  });

  let commandTailOutput = $derived.by(() => {
    if (!item || item.kind !== "commandExecution" || !item.output) return "";
    if (!isCommandRunning) return item.output;
    const lines = item.output.split("\n");
    return lines.length > 18 ? lines.slice(-18).join("\n") : item.output;
  });

  let reasoningDurationLabel = $derived.by(() => {
    if (!item || item.kind !== "reasoning") return "";
    if (item.startedAtMs !== null && item.completedAtMs !== null) {
      const diff = item.completedAtMs - item.startedAtMs;
      if (diff >= 100) return formatDurationMs(diff);
    }
    return "";
  });

  let fileChangeStats = $derived.by(() => {
    if (!item || item.kind !== "fileChange") {
      return {
        files: [] as Array<{ path: string; kind: string; additions: number; deletions: number }>,
        parsedFiles: [] as ParsedDiffFile[],
        totalAdd: 0,
        totalDel: 0,
        combinedDiff: "",
      };
    }
    let totalAdd = 0;
    let totalDel = 0;
    const combinedParts: string[] = [];
    const parsedFiles: ParsedDiffFile[] = [];
    const files = item.changes.map((ch) => {
      let additions = 0;
      let deletions = 0;
      if (ch.diff) {
        combinedParts.push(ch.diff);
        const parsed = parseUnifiedDiff(ch.diff);
        for (const p of parsed) {
          parsedFiles.push(p);
          additions += p.additions;
          deletions += p.deletions;
        }
      }
      totalAdd += additions;
      totalDel += deletions;
      return { path: ch.path, kind: ch.kind, additions, deletions };
    });
    return { files, parsedFiles, totalAdd, totalDel, combinedDiff: combinedParts.join("\n") };
  });

  function handleOutputScroll(): void {
    if (!outputViewportEl) return;
    const distance =
      outputViewportEl.scrollHeight -
      outputViewportEl.scrollTop -
      outputViewportEl.clientHeight;
    stickOutputBottom = distance < 24;
  }

  $effect(() => {
    if (!item || item.kind !== "commandExecution") return;
    const out = item.output;
    if (
      isCommandRunning &&
      commandExpanded &&
      stickOutputBottom &&
      outputViewportEl &&
      out.length > 0
    ) {
      const el = outputViewportEl;
      queueMicrotask(() => {
        if (stickOutputBottom) {
          el.scrollTop = el.scrollHeight;
        }
      });
    }
  });

  function toggleSimple(): void {
    userToggled = !(userToggled ?? false);
  }

  function toggleCommand(): void {
    userToggled = !commandExpanded;
  }

  function formatStepStatus(status: string): "completed" | "inProgress" | "pending" {
    const s = status.toLowerCase();
    if (s === "completed" || s === "done") return "completed";
    if (s === "inprogress" || s === "in_progress" || s === "running") return "inProgress";
    return "pending";
  }
</script>

{#if planSteps.length > 0}
  <div class="plan-stream" role="region" aria-label="Execution plan">
    <div class="plan-header">
      <Icon name="sparkles" size={13} />
      <span class="plan-title">Plan</span>
    </div>
    {#if planExplanation}
      <p class="plan-explanation">{planExplanation}</p>
    {/if}
    <ul class="plan-list">
      {#each planSteps as step, idx (idx)}
        {@const state = formatStepStatus(step.status)}
        <li class="plan-step" data-status={state}>
          <span class="step-indicator" aria-hidden="true">
            {#if state === "completed"}
              <Icon name="check" size={11} />
            {:else if state === "inProgress"}
              <span class="step-pulse"></span>
            {:else}
              <span class="step-hollow"></span>
            {/if}
          </span>
          <span class="step-text">{step.step}</span>
        </li>
      {/each}
    </ul>
  </div>
{:else if item}
  {#if item.kind === "reasoning"}
    {@const hasBody = item.summary.length > 0 || item.content.length > 0}
    <div class="reasoning-row" class:active={isReasoningActive}>
      <button
        type="button"
        class="reasoning-trigger"
        class:clickable={hasBody}
        disabled={!hasBody}
        onclick={toggleSimple}
        aria-expanded={hasBody ? simpleExpanded : undefined}
      >
        {#if isReasoningActive}
          <span class="live-dot" aria-hidden="true"></span>
          <span class="reasoning-label thinking">Thinking...</span>
        {:else}
          <span class="reasoning-dot-done" aria-hidden="true"></span>
          <span class="reasoning-label">
            Thought{reasoningDurationLabel ? ` · ${reasoningDurationLabel}` : ""}
          </span>
        {/if}
        {#if hasBody}
          <span class="reasoning-chevron" class:rotated={simpleExpanded}>
            <Icon name="chevron-right" size={12} />
          </span>
        {/if}
      </button>

      {#if hasBody}
        <div class="collapse-grid" class:open={simpleExpanded}>
          <div class="collapse-inner">
            <div class="reasoning-body">
              {#each item.summary as s}
                <p class="reasoning-text">{s}</p>
              {/each}
              {#each item.content as c}
                <p class="reasoning-text">{c}</p>
              {/each}
            </div>
          </div>
        </div>
      {/if}
    </div>
  {:else if item.kind === "plan"}
    <div class="plan-stream">
      <div class="plan-header">
        <Icon name="sparkles" size={13} />
        <span class="plan-title">Plan</span>
      </div>
      <div class="plan-markdown">
        <MarkdownBlock content={item.text} streaming={turnActive} />
      </div>
    </div>
  {:else if item.kind === "commandExecution"}
    <div class="tool-card" class:running={isCommandRunning}>
      <button
        type="button"
        class="tool-card-head"
        onclick={toggleCommand}
        aria-expanded={commandExpanded}
      >
        <span class="head-left">
          <span class="tool-icon">
            <Icon name="terminal" size={13} />
          </span>
          <code class="cmd-line">{item.command}</code>
        </span>

        <span class="head-right">
          {#if isCommandRunning}
            <span class="live-dot" aria-hidden="true"></span>
            <span class="meta-label">running</span>
          {:else}
            {#if commandLineCount > 0}
              <span class="meta-mono">
                {commandLineCount} {commandLineCount === 1 ? "line" : "lines"}
              </span>
            {/if}
            {#if item.durationMs !== null}
              <span class="meta-mono">{formatDurationMs(item.durationMs)}</span>
            {/if}
            {#if item.exitCode !== null}
              <span class="meta-exit" class:nonzero={item.exitCode !== 0}>
                exit {item.exitCode}
              </span>
            {/if}
          {/if}
          <span class="chevron-wrap" class:rotated={commandExpanded}>
            <Icon name="chevron-right" size={13} />
          </span>
        </span>
      </button>

      <div class="collapse-grid" class:open={commandExpanded}>
        <div class="collapse-inner">
          <div class="cmd-body">
            {#if item.cwd}
              <div class="cmd-cwd">{item.cwd}</div>
            {/if}
            {#if commandTailOutput}
              <pre
                bind:this={outputViewportEl}
                onscroll={handleOutputScroll}
                class="cmd-output"
              ><code>{commandTailOutput}</code></pre>
            {:else}
              <div class="cmd-empty">
                {isCommandRunning ? "Waiting for output..." : "No output"}
              </div>
            {/if}
          </div>
        </div>
      </div>
    </div>
  {:else if item.kind === "fileChange"}
    <div class="tool-card" class:running={isFileChangeRunning}>
      <button
        type="button"
        class="tool-card-head"
        onclick={toggleSimple}
        aria-expanded={simpleExpanded}
      >
        <span class="head-left">
          <span class="tool-icon">
            <Icon name="file" size={13} />
          </span>
          <span class="tool-title">
            {#if fileChangeStats.files.length === 1}
              <code class="file-single">{fileChangeStats.files[0]?.path}</code>
            {:else}
              {fileChangeStats.files.length} files modified
            {/if}
          </span>
        </span>

        <span class="head-right">
          {#if isFileChangeRunning}
            <span class="live-dot" aria-hidden="true"></span>
          {/if}
          {#if fileChangeStats.files.length === 1 && fileChangeStats.files[0] && isPreviewablePath(fileChangeStats.files[0].path)}
            <span
              role="button"
              tabindex="0"
              class="file-preview-pill"
              onclick={(e) => {
                e.stopPropagation();
                appStore.openPreviewFile(fileChangeStats.files[0]!.path);
              }}
              onkeydown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.stopPropagation();
                  e.preventDefault();
                  appStore.openPreviewFile(fileChangeStats.files[0]!.path);
                }
              }}
            >
              Preview
            </span>
          {/if}
          {#if fileChangeStats.totalAdd > 0 || fileChangeStats.totalDel > 0}
            <span class="meta-mono">+{fileChangeStats.totalAdd} -{fileChangeStats.totalDel}</span>
          {/if}
          <span class="chevron-wrap" class:rotated={simpleExpanded}>
            <Icon name="chevron-right" size={13} />
          </span>
        </span>
      </button>

      {#if fileChangeStats.files.length > 1}
        <div class="collapse-grid" class:open={!simpleExpanded}>
          <div class="collapse-inner">
            <div class="file-compact-list">
              {#each fileChangeStats.files as f}
                <div class="file-compact-row">
                  <span class="file-compact-path">{f.path}</span>
                  <div class="file-compact-actions">
                    {#if isPreviewablePath(f.path)}
                      <button
                        type="button"
                        class="file-preview-pill"
                        onclick={() => appStore.openPreviewFile(f.path)}
                      >
                        Preview
                      </button>
                    {/if}
                    {#if f.additions > 0 || f.deletions > 0}
                      <span class="meta-mono">+{f.additions} -{f.deletions}</span>
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
          </div>
        </div>
      {/if}

      <div class="collapse-grid" class:open={simpleExpanded}>
        <div class="collapse-inner">
          <div class="diff-body-wrap">
            {#if fileChangeStats.combinedDiff}
              <DiffViewer files={fileChangeStats.parsedFiles} compact={true} />
            {:else}
              <div class="cmd-empty">Diff pending</div>
            {/if}
          </div>
        </div>
      </div>
    </div>
  {:else if item.kind === "mcpToolCall"}
    <div class="tool-card" class:running={isMcpRunning}>
      <button
        type="button"
        class="tool-card-head"
        onclick={toggleSimple}
        aria-expanded={simpleExpanded}
      >
        <span class="head-left">
          <span class="tool-icon">
            <Icon name="cpu" size={13} />
          </span>
          <span class="tool-title">
            <span class="mcp-server">{item.server}</span>
            <span class="mcp-sep">·</span>
            <code class="mcp-tool">{item.tool}</code>
          </span>
        </span>

        <span class="head-right">
          {#if isMcpRunning}
            <span class="live-dot" aria-hidden="true"></span>
            <span class="meta-label">running</span>
          {:else if item.durationMs !== null}
            <span class="meta-mono">{formatDurationMs(item.durationMs)}</span>
          {:else if item.error}
            <span class="meta-exit nonzero">error</span>
          {/if}
          <span class="chevron-wrap" class:rotated={simpleExpanded}>
            <Icon name="chevron-right" size={13} />
          </span>
        </span>
      </button>

      <div class="collapse-grid" class:open={simpleExpanded}>
        <div class="collapse-inner">
          <div class="cmd-body">
            <pre class="cmd-output"><code>{JSON.stringify(item.arguments, null, 2)}</code></pre>
            {#if item.result !== null && item.result !== undefined}
              <pre class="cmd-output"><code>{typeof item.result === "string" ? item.result : JSON.stringify(item.result, null, 2)}</code></pre>
            {/if}
            {#if item.error}
              <div class="mcp-error">{item.error}</div>
            {/if}
          </div>
        </div>
      </div>
    </div>
  {:else if item.kind === "webSearch"}
    {#if webEvidence}
      <div class="tool-card">
        <button
          type="button"
          class="tool-card-head"
          onclick={toggleSimple}
          aria-expanded={simpleExpanded}
        >
          <span class="head-left">
            <span class="tool-icon"><Icon name="search" size={13} /></span>
            <span class="tool-title">
              Web <span class="inline-emph">{item.query || webEvidence.actionUrl || "search"}</span>
            </span>
          </span>
          <span class="head-right">
            {#if webEvidence.results.length > 0}
              <span class="meta-mono">
                {webEvidence.results.length} source{webEvidence.results.length === 1 ? "" : "s"}
              </span>
            {:else if webEvidence.actionLabel}
              <span class="meta-mono">{webEvidence.actionLabel}</span>
            {/if}
            <span class="chevron-wrap" class:rotated={simpleExpanded}>
              <Icon name="chevron-right" size={13} />
            </span>
          </span>
        </button>

        <div class="collapse-grid" class:open={simpleExpanded}>
          <div class="collapse-inner">
            <div class="cmd-body">
              {#if webEvidence.queries.length > 0}
                <div class="web-queries">
                  {#each webEvidence.queries as q}
                    <span class="web-query-chip">{q}</span>
                  {/each}
                </div>
              {/if}
              {#if webEvidence.actionUrl}
                <button
                  type="button"
                  class="web-source-link"
                  onclick={() => void appStore.openExternalLink(webEvidence.actionUrl!)}
                >
                  {webEvidence.actionUrl}
                </button>
              {/if}
              {#if webEvidence.pattern}
                <div class="cmd-cwd">pattern: {webEvidence.pattern}</div>
              {/if}
              {#if webEvidence.results.length > 0}
                <div class="web-results">
                  {#each webEvidence.results as res, rIdx (rIdx)}
                    <div class="web-result-row">
                      {#if res.url}
                        <button
                          type="button"
                          class="web-source-link"
                          onclick={() => void appStore.openExternalLink(res.url!)}
                        >
                          {res.title}
                        </button>
                      {:else}
                        <div class="web-source-title">{res.title}</div>
                      {/if}
                      {#if res.snippet}
                        <div class="web-source-snippet">{res.snippet}</div>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          </div>
        </div>
      </div>
    {:else}
      <div class="inline-activity">
        <Icon name="search" size={13} />
        <span class="inline-activity-text">Searched <span class="inline-emph">{item.query}</span></span>
      </div>
    {/if}
  {:else if item.kind === "collabAgentCall"}
    {@const hasPrompt = Boolean(item.prompt)}
    <div class="tool-card" class:running={isCollabRunning}>
      <button
        type="button"
        class="tool-card-head"
        class:static={!hasPrompt}
        disabled={!hasPrompt}
        onclick={toggleSimple}
        aria-expanded={hasPrompt ? simpleExpanded : undefined}
      >
        <span class="head-left">
          <span class="tool-icon">
            <Icon name="cpu" size={13} />
          </span>
          <span class="tool-title">
            Subagent <code class="mcp-tool">{item.tool}</code>
            {#if item.receiverThreadIds.length > 0}
              <span class="meta-mono">({item.receiverThreadIds.join(", ")})</span>
            {/if}
          </span>
        </span>
        <span class="head-right">
          {#if isCollabRunning}
            <span class="live-dot" aria-hidden="true"></span>
          {/if}
          {#if item.model}
            <span class="meta-mono">{item.model}</span>
          {/if}
          {#if hasPrompt}
            <span class="chevron-wrap" class:rotated={simpleExpanded}>
              <Icon name="chevron-right" size={13} />
            </span>
          {/if}
        </span>
      </button>

      {#if hasPrompt}
        <div class="collapse-grid" class:open={simpleExpanded}>
          <div class="collapse-inner">
            <div class="cmd-body">
              <div class="subagent-prompt">{item.prompt}</div>
            </div>
          </div>
        </div>
      {/if}
    </div>
  {:else if item.kind === "subAgentActivity"}
    <div class="inline-activity">
      <Icon name="cpu" size={13} />
      <span class="inline-activity-text">
        Subagent <code class="mcp-tool">{item.agentPath}</code>
      </span>
      {#if item.kindLabel}
        <span class="meta-mono">{item.kindLabel}</span>
      {/if}
    </div>
  {:else if item.kind === "dynamicToolCall"}
    <div class="tool-card" class:running={turnActive && isStatusRunning(item.status)}>
      <button
        type="button"
        class="tool-card-head"
        onclick={toggleSimple}
        aria-expanded={simpleExpanded}
      >
        <span class="head-left">
          <span class="tool-icon">
            <Icon name="sparkles" size={13} />
          </span>
          <span class="tool-title">
            {#if item.namespace}
              <span class="mcp-server">{item.namespace}</span>
              <span class="mcp-sep">·</span>
            {/if}
            <code class="mcp-tool">{item.tool}</code>
          </span>
        </span>
        <span class="head-right">
          {#if item.durationMs !== null}
            <span class="meta-mono">{formatDurationMs(item.durationMs)}</span>
          {/if}
          {#if item.success === false}
            <span class="meta-exit nonzero">failed</span>
          {/if}
          <span class="chevron-wrap" class:rotated={simpleExpanded}>
            <Icon name="chevron-right" size={13} />
          </span>
        </span>
      </button>
      <div class="collapse-grid" class:open={simpleExpanded}>
        <div class="collapse-inner">
          <div class="cmd-body">
            <pre class="cmd-output"><code>{JSON.stringify(item.arguments, null, 2)}</code></pre>
            {#if item.output}
              <pre class="cmd-output"><code>{item.output}</code></pre>
            {/if}
          </div>
        </div>
      </div>
    </div>
  {:else if item.kind === "functionCallOutput"}
    <div class="tool-card">
      <button type="button" class="tool-card-head" onclick={toggleSimple} aria-expanded={simpleExpanded}>
        <span class="head-left">
          <span class="tool-icon"><Icon name="terminal" size={13} /></span>
          <span class="tool-title">
            {#if item.namespace}<span class="mcp-server">{item.namespace}</span><span class="mcp-sep">·</span>{/if}
            <code class="mcp-tool">{item.name}</code>
          </span>
        </span>
        <span class="head-right">
          <span class="chevron-wrap" class:rotated={simpleExpanded}><Icon name="chevron-right" size={13} /></span>
        </span>
      </button>
      <div class="collapse-grid" class:open={simpleExpanded}>
        <div class="collapse-inner">
          <div class="cmd-body">
            <pre class="cmd-output"><code>{item.output}</code></pre>
          </div>
        </div>
      </div>
    </div>
  {:else if item.kind === "hookPrompt"}
    <div class="inline-activity">
      <Icon name="sparkles" size={13} />
      <span class="inline-activity-text">Hook context ({item.fragments.length} fragment{item.fragments.length === 1 ? "" : "s"})</span>
    </div>
  {:else if item.kind === "imageView"}
    <button
      type="button"
      class="inline-activity inline-clickable"
      onclick={() => void appStore.openLocalMedia(item.path, basename(item.path))}
    >
      <Icon name="image" size={13} />
      <span class="inline-activity-text">Viewed image <code class="mcp-tool">{item.path}</code></span>
    </button>
  {:else if item.kind === "imageGeneration"}
    <div class="tool-card" class:running={turnActive && isStatusRunning(item.status)}>
      <div class="tool-card-head static">
        <span class="head-left">
          <span class="tool-icon"><Icon name="image" size={13} /></span>
          <span class="tool-title">{item.revisedPrompt ?? "Image generation"}</span>
        </span>
        <span class="head-right"><span class="meta-mono">{item.status}</span></span>
      </div>
      {#if generatedImageSrc}
        <button
          type="button"
          class="gen-image-btn"
          aria-label="Expand generated image"
          onclick={() => {
            appStore.mediaPreview = {
              kind: "image",
              src: generatedImageSrc,
              title: item.revisedPrompt ?? "Generated image",
              subtitle: item.savedPath ?? null,
            };
          }}
        >
          <img src={generatedImageSrc} alt={item.revisedPrompt ?? "Generated image"} class="gen-image-thumb" />
        </button>
      {/if}
    </div>
  {:else if item.kind === "sleep"}
    <div class="inline-activity">
      <span class="inline-activity-text">Paused {item.durationMs ? formatDurationMs(item.durationMs) : ""}</span>
    </div>
  {:else if item.kind === "reviewMode"}
    <div class="compaction-line" role="separator">
      <span>{item.entered ? "Entered code review" : "Completed code review"}</span>
    </div>
  {:else if item.kind === "contextCompaction"}
    <div class="compaction-line" role="separator">
      <span>Context compacted</span>
    </div>
  {/if}
{/if}

<style>
  .tool-card {
    position: relative;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    overflow: hidden;
    animation: slide-up var(--dur-base) var(--ease-out);
    transition:
      border-color var(--dur-base) var(--ease-out),
      background var(--dur-base) var(--ease-out);
  }

  .tool-card::after {
    content: "";
    position: absolute;
    inset: 0;
    pointer-events: none;
    opacity: 0;
    background: linear-gradient(
      110deg,
      transparent 0%,
      rgba(255, 255, 255, 0.04) 45%,
      transparent 90%
    );
    background-size: 220% 100%;
    animation: shimmer-mono 2.4s linear infinite;
    transition: opacity var(--dur-base) var(--ease-out);
  }

  :global(:root[data-theme="light"]) .tool-card::after {
    background: linear-gradient(
      110deg,
      transparent 0%,
      rgba(0, 0, 0, 0.035) 45%,
      transparent 90%
    );
    background-size: 220% 100%;
  }

  .tool-card.running {
    border-color: var(--border-default);
  }

  .tool-card.running::after {
    opacity: 1;
  }

  .tool-card-head {
    position: relative;
    z-index: 1;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 11px;
    font-size: var(--text-xs);
    color: var(--text-secondary);
    text-align: left;
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .tool-card-head:not(.static):hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .tool-card-head.static {
    cursor: default;
  }

  .head-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }

  .tool-icon {
    display: inline-flex;
    align-items: center;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .cmd-line,
  .file-single {
    font-family: var(--font-mono);
    font-size: 0.76rem;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tool-title {
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .head-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .meta-mono {
    font-family: var(--font-mono);
    font-size: 0.7rem;
    color: var(--text-muted);
  }

  .meta-label {
    font-size: 0.7rem;
    color: var(--text-secondary);
  }

  .meta-exit {
    font-family: var(--font-mono);
    font-size: 0.7rem;
    color: var(--text-muted);
  }

  .meta-exit.nonzero {
    color: var(--text-primary);
    font-weight: 600;
  }

  .live-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--text-primary);
    flex-shrink: 0;
    animation: pulse-dot 1.3s ease-in-out infinite;
  }

  .chevron-wrap {
    display: inline-flex;
    align-items: center;
    color: var(--text-muted);
    transition: transform var(--dur-base) var(--ease-out);
  }

  .chevron-wrap.rotated {
    transform: rotate(90deg);
  }

  .collapse-grid {
    position: relative;
    z-index: 1;
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    transition:
      grid-template-rows var(--dur-base) var(--ease-out),
      opacity var(--dur-fast) var(--ease-out);
  }

  .collapse-grid.open {
    grid-template-rows: 1fr;
    opacity: 1;
  }

  .collapse-inner {
    overflow: hidden;
    min-height: 0;
  }

  .cmd-body {
    border-top: 1px solid var(--border-subtle);
    background: var(--bg-code);
    padding: 8px 11px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .cmd-cwd {
    font-family: var(--font-mono);
    font-size: 0.6875rem;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cmd-output {
    margin: 0;
    max-height: 220px;
    overflow-y: auto;
    font-family: var(--font-mono);
    font-size: 0.74rem;
    line-height: 1.5;
    color: var(--text-secondary);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .cmd-empty {
    font-size: 0.72rem;
    color: var(--text-muted);
  }

  .file-compact-list {
    border-top: 1px solid var(--border-subtle);
    padding: 5px 11px;
    display: flex;
    flex-direction: column;
    gap: 3px;
    background: var(--bg-elevated);
  }

  .file-compact-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 0.72rem;
  }

  .file-compact-path {
    font-family: var(--font-mono);
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .diff-body-wrap {
    border-top: 1px solid var(--border-subtle);
    padding: 10px;
    background: var(--bg-code);
  }

  .reasoning-row {
    display: flex;
    flex-direction: column;
    animation: slide-up var(--dur-base) var(--ease-out);
  }

  .reasoning-trigger {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 3px 0;
    align-self: flex-start;
    font-size: var(--text-xs);
    color: var(--text-muted);
    cursor: default;
    transition: color var(--dur-fast) var(--ease-out);
  }

  .reasoning-trigger.clickable {
    cursor: pointer;
  }

  .reasoning-trigger.clickable:hover {
    color: var(--text-primary);
  }

  .reasoning-dot-done {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--text-muted);
    opacity: 0.7;
  }

  .reasoning-label.thinking {
    color: var(--text-secondary);
    animation: breathe 1.8s ease-in-out infinite;
  }

  .reasoning-chevron {
    display: inline-flex;
    align-items: center;
    opacity: 0.7;
    transition: transform var(--dur-base) var(--ease-out);
  }

  .reasoning-chevron.rotated {
    transform: rotate(90deg);
  }

  .reasoning-body {
    margin: 4px 0 6px 2px;
    padding-left: 12px;
    border-left: 1px solid var(--border-default);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .reasoning-text {
    margin: 0;
    font-size: var(--text-xs);
    line-height: 1.55;
    color: var(--text-secondary);
    white-space: pre-wrap;
  }

  .plan-stream {
    padding: 4px 0 4px 12px;
    border-left: 1.5px solid var(--border-default);
    display: flex;
    flex-direction: column;
    gap: 6px;
    animation: slide-up var(--dur-base) var(--ease-out);
  }

  .plan-header {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-secondary);
  }

  .plan-title {
    letter-spacing: 0.01em;
  }

  .plan-explanation {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .plan-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .plan-step {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-sm);
    color: var(--text-muted);
    transition: color var(--dur-base) var(--ease-out);
  }

  .plan-step[data-status="inProgress"] {
    color: var(--text-primary);
  }

  .plan-step[data-status="completed"] {
    color: var(--text-secondary);
  }

  .step-indicator {
    width: 14px;
    height: 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: var(--text-primary);
    transition: transform var(--dur-base) var(--ease-out);
  }

  .step-hollow {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    border: 1.25px solid var(--text-muted);
    transition: border-color var(--dur-base) var(--ease-out);
  }

  .step-pulse {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--text-primary);
    animation: pulse-dot 1.2s ease-in-out infinite;
  }

  .plan-markdown {
    font-size: var(--text-sm);
  }

  .inline-activity {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 3px 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
    animation: slide-up var(--dur-base) var(--ease-out);
  }

  .inline-activity-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .inline-emph {
    color: var(--text-secondary);
  }

  .mcp-server {
    color: var(--text-secondary);
    font-weight: 500;
  }

  .mcp-sep {
    margin: 0 4px;
    color: var(--text-muted);
  }

  .mcp-tool {
    font-family: var(--font-mono);
    font-size: 0.75rem;
    color: var(--text-primary);
  }

  .mcp-error {
    font-size: var(--text-xs);
    color: var(--text-primary);
    padding: 4px 0;
  }

  .subagent-prompt {
    font-size: var(--text-xs);
    line-height: 1.5;
    color: var(--text-secondary);
    white-space: pre-wrap;
  }

  .compaction-line {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 0;
    font-size: 0.7rem;
    color: var(--text-muted);
  }

  .compaction-line::before,
  .compaction-line::after {
    content: "";
    flex: 1;
    height: 1px;
    background: var(--border-subtle);
  }

  .file-compact-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .file-preview-pill {
    padding: 1px 6px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-default);
    background: var(--bg-surface);
    font-size: 0.66rem;
    color: var(--text-secondary);
    cursor: pointer;
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .file-preview-pill:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .inline-clickable {
    text-align: left;
    border-radius: var(--radius-sm);
    padding: 3px 6px;
    transition: background var(--dur-fast) var(--ease-out);
  }

  .inline-clickable:hover {
    background: var(--bg-hover);
  }

  .gen-image-btn {
    display: block;
    width: 100%;
    padding: 8px 11px 10px;
    border-top: 1px solid var(--border-subtle);
    background: var(--bg-code);
    text-align: left;
  }

  .gen-image-thumb {
    max-width: 100%;
    max-height: 240px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    object-fit: contain;
  }

  .web-queries {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .web-query-chip {
    padding: 2px 7px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    font-size: 0.69rem;
    color: var(--text-secondary);
  }

  .web-results {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .web-result-row {
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .web-source-link,
  .web-source-title {
    text-align: left;
    font-size: 0.74rem;
    font-weight: 500;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .web-source-link:hover {
    text-decoration: underline;
  }

  .web-source-snippet {
    font-size: 0.71rem;
    line-height: 1.45;
    color: var(--text-secondary);
  }

  @media (prefers-reduced-motion: reduce) {
    .tool-card,
    .tool-card::after,
    .reasoning-row,
    .plan-stream,
    .inline-activity {
      animation: none !important;
    }
    .collapse-grid,
    .chevron-wrap,
    .reasoning-chevron {
      transition: none !important;
    }
  }
</style>
