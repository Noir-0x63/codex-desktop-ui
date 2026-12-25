<script lang="ts">
  import { createVirtualizer } from "@tanstack/svelte-virtual";
  import { VIRTUALIZE_DIFF_LINES, type DiffLine } from "../utils/diff";

  interface Props {
    lines: DiffLine[];
  }

  let { lines }: Props = $props();
  let scrollerEl = $state<HTMLDivElement | null>(null);
  let useVirtual = $derived(lines.length > VIRTUALIZE_DIFF_LINES);

  const virtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: 0,
    getScrollElement: () => scrollerEl,
    estimateSize: () => 18,
    overscan: 20,
  });

  $effect(() => {
    const scroller = scrollerEl;
    const count = useVirtual ? lines.length : 0;
    $virtualizer.setOptions({
      count,
      getScrollElement: () => scroller,
    });
  });
</script>

{#if useVirtual}
  <div class="diff-body diff-body-virtual" bind:this={scrollerEl}>
    <div class="diff-virtual-inner" style={`height: ${$virtualizer.getTotalSize()}px;`}>
      {#each $virtualizer.getVirtualItems() as row (row.key)}
        {@const line = lines[row.index]}
        {#if line}
          <div
            class={`diff-line diff-virtual-line diff-${line.kind === "meta" ? "line-meta" : line.kind}`}
            style={`transform: translateY(${row.start}px);`}
          >
            <code>{line.text}</code>
          </div>
        {/if}
      {/each}
    </div>
  </div>
{:else}
  <div class="diff-body">
    {#each lines as line}
      <div class={`diff-line diff-${line.kind === "meta" ? "line-meta" : line.kind}`}>
        <code>{line.text}</code>
      </div>
    {/each}
  </div>
{/if}

<style>
  .diff-body {
    overflow-x: auto;
    padding: 6px 0;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    line-height: 1.48;
  }

  .diff-body-virtual {
    max-height: 460px;
    overflow-y: auto;
  }

  .diff-virtual-inner {
    position: relative;
    min-width: max-content;
    width: 100%;
  }

  .diff-virtual-line {
    position: absolute;
    top: 0;
    left: 0;
    min-width: 100%;
    height: 18px;
    line-height: 18px;
  }

  .diff-line {
    padding: 0 12px;
    white-space: pre;
    border-left: 2px solid transparent;
  }

  .diff-add {
    background: var(--diff-add-bg);
    color: var(--diff-add-text);
    border-left-color: var(--border-strong);
  }

  .diff-del {
    background: var(--diff-del-bg);
    color: var(--diff-del-text);
    border-left-color: var(--border-subtle);
  }

  .diff-hunk {
    color: var(--text-secondary);
    background: var(--accent-muted);
    padding-top: 2px;
    padding-bottom: 2px;
  }

  .diff-line-meta {
    color: var(--text-muted);
  }

  .diff-context {
    color: var(--text-secondary);
  }
</style>
