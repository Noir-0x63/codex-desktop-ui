<script lang="ts">
  import { createVirtualizer } from "@tanstack/svelte-virtual";
  import { appStore } from "../stores/app.svelte";
  import type { ActivityVerbosity, FsDirEntry, MediaPreviewTarget } from "../types/domain";
  import { decodeBase64Utf8, encodeUtf8Base64, MAX_INLINE_FILE_BYTES } from "../utils/base64";
  import { formatClockMs, inferMediaFromPath, isPreviewableArtifact } from "../utils/format";
  import DiffViewer from "./DiffViewer.svelte";
  import Icon from "./Icon.svelte";
  import MarkdownBlock from "./MarkdownBlock.svelte";

  let timelineScrollEl = $state<HTMLDivElement | null>(null);

  let fsEntries = $state<FsDirEntry[]>([]);
  let fsLoading = $state(false);
  let fsError = $state<string | null>(null);
  let selectedFilePath = $state<string | null>(null);
  let selectedFileText = $state("");
  let selectedFileMedia = $state<MediaPreviewTarget | null>(null);
  let fileDirty = $state(false);
  let newEntryName = $state("");

  let previewPathInput = $state("");
  let previewLoading = $state(false);
  let previewError = $state<string | null>(null);
  let previewText = $state("");
  let previewBase64 = $state("");
  let previewShowSource = $state(false);
  let previewAllowScripts = $state(false);
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  let previewLoadSeq = 0;

  let execCommandText = $state("");
  let execStdinText = $state("");
  let shellBusy = $state(false);

  function isPreviewableExt(path: string): boolean {
    return isPreviewableArtifact(path);
  }

  let previewFileRevision = $derived.by(() => {
    const target = appStore.previewFilePath;
    const thread = appStore.activeThread;
    if (!target || !thread) return 0;
    const resolvedTarget = resolveWorkspacePath(target);
    let count = 0;
    for (const turn of thread.turns) {
      for (const item of turn.items) {
        if (item.kind === "fileChange" && item.status !== "inProgress" && item.status !== "pending") {
          for (const ch of item.changes) {
            if (ch.path === target || resolveWorkspacePath(ch.path) === resolvedTarget) {
              count++;
            }
          }
        }
      }
    }
    return count;
  });

  let previewCandidates = $derived.by(() => {
    const set = new Set<string>();
    const thread = appStore.activeThread;
    if (thread) {
      for (let t = thread.turns.length - 1; t >= 0; t--) {
        const turn = thread.turns[t];
        if (!turn) continue;
        for (const item of turn.items) {
          if (item.kind === "fileChange") {
            for (const ch of item.changes) {
              if (isPreviewableExt(ch.path)) set.add(ch.path);
            }
          }
        }
      }
    }
    return Array.from(set);
  });

  function resolveWorkspacePath(path: string): string {
    const clean = path.trim();
    if (!clean || clean.startsWith("/") || !appStore.settings.activeProject) {
      return clean;
    }
    return `${appStore.settings.activeProject.replace(/\/+$/, "")}/${clean}`;
  }

  async function checkFileSizeWithinLimit(path: string): Promise<void> {
    try {
      const meta = await appStore.callRpc<{ size?: number; byteLength?: number }>("fs/getMetadata", {
        path,
      });
      const size = meta?.size ?? meta?.byteLength;
      if (typeof size === "number" && size > MAX_INLINE_FILE_BYTES) {
        const mb = (size / (1024 * 1024)).toFixed(1);
        throw new Error(`File is ${mb} MB (exceeds ${(MAX_INLINE_FILE_BYTES / (1024 * 1024)).toFixed(0)} MB inline preview limit).`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("inline preview limit")) {
        throw err;
      }
    }
  }

  async function loadPreviewArtifact(targetPath: string): Promise<void> {
    const resolved = resolveWorkspacePath(targetPath);
    if (!resolved) return;
    const seq = ++previewLoadSeq;
    previewLoading = true;
    previewError = null;
    try {
      await checkFileSizeWithinLimit(resolved);
      if (seq !== previewLoadSeq) return;
      const res = await appStore.callRpc<{ dataBase64: string }>("fs/readFile", {
        path: resolved,
      });
      if (seq !== previewLoadSeq) return;
      previewBase64 = res.dataBase64;
      previewText = decodeBase64Utf8(res.dataBase64);
    } catch (err) {
      if (seq !== previewLoadSeq) return;
      previewError = err instanceof Error ? err.message : String(err);
      previewText = "";
      previewBase64 = "";
    } finally {
      if (seq === previewLoadSeq) {
        previewLoading = false;
      }
    }
  }

  function schedulePreviewLoad(targetPath: string, immediate = false): void {
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    if (immediate) {
      void loadPreviewArtifact(targetPath);
      return;
    }
    previewTimer = setTimeout(() => {
      previewTimer = null;
      void loadPreviewArtifact(targetPath);
    }, 100);
  }

  $effect(() => {
    return () => {
      if (previewTimer) {
        clearTimeout(previewTimer);
        previewTimer = null;
      }
      previewLoadSeq++;
    };
  });

  $effect(() => {
    const ws = appStore.settings.activeProject;
    if (ws && !appStore.inspectorFsPath) {
      appStore.inspectorFsPath = ws;
    }
  });

  $effect(() => {
    if (appStore.activityTab === "files" && appStore.inspectorFsPath && fsEntries.length === 0 && !fsLoading) {
      void loadDirectory(appStore.inspectorFsPath);
    }
  });

  $effect(() => {
    if (appStore.activityTab === "preview") {
      const target = appStore.previewFilePath ?? previewCandidates[0] ?? null;
      if (target && target !== previewPathInput) {
        previewPathInput = target;
        appStore.previewFilePath = target;
        schedulePreviewLoad(target, true);
      }
    }
  });

  $effect(() => {
    const latestEv = appStore.fsWatchEvents[0];
    const target = appStore.previewFilePath;
    if (appStore.activityTab === "preview" && latestEv && target) {
      const resolved = resolveWorkspacePath(target);
      if (latestEv.path === resolved || latestEv.path === target) {
        schedulePreviewLoad(target, false);
      }
    }
  });

  $effect(() => {
    const target = appStore.previewFilePath;
    const rev = previewFileRevision;
    if (appStore.activityTab === "preview" && target && rev > 0) {
      schedulePreviewLoad(target, false);
    }
  });

  function joinFsPath(base: string, name: string): string {
    if (!base || base === "/") return `/${name}`;
    return `${base.replace(/\/+$/, "")}/${name}`;
  }

  function parentFsPath(path: string): string {
    const clean = path.replace(/\/+$/, "");
    const idx = clean.lastIndexOf("/");
    if (idx <= 0) return "/";
    return clean.slice(0, idx);
  }


  async function loadDirectory(targetPath: string): Promise<void> {
    if (!targetPath) return;
    fsLoading = true;
    fsError = null;
    try {
      const res = await appStore.callRpc<{ entries?: FsDirEntry[] }>("fs/readDirectory", {
        path: targetPath,
      });
      appStore.inspectorFsPath = targetPath;
      const items = Array.isArray(res?.entries) ? res.entries : [];
      fsEntries = [...items].sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.fileName.localeCompare(b.fileName);
      });
    } catch (err) {
      fsError = err instanceof Error ? err.message : String(err);
    } finally {
      fsLoading = false;
    }
  }

  async function openFsFile(path: string): Promise<void> {
    fsLoading = true;
    fsError = null;
    try {
      await checkFileSizeWithinLimit(path);
      const res = await appStore.callRpc<{ dataBase64: string }>("fs/readFile", { path });
      const mediaInfo = inferMediaFromPath(path, false);
      selectedFilePath = path;
      fileDirty = false;
      if (mediaInfo) {
        selectedFileText = "";
        selectedFileMedia = {
          kind: mediaInfo.kind,
          src: `data:${mediaInfo.mime};base64,${res.dataBase64}`,
          title: path.split("/").pop() ?? path,
          subtitle: path,
        };
      } else {
        selectedFileMedia = null;
        selectedFileText = decodeBase64Utf8(res.dataBase64);
      }
    } catch (err) {
      fsError = err instanceof Error ? err.message : String(err);
    } finally {
      fsLoading = false;
    }
  }

  async function saveFsFile(): Promise<void> {
    if (!selectedFilePath) return;
    fsLoading = true;
    fsError = null;
    try {
      await appStore.callRpc("fs/writeFile", {
        path: selectedFilePath,
        dataBase64: encodeUtf8Base64(selectedFileText),
      });
      fileDirty = false;
    } catch (err) {
      fsError = err instanceof Error ? err.message : String(err);
    } finally {
      fsLoading = false;
    }
  }

  async function createFsFolder(): Promise<void> {
    const name = newEntryName.trim();
    if (!name || !appStore.inspectorFsPath) return;
    fsError = null;
    try {
      await appStore.callRpc("fs/createDirectory", {
        path: joinFsPath(appStore.inspectorFsPath, name),
        recursive: true,
      });
      newEntryName = "";
      await loadDirectory(appStore.inspectorFsPath);
    } catch (err) {
      fsError = err instanceof Error ? err.message : String(err);
    }
  }

  async function removeFsEntry(target: string): Promise<void> {
    fsError = null;
    try {
      await appStore.callRpc("fs/remove", { path: target, recursive: true, force: true });
      if (selectedFilePath === target) {
        selectedFilePath = null;
        selectedFileText = "";
        fileDirty = false;
      }
      await loadDirectory(appStore.inspectorFsPath);
    } catch (err) {
      fsError = err instanceof Error ? err.message : String(err);
    }
  }

  async function toggleFsWatch(): Promise<void> {
    if (!appStore.inspectorFsPath) return;
    fsError = null;
    try {
      if (appStore.inspectorWatchId) {
        await appStore.callRpc("fs/unwatch", { watchId: appStore.inspectorWatchId });
        appStore.inspectorWatchId = null;
      } else {
        const id = `watch-${Date.now()}`;
        await appStore.callRpc("fs/watch", { watchId: id, path: appStore.inspectorFsPath });
        appStore.inspectorWatchId = id;
      }
    } catch (err) {
      fsError = err instanceof Error ? err.message : String(err);
    }
  }

  async function runExecSession(): Promise<void> {
    const cmd = execCommandText.trim();
    if (!cmd) return;
    const pid = `exec-${Date.now()}`;
    appStore.inspectorExecId = pid;
    shellBusy = true;
    try {
      await appStore.commandExec(["/bin/sh", "-lc", cmd], appStore.settings.activeProject || null, pid);
    } finally {
      shellBusy = false;
    }
  }

  async function runThreadShellOnce(): Promise<void> {
    const tid = appStore.activeThread?.summary.id;
    const cmd = execCommandText.trim();
    if (!tid || !cmd) return;
    shellBusy = true;
    try {
      await appStore.runThreadShell(tid, cmd);
      execCommandText = "";
    } finally {
      shellBusy = false;
    }
  }

  async function sendExecStdin(): Promise<void> {
    if (!appStore.inspectorExecId || !execStdinText) return;
    const payload = encodeUtf8Base64(`${execStdinText}\n`);
    execStdinText = "";
    await appStore.commandExecWrite(appStore.inspectorExecId, payload);
  }

  let entries = $derived(appStore.visibleActivities);
  let subagentItems = $derived.by(() => {
    const out: Array<{
      id: string;
      turnId: string;
      label: string;
      meta: string;
      status: string;
    }> = [];
    if (!appStore.activeThread) return out;
    for (const turn of appStore.activeThread.turns) {
      for (const item of turn.items) {
        if (item.kind === "collabAgentCall") {
          out.push({
            id: item.id,
            turnId: turn.id,
            label: `${item.tool} → ${item.receiverThreadIds.join(", ") || "agent"}`,
            meta: item.model ?? "model inherited",
            status: item.status,
          });
        } else if (item.kind === "subAgentActivity") {
          out.push({
            id: item.id,
            turnId: turn.id,
            label: item.agentPath,
            meta: `thread ${item.agentThreadId}`,
            status: item.kindLabel ?? "activity",
          });
        } else if (item.kind === "commandExecution" && item.processId) {
          out.push({
            id: item.id,
            turnId: turn.id,
            label: item.command,
            meta: `pid ${item.processId}`,
            status: item.status,
          });
        }
      }
    }
    return out;
  });

  const virtualizer = createVirtualizer({
    count: 0,
    getScrollElement: () => timelineScrollEl,
    estimateSize: () => 68,
    overscan: 8,
  });

  $effect(() => {
    $virtualizer.setOptions({
      count: entries.length,
      getScrollElement: () => timelineScrollEl,
      estimateSize: () => 68,
      overscan: 8,
    });
  });

  function measureRow(node: HTMLElement): { destroy: () => void } {
    $virtualizer.measureElement(node);
    const ro = new ResizeObserver(() => {
      $virtualizer.measureElement(node);
    });
    ro.observe(node);
    return {
      destroy: () => ro.disconnect(),
    };
  }
</script>

<aside
  class="activity-panel"
  class:wide={appStore.activityTab === "preview"}
  aria-label="Activity inspector"
>
  <header class="panel-head">
    <div class="tabs" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={appStore.activityTab === "timeline"}
        class="tab-btn"
        class:active={appStore.activityTab === "timeline"}
        onclick={() => (appStore.activityTab = "timeline")}
      >
        Timeline
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={appStore.activityTab === "diffs"}
        class="tab-btn"
        class:active={appStore.activityTab === "diffs"}
        onclick={() => (appStore.activityTab = "diffs")}
      >
        Diffs
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={appStore.activityTab === "files"}
        class="tab-btn"
        class:active={appStore.activityTab === "files"}
        onclick={() => (appStore.activityTab = "files")}
      >
        Files
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={appStore.activityTab === "preview"}
        class="tab-btn"
        class:active={appStore.activityTab === "preview"}
        onclick={() => (appStore.activityTab = "preview")}
      >
        Preview
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={appStore.activityTab === "subagents"}
        class="tab-btn"
        class:active={appStore.activityTab === "subagents"}
        onclick={() => (appStore.activityTab = "subagents")}
      >
        Agents
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={appStore.activityTab === "debug"}
        class="tab-btn"
        class:active={appStore.activityTab === "debug"}
        onclick={() => (appStore.activityTab = "debug")}
      >
        Debug
      </button>
    </div>

    {#if appStore.activityTab === "timeline"}
      <select
        class="verbosity-select"
        aria-label="Activity detail level"
        value={appStore.settings.activityVerbosity}
        onchange={(e) =>
          appStore.setVerbosity((e.target as HTMLSelectElement).value as ActivityVerbosity)}
      >
        <option value="summary">Summary</option>
        <option value="normal">Normal</option>
        <option value="detailed">Detailed</option>
        <option value="debug">Debug</option>
      </select>
    {/if}
  </header>

  {#if appStore.activityTab === "timeline"}
    <div class="panel-body" bind:this={timelineScrollEl}>
      {#if entries.length === 0}
        <div class="panel-empty">No activity recorded for this thread yet.</div>
      {:else}
        <div
          class="virtual-list"
          style={`height: ${$virtualizer.getTotalSize()}px; position: relative;`}
        >
          {#each $virtualizer.getVirtualItems() as row (row.key)}
            {@const entry = entries[row.index]}
            {#if entry}
              <div
                use:measureRow
                data-index={row.index}
                class="activity-row"
                style={`position: absolute; top: 0; left: 0; width: 100%; transform: translateY(${row.start}px);`}
              >
                <div class="act-top">
                  <span class="act-cat">{entry.category}</span>
                  <span class="act-time">{formatClockMs(entry.timestampMs)}</span>
                </div>
                <div class="act-title" title={entry.title}>{entry.title}</div>
                <div class="act-sub">
                  {#if entry.detail}
                    <span class="act-detail">{entry.detail}</span>
                  {/if}
                  <span class="pill">{entry.status}</span>
                  {#if entry.experimental}
                    <span class="pill">experimental</span>
                  {/if}
                </div>
              </div>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
  {:else if appStore.activityTab === "diffs"}
    <div class="panel-body">
      <div class="pad-body">
        <div class="diff-toolbar">
          <div class="seg-row">
            <button
              type="button"
              class="seg-btn"
              class:active={appStore.inspectorDiffScope === "turn"}
              onclick={() => (appStore.inspectorDiffScope = "turn")}
            >
              Latest Turn
            </button>
            <button
              type="button"
              class="seg-btn"
              class:active={appStore.inspectorDiffScope === "remote"}
              onclick={() => {
                appStore.inspectorDiffScope = "remote";
                void appStore.fetchGitDiffToRemote();
              }}
            >
              Remote Branch
            </button>
          </div>
          {#if appStore.inspectorDiffScope === "remote"}
            <button
              type="button"
              class="btn-mini"
              title="Refresh remote diff"
              onclick={() => void appStore.fetchGitDiffToRemote()}
            >
              <Icon name="refresh" size={12} />
            </button>
          {/if}
        </div>
        {#if (appStore.inspectorDiffScope === "remote" ? appStore.parsedRemoteDiff : appStore.parsedLatestDiff).length > 0}
          <div class="diff-scope-label">
            {appStore.inspectorDiffScope === "remote" ? "Workspace diff vs remote" : "Latest changed turn"}
          </div>
        {/if}
        <DiffViewer files={appStore.inspectorDiffScope === "remote" ? appStore.parsedRemoteDiff : appStore.parsedLatestDiff} />
      </div>
    </div>
  {:else if appStore.activityTab === "files"}
    <div class="panel-body">
      <div class="pad-body files-stack">
        <div class="fs-toolbar">
          <button
            type="button"
            class="btn-mini"
            title="Parent directory"
            onclick={() => void loadDirectory(parentFsPath(appStore.inspectorFsPath))}
          >
            ..
          </button>
          <span class="fs-path" title={appStore.inspectorFsPath}>{appStore.inspectorFsPath || "No workspace"}</span>
          <button
            type="button"
            class="btn-mini"
            class:active={Boolean(appStore.inspectorWatchId)}
            title={appStore.inspectorWatchId ? "Stop watching directory" : "Watch directory changes"}
            onclick={() => void toggleFsWatch()}
          >
            {appStore.inspectorWatchId ? "Watching" : "Watch"}
          </button>
          <button
            type="button"
            class="btn-mini"
            title="Refresh directory"
            onclick={() => void loadDirectory(appStore.inspectorFsPath)}
          >
            <Icon name="refresh" size={12} />
          </button>
        </div>

        <form
          class="inline-form"
          onsubmit={(e) => {
            e.preventDefault();
            void createFsFolder();
          }}
        >
          <input
            type="text"
            class="mini-input"
            placeholder="New folder name..."
            bind:value={newEntryName}
          />
          <button type="submit" class="btn-mini">Mkdir</button>
        </form>

        {#if fsError}
          <div class="fs-error">{fsError}</div>
        {/if}

        <div class="fs-list">
          {#each fsEntries as entry (entry.fileName)}
            {@const full = joinFsPath(appStore.inspectorFsPath, entry.fileName)}
            <div class="fs-row">
              <button
                type="button"
                class="fs-item-btn"
                onclick={() => {
                  if (entry.isDirectory) {
                    void loadDirectory(full);
                  } else {
                    void openFsFile(full);
                  }
                }}
              >
                <Icon name={entry.isDirectory ? "folder" : "file"} size={13} />
                <span class="fs-name">{entry.fileName}</span>
              </button>
              <button
                type="button"
                class="fs-del-btn"
                title="Remove"
                aria-label="Remove entry"
                onclick={() => void removeFsEntry(full)}
              >
                <Icon name="trash" size={12} />
              </button>
            </div>
          {/each}
        </div>

        {#if selectedFilePath}
          <div class="fs-editor">
            <div class="fs-editor-head">
              <span class="fs-path" title={selectedFilePath}>{selectedFilePath}</span>
              <div class="seg-row">
                {#if selectedFileMedia}
                  <button
                    type="button"
                    class="btn-mini"
                    onclick={() => (appStore.mediaPreview = selectedFileMedia)}
                  >
                    Expand
                  </button>
                {:else}
                  {#if isPreviewableExt(selectedFilePath)}
                    <button
                      type="button"
                      class="btn-mini"
                      onclick={() => appStore.openPreviewFile(selectedFilePath!)}
                    >
                      Preview
                    </button>
                  {/if}
                  <button
                    type="button"
                    class="btn-mini"
                    disabled={!fileDirty || fsLoading}
                    onclick={() => void saveFsFile()}
                  >
                    Save
                  </button>
                {/if}
                <button
                  type="button"
                  class="btn-mini"
                  onclick={() => {
                    selectedFilePath = null;
                    selectedFileText = "";
                    selectedFileMedia = null;
                    fileDirty = false;
                  }}
                >
                  Close
                </button>
              </div>
            </div>
            {#if selectedFileMedia}
              <div class="fs-media-box">
                {#if selectedFileMedia.kind === "image"}
                  <button
                    type="button"
                    class="fs-media-img-btn"
                    onclick={() => (appStore.mediaPreview = selectedFileMedia)}
                  >
                    <img src={selectedFileMedia.src} alt={selectedFileMedia.title} class="fs-media-img" />
                  </button>
                {:else if selectedFileMedia.kind === "audio"}
                  <audio controls src={selectedFileMedia.src} class="fs-media-player"></audio>
                {:else if selectedFileMedia.kind === "video"}
                  <video controls src={selectedFileMedia.src} class="fs-media-video">
                    <track kind="captions" />
                  </video>
                {:else}
                  <button
                    type="button"
                    class="btn-mini"
                    onclick={() => (appStore.mediaPreview = selectedFileMedia)}
                  >
                    Open PDF in Lightbox
                  </button>
                {/if}
              </div>
            {:else}
              <textarea
                rows="10"
                class="fs-textarea"
                value={selectedFileText}
                oninput={(e) => {
                  selectedFileText = (e.target as HTMLTextAreaElement).value;
                  fileDirty = true;
                }}
              ></textarea>
            {/if}
          </div>
        {/if}

        {#if appStore.fsWatchEvents.length > 0}
          <div class="watch-log">
            <div class="info-mini">Watch events</div>
            {#each appStore.fsWatchEvents.slice(0, 6) as ev, idx (idx)}
              <div class="watch-row">{ev.kind}: {ev.path}</div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  {:else if appStore.activityTab === "preview"}
    {@const activeExt = (appStore.previewFilePath ?? "").split(".").pop()?.toLowerCase() ?? ""}
    <div class="panel-body">
      <div class="pad-body preview-stack">
        <form
          class="inline-form"
          onsubmit={(e) => {
            e.preventDefault();
            if (previewPathInput.trim()) {
              appStore.previewFilePath = previewPathInput.trim();
              void loadPreviewArtifact(previewPathInput.trim());
            }
          }}
        >
          <input
            type="text"
            class="mini-input"
            placeholder="Path (.html, .svg, .md)..."
            bind:value={previewPathInput}
          />
          <button
            type="submit"
            class="btn-mini"
            disabled={previewLoading}
            title="Reload preview"
          >
            <Icon name="refresh" size={12} />
          </button>
        </form>

        {#if previewCandidates.length > 0}
          <div class="preview-candidates">
            {#each previewCandidates as candidate (candidate)}
              <button
                type="button"
                class="btn-mini"
                class:active={appStore.previewFilePath === candidate}
                onclick={() => {
                  previewPathInput = candidate;
                  appStore.previewFilePath = candidate;
                  void loadPreviewArtifact(candidate);
                }}
              >
                {candidate.split("/").pop()}
              </button>
            {/each}
          </div>
        {/if}

        <div class="preview-controls">
          <div class="seg-row">
            <button
              type="button"
              class="seg-btn"
              class:active={!previewShowSource}
              onclick={() => (previewShowSource = false)}
            >
              Render
            </button>
            <button
              type="button"
              class="seg-btn"
              class:active={previewShowSource}
              onclick={() => (previewShowSource = true)}
            >
              Source
            </button>
          </div>
          {#if activeExt === "html" || activeExt === "htm"}
            <button
              type="button"
              class="btn-mini"
              class:active={previewAllowScripts}
              title="HTML preview runs inside an opaque null-origin iframe sandbox"
              onclick={() => (previewAllowScripts = !previewAllowScripts)}
            >
              {previewAllowScripts ? "Scripts: On" : "Scripts: Strict"}
            </button>
          {/if}
        </div>

        {#if previewError}
          <div class="fs-error">{previewError}</div>
        {:else if !appStore.previewFilePath}
          <div class="panel-empty">
            Select a changed `.html`, `.svg`, or `.md` file from the turn or `Files` tab to preview it here.
          </div>
        {:else if previewShowSource}
          <pre class="preview-source-box">{previewText}</pre>
        {:else if activeExt === "md"}
          <div class="preview-md-frame">
            <MarkdownBlock content={previewText} />
          </div>
        {:else if activeExt === "svg"}
          <div class="preview-svg-frame">
            <img
              src={`data:image/svg+xml;base64,${previewBase64}`}
              alt={appStore.previewFilePath}
              class="preview-svg-img"
            />
          </div>
        {:else if activeExt === "html" || activeExt === "htm"}
          <iframe
            sandbox={previewAllowScripts ? "allow-scripts" : ""}
            srcdoc={previewText}
            title={appStore.previewFilePath}
            class="preview-html-frame"
          ></iframe>
        {:else}
          <pre class="preview-source-box">{previewText}</pre>
        {/if}
      </div>
    </div>
  {:else if appStore.activityTab === "subagents"}
    <div class="panel-body">
      <div class="pad-body files-stack">
        <div class="exec-box">
          <div class="info-mini">Shell &amp; Standalone Exec</div>
          <div class="inline-form">
            <input
              type="text"
              class="mini-input"
              placeholder="Command (e.g. git status)"
              bind:value={execCommandText}
              onkeydown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void runExecSession();
                }
              }}
            />
            <button type="button" class="btn-mini" disabled={shellBusy} onclick={() => void runExecSession()}>
              Exec
            </button>
            {#if appStore.activeThread?.summary.id}
              <button
                type="button"
                class="btn-mini"
                disabled={shellBusy}
                title="Run inside active thread"
                onclick={() => void runThreadShellOnce()}
              >
                Thread
              </button>
            {/if}
          </div>

          {#if appStore.inspectorExecId}
            {@const proc = appStore.execOutputs[appStore.inspectorExecId]}
            {#if proc}
              <pre class="exec-output">{proc.output || "(running...)"}</pre>
              <div class="inline-form">
                <input
                  type="text"
                  class="mini-input"
                  placeholder="Write stdin..."
                  bind:value={execStdinText}
                  onkeydown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void sendExecStdin();
                    }
                  }}
                />
                <button type="button" class="btn-mini" onclick={() => void sendExecStdin()}>Send</button>
                {#if !proc.exited}
                  <button
                    type="button"
                    class="btn-mini"
                    onclick={() => void appStore.commandExecTerminate(appStore.inspectorExecId!)}
                  >
                    Kill
                  </button>
                {:else}
                  <span class="pill">exit {proc.exitCode ?? 0}</span>
                {/if}
              </div>
            {/if}
          {/if}
        </div>

        <div class="exp-note">
          <Icon name="cpu" size={14} />
          <span>
            Subagent &amp; background process links are shown when emitted by App Server.
          </span>
        </div>
        {#if subagentItems.length === 0}
          <div class="panel-empty">No subagent or background process activity in this thread.</div>
        {:else}
          <div class="subagent-list">
            {#each subagentItems as sub (sub.id)}
              <div class="subagent-card">
                <div class="act-title">{sub.label}</div>
                <div class="act-sub">
                  <span class="act-detail">{sub.meta}</span>
                  <span class="pill">{sub.status}</span>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  {:else}
    <div class="panel-body">
      <div class="pad-body debug-list">
        <div class="debug-meta">
          <div>Thread: <code>{appStore.activeThread?.summary.id ?? "none"}</code></div>
          <div>Turn: <code>{appStore.activeTurn?.id ?? "idle"}</code></div>
          <div>Unknown events: {appStore.unknownEvents.length}</div>
        </div>
        {#each appStore.unknownEvents as ev (ev.id)}
          <div class="debug-card">
            <div class="act-top">
              <code>{ev.method}</code>
              <span class="act-time">{formatClockMs(ev.ts)}</span>
            </div>
            <pre class="debug-json"><code>{JSON.stringify(ev.payload, null, 2)}</code></pre>
          </div>
        {/each}
      </div>
    </div>
  {/if}
</aside>

<style>
  .activity-panel {
    width: 348px;
    max-width: 100%;
    flex-shrink: 0;
    height: 100%;
    background: var(--bg-surface);
    border-left: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    transition: width var(--dur-base) var(--ease-out);
  }

  .activity-panel.wide {
    width: 440px;
  }

  .panel-head {
    height: 46px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .tabs {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .tabs::-webkit-scrollbar {
    display: none;
  }

  .tab-btn {
    height: 28px;
    padding: 0 7px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-muted);
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .tab-btn:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }

  .tab-btn.active {
    color: var(--text-primary);
    background: var(--bg-active);
  }

  .verbosity-select {
    height: 26px;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    font-size: 0.7rem;
    color: var(--text-secondary);
  }

  .panel-body {
    flex: 1;
    overflow-y: auto;
    padding: 8px 10px;
  }

  .pad-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .diff-scope-label {
    font-size: 0.7rem;
    color: var(--text-muted);
    letter-spacing: 0.02em;
  }

  .panel-empty {
    padding: 28px 12px;
    text-align: center;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .activity-row {
    padding: 8px 10px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .act-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.6875rem;
    color: var(--text-muted);
  }

  .act-cat {
    text-transform: uppercase;
    letter-spacing: 0.04em;
    font-weight: 600;
  }

  .act-time {
    font-family: var(--font-mono);
  }

  .act-title {
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .act-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .act-detail {
    font-family: var(--font-mono);
    font-size: 0.7rem;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
  }

  .exp-note {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 10px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .subagent-list,
  .debug-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .subagent-card,
  .debug-card {
    padding: 10px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .debug-meta {
    padding: 10px;
    border-radius: var(--radius-md);
    background: var(--bg-code);
    border: 1px solid var(--border-subtle);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .debug-json {
    margin: 4px 0 0;
    max-height: 160px;
    overflow: auto;
    font-family: var(--font-mono);
    font-size: 0.7rem;
    color: var(--text-secondary);
  }

  .diff-toolbar,
  .fs-toolbar,
  .inline-form,
  .fs-editor-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .diff-toolbar {
    margin-bottom: 10px;
  }

  .seg-row {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .seg-btn,
  .btn-mini {
    height: 24px;
    padding: 0 8px;
    border-radius: var(--radius-xs, 4px);
    font-size: 0.7rem;
    color: var(--text-secondary);
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .btn-mini {
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
  }

  .seg-btn.active,
  .btn-mini.active {
    background: var(--bg-active);
    color: var(--text-primary);
    border-color: var(--border-strong);
  }

  .files-stack {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .fs-path {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    font-size: 0.69rem;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mini-input {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: var(--text-xs);
  }

  .fs-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: 220px;
    overflow-y: auto;
  }

  .fs-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .fs-item-btn {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 7px;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    text-align: left;
  }

  .fs-item-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .fs-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fs-del-btn {
    opacity: 0;
    padding: 4px;
    color: var(--text-muted);
  }

  .fs-row:hover .fs-del-btn {
    opacity: 0.85;
  }

  .fs-editor,
  .exec-box,
  .watch-log {
    padding: 8px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .fs-textarea,
  .exec-output {
    width: 100%;
    padding: 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background: var(--bg-code);
    color: var(--text-primary);
    font-family: var(--font-mono);
    font-size: 0.72rem;
    line-height: 1.45;
  }

  .exec-output {
    margin: 0;
    max-height: 180px;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .fs-error {
    font-size: var(--text-xs);
    color: var(--text-secondary);
    border-left: 2px solid var(--text-secondary);
    padding-left: 8px;
  }

  .info-mini {
    font-size: 0.7rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .watch-row {
    font-family: var(--font-mono);
    font-size: 0.68rem;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fs-media-box {
    display: flex;
    justify-content: center;
    padding: 6px;
    background: var(--bg-code);
    border-radius: var(--radius-sm);
  }

  .fs-media-img-btn {
    max-width: 100%;
  }

  .fs-media-img,
  .fs-media-video {
    max-width: 100%;
    max-height: 220px;
    border-radius: var(--radius-sm);
    object-fit: contain;
  }

  .fs-media-player {
    width: 100%;
  }

  .preview-stack {
    display: flex;
    flex-direction: column;
    gap: 10px;
    height: 100%;
  }

  .preview-candidates {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .preview-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .preview-html-frame {
    width: 100%;
    flex: 1;
    min-height: 360px;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    background: #ffffff;
  }

  .preview-svg-frame {
    padding: 12px;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    background: var(--bg-code);
    display: flex;
    justify-content: center;
    overflow: auto;
  }

  .preview-svg-img {
    max-width: 100%;
    max-height: 420px;
    object-fit: contain;
  }

  .preview-md-frame {
    padding: 12px;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    background: var(--bg-code);
    overflow-y: auto;
  }

  .preview-source-box {
    margin: 0;
    padding: 10px;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    background: var(--bg-code);
    font-family: var(--font-mono);
    font-size: 0.72rem;
    line-height: 1.5;
    overflow: auto;
    max-height: 460px;
    white-space: pre-wrap;
    word-break: break-word;
    color: var(--text-secondary);
  }
</style>
