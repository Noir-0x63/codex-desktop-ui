<script lang="ts">
  import { appStore } from "../stores/app.svelte";
  import { focusTrap } from "../utils/focusTrap";
  import Icon from "./Icon.svelte";

  let zoom = $state(1);
  let pdfBlobUrl = $state<string | null>(null);

  $effect(() => {
    const media = appStore.mediaPreview;
    if (!media) {
      pdfBlobUrl = null;
      return;
    }
    zoom = 1;
    if (media.kind !== "pdf") {
      pdfBlobUrl = null;
      return;
    }
    if (!media.src.startsWith("data:")) {
      pdfBlobUrl = media.src;
      return;
    }
    const commaIdx = media.src.indexOf(",");
    if (commaIdx < 0) {
      pdfBlobUrl = null;
      return;
    }
    const b64 = media.src.slice(commaIdx + 1);
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    pdfBlobUrl = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  });

  function close(): void {
    appStore.mediaPreview = null;
  }

  function stepZoom(delta: number): void {
    zoom = Math.max(0.25, Math.min(4, Number((zoom + delta).toFixed(2))));
  }
</script>

{#if appStore.mediaPreview}
  {@const media = appStore.mediaPreview}
  <div class="modal-backdrop media-backdrop" role="presentation" onclick={close}>
    <div
      use:focusTrap={{ active: Boolean(appStore.mediaPreview), onEscape: close }}
      class="modal-panel media-panel"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-labelledby="media-preview-title"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <header class="media-head">
        <div class="media-meta">
          <h2 id="media-preview-title">{media.title}</h2>
          {#if media.subtitle}
            <div class="media-sub">{media.subtitle}</div>
          {/if}
        </div>
        <div class="media-actions">
          {#if media.kind === "image"}
            <button type="button" class="btn-xs" onclick={() => stepZoom(-0.25)}>-</button>
            <button type="button" class="btn-xs" onclick={() => (zoom = 1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" class="btn-xs" onclick={() => stepZoom(0.25)}>+</button>
          {/if}
          <button type="button" class="btn-icon" aria-label="Close preview" onclick={close}>
            <Icon name="close" size={16} />
          </button>
        </div>
      </header>

      <div class="media-stage">
        {#if media.kind === "image"}
          <div class="image-scroll">
            <img
              src={media.src}
              alt={media.title}
              style={`transform: scale(${zoom});`}
              class="preview-img"
            />
          </div>
        {:else if media.kind === "audio"}
          <audio controls autoplay src={media.src} class="preview-audio"></audio>
        {:else if media.kind === "video"}
          <video controls autoplay src={media.src} class="preview-video">
            <track kind="captions" />
          </video>
        {:else if media.kind === "pdf" && pdfBlobUrl}
          <iframe src={pdfBlobUrl} title={media.title} class="preview-pdf"></iframe>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .media-backdrop {
    z-index: 80;
  }

  .media-panel {
    width: min(920px, 92vw);
    max-height: 88vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .media-head {
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .media-meta {
    min-width: 0;
  }

  .media-meta h2 {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .media-sub {
    margin-top: 2px;
    font-family: var(--font-mono);
    font-size: 0.7rem;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .media-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .btn-xs {
    height: 26px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .btn-xs:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }

  .media-stage {
    flex: 1;
    min-height: 260px;
    background: var(--bg-code);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    padding: 16px;
  }

  .image-scroll {
    width: 100%;
    height: 100%;
    max-height: 74vh;
    overflow: auto;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .preview-img {
    max-width: 100%;
    max-height: 70vh;
    object-fit: contain;
    transform-origin: center;
    transition: transform var(--dur-fast) var(--ease-out);
  }

  .preview-audio {
    width: min(460px, 100%);
  }

  .preview-video {
    max-width: 100%;
    max-height: 70vh;
    border-radius: var(--radius-sm);
  }

  .preview-pdf {
    width: 100%;
    height: 72vh;
    border: none;
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
  }
</style>
