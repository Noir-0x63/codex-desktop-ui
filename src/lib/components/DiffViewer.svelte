<script lang="ts">
  import {
    parseUnifiedDiff,
    shouldAutoCollapseDiffFile,
    type ParsedDiffFile,
  } from "../utils/diff";
  import Icon from "./Icon.svelte";
  import VirtualizedDiffBody from "./VirtualizedDiffBody.svelte";

  interface Props {
    diff?: string;
    files?: ParsedDiffFile[];
    compact?: boolean;
  }

  let { diff = "", files: preParsedFiles, compact = false }: Props = $props();

  let files = $derived(preParsedFiles ?? parseUnifiedDiff(diff));
  let collapsedFiles = $state<Record<string, boolean>>({});
  let copiedPath = $state<string | null>(null);
  let fileSections: Record<number, HTMLElement | null> = {};

  function toggleFile(path: string, currentlyCollapsed: boolean): void {
    collapsedFiles[path] = !currentlyCollapsed;
  }

  function registerSection(node: HTMLElement, idx: number): { destroy: () => void } {
    fileSections[idx] = node;
    return {
      destroy: () => {
        if (fileSections[idx] === node) {
          delete fileSections[idx];
        }
      },
    };
  }

  function scrollToFile(idx: number): void {
    const target = fileSections[idx];
    if (!target) return;
    const reduced =
      document.documentElement.getAttribute("data-reduced-motion") === "true" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "nearest",
    });
  }

  async function copyFileDiff(path: string, lines: { text: string }[]): Promise<void> {
    try {
      await navigator.clipboard.writeText(lines.map((l) => l.text).join("\n"));
      copiedPath = path;
      setTimeout(() => {
        if (copiedPath === path) copiedPath = null;
      }, 1500);
    } catch {
      copiedPath = null;
    }
  }
</script>

{#if files.length === 0}
  <div class="diff-empty">No file changes recorded yet.</div>
{:else}
  <div class="diff-list" class:compact>
    {#if files.length > 1}
      <nav class="diff-nav" aria-label="Changed files">
        {#each files as file, idx (`${idx}-${file.path}`)}
          <button
            type="button"
            class="diff-nav-chip"
            onclick={() => scrollToFile(idx)}
          >
            <span class="diff-nav-name">{file.path}</span>
            <span class="diff-stat">+{file.additions} -{file.deletions}</span>
          </button>
        {/each}
      </nav>
    {/if}

    {#each files as file, idx (`${idx}-${file.path}`)}
      {@const isCollapsed = collapsedFiles[file.path] ?? shouldAutoCollapseDiffFile(file.lines.length, compact)}
      <section class="diff-file" use:registerSection={idx}>
        <header class="diff-header">
          <button
            type="button"
            class="diff-toggle"
            onclick={() => toggleFile(file.path, isCollapsed)}
            aria-expanded={!isCollapsed}
          >
            <Icon name={isCollapsed ? "chevron-right" : "chevron-down"} size={14} />
            <span class="diff-path">{file.path}</span>
          </button>
          <div class="diff-meta">
            <span class="diff-stat">+{file.additions} / -{file.deletions}</span>
            <button
              type="button"
              class="btn-icon"
              title="Copy diff"
              aria-label={`Copy diff for ${file.path}`}
              onclick={() => copyFileDiff(file.path, file.lines)}
            >
              <Icon name={copiedPath === file.path ? "check" : "copy"} size={13} />
            </button>
          </div>
        </header>

        {#if !isCollapsed}
          <VirtualizedDiffBody lines={file.lines} />
        {/if}
      </section>
    {/each}
  </div>
{/if}

<style>
  .diff-empty {
    padding: 20px;
    text-align: center;
    color: var(--text-muted);
    font-size: var(--text-sm);
  }

  .diff-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .diff-nav {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .diff-nav-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 9px;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    transition:
      background var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out);
  }

  .diff-nav-chip:hover {
    background: var(--bg-hover);
    border-color: var(--border-strong);
    color: var(--text-primary);
  }

  .diff-nav-name {
    font-family: var(--font-mono);
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .diff-file {
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    background: var(--bg-code);
    overflow: hidden;
  }

  .diff-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    background: var(--bg-elevated);
    border-bottom: 1px solid var(--border-subtle);
  }

  .diff-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--text-primary);
    font-size: var(--text-xs);
    font-family: var(--font-mono);
  }

  .diff-path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .diff-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .diff-stat {
    font-family: var(--font-mono);
    font-size: 0.7rem;
    color: var(--text-muted);
  }

</style>
