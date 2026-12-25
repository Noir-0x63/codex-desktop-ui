<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import {
    ensureMarkdownReady,
    getMarkdownRenderRevision,
    isMarkdownPipelineReady,
    preloadLanguages,
    preloadMath,
    renderSafeMarkdownBlockSync,
    renderSafeMarkdownSync,
    renderSafeMermaidSvg,
  } from "../utils/markdown";
  import { splitStableMarkdownBlocks } from "../utils/markdownBlocks";
  import Icon from "./Icon.svelte";

  interface Props {
    content: string;
    collapsible?: boolean;
    streaming?: boolean;
  }

  let { content, collapsible = false, streaming = false }: Props = $props();

  let pipelineReady = $state(isMarkdownPipelineReady());
  let renderRev = $state(getMarkdownRenderRevision());
  let tailHtml = $state("");
  let copied = $state(false);
  let wrapped = $state(false);
  let collapsed = $state(false);
  let bodyEl = $state<HTMLDivElement | null>(null);

  const preloadedKeys = new Set<string>();
  let pendingTailSource = "";
  let tailTimer: ReturnType<typeof setTimeout> | null = null;
  let lastTailRenderAt = 0;

  let isLong = $derived(collapsible && content.split("\n").length > 28);
  let partitioned = $derived(splitStableMarkdownBlocks(content, streaming));

  let renderedCommitted = $derived.by(() => {
    void renderRev;
    if (!pipelineReady) {
      return [] as Array<{ key: string; html: string }>;
    }
    return partitioned.committed.map((chunk) => ({
      key: chunk.key,
      html: renderSafeMarkdownBlockSync(chunk.source) ?? "",
    }));
  });

  $effect(() => {
    const el = bodyEl;
    if (!el) return;
    el.addEventListener("click", handleClick);
    return () => {
      el.removeEventListener("click", handleClick);
    };
  });

  $effect(() => {
    if (pipelineReady) return;
    let cancelled = false;
    void ensureMarkdownReady().then(() => {
      if (!cancelled) {
        pipelineReady = true;
      }
    });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const committed = partitioned.committed;
    const tail = partitioned.activeTail;
    const toScan: string[] = [];
    for (const chunk of committed) {
      if (!preloadedKeys.has(chunk.key)) {
        preloadedKeys.add(chunk.key);
        toScan.push(chunk.source);
      }
    }
    if (tail) {
      toScan.push(tail);
    }
    if (toScan.length === 0) return;
    const combined = toScan.join("\n\n");
    let cancelled = false;
    void Promise.all([preloadLanguages(combined), preloadMath(combined)]).then(
      ([loadedNewLang, loadedMath]) => {
        if (!cancelled && (loadedNewLang || loadedMath)) {
          renderRev = getMarkdownRenderRevision();
        }
      },
    );
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const tail = partitioned.activeTail;
    const rev = renderRev;
    if (!tail) {
      pendingTailSource = "";
      if (tailTimer !== null) {
        clearTimeout(tailTimer);
        tailTimer = null;
      }
      tailHtml = "";
      lastTailRenderAt = 0;
      return;
    }
    if (!pipelineReady) return;
    void rev;
    pendingTailSource = tail;

    const renderNow = () => {
      tailTimer = null;
      lastTailRenderAt = Date.now();
      const rendered = renderSafeMarkdownSync(pendingTailSource);
      if (rendered !== null) {
        tailHtml = rendered;
      }
    };

    const elapsed = Date.now() - lastTailRenderAt;
    if (!streaming || lastTailRenderAt === 0 || elapsed >= 80) {
      if (tailTimer !== null) {
        clearTimeout(tailTimer);
        tailTimer = null;
      }
      renderNow();
    } else if (tailTimer === null) {
      tailTimer = setTimeout(renderNow, 80 - elapsed);
    }
  });

  $effect(() => {
    return () => {
      if (tailTimer !== null) {
        clearTimeout(tailTimer);
        tailTimer = null;
      }
    };
  });

  function hydrateMermaid(node: HTMLElement, _html: string) {
    let seq = 0;

    async function run(): Promise<void> {
      const currentSeq = ++seq;
      const wraps = Array.from(node.querySelectorAll<HTMLElement>(".mermaid-block-wrap"));
      for (const wrap of wraps) {
        const renderTarget = wrap.querySelector<HTMLElement>("[data-mermaid-diagram]");
        const sourcePre = wrap.querySelector<HTMLElement>("pre.mermaid-source");
        const codeEl = sourcePre?.querySelector("code");
        if (!renderTarget || !sourcePre || !codeEl) continue;
        if (renderTarget.getAttribute("data-mermaid-diagram") === "ready") continue;
        const source = codeEl.textContent ?? "";
        const svg = await renderSafeMermaidSvg(source);
        if (currentSeq !== seq || !wrap.isConnected) return;
        if (svg) {
          renderTarget.innerHTML = svg;
          renderTarget.setAttribute("data-mermaid-diagram", "ready");
          renderTarget.hidden = false;
          sourcePre.hidden = true;
        } else {
          renderTarget.innerHTML = "";
          renderTarget.hidden = true;
          sourcePre.hidden = false;
        }
      }
    }

    void run();

    return {
      update(_nextHtml: string) {
        void run();
      },
      destroy() {
        seq += 1;
      },
    };
  }

  function handleClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    const toggleMermaid = target?.closest<HTMLButtonElement>("[data-mermaid-toggle]");
    if (toggleMermaid) {
      const wrap = toggleMermaid.closest<HTMLElement>(".mermaid-block-wrap");
      const renderEl = wrap?.querySelector<HTMLElement>("[data-mermaid-diagram]");
      const sourceEl = wrap?.querySelector<HTMLElement>("pre.mermaid-source");
      if (renderEl && sourceEl && renderEl.getAttribute("data-mermaid-diagram") === "ready") {
        const showingSource = !sourceEl.hidden;
        sourceEl.hidden = showingSource;
        renderEl.hidden = !showingSource;
        toggleMermaid.textContent = showingSource ? "Code" : "Diagram";
      }
      return;
    }

    const copyBtn = target?.closest<HTMLButtonElement>("[data-copy-code]");
    if (copyBtn) {
      const wrap = copyBtn.closest(".code-block-wrap, .mermaid-block-wrap");
      const codeEl = wrap?.querySelector("pre.code-block code");
      const codeText = codeEl?.textContent ?? "";
      void navigator.clipboard.writeText(codeText).then(() => {
        copyBtn.textContent = "Copied";
        setTimeout(() => {
          if (copyBtn.isConnected) {
            copyBtn.textContent = "Copy";
          }
        }, 1500);
      }).catch(() => {});
      return;
    }

    const anchor = target?.closest("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (href) {
      event.preventDefault();
      void appStore.openExternalLink(href);
    }
  }

  async function copyContent(): Promise<void> {
    try {
      await navigator.clipboard.writeText(content);
      copied = true;
      setTimeout(() => {
        copied = false;
      }, 1500);
    } catch {
      copied = false;
    }
  }
</script>

<div class="md-wrapper" class:nowrap={!wrapped}>
  {#if isLong}
    <div class="md-toolbar">
      <button type="button" class="pill" onclick={() => (collapsed = !collapsed)}>
        <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={12} />
        <span>{collapsed ? "Expand" : "Collapse"}</span>
      </button>
      <div class="md-actions">
        <button type="button" class="pill" onclick={() => (wrapped = !wrapped)}>
          {wrapped ? "No wrap" : "Wrap"}
        </button>
        <button type="button" class="pill" onclick={copyContent}>
          <Icon name={copied ? "check" : "copy"} size={12} />
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
    </div>
  {/if}

  {#if !collapsed}
    <div bind:this={bodyEl} class="markdown-body" role="region" aria-label="Message content">
      {#each renderedCommitted as block (block.key)}
        <div class="md-chunk" use:hydrateMermaid={block.html}>
          {@html block.html}
        </div>
      {/each}
      {#if tailHtml}
        <div class="md-tail">
          {@html tailHtml}
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .md-wrapper {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .md-wrapper.nowrap :global(pre.code-block) {
    white-space: pre;
    overflow-x: auto;
  }

  .md-wrapper:not(.nowrap) :global(pre.code-block) {
    white-space: pre-wrap;
    word-break: break-word;
  }

  .markdown-body > .md-chunk:first-child > :global(*:first-child),
  .markdown-body > .md-tail:first-child > :global(*:first-child) {
    margin-top: 0;
  }

  .markdown-body > .md-chunk:last-child > :global(*:last-child),
  .markdown-body > .md-tail:last-child > :global(*:last-child) {
    margin-bottom: 0;
  }

  .md-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .md-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
</style>
