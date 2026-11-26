<script lang="ts">
  import { tick } from "svelte";
  import { appStore } from "../stores/app.svelte";
  import {
    preloadLanguages,
    renderSafeMarkdown,
    renderSafeMarkdownSync,
  } from "../utils/markdown";
  import Icon from "./Icon.svelte";

  interface Props {
    content: string;
    collapsible?: boolean;
  }

  let { content, collapsible = false }: Props = $props();

  let html = $state("");
  let copied = $state(false);
  let wrapped = $state(false);
  let collapsed = $state(false);
  let bodyEl = $state<HTMLDivElement | null>(null);

  let isLong = $derived(collapsible && content.split("\n").length > 28);

  $effect(() => {
    const el = bodyEl;
    if (!el) return;
    el.addEventListener("click", handleClick);
    return () => {
      el.removeEventListener("click", handleClick);
    };
  });

  async function applyRenderedHtml(rendered: string): Promise<void> {
    const prevScrolls = bodyEl
      ? Array.from(bodyEl.querySelectorAll("pre.code-block")).map((pre) => pre.scrollLeft)
      : [];
    html = rendered;
    if (prevScrolls.length > 0) {
      await tick();
      if (bodyEl) {
        const nextPres = bodyEl.querySelectorAll("pre.code-block");
        nextPres.forEach((pre, idx) => {
          const saved = prevScrolls[idx];
          if (saved !== undefined && saved > 0) {
            pre.scrollLeft = saved;
          }
        });
      }
    }
  }

  $effect(() => {
    const src = content;
    let cancelled = false;
    const immediate = renderSafeMarkdownSync(src);
    if (immediate !== null) {
      void applyRenderedHtml(immediate);
    }
    (async () => {
      const loadedNewLang = await preloadLanguages(src);
      if (cancelled) return;
      if (immediate === null || loadedNewLang) {
        const rendered = await renderSafeMarkdown(src);
        if (!cancelled) {
          await applyRenderedHtml(rendered);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  function handleClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    const copyBtn = target?.closest<HTMLButtonElement>("[data-copy-code]");
    if (copyBtn) {
      const wrap = copyBtn.closest(".code-block-wrap");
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
      {@html html}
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
