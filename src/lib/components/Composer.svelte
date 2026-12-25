<script lang="ts">
  import { open as openDialog } from "@tauri-apps/plugin-dialog";
  import { appStore } from "../stores/app.svelte";
  import type { FuzzyFileResult, SkillMetadata, UserInputAttachment } from "../types/domain";
  import { registerEscapeHandler } from "../utils/escapeStack";
  import { basename } from "../utils/format";
  import Icon from "./Icon.svelte";

  type MenuKind = "model" | "effort" | "policy" | "sandbox" | "options";

  interface SlashCommand {
    cmd: string;
    label: string;
    run: () => void;
  }

  let text = $state("");
  let attachments = $state<UserInputAttachment[]>([]);
  let historyIndex = $state(-1);
  let textareaEl = $state<HTMLTextAreaElement | null>(null);
  let openMenu = $state<MenuKind | null>(null);
  let activeMenuIndex = $state(0);
  let submitting = $state(false);
  let popoverEl = $state<HTMLDivElement | null>(null);

  let atOpen = $state(false);
  let atQuery = $state("");
  let atStartIdx = $state(-1);
  let atFiles = $state<FuzzyFileResult[]>([]);
  let atLoading = $state(false);
  let atSelectedIdx = $state(0);
  let atTimer: ReturnType<typeof setTimeout> | null = null;
  let atSeq = 0;
  let resizeRaf: number | null = null;
  const atCache = new Map<string, FuzzyFileResult[]>();
  const MAX_AT_CACHE_ENTRIES = 64;

  let slashOpen = $state(false);
  let slashSelectedIdx = $state(0);

  const SLASH_COMMANDS: SlashCommand[] = [
    { cmd: "/review", label: "Code review uncommitted changes", run: () => void appStore.startReview({ type: "uncommittedChanges" }) },
    { cmd: "/compact", label: "Compact active thread context", run: () => { if (appStore.activeThread) void appStore.compactThread(appStore.activeThread.summary.id); } },
    { cmd: "/files", label: "Browse workspace files", run: () => { appStore.activityOpen = true; appStore.activityTab = "files"; } },
    { cmd: "/diffs", label: "Inspect diffs & git remote diff", run: () => { appStore.activityOpen = true; appStore.activityTab = "diffs"; } },
    { cmd: "/account", label: "Account, login & rate limits", run: () => { appStore.hubTab = "account"; appStore.hubOpen = true; } },
    { cmd: "/skills", label: "Manage skills & hooks", run: () => { appStore.hubTab = "skills"; appStore.hubOpen = true; } },
    { cmd: "/mcp", label: "Manage MCP servers & plugins", run: () => { appStore.hubTab = "mcp"; appStore.hubOpen = true; } },
    { cmd: "/config", label: "Config, experimental features & profiles", run: () => { appStore.hubTab = "config"; appStore.hubOpen = true; } },
  ];

  let threadId = $derived(appStore.activeThread?.summary.id ?? "__draft__");
  let isRunning = $derived(Boolean(appStore.activeTurn));
  let isBusy = $derived(submitting || appStore.sendingTurn);
  let isReady = $derived(appStore.status?.processState === "ready");
  let efforts = $derived(appStore.currentModelOption?.supportedReasoningEfforts ?? []);
  let serviceTiers = $derived(appStore.currentModelOption?.serviceTiers ?? ["fast"]);

  let matchingSkills = $derived.by((): SkillMetadata[] => {
    const q = atQuery.toLowerCase();
    return appStore.skills
      .filter((s) => s.enabled && (!q || s.name.toLowerCase().includes(q)))
      .slice(0, 5);
  });

  let matchingSlash = $derived.by(() => {
    if (!slashOpen) return [];
    const q = text.trim().toLowerCase();
    return SLASH_COMMANDS.filter((c) => c.cmd.startsWith(q));
  });

  function setAttachments(next: UserInputAttachment[]): void {
    attachments = next;
    if (next.length > 0) {
      appStore.draftAttachmentsByThread[threadId] = next;
    } else {
      delete appStore.draftAttachmentsByThread[threadId];
    }
  }

  function scheduleResizeTextarea(): void {
    if (!textareaEl) return;
    if (resizeRaf !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(resizeRaf);
    }
    if (typeof requestAnimationFrame !== "function") {
      textareaEl.style.height = "auto";
      textareaEl.style.height = `${Math.min(textareaEl.scrollHeight, 220)}px`;
      return;
    }
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = null;
      if (!textareaEl) return;
      textareaEl.style.height = "auto";
      textareaEl.style.height = `${Math.min(textareaEl.scrollHeight, 220)}px`;
    });
  }

  $effect(() => {
    const id = threadId;
    text = appStore.draftsByThread[id] ?? "";
    attachments = appStore.draftAttachmentsByThread[id]
      ? [...appStore.draftAttachmentsByThread[id]]
      : [];
    historyIndex = -1;
  });

  $effect(() => {
    void appStore.settings.activeProject;
    atCache.clear();
  });

  $effect(() => {
    void text;
    scheduleResizeTextarea();
  });

  $effect(() => {
    if (!slashOpen) return;
    return registerEscapeHandler("composer-slash", () => {
      slashOpen = false;
    });
  });

  $effect(() => {
    if (!atOpen) return;
    return registerEscapeHandler("composer-at", () => {
      atOpen = false;
      atLoading = false;
    });
  });

  $effect(() => {
    if (!openMenu) return;
    return registerEscapeHandler("composer-menu", () => {
      openMenu = null;
    });
  });

  $effect(() => {
    return () => {
      if (atTimer) clearTimeout(atTimer);
      if (resizeRaf !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(resizeRaf);
      }
    };
  });

  $effect(() => {
    if (openMenu && popoverEl) {
      queueMicrotask(() => {
        const selected =
          popoverEl?.querySelector<HTMLButtonElement>("[aria-selected='true']") ??
          popoverEl?.querySelector<HTMLButtonElement>("[role='option']");
        selected?.focus();
      });
    }
  });

  function syncDraft(value: string): void {
    text = value;
    appStore.draftsByThread[threadId] = value;

    const trimmed = value.trim();
    if (trimmed.startsWith("/") && !trimmed.includes(" ") && !value.includes("\n")) {
      slashOpen = true;
      slashSelectedIdx = 0;
      atOpen = false;
      atLoading = false;
      return;
    }
    slashOpen = false;

    const cursor = textareaEl?.selectionStart ?? value.length;
    const beforeCursor = value.slice(0, cursor);
    const match = /(?:^|\s)@([^\s@]*)$/.exec(beforeCursor);
    if (match) {
      atStartIdx = beforeCursor.lastIndexOf("@");
      atQuery = match[1] ?? "";
      atOpen = true;
      atSelectedIdx = 0;
      if (atTimer) clearTimeout(atTimer);
      const q = atQuery;
      const cacheKey = `${appStore.settings.activeProject ?? ""}\0${q}`;
      const cached = atCache.get(cacheKey);
      if (cached) {
        atFiles = cached;
        atLoading = false;
        return;
      }
      atLoading = true;
      const mySeq = ++atSeq;
      atTimer = setTimeout(() => {
        void (async () => {
          try {
            const files = await appStore.fuzzyFileSearch(q || ".", `fuzzy-${mySeq}`);
            const sliced = files.slice(0, 8);
            if (atCache.size >= MAX_AT_CACHE_ENTRIES) {
              const oldest = atCache.keys().next().value;
              if (oldest !== undefined) atCache.delete(oldest);
            }
            atCache.set(cacheKey, sliced);
            if (mySeq === atSeq) {
              atFiles = sliced;
            }
          } finally {
            if (mySeq === atSeq) {
              atLoading = false;
            }
          }
        })();
      }, 110);
    } else {
      atOpen = false;
      atQuery = "";
      atLoading = false;
    }
  }

  function applyMention(kind: "mention" | "skill", path: string, label: string): void {
    if (atStartIdx >= 0 && textareaEl) {
      const cursor = textareaEl.selectionStart ?? text.length;
      const before = text.slice(0, atStartIdx);
      const after = text.slice(cursor);
      const next = `${before}@${label} ${after}`;
      text = next;
      appStore.draftsByThread[threadId] = next;
    }
    if (!attachments.some((a) => a.path === path && a.kind === kind)) {
      setAttachments([...attachments, { kind, path, name: label }]);
    }
    atOpen = false;
    atQuery = "";
    textareaEl?.focus();
  }

  function runSlashCommand(item: SlashCommand): void {
    slashOpen = false;
    text = "";
    appStore.draftsByThread[threadId] = "";
    item.run();
  }

  async function pickAudio(): Promise<void> {
    const selected = await openDialog({
      multiple: false,
      filters: [{ name: "Audio", extensions: ["wav", "mp3", "m4a", "ogg", "webm"] }],
    });
    if (typeof selected === "string" && selected.length > 0) {
      setAttachments([...attachments, { kind: "localAudio", path: selected, name: basename(selected) }]);
    }
  }

  async function submit(): Promise<void> {
    if ((!text.trim() && attachments.length === 0) || !isReady || isBusy) return;
    submitting = true;
    const targetDraftKey = threadId;
    const payloadText = text;
    const payloadAtts = [...attachments];
    try {
      const ok = await appStore.sendMessage(payloadText, payloadAtts);
      if (ok) {
        text = "";
        attachments = [];
        historyIndex = -1;
        delete appStore.draftsByThread[targetDraftKey];
        delete appStore.draftAttachmentsByThread[targetDraftKey];
        if (targetDraftKey === "__draft__" && appStore.activeThread) {
          appStore.draftsByThread[appStore.activeThread.summary.id] = "";
          delete appStore.draftAttachmentsByThread[appStore.activeThread.summary.id];
        }
      }
    } finally {
      submitting = false;
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (slashOpen && matchingSlash.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        slashSelectedIdx = (slashSelectedIdx + 1) % matchingSlash.length;
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        slashSelectedIdx = (slashSelectedIdx - 1 + matchingSlash.length) % matchingSlash.length;
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const chosen = matchingSlash[slashSelectedIdx];
        if (chosen) runSlashCommand(chosen);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        slashOpen = false;
        return;
      }
    }

    if (atOpen) {
      const total = matchingSkills.length + atFiles.length;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        atOpen = false;
        return;
      }
      if (total > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          atSelectedIdx = (atSelectedIdx + 1) % total;
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          atSelectedIdx = (atSelectedIdx - 1 + total) % total;
          return;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          if (atSelectedIdx < matchingSkills.length) {
            const sk = matchingSkills[atSelectedIdx];
            if (sk) applyMention("skill", sk.path, sk.name);
          } else {
            const f = atFiles[atSelectedIdx - matchingSkills.length];
            if (f) applyMention("mention", `${f.root}/${f.path}`, basename(f.path));
          }
          return;
        }
      }
    }

    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!isBusy) {
        void submit();
      }
      return;
    }

    if (event.key === "Escape" && openMenu) {
      event.preventDefault();
      event.stopPropagation();
      openMenu = null;
      return;
    }

    const history = appStore.promptHistoryByThread[threadId] ?? [];
    if (history.length === 0 || !textareaEl) return;

    if (event.key === "ArrowUp" && textareaEl.selectionStart === 0 && textareaEl.selectionEnd === 0) {
      event.preventDefault();
      const nextIdx = historyIndex < 0 ? history.length - 1 : Math.max(0, historyIndex - 1);
      historyIndex = nextIdx;
      syncDraft(history[nextIdx] ?? "");
    } else if (
      event.key === "ArrowDown" &&
      historyIndex >= 0 &&
      textareaEl.selectionStart === text.length
    ) {
      event.preventDefault();
      if (historyIndex >= history.length - 1) {
        historyIndex = -1;
        syncDraft("");
      } else {
        const nextIdx = historyIndex + 1;
        historyIndex = nextIdx;
        syncDraft(history[nextIdx] ?? "");
      }
    }
  }

  function handlePopoverKeydown(event: KeyboardEvent, menu: MenuKind): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      openMenu = null;
      const trigger = document.querySelector<HTMLButtonElement>(`[data-menu-trigger="${menu}"]`);
      trigger?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    event.stopPropagation();
    const options = Array.from(
      popoverEl?.querySelectorAll<HTMLButtonElement>("[role='option']") ?? [],
    );
    if (options.length === 0) return;
    const currentIdx = options.indexOf(document.activeElement as HTMLButtonElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const nextIdx =
      currentIdx < 0
        ? 0
        : (currentIdx + delta + options.length) % options.length;
    activeMenuIndex = nextIdx;
    options[nextIdx]?.focus();
  }

  async function pickImage(): Promise<void> {
    const selected = await openDialog({
      multiple: true,
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    setAttachments([
      ...attachments,
      ...paths.map((p) => ({ kind: "localImage" as const, path: p, name: basename(p) })),
    ]);
  }

  async function pickFileMention(): Promise<void> {
    const selected = await openDialog({
      multiple: true,
      defaultPath: appStore.settings.activeProject ?? undefined,
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    setAttachments([
      ...attachments,
      ...paths.map((p) => ({ kind: "mention" as const, path: p, name: basename(p) })),
    ]);
  }

  function removeAttachment(idx: number): void {
    setAttachments(attachments.filter((_, i) => i !== idx));
  }

  function toggleMenu(menu: MenuKind): void {
    openMenu = openMenu === menu ? null : menu;
    activeMenuIndex = 0;
  }

  function fitViewport(node: HTMLElement): { destroy: () => void } {
    popoverEl = node as HTMLDivElement;
    const adjust = () => {
      node.style.left = "";
      const rect = node.getBoundingClientRect();
      const margin = 12;
      if (rect.right > window.innerWidth - margin) {
        const shift = window.innerWidth - margin - rect.right;
        node.style.left = `${shift}px`;
      } else if (rect.left < margin) {
        node.style.left = `${margin - rect.left}px`;
      }
    };
    queueMicrotask(adjust);
    window.addEventListener("resize", adjust);
    return {
      destroy: () => {
        window.removeEventListener("resize", adjust);
        if (popoverEl === node) popoverEl = null;
      },
    };
  }
</script>

<svelte:window
  onclick={(e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest(".composer-controls")) {
      openMenu = null;
    }
  }}
/>

<div class="composer-shell">
  <div class="composer-glass">
    {#if slashOpen && matchingSlash.length > 0}
      <div class="dropdown-menu autocomplete-popover" role="listbox" aria-label="Slash commands">
        {#each matchingSlash as sc, idx}
          <button
            type="button"
            role="option"
            aria-selected={slashSelectedIdx === idx}
            class="menu-option"
            class:selected={slashSelectedIdx === idx}
            onclick={() => runSlashCommand(sc)}
          >
            <span class="opt-title">{sc.cmd}</span>
            <span class="opt-desc">{sc.label}</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if atOpen && (atLoading || matchingSkills.length > 0 || atFiles.length > 0)}
      <div class="dropdown-menu autocomplete-popover" role="listbox" aria-label="Files and skills">
        {#if atLoading && matchingSkills.length === 0 && atFiles.length === 0}
          <div class="at-status-row" role="status">Searching workspace files...</div>
        {/if}
        {#each matchingSkills as sk, idx}
          <button
            type="button"
            role="option"
            aria-selected={atSelectedIdx === idx}
            class="menu-option"
            class:selected={atSelectedIdx === idx}
            onclick={() => applyMention("skill", sk.path, sk.name)}
          >
            <span class="opt-title">Skill: {sk.name}</span>
            <span class="opt-desc">{sk.description}</span>
          </button>
        {/each}
        {#each atFiles as f, idx}
          {@const flatIdx = matchingSkills.length + idx}
          <button
            type="button"
            role="option"
            aria-selected={atSelectedIdx === flatIdx}
            class="menu-option"
            class:selected={atSelectedIdx === flatIdx}
            onclick={() => applyMention("mention", `${f.root}/${f.path}`, basename(f.path))}
          >
            <span class="opt-title">{basename(f.path)}</span>
            <span class="opt-desc">{f.path}</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if attachments.length > 0}
      <div class="attachment-row">
        {#each attachments as att, idx}
          <span class="pill">
            <Icon name={att.kind === "localImage" ? "image" : "file"} size={12} />
            <span>{att.name ?? att.path}</span>
            <button
              type="button"
              class="att-remove"
              aria-label="Remove attachment"
              onclick={() => removeAttachment(idx)}
            >
              <Icon name="close" size={11} />
            </button>
          </span>
        {/each}
      </div>
    {/if}

    <textarea
      bind:this={textareaEl}
      class="composer-input"
      rows="1"
      placeholder={isReady
        ? isRunning
          ? "Steer active turn (@ file/skill, / command)..."
          : "Ask Codex (@ file/skill, / command)..."
        : "Waiting for Codex App Server..."}
      value={text}
      oninput={(e) => syncDraft((e.target as HTMLTextAreaElement).value)}
      onkeydown={handleKeydown}
      aria-label="Prompt composer"
    ></textarea>

    <div class="composer-footer">
      <div class="composer-controls">
        {#if appStore.supportsImageInput}
          <button
            type="button"
            class="btn-icon"
            title="Attach image"
            aria-label="Attach image"
            onclick={pickImage}
          >
            <Icon name="image" size={15} />
          </button>
        {/if}

        {#if appStore.supportsAudioInput}
          <button
            type="button"
            class="btn-icon"
            title="Attach audio"
            aria-label="Attach audio"
            onclick={pickAudio}
          >
            <Icon name="sparkles" size={15} />
          </button>
        {/if}

        <button
          type="button"
          class="btn-icon"
          title="Attach file reference (@)"
          aria-label="Attach file reference"
          onclick={pickFileMention}
        >
          <Icon name="file" size={15} />
        </button>

        <div class="menu-anchor">
          <button
            type="button"
            class="control-pill"
            data-menu-trigger="model"
            aria-haspopup="listbox"
            aria-expanded={openMenu === "model"}
            onclick={() => toggleMenu("model")}
          >
            <span class="pill-value">{appStore.currentModelOption?.displayName ?? (appStore.selectedModel || "Model")}</span>
            <Icon name="chevron-down" size={12} />
          </button>
          {#if openMenu === "model"}
            <div
              use:fitViewport
              class="dropdown-menu composer-popover"
              role="listbox"
              aria-label="Select model"
              tabindex="-1"
              onkeydown={(e) => handlePopoverKeydown(e, "model")}
            >
              {#each appStore.models as m}
                <button
                  type="button"
                  role="option"
                  aria-selected={appStore.selectedModel === m.model}
                  class="menu-option"
                  class:selected={appStore.selectedModel === m.model}
                  onclick={() => {
                    void appStore.setModelPreference(m.model, m.defaultReasoningEffort);
                    openMenu = null;
                  }}
                >
                  <span class="opt-title">{m.displayName}</span>
                  {#if m.description}
                    <span class="opt-desc">{m.description}</span>
                  {/if}
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <div class="menu-anchor">
          <button
            type="button"
            class="control-pill"
            data-menu-trigger="effort"
            aria-haspopup="listbox"
            aria-expanded={openMenu === "effort"}
            onclick={() => toggleMenu("effort")}
          >
            <span class="pill-prefix">Effort:</span>
            <span class="pill-value">{appStore.selectedEffort}</span>
            <Icon name="chevron-down" size={12} />
          </button>
          {#if openMenu === "effort"}
            <div
              use:fitViewport
              class="dropdown-menu composer-popover"
              role="listbox"
              aria-label="Select effort"
              tabindex="-1"
              onkeydown={(e) => handlePopoverKeydown(e, "effort")}
            >
              {#each efforts.length > 0 ? efforts : [{ effort: "low", description: "Fast" }, { effort: "medium", description: "Balanced" }, { effort: "high", description: "Thorough" }] as opt}
                <button
                  type="button"
                  role="option"
                  aria-selected={appStore.selectedEffort === opt.effort}
                  class="menu-option"
                  class:selected={appStore.selectedEffort === opt.effort}
                  onclick={() => {
                    void appStore.setModelPreference(appStore.selectedModel, opt.effort);
                    openMenu = null;
                  }}
                >
                  <span class="opt-title">{opt.effort}</span>
                  {#if opt.description}
                    <span class="opt-desc">{opt.description}</span>
                  {/if}
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <div class="menu-anchor">
          <button
            type="button"
            class="control-pill"
            data-menu-trigger="policy"
            aria-haspopup="listbox"
            aria-expanded={openMenu === "policy"}
            onclick={() => toggleMenu("policy")}
          >
            <span class="pill-prefix">Approval:</span>
            <span class="pill-value">{appStore.selectedApprovalPolicy}</span>
            <Icon name="chevron-down" size={12} />
          </button>
          {#if openMenu === "policy"}
            <div
              use:fitViewport
              class="dropdown-menu composer-popover"
              role="listbox"
              aria-label="Approval policy"
              tabindex="-1"
              onkeydown={(e) => handlePopoverKeydown(e, "policy")}
            >
              {#each ["on-request", "untrusted", "never"] as policy}
                <button
                  type="button"
                  role="option"
                  aria-selected={appStore.selectedApprovalPolicy === policy}
                  class="menu-option"
                  class:selected={appStore.selectedApprovalPolicy === policy}
                  onclick={() => {
                    void appStore.setApprovalPolicy(policy);
                    openMenu = null;
                  }}
                >
                  <span class="opt-title">{policy}</span>
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <div class="menu-anchor">
          <button
            type="button"
            class="control-pill"
            data-menu-trigger="sandbox"
            aria-haspopup="listbox"
            aria-expanded={openMenu === "sandbox"}
            onclick={() => toggleMenu("sandbox")}
          >
            <span class="pill-prefix">Sandbox:</span>
            <span class="pill-value">{appStore.selectedSandboxMode}</span>
            <Icon name="chevron-down" size={12} />
          </button>
          {#if openMenu === "sandbox"}
            <div
              use:fitViewport
              class="dropdown-menu composer-popover"
              role="listbox"
              aria-label="Sandbox mode"
              tabindex="-1"
              onkeydown={(e) => handlePopoverKeydown(e, "sandbox")}
            >
              {#each ["workspace-write", "read-only", "danger-full-access"] as mode}
                <button
                  type="button"
                  role="option"
                  aria-selected={appStore.selectedSandboxMode === mode}
                  class="menu-option"
                  class:selected={appStore.selectedSandboxMode === mode}
                  onclick={() => {
                    void appStore.setSandboxMode(mode);
                    openMenu = null;
                  }}
                >
                  <span class="opt-title">{mode}</span>
                </button>
              {/each}
            </div>
          {/if}
        </div>
        <div class="menu-anchor">
          <button
            type="button"
            class="control-pill"
            data-menu-trigger="options"
            aria-haspopup="dialog"
            aria-expanded={openMenu === "options"}
            onclick={() => toggleMenu("options")}
            title="Turn options (Service Tier & JSON Output Schema)"
          >
            <Icon name="sparkles" size={12} />
            <span class="pill-value">{appStore.selectedServiceTier ?? "Tier"}</span>
          </button>
          {#if openMenu === "options"}
            <div
              use:fitViewport
              class="dropdown-menu composer-popover options-popover"
              role="dialog"
              aria-label="Turn options"
              tabindex="-1"
              onkeydown={(e) => handlePopoverKeydown(e, "options")}
            >
              <div class="options-label">Service Tier</div>
              <div class="options-row">
                <button
                  type="button"
                  role="option"
                  aria-selected={appStore.selectedServiceTier === null}
                  class="menu-option"
                  class:selected={appStore.selectedServiceTier === null}
                  onclick={() => (appStore.selectedServiceTier = null)}
                >
                  <span class="opt-title">default</span>
                </button>
                {#each serviceTiers as tier}
                  <button
                    type="button"
                    role="option"
                    aria-selected={appStore.selectedServiceTier === tier}
                    class="menu-option"
                    class:selected={appStore.selectedServiceTier === tier}
                    onclick={() => (appStore.selectedServiceTier = tier)}
                  >
                    <span class="opt-title">{tier}</span>
                  </button>
                {/each}
              </div>
              <div class="options-label">Output Schema (JSON)</div>
              <textarea
                class="schema-input"
                rows="3"
                placeholder='Optional JSON schema...'
                bind:value={appStore.outputSchemaText}
              ></textarea>
            </div>
          {/if}
        </div>
      </div>

      <div class="composer-submit" data-active-index={activeMenuIndex}>
        {#if isRunning}
          {#if text.trim().length > 0 || attachments.length > 0}
            <button
              type="button"
              class="action-circle send"
              disabled={!isReady || isBusy}
              onclick={submit}
              title="Steer active turn (Enter)"
              aria-label="Steer active turn"
            >
              <Icon name="send" size={14} />
            </button>
          {/if}
          <button
            type="button"
            class="action-circle stop"
            onclick={() => appStore.interruptActiveTurn()}
            title="Stop active turn (Esc)"
            aria-label="Stop active turn"
          >
            <Icon name="stop" size={13} />
          </button>
        {:else}
          <button
            type="button"
            class="action-circle send"
            disabled={!isReady || isBusy || (!text.trim() && attachments.length === 0)}
            onclick={submit}
            title="Send message (Enter)"
            aria-label="Send message"
          >
            <Icon name="send" size={15} />
          </button>
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  .composer-shell {
    padding: 0 20px 16px;
    pointer-events: none;
  }

  .composer-glass {
    position: relative;
    pointer-events: auto;
    max-width: 820px;
    margin: 0 auto;
    padding: 12px 14px 10px;
    border-radius: var(--radius-xl);
    background: var(--bg-glass);
    backdrop-filter: blur(26px);
    -webkit-backdrop-filter: blur(26px);
    border: 1px solid var(--border-default);
    box-shadow: var(--shadow-lg), inset 0 1px 0 var(--glass-rim);
    display: flex;
    flex-direction: column;
    gap: 8px;
    transition:
      border-color var(--dur-base) var(--ease-out),
      box-shadow var(--dur-base) var(--ease-out),
      background var(--dur-base) var(--ease-out);
  }

  .composer-glass:focus-within {
    border-color: var(--border-strong);
    background: var(--bg-glass-strong);
    box-shadow:
      var(--shadow-lg),
      0 0 0 1px var(--glass-rim),
      inset 0 1px 0 var(--glass-rim);
  }

  .attachment-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .att-remove {
    display: inline-flex;
    align-items: center;
    opacity: 0.7;
  }

  .att-remove:hover {
    opacity: 1;
  }

  .composer-input {
    width: 100%;
    min-height: 28px;
    max-height: 220px;
    resize: none;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-size: var(--text-base);
    line-height: 1.5;
    padding: 2px 4px;
  }

  .composer-input:focus {
    outline: none;
  }

  .composer-input::placeholder {
    color: var(--text-muted);
  }

  .composer-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .composer-controls {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
    min-width: 0;
    flex: 1;
  }

  .menu-anchor {
    position: relative;
  }

  .control-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 26px;
    padding: 0 8px;
    border-radius: var(--radius-pill);
    font-size: var(--text-xs);
    color: var(--text-secondary);
    background: transparent;
    border: 1px solid transparent;
    max-width: 100%;
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out);
  }

  .control-pill:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
    border-color: var(--border-subtle);
  }

  .pill-prefix {
    color: var(--text-muted);
  }

  .pill-value {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .composer-popover {
    position: absolute;
    bottom: calc(100% + 10px);
    left: 0;
    min-width: 210px;
    max-width: min(290px, calc(100vw - 32px));
    max-height: 260px;
    overflow-y: auto;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 2px;
    backdrop-filter: blur(26px);
    -webkit-backdrop-filter: blur(26px);
    transform-origin: bottom left;
    animation: pop-up var(--dur-fast) var(--ease-out);
  }

  .menu-option {
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    display: flex;
    flex-direction: column;
    gap: 2px;
    transition: background var(--dur-fast) var(--ease-out);
  }

  .menu-option:hover,
  .menu-option.selected {
    background: var(--bg-hover);
  }

  .opt-title {
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-primary);
  }

  .opt-desc {
    font-size: 0.7rem;
    color: var(--text-muted);
  }

  .composer-submit {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .autocomplete-popover {
    position: absolute;
    bottom: calc(100% + 10px);
    left: 14px;
    right: 14px;
    max-height: 240px;
    overflow-y: auto;
    z-index: 45;
    display: flex;
    flex-direction: column;
    gap: 2px;
    animation: pop-up var(--dur-fast) var(--ease-out);
  }

  .options-popover {
    min-width: 260px;
    padding: 10px;
    gap: 8px;
  }

  .options-label {
    font-size: 0.7rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .options-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .options-row .menu-option {
    width: auto;
    padding: 4px 10px;
    border: 1px solid var(--border-subtle);
  }

  .schema-input {
    width: 100%;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: var(--bg-code);
    border: 1px solid var(--border-default);
    font-family: var(--font-mono);
    font-size: 0.75rem;
    color: var(--text-primary);
    resize: vertical;
  }

  .action-circle {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition:
      transform var(--dur-fast) var(--ease-out),
      opacity var(--dur-fast) var(--ease-out),
      background var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out);
  }

  .action-circle.send {
    background: var(--accent-solid);
    color: var(--text-inverse);
  }

  .action-circle.send:hover:not(:disabled) {
    background: var(--accent-solid-hover);
    transform: translateY(-1px);
  }

  .action-circle.send:active:not(:disabled) {
    transform: scale(0.94);
  }

  .action-circle.send:disabled {
    opacity: 0.28;
    cursor: not-allowed;
  }

  .action-circle.stop {
    background: var(--bg-elevated);
    color: var(--text-primary);
    border: 1px solid var(--border-strong);
  }

  .action-circle.stop:hover {
    background: var(--bg-hover);
    border-color: var(--border-focus);
  }

  .action-circle.stop:active {
    transform: scale(0.94);
  }

  @media (max-width: 720px) {
    .pill-prefix {
      display: none;
    }
  }
  .at-status-row {
    padding: 8px 10px;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
</style>
