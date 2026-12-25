import { Channel, invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type {
  ActivityEntry,
  ActivityVerbosity,
  AppSettings,
  ApprovalDecisionInput,
  ApprovalRequest,
  CodexStatus,
  DiagnosticBundle,
  ExperimentalFeatureEntry,
  FuzzyFileResult,
  McpServerStatusEntry,
  MediaPreviewTarget,
  ModelOption,
  SkillMetadata,
  StreamEvent,
  TextSize,
  ThemeMode,
  ThreadDetail,
  ThreadGoalEntry,
  ThreadPage,
  ThreadSectionEntry,
  ThreadSummary,
  TokenUsageSummary,
  TurnItem,
  TurnRecord,
  UiErrorPayload,
  UserInputAttachment,
} from "../types/domain";
import { parseUnifiedDiff } from "../utils/diff";
import { inferMediaFromPath, parseUiError } from "../utils/format";

function normalizeCompletedItem(incoming: TurnItem, existing: TurnItem | undefined, markCompleted: boolean): TurnItem {
  if (!markCompleted) return incoming;
  const now = Date.now();
  switch (incoming.kind) {
    case "agentMessage":
      return {
        ...incoming,
        text: incoming.text || (existing?.kind === "agentMessage" ? existing.text : ""),
        startedAtMs: incoming.startedAtMs ?? (existing?.kind === "agentMessage" ? existing.startedAtMs : null) ?? now,
        completedAtMs: incoming.completedAtMs ?? now,
      };
    case "reasoning":
      return {
        ...incoming,
        summary:
          incoming.summary.length > 0
            ? incoming.summary
            : existing?.kind === "reasoning"
              ? existing.summary
              : [],
        content:
          incoming.content.length > 0
            ? incoming.content
            : existing?.kind === "reasoning"
              ? existing.content
              : [],
        startedAtMs: incoming.startedAtMs ?? (existing?.kind === "reasoning" ? existing.startedAtMs : null) ?? now,
        completedAtMs: incoming.completedAtMs ?? now,
      };
    case "plan":
      return {
        ...incoming,
        text: incoming.text || (existing?.kind === "plan" ? existing.text : ""),
        startedAtMs: incoming.startedAtMs ?? (existing?.kind === "plan" ? existing.startedAtMs : null) ?? now,
        completedAtMs: incoming.completedAtMs ?? now,
      };
    case "commandExecution":
      return {
        ...incoming,
        output: incoming.output || (existing?.kind === "commandExecution" ? existing.output : ""),
        startedAtMs:
          incoming.startedAtMs ?? (existing?.kind === "commandExecution" ? existing.startedAtMs : null) ?? now,
        completedAtMs: incoming.completedAtMs ?? now,
      };
    case "fileChange":
      return {
        ...incoming,
        startedAtMs: incoming.startedAtMs ?? (existing?.kind === "fileChange" ? existing.startedAtMs : null) ?? now,
        completedAtMs: incoming.completedAtMs ?? now,
      };
    default:
      return incoming;
  }
}

function isLocalUserPlaceholder(id: string): boolean {
  return id.startsWith("local-user-") || id.startsWith("local-steer-");
}

function upsertTurnItem(items: TurnItem[], incoming: TurnItem, markCompleted = false): TurnItem[] {
  const exactIdx = items.findIndex((i) => i.id === incoming.id);
  const existing = exactIdx >= 0 ? items[exactIdx] : undefined;
  const item = normalizeCompletedItem(incoming, existing, markCompleted);

  if (exactIdx >= 0) {
    const next = [...items];
    next[exactIdx] = item;
    return next;
  }

  if (item.kind === "userMessage") {
    let localIdx = items.findIndex(
      (i) =>
        i.kind === "userMessage" &&
        isLocalUserPlaceholder(i.id) &&
        i.text.trim() === item.text.trim(),
    );
    if (localIdx < 0) {
      localIdx = items.findIndex((i) => isLocalUserPlaceholder(i.id));
    }
    if (localIdx >= 0) {
      const next = [...items];
      next[localIdx] = item;
      return next;
    }
    if (!items.some((i) => i.kind === "userMessage")) {
      return [item, ...items];
    }
  }

  return [...items, item];
}

function mergeTurnItems(existingItems: TurnItem[], incomingItems: TurnItem[], markCompleted = false): TurnItem[] {
  if (incomingItems.length === 0) return existingItems;
  let merged = [...existingItems];
  for (const item of incomingItems) {
    merged = upsertTurnItem(merged, item, markCompleted);
  }
  return merged;
}

interface DeltaBuffer {
  agentText: Map<string, { threadId: string; turnId: string; text: string }>;
  planText: Map<string, { threadId: string; turnId: string; text: string }>;
  reasoningText: Map<string, { threadId: string; turnId: string; text: string; isSummary: boolean }>;
  commandOutput: Map<string, { threadId: string; turnId: string; text: string }>;
}

const DEFAULT_SETTINGS: AppSettings = {
  recentProjects: [],
  activeProject: null,
  activeThreadId: null,
  sidebarOpen: true,
  theme: "dark",
  reducedMotion: false,
  textSize: "default",
  activityVerbosity: "normal",
  experimentalFeatures: false,
  codexBinaryOverride: null,
  defaultModel: null,
  defaultEffort: null,
  defaultApprovalPolicy: "on-request",
  defaultSandboxMode: "workspace-write",
  windowBounds: { width: 1280, height: 760 },
};

export class CodexAppStore {
  status = $state<CodexStatus | null>(null);
  settings = $state<AppSettings>({ ...DEFAULT_SETTINGS });
  models = $state<ModelOption[]>([]);
  threads = $state<ThreadSummary[]>([]);
  threadsCursor = $state<string | null>(null);
  activeSectionFilter = $state<string | null>(null);
  threadsLoading = $state(false);
  showArchived = $state(false);
  searchQuery = $state("");

  activeThread = $state<ThreadDetail | null>(null);
  threadLoading = $state(false);
  loadingThreadId = $state<string | null>(null);
  threadLoadKind = $state<"create" | "open" | "fork" | null>(null);
  turnsCursor = $state<string | null>(null);
  turnsHasMore = $state(false);
  turnsLoadingOlder = $state(false);

  pendingApprovals = $state<ApprovalRequest[]>([]);
  activities = $state<ActivityEntry[]>([]);
  unknownEvents = $state<Array<{ id: string; method: string; payload: unknown; ts: number }>>([]);
  tokenUsageByThread = $state<Record<string, TokenUsageSummary>>({});
  uiError = $state<UiErrorPayload | null>(null);
  warnings = $state<Array<{ id: string; title: string; message: string }>>([]);

  selectedModel = $state<string>("");
  selectedEffort = $state<string>("medium");
  selectedApprovalPolicy = $state<string>("on-request");
  selectedSandboxMode = $state<string>("workspace-write");

  sidebarOpen = $state(true);
  activityOpen = $state(false);
  activityTab = $state<"timeline" | "diffs" | "files" | "preview" | "subagents" | "debug">("diffs");
  previewFilePath = $state<string | null>(null);
  inspectorDiffScope = $state<"turn" | "remote">("turn");
  inspectorFsPath = $state<string>("");
  inspectorWatchId = $state<string | null>(null);
  inspectorExecId = $state<string | null>(null);
  mediaPreview = $state<MediaPreviewTarget | null>(null);
  commandPaletteOpen = $state(false);
  settingsOpen = $state(false);
  diagnosticsOpen = $state(false);
  hubOpen = $state(false);
  hubTab = $state<"account" | "skills" | "mcp" | "config">("account");
  diagnosticsBundle = $state<DiagnosticBundle | null>(null);
  sendingTurn = $state(false);

  selectedServiceTier = $state<string | null>(null);
  outputSchemaText = $state<string>("");

  sections = $state<ThreadSectionEntry[]>([]);
  skills = $state<SkillMetadata[]>([]);
  mcpServers = $state<McpServerStatusEntry[]>([]);
  experimentalFeatures = $state<ExperimentalFeatureEntry[]>([]);
  rateLimits = $state<unknown>(null);
  accountUsage = $state<unknown>(null);
  threadGoals = $state<Record<string, ThreadGoalEntry | null>>({});
  threadSummaries = $state<Record<string, string>>({});
  remoteDiffText = $state<string>("");
  execOutputs = $state<Record<string, { output: string; exited: boolean; exitCode: number | null }>>({});
  fsWatchEvents = $state<Array<{ path: string; kind: string; ts: number }>>([]);
  fuzzyResults = $state<FuzzyFileResult[]>([]);

  draftsByThread = $state<Record<string, string>>({});
  draftAttachmentsByThread = $state<Record<string, UserInputAttachment[]>>({});
  promptHistoryByThread = $state<Record<string, string[]>>({});

  private deltaBuffer: DeltaBuffer = {
    agentText: new Map(),
    planText: new Map(),
    reasoningText: new Map(),
    commandOutput: new Map(),
  };
  private rafScheduled = false;
  private initialized = false;
  private threadLoadSeq = 0;
  private threadsListSeq = 0;

  tokenUsage = $derived.by(() => {
    const id = this.activeThread?.summary.id;
    return id ? (this.tokenUsageByThread[id] ?? null) : null;
  });

  activeTurn = $derived.by(() => {
    if (!this.activeThread) return null;
    for (let i = this.activeThread.turns.length - 1; i >= 0; i--) {
      const t = this.activeThread.turns[i];
      if (t && (t.state === "running" || t.state === "pending" || t.state === "waitingApproval")) {
        return t;
      }
    }
    return null;
  });

  currentModelOption = $derived.by(() => {
    return (
      this.models.find((m) => m.model === this.selectedModel || m.id === this.selectedModel) ??
      this.models.find((m) => m.isDefault) ??
      this.models[0] ??
      null
    );
  });

  supportsImageInput = $derived.by(() => {
    const m = this.currentModelOption;
    if (!m) return false;
    return m.inputModalities.includes("image");
  });

  supportsAudioInput = $derived.by(() => {
    const m = this.currentModelOption;
    if (!m) return false;
    return m.inputModalities.includes("audio");
  });

  latestDiff = $derived.by(() => {
    if (!this.activeThread) return "";
    for (let i = this.activeThread.turns.length - 1; i >= 0; i--) {
      const t = this.activeThread.turns[i];
      if (!t) continue;
      if (t.diff && t.diff.trim().length > 0) return t.diff;
      const parts: string[] = [];
      for (const item of t.items) {
        if (item.kind === "fileChange") {
          for (const ch of item.changes) {
            if (ch.diff) parts.push(ch.diff);
          }
        }
      }
      if (parts.length > 0) return parts.join("\n");
    }
    return "";
  });

  parsedLatestDiff = $derived.by(() => parseUnifiedDiff(this.latestDiff));

  parsedRemoteDiff = $derived.by(() => parseUnifiedDiff(this.remoteDiffText));

  diffFileCount = $derived(this.parsedLatestDiff.length);

  visibleActivities = $derived.by(() => {
    const threadId = this.activeThread?.summary.id;
    const order: Record<ActivityVerbosity, number> = {
      summary: 0,
      normal: 1,
      detailed: 2,
      debug: 3,
    };
    const maxLevel = order[this.settings.activityVerbosity];
    return this.activities.filter((a) => {
      if (threadId && a.threadId !== threadId) return false;
      return order[a.level] <= maxLevel;
    });
  });

  async bootstrap(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    try {
      const loaded = await invoke<AppSettings>("get_settings");
      this.settings = loaded;
      this.sidebarOpen = loaded.sidebarOpen;
      this.selectedModel = loaded.defaultModel ?? "";
      this.selectedEffort = loaded.defaultEffort ?? "medium";
      this.selectedApprovalPolicy = loaded.defaultApprovalPolicy;
      this.selectedSandboxMode = loaded.defaultSandboxMode;
      this.applyDocumentPreferences();
    } catch (e) {
      this.uiError = parseUiError(e);
    }

    const channel = new Channel<StreamEvent>();
    channel.onmessage = (event: StreamEvent) => {
      this.handleStreamEvent(event);
    };

    try {
      this.status = await invoke<CodexStatus>("connect_stream", { onEvent: channel });
      if (this.status.processState === "ready") {
        const savedThreadId = this.settings.activeThreadId;
        const criticalTasks: Array<Promise<unknown>> = [
          this.refreshModels(),
          this.refreshThreads(true),
        ];
        if (savedThreadId) {
          criticalTasks.push(
            this.openThread(savedThreadId, false, true).catch(async () => {
              await this.saveSettings({ ...this.settings, activeThreadId: null });
            }),
          );
        }
        void Promise.allSettled([
          this.refreshSections(),
          this.refreshSkills(false),
        ]);
        await Promise.all(criticalTasks);
      }
    } catch (e) {
      this.uiError = parseUiError(e);
      try {
        this.status = await invoke<CodexStatus>("get_codex_status");
      } catch {
        this.status = null;
      }
    }
  }

  applyDocumentPreferences(): void {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    let resolvedTheme: "dark" | "light" = "dark";
    if (this.settings.theme === "light") {
      resolvedTheme = "light";
    } else if (this.settings.theme === "system") {
      resolvedTheme = window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    root.setAttribute("data-theme", resolvedTheme);
    root.setAttribute("data-text-size", this.settings.textSize);
    root.setAttribute("data-reduced-motion", String(this.settings.reducedMotion));
  }

  async saveSettings(next: AppSettings): Promise<void> {
    try {
      const saved = await invoke<AppSettings>("update_settings", { settings: next });
      this.settings = saved;
      this.applyDocumentPreferences();
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async setTheme(theme: ThemeMode): Promise<void> {
    await this.saveSettings({ ...this.settings, theme });
  }

  async setTextSize(textSize: TextSize): Promise<void> {
    await this.saveSettings({ ...this.settings, textSize });
  }

  async setVerbosity(activityVerbosity: ActivityVerbosity): Promise<void> {
    await this.saveSettings({ ...this.settings, activityVerbosity });
  }

  async setModelPreference(model: string, effort?: string | null): Promise<void> {
    this.selectedModel = model;
    if (effort !== undefined && effort !== null) {
      this.selectedEffort = effort;
    }
    await this.saveSettings({
      ...this.settings,
      defaultModel: model || null,
      defaultEffort: this.selectedEffort || null,
    });
  }

  async setApprovalPolicy(policy: string): Promise<void> {
    this.selectedApprovalPolicy = policy;
    await this.saveSettings({
      ...this.settings,
      defaultApprovalPolicy: policy,
    });
  }

  async setSandboxMode(mode: string): Promise<void> {
    this.selectedSandboxMode = mode;
    await this.saveSettings({
      ...this.settings,
      defaultSandboxMode: mode,
    });
  }

  async toggleSidebar(): Promise<void> {
    this.sidebarOpen = !this.sidebarOpen;
    await this.saveSettings({
      ...this.settings,
      sidebarOpen: this.sidebarOpen,
    });
  }

  async restartServer(): Promise<void> {
    this.uiError = null;
    try {
      this.status = await invoke<CodexStatus>("restart_codex_server");
      if (this.status.processState === "ready") {
        const tasks: Array<Promise<unknown>> = [
          this.refreshModels(),
          this.refreshThreads(true),
        ];
        if (this.activeThread) {
          tasks.push(this.openThread(this.activeThread.summary.id, true));
        } else if (this.settings.activeThreadId) {
          tasks.push(
            this.openThread(this.settings.activeThreadId, false, true).catch(async () => {
              await this.saveSettings({ ...this.settings, activeThreadId: null });
            }),
          );
        }
        await Promise.all(tasks);
      }
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async refreshModels(): Promise<void> {
    try {
      const list = await invoke<ModelOption[]>("list_models");
      this.models = list;
      const savedModel = this.settings.defaultModel;
      const threadModel = !savedModel ? (this.activeThread?.summary.model ?? null) : null;
      const targetModel = savedModel ?? threadModel;
      const preferred = targetModel
        ? (list.find((m) => m.model === targetModel || m.id === targetModel) ?? null)
        : null;
      const chosen = preferred ?? list.find((m) => m.isDefault) ?? list[0] ?? null;
      if (chosen) {
        this.selectedModel = chosen.model;
        const savedEffort = this.settings.defaultEffort;
        const threadEffort = !savedEffort ? (this.activeThread?.summary.reasoningEffort ?? null) : null;
        const targetEffort = savedEffort ?? threadEffort;
        const effortSupported =
          targetEffort &&
          (chosen.supportedReasoningEfforts.length === 0 ||
            chosen.supportedReasoningEfforts.some((e) => e.effort === targetEffort));
        this.selectedEffort = effortSupported
          ? targetEffort
          : (chosen.defaultReasoningEffort ?? "medium");
      } else if (targetModel) {
        this.selectedModel = targetModel;
        const targetEffort = this.settings.defaultEffort ?? this.activeThread?.summary.reasoningEffort;
        if (targetEffort) {
          this.selectedEffort = targetEffort;
        }
      }
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async pickProjectFolder(): Promise<void> {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "Select Project Directory",
      });
      if (typeof selected === "string" && selected.length > 0) {
        await this.selectProject(selected);
      }
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async selectProject(projectPath: string): Promise<void> {
    const seq = ++this.threadLoadSeq;
    this.searchQuery = "";
    this.showArchived = false;
    this.threadsCursor = null;
    this.activeSectionFilter = null;
    this.uiError = null;
    try {
      const updated = await invoke<AppSettings>("select_project", { projectPath });
      if (seq !== this.threadLoadSeq) return;
      this.settings = updated;
      this.activeThread = null;
      if (!this.settings.defaultModel) {
        const fallback = this.models.find((m) => m.isDefault) ?? this.models[0];
        this.selectedModel = fallback?.model ?? "";
        this.selectedEffort =
          this.settings.defaultEffort ?? fallback?.defaultReasoningEffort ?? "medium";
      }
      await this.refreshThreads(true);
    } catch (e) {
      if (seq === this.threadLoadSeq) {
        this.uiError = parseUiError(e);
      }
    }
  }

  async refreshThreads(reset = true): Promise<void> {
    if (!reset && this.threadsLoading) return;
    const seq = reset ? ++this.threadsListSeq : this.threadsListSeq;
    this.threadsLoading = true;
    try {
      const cursor = reset ? null : this.threadsCursor;
      const page = await invoke<ThreadPage>("list_threads", {
        cwd: this.settings.activeProject,
        searchTerm: this.searchQuery.trim() || null,
        archived: this.showArchived ? true : null,
        cursor,
        limit: 30,
      });
      if (seq !== this.threadsListSeq) return;
      if (reset) {
        this.threads = page.threads;
      } else {
        const existingIds = new Set(this.threads.map((t) => t.id));
        const fresh = page.threads.filter((t) => !existingIds.has(t.id));
        this.threads = [...this.threads, ...fresh];
      }
      this.threadsCursor = page.nextCursor;
    } catch (e) {
      if (seq === this.threadsListSeq) {
        this.uiError = parseUiError(e);
      }
    } finally {
      if (seq === this.threadsListSeq) {
        this.threadsLoading = false;
      }
    }
  }

  async setSectionFilter(sectionId: string | null): Promise<void> {
    this.activeSectionFilter = sectionId;
    if (!sectionId) return;
    if (this.threads.some((t) => t.sectionId === sectionId)) return;
    await this.loadMoreForSection(sectionId, 0, 5);
  }

  async loadMoreThreads(): Promise<void> {
    const sectionId = this.activeSectionFilter;
    if (!sectionId) {
      await this.refreshThreads(false);
      return;
    }
    const beforeCount = this.threads.filter((t) => t.sectionId === sectionId).length;
    await this.loadMoreForSection(sectionId, beforeCount, 5);
  }

  private async loadMoreForSection(
    sectionId: string,
    baselineCount: number,
    maxPages: number,
  ): Promise<void> {
    let fetched = 0;
    while (
      fetched < maxPages &&
      this.activeSectionFilter === sectionId &&
      this.threadsCursor !== null
    ) {
      const prevCursor = this.threadsCursor;
      await this.refreshThreads(false);
      fetched += 1;
      const currentCount = this.threads.filter((t) => t.sectionId === sectionId).length;
      if (currentCount > baselineCount) break;
      if (this.threadsCursor === prevCursor) break;
    }
  }

  async createThread(): Promise<void> {
    const cwd = this.settings.activeProject;
    if (!cwd) {
      await this.pickProjectFolder();
      if (!this.settings.activeProject) return;
    }
    const targetCwd = this.settings.activeProject;
    if (!targetCwd) return;
    const seq = ++this.threadLoadSeq;
    this.threadLoading = true;
    this.loadingThreadId = null;
    this.threadLoadKind = "create";
    this.uiError = null;
    try {
      const detail = await invoke<ThreadDetail>("start_thread", {
        cwd: targetCwd,
        model: this.selectedModel || null,
        approvalPolicy: this.selectedApprovalPolicy,
        sandbox: this.selectedSandboxMode,
      });
      if (seq !== this.threadLoadSeq) return;
      this.activeThread = detail;
      this.turnsCursor = null;
      this.turnsHasMore = false;
      this.threads = [
        detail.summary,
        ...this.threads.filter((t) => t.id !== detail.summary.id),
      ];
      if (this.settings.activeThreadId !== detail.summary.id) {
        await this.saveSettings({
          ...this.settings,
          activeThreadId: detail.summary.id,
        });
      }
    } catch (e) {
      if (seq === this.threadLoadSeq) {
        this.uiError = parseUiError(e);
      }
    } finally {
      if (seq === this.threadLoadSeq) {
        this.threadLoading = false;
        this.loadingThreadId = null;
        this.threadLoadKind = null;
      }
    }
  }

  async openThread(threadId: string, forceResume = false, rethrow = false): Promise<void> {
    const seq = ++this.threadLoadSeq;
    this.threadLoading = true;
    this.loadingThreadId = threadId;
    this.threadLoadKind = "open";
    this.uiError = null;
    try {
      const detail = forceResume
        ? await invoke<ThreadDetail>("resume_thread", {
            threadId,
            cwd: this.settings.activeProject,
            model: this.selectedModel || null,
            approvalPolicy: this.selectedApprovalPolicy,
            sandbox: this.selectedSandboxMode,
          })
        : await invoke<ThreadDetail>("resume_thread", {
            threadId,
            cwd: null,
            model: null,
            approvalPolicy: null,
            sandbox: null,
          });
      if (seq !== this.threadLoadSeq) return;
      this.activeThread = detail;
      this.turnsCursor = null;
      this.turnsHasMore = detail.turns.length >= 20;
      if (!this.settings.defaultModel && detail.summary.model) {
        this.selectedModel = detail.summary.model;
      }
      if (!this.settings.defaultEffort && detail.summary.reasoningEffort) {
        this.selectedEffort = detail.summary.reasoningEffort;
      }
      if (this.settings.activeThreadId !== detail.summary.id) {
        await this.saveSettings({
          ...this.settings,
          activeThreadId: detail.summary.id,
        });
      }
    } catch (e) {
      if (seq !== this.threadLoadSeq) return;
      if (rethrow) {
        throw e;
      }
      this.uiError = parseUiError(e);
    } finally {
      if (seq === this.threadLoadSeq) {
        this.threadLoading = false;
        this.loadingThreadId = null;
        this.threadLoadKind = null;
      }
    }
  }

  async forkThread(threadId: string): Promise<void> {
    const seq = ++this.threadLoadSeq;
    this.threadLoading = true;
    this.loadingThreadId = threadId;
    this.threadLoadKind = "fork";
    try {
      const forked = await invoke<ThreadDetail>("fork_thread", {
        threadId,
        cwd: this.settings.activeProject,
      });
      if (seq !== this.threadLoadSeq) return;
      this.activeThread = forked;
      this.turnsCursor = null;
      this.turnsHasMore = forked.turns.length >= 20;
      this.threads = [forked.summary, ...this.threads];
      await this.saveSettings({
        ...this.settings,
        activeThreadId: forked.summary.id,
      });
    } catch (e) {
      if (seq === this.threadLoadSeq) {
        this.uiError = parseUiError(e);
      }
    } finally {
      if (seq === this.threadLoadSeq) {
        this.threadLoading = false;
        this.loadingThreadId = null;
        this.threadLoadKind = null;
      }
    }
  }

  async loadOlderTurns(limit = 20): Promise<void> {
    const active = this.activeThread;
    if (!active || this.turnsLoadingOlder || !this.turnsHasMore) return;
    const threadId = active.summary.id;
    this.turnsLoadingOlder = true;
    try {
      const [olderTurns, nextCursor] = await invoke<[TurnRecord[], string | null]>(
        "list_thread_turns",
        {
          threadId,
          cursor: this.turnsCursor,
          limit,
        },
      );
      if (this.activeThread?.summary.id !== threadId) return;
      const existingIds = new Set(this.activeThread.turns.map((turn) => turn.id));
      const uniqueOlder = olderTurns.filter((turn) => !existingIds.has(turn.id));
      if (uniqueOlder.length > 0) {
        this.activeThread = {
          ...this.activeThread,
          turns: [...uniqueOlder, ...this.activeThread.turns],
        };
      }
      this.turnsCursor = nextCursor;
      this.turnsHasMore = Boolean(nextCursor && uniqueOlder.length > 0);
    } catch (e) {
      this.uiError = parseUiError(e);
    } finally {
      this.turnsLoadingOlder = false;
    }
  }

  async renameThread(threadId: string, name: string): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      await invoke("rename_thread", { threadId, name: trimmed });
      this.threads = this.threads.map((t) => (t.id === threadId ? { ...t, name: trimmed } : t));
      if (this.activeThread?.summary.id === threadId) {
        this.activeThread = {
          ...this.activeThread,
          summary: { ...this.activeThread.summary, name: trimmed },
        };
      }
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async archiveThread(threadId: string, archive: boolean): Promise<void> {
    try {
      await invoke("archive_thread", { threadId, archive });
      this.threads = this.threads.filter((t) => t.id !== threadId);
      this.pendingApprovals = this.pendingApprovals.filter((a) => a.threadId !== threadId);
      if (this.activeThread?.summary.id === threadId) {
        this.activeThread = null;
        if (this.settings.activeThreadId === threadId) {
          await this.saveSettings({ ...this.settings, activeThreadId: null });
        }
      }
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async deleteThread(threadId: string): Promise<void> {
    try {
      await invoke("delete_thread", { threadId });
      this.threads = this.threads.filter((t) => t.id !== threadId);
      this.pendingApprovals = this.pendingApprovals.filter((a) => a.threadId !== threadId);
      if (this.activeThread?.summary.id === threadId) {
        this.activeThread = null;
        if (this.settings.activeThreadId === threadId) {
          await this.saveSettings({ ...this.settings, activeThreadId: null });
        }
      }
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async sendMessage(text: string, attachments: UserInputAttachment[] = []): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed && attachments.length === 0) return false;
    if (this.sendingTurn) return false;

    const active = this.activeTurn;
    if (active && this.activeThread) {
      this.sendingTurn = true;
      const threadId = this.activeThread.summary.id;
      const localSteerId = `local-steer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const optimisticSteerItem: TurnItem = {
        kind: "userMessage",
        id: localSteerId,
        text: trimmed,
        attachments: attachments.map((a) => a.path || a.name || "").filter(Boolean),
        startedAtMs: Date.now(),
      };
      active.items = [...active.items, optimisticSteerItem];
      try {
        await invoke("steer_turn", {
          threadId,
          expectedTurnId: active.id,
          text: trimmed,
          attachments,
        });
        const history = this.promptHistoryByThread[threadId] ?? [];
        if (trimmed) {
          this.promptHistoryByThread[threadId] = [...history, trimmed].slice(-50);
        }
        this.draftsByThread[threadId] = "";
        return true;
      } catch (e) {
        active.items = active.items.filter((i) => i.id !== localSteerId);
        this.uiError = parseUiError(e);
        return false;
      } finally {
        this.sendingTurn = false;
      }
    }

    let parsedSchema: unknown = null;
    if (this.outputSchemaText.trim()) {
      try {
        parsedSchema = JSON.parse(this.outputSchemaText);
      } catch {
        this.uiError = {
          code: "invalid_output_schema",
          message: "Output Schema must be valid JSON.",
          recoveryHint: "Fix or clear the JSON schema in the Composer.",
          recoverable: true,
        };
        return false;
      }
    }

    this.sendingTurn = true;
    try {
      if (!this.activeThread) {
        await this.createThread();
      }
      const thread = this.activeThread;
      if (!thread) return false;

      const history = this.promptHistoryByThread[thread.summary.id] ?? [];
      if (trimmed) {
        this.promptHistoryByThread[thread.summary.id] = [...history, trimmed].slice(-50);
      }
      this.draftsByThread[thread.summary.id] = "";

      try {
        const turn = await invoke<TurnRecord>("start_turn", {
          threadId: thread.summary.id,
          text: trimmed,
          attachments,
          cwd: this.settings.activeProject,
          model: this.selectedModel || null,
          effort: this.selectedEffort || null,
          approvalPolicy: this.selectedApprovalPolicy,
          serviceTier: this.selectedServiceTier,
          outputSchema: parsedSchema,
        });

        const optimisticUserItem: TurnItem = {
          kind: "userMessage",
          id: `local-user-${Date.now()}`,
          text: trimmed,
          attachments: attachments.map((a) => a.path || a.name || "").filter(Boolean),
          startedAtMs: Date.now(),
        };

        const existingIdx = thread.turns.findIndex((t) => t.id === turn.id);
        if (existingIdx >= 0) {
          const existing = thread.turns[existingIdx];
          if (existing && !existing.items.some((i) => i.kind === "userMessage")) {
            existing.items = [optimisticUserItem, ...existing.items];
          }
        } else {
          const withUser = {
            ...turn,
            items: turn.items.some((i) => i.kind === "userMessage")
              ? turn.items
              : [optimisticUserItem, ...turn.items],
          };
          thread.turns = [...thread.turns, withUser];
        }
        return true;
      } catch (e) {
        this.draftsByThread[thread.summary.id] = text;
        this.uiError = parseUiError(e);
        return false;
      }
    } finally {
      this.sendingTurn = false;
    }
  }

  async interruptActiveTurn(): Promise<void> {
    const thread = this.activeThread;
    const turn = this.activeTurn;
    if (!thread || !turn) return;
    try {
      await invoke("interrupt_turn", {
        threadId: thread.summary.id,
        turnId: turn.id,
      });
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async respondApproval(requestId: string, decision: ApprovalDecisionInput): Promise<void> {
    try {
      await invoke("respond_approval", { requestId, decision });
      this.pendingApprovals = this.pendingApprovals.filter((a) => a.requestId !== requestId);
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async loadDiagnostics(): Promise<void> {
    try {
      this.diagnosticsBundle = await invoke<DiagnosticBundle>("export_diagnostics");
      this.diagnosticsOpen = true;
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async openExternalLink(url: string): Promise<void> {
    try {
      await openUrl(url);
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async readLocalFileDataUrl(path: string, mimeType: string): Promise<string | null> {
    const resolved =
      path.startsWith("/") || !this.settings.activeProject
        ? path
        : `${this.settings.activeProject.replace(/\/+$/, "")}/${path}`;
    try {
      const res = await this.callRpc<{ dataBase64: string }>("fs/readFile", { path: resolved });
      if (!res?.dataBase64) return null;
      return `data:${mimeType};base64,${res.dataBase64}`;
    } catch {
      return null;
    }
  }

  async openLocalMedia(path: string, title?: string): Promise<void> {
    const clean = path.trim();
    if (!clean) return;
    const matched = inferMediaFromPath(clean, true);
    if (!matched) {
      this.openPreviewFile(clean);
      return;
    }
    const isDataOrHttp = clean.startsWith("data:") || clean.startsWith("https:") || clean.startsWith("http:");
    const src = isDataOrHttp ? clean : await this.readLocalFileDataUrl(clean, matched.mime);
    if (!src) {
      this.uiError = {
        code: "media_read_failed",
        message: `Could not read media file: ${clean}`,
        recoveryHint: "Verify the file still exists on disk.",
        recoverable: true,
      };
      return;
    }
    this.mediaPreview = {
      kind: matched.kind,
      src,
      title: title ?? clean.split("/").pop() ?? clean,
      subtitle: isDataOrHttp ? null : clean,
    };
  }

  openPreviewFile(path: string): void {
    this.previewFilePath = path;
    this.activityTab = "preview";
    this.activityOpen = true;
  }

  async callRpc<T = unknown>(method: string, params: unknown = null): Promise<T> {
    return invoke<T>("codex_rpc", { method, params });
  }

  async startReview(
    target:
      | { type: "uncommittedChanges" }
      | { type: "baseBranch"; branch: string }
      | { type: "commit"; sha: string; title: string | null }
      | { type: "custom"; instructions: string },
  ): Promise<void> {
    if (!this.activeThread) {
      await this.createThread();
    }
    const thread = this.activeThread;
    if (!thread) return;
    try {
      await this.callRpc("review/start", {
        threadId: thread.summary.id,
        target,
        delivery: "inline",
      });
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async compactThread(threadId: string): Promise<void> {
    try {
      await this.callRpc("thread/compact/start", { threadId });
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async revertThread(threadId: string, beforeTurnId: string): Promise<void> {
    try {
      await this.callRpc("thread/revert", { threadId, beforeTurnId });
      await this.openThread(threadId, false);
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async runThreadShell(threadId: string, command: string): Promise<unknown> {
    try {
      return await this.callRpc("thread/shellCommand", { threadId, command });
    } catch (e) {
      this.uiError = parseUiError(e);
      return null;
    }
  }

  async setThreadGoal(threadId: string, objective: string, tokenBudget: number | null = null): Promise<void> {
    try {
      const res = await this.callRpc<ThreadGoalEntry>("thread/goal/set", {
        threadId,
        objective,
        status: "active",
        tokenBudget,
      });
      this.threadGoals = { ...this.threadGoals, [threadId]: res };
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async clearThreadGoal(threadId: string): Promise<void> {
    try {
      await this.callRpc("thread/goal/clear", { threadId });
      this.threadGoals = { ...this.threadGoals, [threadId]: null };
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async summarizeThread(threadId: string): Promise<string | null> {
    try {
      const res = await this.callRpc<{ summary?: string; title?: string }>("getConversationSummary", {
        conversationId: threadId,
      });
      const text = res.summary ?? res.title ?? JSON.stringify(res);
      this.threadSummaries = { ...this.threadSummaries, [threadId]: text };
      return text;
    } catch (e) {
      this.uiError = parseUiError(e);
      return null;
    }
  }

  async refreshSections(): Promise<void> {
    try {
      const res = await this.callRpc<{ data?: ThreadSectionEntry[] }>("threadSection/list", {});
      this.sections = Array.isArray(res?.data) ? res.data : [];
    } catch {
      this.sections = [];
    }
  }

  async createSection(name: string): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      await this.callRpc("threadSection/create", { name: trimmed });
      await this.refreshSections();
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async deleteSection(sectionId: string): Promise<void> {
    try {
      await this.callRpc("threadSection/delete", { sectionId });
      await this.refreshSections();
      await this.refreshThreads(true);
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async moveThreadToSection(threadId: string, sectionId: string | null): Promise<void> {
    try {
      await this.callRpc("thread/section/move", { threadId, sectionId });
      await this.refreshThreads(true);
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async fetchGitDiffToRemote(): Promise<string> {
    const cwd = this.settings.activeProject;
    if (!cwd) return "";
    try {
      const res = await this.callRpc<{ diff?: string; sha?: string }>("gitDiffToRemote", { cwd });
      this.remoteDiffText = res.diff ?? "";
      return this.remoteDiffText;
    } catch (e) {
      this.uiError = parseUiError(e);
      return "";
    }
  }

  async fuzzyFileSearch(query: string, token: string): Promise<FuzzyFileResult[]> {
    const root = this.settings.activeProject;
    if (!root || !query.trim()) {
      this.fuzzyResults = [];
      return [];
    }
    try {
      const res = await this.callRpc<{ files?: FuzzyFileResult[] }>("fuzzyFileSearch", {
        query: query.trim(),
        roots: [root],
        cancellationToken: token,
      });
      const files = Array.isArray(res?.files) ? res.files : [];
      this.fuzzyResults = files;
      return files;
    } catch {
      return [];
    }
  }

  async refreshSkills(forceReload = false): Promise<void> {
    try {
      const cwds = this.settings.activeProject ? [this.settings.activeProject] : [];
      const res = await this.callRpc<{ data?: Array<{ skills?: SkillMetadata[] }> }>("skills/list", {
        cwds,
        forceReload,
      });
      const merged: SkillMetadata[] = [];
      for (const group of res?.data ?? []) {
        for (const s of group.skills ?? []) {
          merged.push(s);
        }
      }
      this.skills = merged;
    } catch {
      this.skills = [];
    }
  }

  async toggleSkill(path: string, enabled: boolean): Promise<void> {
    try {
      await this.callRpc("skills/config/write", { path, enabled });
      await this.refreshSkills(false);
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async refreshMcpServers(): Promise<void> {
    try {
      const res = await this.callRpc<{ data?: McpServerStatusEntry[] }>("mcpServerStatus/list", {
        limit: 50,
      });
      this.mcpServers = Array.isArray(res?.data) ? res.data : [];
    } catch {
      this.mcpServers = [];
    }
  }

  async reloadMcpServers(): Promise<void> {
    try {
      await this.callRpc("config/mcpServer/reload", null);
      await this.refreshMcpServers();
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async refreshAccountAndUsage(): Promise<void> {
    try {
      this.status = await invoke<CodexStatus>("get_codex_status");
    } catch {
      return;
    }
    try {
      this.rateLimits = await this.callRpc("account/rateLimits/read", {});
    } catch {
      this.rateLimits = null;
    }
    try {
      this.accountUsage = await this.callRpc("account/usage/read", {
        threadId: this.activeThread?.summary.id ?? null,
      });
    } catch {
      this.accountUsage = null;
    }
  }

  async refreshExperimentalFeatures(): Promise<void> {
    try {
      const res = await this.callRpc<{ data?: ExperimentalFeatureEntry[] }>(
        "experimentalFeature/list",
        { limit: 100 },
      );
      this.experimentalFeatures = Array.isArray(res?.data) ? res.data : [];
    } catch {
      this.experimentalFeatures = [];
    }
  }

  async setExperimentalFeature(name: string, enabled: boolean): Promise<void> {
    try {
      await this.callRpc("experimentalFeature/enablement/set", {
        feature: name,
        enabled,
      });
      await this.refreshExperimentalFeatures();
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async approveGuardianAction(threadId: string, eventPayload: unknown): Promise<void> {
    try {
      await this.callRpc("thread/approveGuardianDeniedAction", {
        threadId,
        event: eventPayload,
      });
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async commandExec(command: string[], cwd: string | null, processId: string): Promise<unknown> {
    this.execOutputs = {
      ...this.execOutputs,
      [processId]: { output: "", exited: false, exitCode: null },
    };
    try {
      const res = await this.callRpc<{ stdout?: string; stderr?: string; exitCode?: number }>(
        "command/exec",
        {
          command,
          cwd,
          processId,
          streamStdoutStderr: true,
          streamStdin: true,
        },
      );
      const prev = this.execOutputs[processId];
      const combined = [prev?.output ?? "", res.stdout ?? "", res.stderr ?? ""]
        .filter(Boolean)
        .join("");
      this.execOutputs = {
        ...this.execOutputs,
        [processId]: {
          output: combined,
          exited: true,
          exitCode: res.exitCode ?? 0,
        },
      };
      return res;
    } catch (e) {
      this.uiError = parseUiError(e);
      return null;
    }
  }

  async commandExecWrite(processId: string, dataBase64: string): Promise<void> {
    try {
      await this.callRpc("command/exec/write", { processId, deltaBase64: dataBase64 });
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  async commandExecTerminate(processId: string): Promise<void> {
    try {
      await this.callRpc("command/exec/terminate", { processId });
    } catch (e) {
      this.uiError = parseUiError(e);
    }
  }

  handleStreamEvent(event: StreamEvent): void {
    switch (event.event) {
      case "processStateChanged": {
        if (this.status) {
          this.status = {
            ...this.status,
            processState: event.state,
            lastError: event.reason,
          };
        }
        if ((event.state === "failed" || event.state === "stopped") && this.activeThread) {
          this.activeThread.turns = this.activeThread.turns.map((t) =>
            t.state === "running" || t.state === "waitingApproval" || t.state === "pending"
              ? {
                  ...t,
                  state: "interrupted",
                  errorMessage:
                    event.reason ??
                    "App Server disconnected mid-turn. Resume the thread to verify state.",
                }
              : t,
          );
          this.pendingApprovals = [];
        }
        break;
      }
      case "threadStarted": {
        if (
          this.settings.activeProject &&
          event.thread.cwd !== this.settings.activeProject
        ) {
          break;
        }
        const exists = this.threads.some((t) => t.id === event.thread.id);
        if (!exists) {
          this.threads = [event.thread, ...this.threads];
        }
        break;
      }
      case "threadStatusChanged": {
        this.threads = this.threads.map((t) =>
          t.id === event.threadId ? { ...t, state: event.state } : t,
        );
        if (this.activeThread?.summary.id === event.threadId) {
          this.activeThread.summary = {
            ...this.activeThread.summary,
            state: event.state,
          };
        }
        break;
      }
      case "threadNameUpdated": {
        this.threads = this.threads.map((t) =>
          t.id === event.threadId ? { ...t, name: event.name } : t,
        );
        if (this.activeThread?.summary.id === event.threadId) {
          this.activeThread.summary = {
            ...this.activeThread.summary,
            name: event.name,
          };
        }
        break;
      }
      case "threadArchived": {
        if (event.archived) {
          this.pendingApprovals = this.pendingApprovals.filter(
            (a) => a.threadId !== event.threadId,
          );
          if (!this.showArchived) {
            this.threads = this.threads.filter((t) => t.id !== event.threadId);
          }
        }
        break;
      }
      case "threadDeleted": {
        this.threads = this.threads.filter((t) => t.id !== event.threadId);
        this.pendingApprovals = this.pendingApprovals.filter(
          (a) => a.threadId !== event.threadId,
        );
        if (this.activeThread?.summary.id === event.threadId) {
          this.activeThread = null;
        }
        break;
      }
      case "threadReverted": {
        if (this.activeThread?.summary.id === event.threadId) {
          if (event.beforeTurnId) {
            const cut = this.activeThread.turns.findIndex((t) => t.id === event.beforeTurnId);
            if (cut >= 0) {
              this.activeThread.turns = this.activeThread.turns.slice(0, cut);
            }
          }
          void this.openThread(event.threadId, false);
        }
        break;
      }
      case "threadCompacted": {
        if (this.activeThread?.summary.id === event.threadId) {
          this.activities = [
            ...this.activities.slice(-1999),
            {
              id: `compact-${Date.now()}`,
              threadId: event.threadId,
              turnId: event.turnId,
              itemId: null,
              timestampMs: Date.now(),
              category: "context",
              level: "normal",
              title: "Context compacted",
              detail: null,
              status: "completed",
              experimental: false,
              rawPayload: null,
            },
          ];
        }
        break;
      }
      case "threadQueueChanged": {
        break;
      }
      case "threadGoalUpdated": {
        const g = event.goal as ThreadGoalEntry | null;
        this.threadGoals = {
          ...this.threadGoals,
          [event.threadId]: g,
        };
        break;
      }
      case "threadSectionChanged": {
        void this.refreshSections();
        void this.refreshThreads(true);
        break;
      }
      case "commandExecOutputDelta": {
        const cur = this.execOutputs[event.processId] ?? {
          output: "",
          exited: false,
          exitCode: null,
        };
        let decoded = event.delta;
        try {
          decoded = atob(event.delta);
        } catch {
          decoded = event.delta;
        }
        this.execOutputs = {
          ...this.execOutputs,
          [event.processId]: {
            ...cur,
            output: (cur.output + decoded).slice(-120_000),
          },
        };
        break;
      }
      case "commandExecExited": {
        const cur = this.execOutputs[event.processId] ?? {
          output: "",
          exited: true,
          exitCode: event.exitCode,
        };
        this.execOutputs = {
          ...this.execOutputs,
          [event.processId]: {
            ...cur,
            exited: true,
            exitCode: event.exitCode,
          },
        };
        break;
      }
      case "fuzzySearchUpdated": {
        if (Array.isArray(event.files)) {
          this.fuzzyResults = event.files as FuzzyFileResult[];
        }
        break;
      }
      case "fsChanged": {
        this.fsWatchEvents = [
          ...this.fsWatchEvents.slice(-49),
          { path: event.path, kind: event.kind, ts: Date.now() },
        ];
        break;
      }
      case "accountUpdated": {
        void this.refreshAccountAndUsage();
        break;
      }
      case "rateLimitsUpdated": {
        this.rateLimits = event.payload;
        break;
      }
      case "skillsChanged": {
        void this.refreshSkills(true);
        break;
      }
      case "turnStarted": {
        if (this.activeThread?.summary.id === event.threadId) {
          const idx = this.activeThread.turns.findIndex((t) => t.id === event.turn.id);
          if (idx >= 0) {
            const existing = this.activeThread.turns[idx];
            if (existing) {
              existing.state = event.turn.state;
              existing.startedAt = event.turn.startedAt;
              if (event.turn.items.length > 0) {
                existing.items = mergeTurnItems(existing.items, event.turn.items, false);
              }
            }
          } else {
            this.activeThread.turns = [...this.activeThread.turns, event.turn];
          }
        }
        break;
      }
      case "turnCompleted": {
        this.flushDeltas();
        if (this.activeThread?.summary.id === event.threadId) {
          const idx = this.activeThread.turns.findIndex((t) => t.id === event.turn.id);
          if (idx >= 0) {
            const existing = this.activeThread.turns[idx];
            if (existing) {
              this.activeThread.turns[idx] = {
                ...event.turn,
                diff: existing.diff ?? event.turn.diff,
                planSteps: existing.planSteps.length > 0 ? existing.planSteps : event.turn.planSteps,
                planExplanation: existing.planExplanation ?? event.turn.planExplanation,
                items: mergeTurnItems(existing.items, event.turn.items, true),
              };
            }
          } else {
            this.activeThread.turns = [...this.activeThread.turns, event.turn];
          }
        }
        break;
      }
      case "turnDiffUpdated": {
        if (this.activeThread?.summary.id === event.threadId) {
          const turn = this.activeThread.turns.find((t) => t.id === event.turnId);
          if (turn) {
            turn.diff = event.diff;
          }
        }
        break;
      }
      case "turnPlanUpdated": {
        if (this.activeThread?.summary.id === event.threadId) {
          const turn = this.activeThread.turns.find((t) => t.id === event.turnId);
          if (turn) {
            turn.planSteps = event.plan;
            turn.planExplanation = event.explanation;
          }
        }
        break;
      }
      case "itemStarted": {
        if (this.activeThread?.summary.id === event.threadId) {
          const turn = this.activeThread.turns.find((t) => t.id === event.turnId);
          if (turn) {
            turn.items = upsertTurnItem(turn.items, event.item, false);
          }
        }
        break;
      }
      case "itemCompleted": {
        this.flushDeltas();
        if (this.activeThread?.summary.id === event.threadId) {
          const turn = this.activeThread.turns.find((t) => t.id === event.turnId);
          if (turn) {
            turn.items = upsertTurnItem(turn.items, event.item, true);
          }
        }
        break;
      }
      case "agentMessageDelta": {
        const cur = this.deltaBuffer.agentText.get(event.itemId);
        this.deltaBuffer.agentText.set(event.itemId, {
          threadId: event.threadId,
          turnId: event.turnId,
          text: (cur?.text ?? "") + event.delta,
        });
        this.scheduleDeltaFlush();
        break;
      }
      case "planDelta": {
        const cur = this.deltaBuffer.planText.get(event.itemId);
        this.deltaBuffer.planText.set(event.itemId, {
          threadId: event.threadId,
          turnId: event.turnId,
          text: (cur?.text ?? "") + event.delta,
        });
        this.scheduleDeltaFlush();
        break;
      }
      case "reasoningDelta": {
        const cur = this.deltaBuffer.reasoningText.get(event.itemId);
        this.deltaBuffer.reasoningText.set(event.itemId, {
          threadId: event.threadId,
          turnId: event.turnId,
          text: (cur?.text ?? "") + event.delta,
          isSummary: event.isSummary,
        });
        this.scheduleDeltaFlush();
        break;
      }
      case "commandOutputDelta": {
        const cur = this.deltaBuffer.commandOutput.get(event.itemId);
        this.deltaBuffer.commandOutput.set(event.itemId, {
          threadId: event.threadId,
          turnId: event.turnId,
          text: (cur?.text ?? "") + event.delta,
        });
        this.scheduleDeltaFlush();
        break;
      }
      case "approvalRequested": {
        this.pendingApprovals = [
          ...this.pendingApprovals.filter((a) => a.requestId !== event.approval.requestId),
          event.approval,
        ];
        if (this.activeThread?.summary.id === event.approval.threadId) {
          const turn = this.activeThread.turns.find((t) => t.id === event.approval.turnId);
          if (turn) {
            turn.state = "waitingApproval";
          }
        }
        break;
      }
      case "approvalResolved": {
        this.pendingApprovals = this.pendingApprovals.filter(
          (a) => a.requestId !== event.requestId,
        );
        if (this.activeThread?.summary.id === event.threadId) {
          for (const turn of this.activeThread.turns) {
            if (turn.state === "waitingApproval") {
              const hasMore = this.pendingApprovals.some(
                (a) => a.threadId === event.threadId && a.turnId === turn.id,
              );
              if (!hasMore) {
                turn.state = "running";
              }
            }
          }
        }
        break;
      }
      case "tokenUsageUpdated": {
        this.tokenUsageByThread = {
          ...this.tokenUsageByThread,
          [event.usage.threadId]: event.usage,
        };
        break;
      }
      case "activityLogged": {
        this.activities = [...this.activities.slice(-1999), event.entry];
        break;
      }
      case "warning": {
        this.warnings = [
          ...this.warnings.slice(-4),
          { id: `warn-${Date.now()}`, title: event.title, message: event.message },
        ];
        break;
      }
      case "error": {
        this.uiError = {
          code: "app_server_error",
          message: event.message,
          recoveryHint: event.willRetry
            ? "App Server is retrying automatically."
            : "Inspect activity or resume the thread.",
          recoverable: true,
        };
        break;
      }
      case "unknownProtocolEvent": {
        this.unknownEvents = [
          ...this.unknownEvents.slice(-199),
          {
            id: `unk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            method: event.method,
            payload: event.payload,
            ts: Date.now(),
          },
        ];
        break;
      }
    }
  }

  private scheduleDeltaFlush(): void {
    if (this.rafScheduled) return;
    this.rafScheduled = true;
    const raf =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (cb: () => void) => setTimeout(cb, 16);
    raf(() => {
      this.rafScheduled = false;
      this.flushDeltas();
    });
  }

  flushDeltas(): void {
    if (!this.activeThread) {
      return;
    }
    const activeId = this.activeThread.summary.id;

    for (const [itemId, buf] of Array.from(this.deltaBuffer.agentText.entries())) {
      if (buf.threadId !== activeId) continue;
      this.deltaBuffer.agentText.delete(itemId);
      const turn = this.activeThread.turns.find((t) => t.id === buf.turnId);
      if (!turn) continue;
      const existing = turn.items.find((i) => i.id === itemId);
      if (existing && existing.kind === "agentMessage") {
        existing.text += buf.text;
      } else {
        turn.items = [
          ...turn.items,
          {
            kind: "agentMessage",
            id: itemId,
            text: buf.text,
            phase: null,
            startedAtMs: Date.now(),
            completedAtMs: null,
          },
        ];
      }
    }

    for (const [itemId, buf] of Array.from(this.deltaBuffer.planText.entries())) {
      if (buf.threadId !== activeId) continue;
      this.deltaBuffer.planText.delete(itemId);
      const turn = this.activeThread.turns.find((t) => t.id === buf.turnId);
      if (!turn) continue;
      const existing = turn.items.find((i) => i.id === itemId);
      if (existing && existing.kind === "plan") {
        existing.text += buf.text;
      } else {
        turn.items = [
          ...turn.items,
          {
            kind: "plan",
            id: itemId,
            text: buf.text,
            startedAtMs: Date.now(),
            completedAtMs: null,
          },
        ];
      }
    }

    for (const [itemId, buf] of Array.from(this.deltaBuffer.reasoningText.entries())) {
      if (buf.threadId !== activeId) continue;
      this.deltaBuffer.reasoningText.delete(itemId);
      const turn = this.activeThread.turns.find((t) => t.id === buf.turnId);
      if (!turn) continue;
      const existing = turn.items.find((i) => i.id === itemId);
      if (existing && existing.kind === "reasoning") {
        if (buf.isSummary) {
          const last = existing.summary[existing.summary.length - 1] ?? "";
          existing.summary = [...existing.summary.slice(0, -1), last + buf.text];
        } else {
          const last = existing.content[existing.content.length - 1] ?? "";
          existing.content = [...existing.content.slice(0, -1), last + buf.text];
        }
      } else {
        turn.items = [
          ...turn.items,
          {
            kind: "reasoning",
            id: itemId,
            summary: buf.isSummary ? [buf.text] : [],
            content: buf.isSummary ? [] : [buf.text],
            startedAtMs: Date.now(),
            completedAtMs: null,
          },
        ];
      }
    }

    for (const [itemId, buf] of Array.from(this.deltaBuffer.commandOutput.entries())) {
      if (buf.threadId !== activeId) continue;
      this.deltaBuffer.commandOutput.delete(itemId);
      const turn = this.activeThread.turns.find((t) => t.id === buf.turnId);
      if (!turn) continue;
      const existing = turn.items.find((i) => i.id === itemId);
      if (existing && existing.kind === "commandExecution") {
        const nextOut = existing.output + buf.text;
        existing.output = nextOut.length > 200_000 ? nextOut.slice(-200_000) : nextOut;
      }
    }
  }
}

export const appStore = new CodexAppStore();
