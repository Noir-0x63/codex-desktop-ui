import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { CodexAppStore } from "../src/lib/stores/app.svelte";
import type { AppSettings, ModelOption, ThreadDetail, ThreadSummary, TurnRecord } from "../src/lib/types/domain";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: vi.fn(),
}));

function makeSummary(id: string): ThreadSummary {
  return {
    id,
    name: "Test thread",
    preview: "Hello",
    cwd: "/tmp/project",
    model: "gpt-5.4",
    modelProvider: "openai",
    reasoningEffort: "medium",
    createdAt: 1000,
    updatedAt: 1000,
    state: "idle",
    parentThreadId: null,
    forkedFromId: null,
    agentNickname: null,
    agentRole: null,
    sourceKind: "appServer",
  };
}

describe("CodexAppStore streaming & recovery", () => {
  it("batches deltas, reconciles authoritative completion, and handles mid-turn crash", () => {
    const store = new CodexAppStore();
    const summary = makeSummary("t-1");
    store.activeThread = { summary, turns: [] };

    store.handleStreamEvent({
      event: "turnStarted",
      threadId: "t-1",
      turn: {
        id: "turn-1",
        rootTurnId: null,
        state: "running",
        items: [],
        diff: null,
        planSteps: [],
        planExplanation: null,
        errorMessage: null,
        startedAt: 1001,
        completedAt: null,
        durationMs: null,
      },
    });

    store.handleStreamEvent({
      event: "agentMessageDelta",
      threadId: "t-1",
      turnId: "turn-1",
      itemId: "item-1",
      delta: "Hello ",
    });
    store.handleStreamEvent({
      event: "agentMessageDelta",
      threadId: "t-1",
      turnId: "turn-1",
      itemId: "item-1",
      delta: "world",
    });
    store.flushDeltas();

    const turn = store.activeThread.turns[0];
    expect(turn?.items[0]?.kind).toBe("agentMessage");
    if (turn?.items[0]?.kind === "agentMessage") {
      expect(turn.items[0].text).toBe("Hello world");
    }

    store.handleStreamEvent({
      event: "processStateChanged",
      state: "failed",
      reason: "Broken pipe",
    });

    expect(store.activeThread.turns[0]?.state).toBe("interrupted");
    expect(store.activeThread.turns[0]?.errorMessage).toContain("Broken pipe");
  });

  it("tracks approvals and resolves them cleanly", () => {
    const store = new CodexAppStore();
    store.activeThread = {
      summary: makeSummary("t-2"),
      turns: [
        {
          id: "turn-2",
          rootTurnId: null,
          state: "running",
          items: [],
          diff: null,
          planSteps: [],
          planExplanation: null,
          errorMessage: null,
          startedAt: 1001,
          completedAt: null,
          durationMs: null,
        },
      ],
    };

    store.handleStreamEvent({
      event: "approvalRequested",
      approval: {
        requestId: "req-1",
        threadId: "t-2",
        turnId: "turn-2",
        itemId: "cmd-1",
        status: "pending",
        startedAtMs: 1002,
        payload: {
          kind: "commandExecution",
          command: "cargo test",
          cwd: "/tmp/project",
          reason: null,
          approvalKind: "command",
          hasExecpolicyAmendment: false,
          networkHost: null,
        },
      },
    });

    expect(store.pendingApprovals).toHaveLength(1);
    expect(store.activeThread.turns[0]?.state).toBe("waitingApproval");

    store.handleStreamEvent({
      event: "approvalResolved",
      requestId: "req-1",
      threadId: "t-2",
      status: "approved",
    });

    expect(store.pendingApprovals).toHaveLength(0);
    expect(store.activeThread.turns[0]?.state).toBe("running");
  });

  it("defaults activityOpen to false", () => {
    const store = new CodexAppStore();
    expect(store.activityOpen).toBe(false);
  });

  it("preserves userMessage and tool calls when turnCompleted returns only agentMessage or empty items", () => {
    const store = new CodexAppStore();
    store.activeThread = {
      summary: makeSummary("t-3"),
      turns: [
        {
          id: "turn-3",
          rootTurnId: null,
          state: "running",
          items: [
            {
              kind: "userMessage",
              id: "local-user-100",
              text: "Fix the bug",
              attachments: [],
              startedAtMs: 1000,
            },
            {
              kind: "commandExecution",
              id: "cmd-1",
              command: "pnpm test",
              cwd: "/tmp/project",
              processId: null,
              status: "completed",
              output: "ok",
              exitCode: 0,
              durationMs: 120,
              startedAtMs: 1001,
              completedAtMs: 1121,
            },
            {
              kind: "agentMessage",
              id: "msg-1",
              text: "Working on it",
              phase: null,
              startedAtMs: 1002,
              completedAtMs: null,
            },
          ],
          diff: null,
          planSteps: [],
          planExplanation: null,
          errorMessage: null,
          startedAt: 1000,
          completedAt: null,
          durationMs: null,
        },
      ],
    };

    store.handleStreamEvent({
      event: "turnCompleted",
      threadId: "t-3",
      turn: {
        id: "turn-3",
        rootTurnId: null,
        state: "completed",
        items: [
          {
            kind: "agentMessage",
            id: "msg-1",
            text: "Fixed and verified.",
            phase: null,
            startedAtMs: 1002,
            completedAtMs: 1500,
          },
        ],
        diff: null,
        planSteps: [],
        planExplanation: null,
        errorMessage: null,
        startedAt: 1000,
        completedAt: 1500,
        durationMs: 500,
      },
    });

    const itemsAfterPartial = store.activeThread.turns[0]?.items ?? [];
    expect(itemsAfterPartial).toHaveLength(3);
    expect(itemsAfterPartial[0]?.kind).toBe("userMessage");
    if (itemsAfterPartial[0]?.kind === "userMessage") {
      expect(itemsAfterPartial[0].id).toBe("local-user-100");
      expect(itemsAfterPartial[0].text).toBe("Fix the bug");
    }
    expect(itemsAfterPartial[1]?.kind).toBe("commandExecution");
    expect(itemsAfterPartial[2]?.kind).toBe("agentMessage");
    if (itemsAfterPartial[2]?.kind === "agentMessage") {
      expect(itemsAfterPartial[2].text).toBe("Fixed and verified.");
    }

    store.handleStreamEvent({
      event: "turnCompleted",
      threadId: "t-3",
      turn: {
        id: "turn-3",
        rootTurnId: null,
        state: "completed",
        items: [],
        diff: null,
        planSteps: [],
        planExplanation: null,
        errorMessage: null,
        startedAt: 1000,
        completedAt: 1500,
        durationMs: 500,
      },
    });

    const itemsAfterEmpty = store.activeThread.turns[0]?.items ?? [];
    expect(itemsAfterEmpty).toHaveLength(3);
    expect(itemsAfterEmpty[0]?.kind).toBe("userMessage");
  });

  it("replaces local-user-* in-place on itemStarted, itemCompleted, and turnCompleted", () => {
    const store = new CodexAppStore();
    store.activeThread = {
      summary: makeSummary("t-4"),
      turns: [
        {
          id: "turn-4",
          rootTurnId: null,
          state: "running",
          items: [
            {
              kind: "userMessage",
              id: "local-user-1",
              text: "Hello",
              attachments: [],
              startedAtMs: 1000,
            },
            {
              kind: "agentMessage",
              id: "msg-4",
              text: "Hi there",
              phase: null,
              startedAtMs: 1001,
              completedAtMs: null,
            },
          ],
          diff: null,
          planSteps: [],
          planExplanation: null,
          errorMessage: null,
          startedAt: 1000,
          completedAt: null,
          durationMs: null,
        },
      ],
    };

    store.handleStreamEvent({
      event: "itemStarted",
      threadId: "t-4",
      turnId: "turn-4",
      item: {
        kind: "userMessage",
        id: "srv-user-1",
        text: "Hello",
        attachments: [],
        startedAtMs: 1000,
      },
    });

    const afterStart = store.activeThread.turns[0]?.items ?? [];
    expect(afterStart.map((i) => i.id)).toEqual(["srv-user-1", "msg-4"]);

    store.activeThread.turns[0]!.items[0] = {
      kind: "userMessage",
      id: "local-user-2",
      text: "Hello",
      attachments: [],
      startedAtMs: 1000,
    };

    store.handleStreamEvent({
      event: "turnCompleted",
      threadId: "t-4",
      turn: {
        id: "turn-4",
        rootTurnId: null,
        state: "completed",
        items: [
          {
            kind: "userMessage",
            id: "srv-user-2",
            text: "Hello",
            attachments: [],
            startedAtMs: 1000,
          },
          {
            kind: "agentMessage",
            id: "msg-4",
            text: "Done",
            phase: null,
            startedAtMs: 1001,
            completedAtMs: 1200,
          },
        ],
        diff: null,
        planSteps: [],
        planExplanation: null,
        errorMessage: null,
        startedAt: 1000,
        completedAt: 1200,
        durationMs: 200,
      },
    });

    const afterComplete = store.activeThread.turns[0]?.items ?? [];
    expect(afterComplete.map((i) => i.id)).toEqual(["srv-user-2", "msg-4"]);
  });

  it("prepends optimistic userMessage in sendMessage if stream already populated turn items", async () => {
    const store = new CodexAppStore();
    store.activeThread = {
      summary: makeSummary("t-5"),
      turns: [],
    };

    const mockedInvoke = vi.mocked(invoke);
    const createdTurn: TurnRecord = {
      id: "turn-5",
      rootTurnId: null,
      state: "running",
      items: [],
      diff: null,
      planSteps: [],
      planExplanation: null,
      errorMessage: null,
      startedAt: 1000,
      completedAt: null,
      durationMs: null,
    };

    mockedInvoke.mockImplementation(async (cmd) => {
      if (cmd === "start_turn") {
        store.handleStreamEvent({
          event: "turnStarted",
          threadId: "t-5",
          turn: createdTurn,
        });
        store.handleStreamEvent({
          event: "itemStarted",
          threadId: "t-5",
          turnId: "turn-5",
          item: {
            kind: "agentMessage",
            id: "msg-5",
            text: "Early stream",
            phase: null,
            startedAtMs: 1001,
            completedAtMs: null,
          },
        });
        return createdTurn;
      }
      return undefined;
    });

    await store.sendMessage("Prompt text");

    const items = store.activeThread.turns[0]?.items ?? [];
    expect(items).toHaveLength(2);
    expect(items[0]?.kind).toBe("userMessage");
    if (items[0]?.kind === "userMessage") {
      expect(items[0].text).toBe("Prompt text");
    }
    expect(items[1]?.kind).toBe("agentMessage");
  });

  it("restores settings, reopens activeThreadId on bootstrap, and persists preferences", async () => {
    const store = new CodexAppStore();
    const mockedInvoke = vi.mocked(invoke);

    const savedSettings: AppSettings = {
      recentProjects: ["/tmp/project"],
      activeProject: "/tmp/project",
      activeThreadId: "t-saved",
      sidebarOpen: false,
      theme: "dark",
      reducedMotion: true,
      textSize: "large",
      activityVerbosity: "normal",
      experimentalFeatures: false,
      codexBinaryOverride: null,
      defaultModel: "gpt-5.4",
      defaultEffort: "high",
      defaultApprovalPolicy: "never",
      defaultSandboxMode: "read-only",
      windowBounds: { width: 1280, height: 760 },
    };

    const models: ModelOption[] = [
      {
        id: "m-default",
        model: "gpt-5.3",
        displayName: "GPT-5.3",
        description: "",
        isDefault: true,
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [{ effort: "medium", description: "Balanced" }],
        inputModalities: ["text"],
        supportsMultiAgent: false,
      },
      {
        id: "m-54",
        model: "gpt-5.4",
        displayName: "GPT-5.4",
        description: "",
        isDefault: false,
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [
          { effort: "low", description: "Fast" },
          { effort: "medium", description: "Balanced" },
          { effort: "high", description: "Thorough" },
        ],
        inputModalities: ["text"],
        supportsMultiAgent: true,
      },
    ];

    const savedDetail: ThreadDetail = {
      summary: {
        ...makeSummary("t-saved"),
        model: "gpt-5.3",
        reasoningEffort: "low",
      },
      turns: [],
    };

    mockedInvoke.mockImplementation(async (cmd, args) => {
      switch (cmd) {
        case "get_settings":
          return savedSettings;
        case "connect_stream":
          return {
            installed: true,
            binaryPath: "/usr/bin/codex",
            version: "1.0.0",
            appServerAvailable: true,
            processState: "ready",
            codexHome: "/tmp/.codex",
            platformOs: "linux",
            accountSummary: null,
            lastError: null,
            handshakeDurationMs: 10,
          };
        case "list_models":
          return models;
        case "list_threads":
          return { threads: [savedDetail.summary], nextCursor: null };
        case "resume_thread":
          return savedDetail;
        case "update_settings":
          return (args as { settings: AppSettings }).settings;
        default:
          return undefined;
      }
    });

    await store.bootstrap();

    expect(store.sidebarOpen).toBe(false);
    expect(store.selectedModel).toBe("gpt-5.4");
    expect(store.selectedEffort).toBe("high");
    expect(store.selectedApprovalPolicy).toBe("never");
    expect(store.selectedSandboxMode).toBe("read-only");
    expect(store.activeThread?.summary.id).toBe("t-saved");

    await store.toggleSidebar();
    expect(store.sidebarOpen).toBe(true);
    expect(store.settings.sidebarOpen).toBe(true);

    await store.setModelPreference("gpt-5.3", "medium");
    expect(store.settings.defaultModel).toBe("gpt-5.3");
    expect(store.settings.defaultEffort).toBe("medium");

    await store.setApprovalPolicy("on-request");
    expect(store.settings.defaultApprovalPolicy).toBe("on-request");

    await store.setSandboxMode("workspace-write");
    expect(store.settings.defaultSandboxMode).toBe("workspace-write");
  });

  it("clears activeThreadId if reopening saved thread fails on bootstrap", async () => {
    const store = new CodexAppStore();
    const mockedInvoke = vi.mocked(invoke);

    const savedSettings: AppSettings = {
      recentProjects: [],
      activeProject: "/tmp/project",
      activeThreadId: "missing-thread",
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

    mockedInvoke.mockImplementation(async (cmd, args) => {
      switch (cmd) {
        case "get_settings":
          return savedSettings;
        case "connect_stream":
          return {
            installed: true,
            binaryPath: "/usr/bin/codex",
            version: "1.0.0",
            appServerAvailable: true,
            processState: "ready",
            codexHome: "/tmp/.codex",
            platformOs: "linux",
            accountSummary: null,
            lastError: null,
            handshakeDurationMs: 10,
          };
        case "list_models":
          return [];
        case "list_threads":
          return { threads: [], nextCursor: null };
        case "resume_thread":
          throw new Error("Thread not found");
        case "update_settings":
          return (args as { settings: AppSettings }).settings;
        default:
          return undefined;
      }
    });

    await store.bootstrap();

    expect(store.activeThread).toBeNull();
    expect(store.settings.activeThreadId).toBeNull();
  });

  it("ignores stale thread load and thread list responses via sequence counters", async () => {
    const store = new CodexAppStore();
    const mockedInvoke = vi.mocked(invoke);

    let resolveFirstOpen!: (d: ThreadDetail) => void;
    let resolveSecondOpen!: (d: ThreadDetail) => void;
    let resolveFirstList!: (p: { threads: ThreadSummary[]; nextCursor: string | null }) => void;
    let resolveSecondList!: (p: { threads: ThreadSummary[]; nextCursor: string | null }) => void;

    mockedInvoke.mockImplementation((cmd, args) => {
      if (cmd === "resume_thread") {
        const id = (args as { threadId: string }).threadId;
        return new Promise<ThreadDetail>((res) => {
          if (id === "t-slow") resolveFirstOpen = res;
          else resolveSecondOpen = res;
        });
      }
      if (cmd === "list_threads") {
        const q = (args as { searchTerm: string | null }).searchTerm;
        return new Promise((res) => {
          if (q === "old") resolveFirstList = res;
          else resolveSecondList = res;
        });
      }
      if (cmd === "update_settings") {
        return Promise.resolve((args as { settings: AppSettings }).settings);
      }
      return Promise.resolve(undefined);
    });

    const p1 = store.openThread("t-slow");
    const p2 = store.openThread("t-fast");

    resolveSecondOpen({ summary: makeSummary("t-fast"), turns: [] });
    await p2;
    expect(store.activeThread?.summary.id).toBe("t-fast");
    expect(store.threadLoading).toBe(false);

    resolveFirstOpen({ summary: makeSummary("t-slow"), turns: [] });
    await p1;
    expect(store.activeThread?.summary.id).toBe("t-fast");

    store.searchQuery = "old";
    const l1 = store.refreshThreads(true);
    store.searchQuery = "new";
    const l2 = store.refreshThreads(true);

    resolveSecondList({ threads: [makeSummary("t-new")], nextCursor: null });
    await l2;
    expect(store.threads.map((t) => t.id)).toEqual(["t-new"]);

    resolveFirstList({ threads: [makeSummary("t-old")], nextCursor: null });
    await l1;
    expect(store.threads.map((t) => t.id)).toEqual(["t-new"]);
  });

  it("isolates buffered deltas, multi-approvals, threadStarted filtering, and model fallback", async () => {
    const store = new CodexAppStore();
    const mockedInvoke = vi.mocked(invoke);
    store.settings = { ...store.settings, activeProject: "/tmp/project", defaultModel: "missing-model" };

    store.activeThread = {
      summary: makeSummary("t-a"),
      turns: [
        {
          id: "turn-a",
          rootTurnId: null,
          state: "running",
          items: [],
          diff: null,
          planSteps: [],
          planExplanation: null,
          errorMessage: null,
          startedAt: 1000,
          completedAt: null,
          durationMs: null,
        },
      ],
    };

    store.handleStreamEvent({
      event: "agentMessageDelta",
      threadId: "t-a",
      turnId: "turn-a",
      itemId: "item-a",
      delta: "Alpha",
    });
    store.handleStreamEvent({
      event: "agentMessageDelta",
      threadId: "t-b",
      turnId: "turn-b",
      itemId: "item-b",
      delta: "Beta",
    });

    store.flushDeltas();
    expect(store.activeThread.turns[0]?.items[0]?.kind).toBe("agentMessage");

    store.activeThread = {
      summary: makeSummary("t-b"),
      turns: [
        {
          id: "turn-b",
          rootTurnId: null,
          state: "running",
          items: [],
          diff: null,
          planSteps: [],
          planExplanation: null,
          errorMessage: null,
          startedAt: 1000,
          completedAt: null,
          durationMs: null,
        },
      ],
    };
    store.flushDeltas();
    const itemB = store.activeThread.turns[0]?.items[0];
    expect(itemB?.kind).toBe("agentMessage");
    if (itemB?.kind === "agentMessage") {
      expect(itemB.text).toBe("Beta");
    }

    store.handleStreamEvent({
      event: "approvalRequested",
      approval: {
        requestId: "r1",
        threadId: "t-b",
        turnId: "turn-b",
        itemId: "c1",
        status: "pending",
        startedAtMs: 1000,
        payload: {
          kind: "commandExecution",
          command: "ls",
          cwd: "/tmp/project",
          reason: null,
          approvalKind: "command",
          hasExecpolicyAmendment: false,
          networkHost: null,
        },
      },
    });
    store.handleStreamEvent({
      event: "approvalRequested",
      approval: {
        requestId: "r2",
        threadId: "t-b",
        turnId: "turn-b",
        itemId: "c2",
        status: "pending",
        startedAtMs: 1001,
        payload: {
          kind: "fileChange",
          reason: null,
          grantRoot: null,
        },
      },
    });

    store.handleStreamEvent({
      event: "approvalResolved",
      requestId: "r1",
      threadId: "t-b",
      status: "approved",
    });
    expect(store.activeThread.turns[0]?.state).toBe("waitingApproval");

    store.handleStreamEvent({
      event: "approvalResolved",
      requestId: "r2",
      threadId: "t-b",
      status: "approved",
    });
    expect(store.activeThread.turns[0]?.state).toBe("running");

    store.handleStreamEvent({
      event: "threadStarted",
      thread: { ...makeSummary("other-proj"), cwd: "/other/path" },
    });
    expect(store.threads.some((t) => t.id === "other-proj")).toBe(false);

    mockedInvoke.mockResolvedValueOnce([
      {
        id: "m-1",
        model: "gpt-5.4",
        displayName: "GPT-5.4",
        description: "",
        isDefault: true,
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [],
        inputModalities: ["text"],
        supportsMultiAgent: false,
      },
    ]);
    await store.refreshModels();
    expect(store.selectedModel).toBe("gpt-5.4");
  });
});

describe("CodexAppStore extended protocol & steering", () => {
  it("invokes steer_turn while a turn is running and start_turn with options when idle", async () => {
    const mockedInvoke = vi.mocked(invoke);
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue({
      id: "turn-2",
      rootTurnId: null,
      state: "running",
      items: [],
      diff: null,
      planSteps: [],
      planExplanation: null,
      errorMessage: null,
      startedAt: 2000,
      completedAt: null,
      durationMs: null,
    });

    const store = new CodexAppStore();
    store.activeThread = {
      summary: makeSummary("t-steer"),
      turns: [
        {
          id: "turn-active",
          rootTurnId: null,
          state: "running",
          items: [],
          diff: null,
          planSteps: [],
          planExplanation: null,
          errorMessage: null,
          startedAt: 1000,
          completedAt: null,
          durationMs: null,
        },
      ],
    };

    await store.sendMessage("Redirect focus to unit tests", []);
    expect(mockedInvoke).toHaveBeenCalledWith(
      "steer_turn",
      expect.objectContaining({
        threadId: "t-steer",
        expectedTurnId: "turn-active",
      }),
    );

    mockedInvoke.mockClear();
    store.activeThread.turns[0]!.state = "completed";
    store.selectedServiceTier = "fast";
    store.outputSchemaText = '{"type":"object"}';

    await store.sendMessage("Summarize results", []);
    expect(mockedInvoke).toHaveBeenCalledWith(
      "start_turn",
      expect.objectContaining({
        threadId: "t-steer",
        serviceTier: "fast",
        outputSchema: { type: "object" },
      }),
    );
  });

  it("handles mcpElicitation & dynamicToolCall approvals and extended stream events", async () => {
    const mockedInvoke = vi.mocked(invoke);
    mockedInvoke.mockReset();
    mockedInvoke.mockResolvedValue(undefined);

    const store = new CodexAppStore();
    store.activeThread = {
      summary: makeSummary("t-ext"),
      turns: [
        {
          id: "turn-ext-1",
          rootTurnId: null,
          state: "running",
          items: [],
          diff: null,
          planSteps: [],
          planExplanation: null,
          errorMessage: null,
          startedAt: 1000,
          completedAt: null,
          durationMs: null,
        },
        {
          id: "turn-ext-2",
          rootTurnId: null,
          state: "completed",
          items: [],
          diff: null,
          planSteps: [],
          planExplanation: null,
          errorMessage: null,
          startedAt: 2000,
          completedAt: 2500,
          durationMs: 500,
        },
      ],
    };

    store.handleStreamEvent({
      event: "approvalRequested",
      approval: {
        requestId: "req-mcp",
        threadId: "t-ext",
        turnId: "turn-ext-1",
        itemId: "i-mcp",
        status: "pending",
        startedAtMs: 1100,
        payload: {
          kind: "mcpElicitation",
          serverName: "github",
          message: "Confirm action",
          mode: "form",
          url: null,
          elicitationId: null,
          requestedSchema: null,
        },
      },
    });
    store.handleStreamEvent({
      event: "approvalRequested",
      approval: {
        requestId: "req-dyn",
        threadId: "t-ext",
        turnId: "turn-ext-1",
        itemId: "i-dyn",
        status: "pending",
        startedAtMs: 1105,
        payload: {
          kind: "dynamicToolCall",
          callId: "call-1",
          namespace: null,
          tool: "lookup_ticket",
          arguments: { id: "42" },
        },
      },
    });
    expect(store.pendingApprovals).toHaveLength(2);

    await store.respondApproval("req-mcp", {
      kind: "mcpElicitation",
      action: "accept",
      content: { ok: true },
    });
    await store.respondApproval("req-dyn", {
      kind: "dynamicToolCall",
      success: true,
      outputText: "resolved",
    });
    expect(mockedInvoke).toHaveBeenCalledWith("respond_approval", expect.objectContaining({ requestId: "req-mcp" }));
    expect(mockedInvoke).toHaveBeenCalledWith("respond_approval", expect.objectContaining({ requestId: "req-dyn" }));

    store.handleStreamEvent({
      event: "commandExecOutputDelta",
      processId: "proc-9",
      stream: "stdout",
      delta: btoa("build ok\n"),
    });
    store.handleStreamEvent({
      event: "commandExecExited",
      processId: "proc-9",
      exitCode: 0,
    });
    expect(store.execOutputs["proc-9"]).toEqual({
      output: "build ok\n",
      exited: true,
      exitCode: 0,
    });

    store.handleStreamEvent({
      event: "rateLimitsUpdated",
      payload: { primary: { remaining: 99 } },
    });
    expect(store.rateLimits).toEqual({ primary: { remaining: 99 } });

    store.handleStreamEvent({
      event: "threadReverted",
      threadId: "t-ext",
      beforeTurnId: "turn-ext-2",
    });
    expect(store.activeThread.turns.map((t) => t.id)).toEqual(["turn-ext-1"]);
  });

  it("reconciles local-steer-* placeholder in-place without duplicating steered user messages", async () => {
    const mockedInvoke = vi.mocked(invoke);
    mockedInvoke.mockReset();

    const store = new CodexAppStore();
    store.activeThread = {
      summary: makeSummary("t-steer-dup"),
      turns: [
        {
          id: "turn-s1",
          rootTurnId: null,
          state: "running",
          items: [
            {
              kind: "userMessage",
              id: "srv-user-1",
              text: "first prompt",
              attachments: [],
              startedAtMs: 1000,
            },
            {
              kind: "reasoning",
              id: "rs-1",
              summary: ["Checking layout"],
              content: [],
              startedAtMs: 1001,
              completedAtMs: 1050,
            },
          ],
          diff: null,
          planSteps: [],
          planExplanation: null,
          errorMessage: null,
          startedAt: 1000,
          completedAt: null,
          durationMs: null,
        },
      ],
    };

    mockedInvoke.mockImplementationOnce(async () => {
      store.handleStreamEvent({
        event: "itemStarted",
        threadId: "t-steer-dup",
        turnId: "turn-s1",
        item: {
          kind: "userMessage",
          id: "srv-user-2",
          text: "pero el estilo esta bien",
          attachments: [],
          startedAtMs: 1100,
        },
      });
      return undefined;
    });

    const ok = await store.sendMessage("pero el estilo esta bien", []);
    expect(ok).toBe(true);

    store.handleStreamEvent({
      event: "itemCompleted",
      threadId: "t-steer-dup",
      turnId: "turn-s1",
      item: {
        kind: "userMessage",
        id: "srv-user-2",
        text: "pero el estilo esta bien",
        attachments: [],
        startedAtMs: 1100,
      },
    });

    const items = store.activeThread.turns[0]?.items ?? [];
    expect(items.map((i) => ({ id: i.id, kind: i.kind }))).toEqual([
      { id: "srv-user-1", kind: "userMessage" },
      { id: "rs-1", kind: "reasoning" },
      { id: "srv-user-2", kind: "userMessage" },
    ]);
  });
});

describe("CodexAppStore parallel bootstrap & cold-start guarantees", () => {
  it("opens activeThreadId without waiting for slow skills/sections and skips redundant settings save", async () => {
    const store = new CodexAppStore();
    const mockedInvoke = vi.mocked(invoke);

    let resolveSkills!: (v: unknown) => void;
    let resolveSections!: (v: unknown) => void;
    const skillsPending = new Promise((r) => {
      resolveSkills = r;
    });
    const sectionsPending = new Promise((r) => {
      resolveSections = r;
    });

    const callOrder: string[] = [];
    let updateSettingsCalls = 0;

    const savedSettings: AppSettings = {
      recentProjects: ["/tmp/project"],
      activeProject: "/tmp/project",
      activeThreadId: "t-fast",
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

    const savedDetail: ThreadDetail = {
      summary: {
        ...makeSummary("t-fast"),
        model: "gpt-5.3",
        reasoningEffort: "low",
      },
      turns: [],
    };

    mockedInvoke.mockImplementation(async (cmd, args) => {
      callOrder.push(cmd);
      switch (cmd) {
        case "get_settings":
          return savedSettings;
        case "connect_stream":
          return {
            installed: true,
            binaryPath: "/usr/bin/codex",
            version: "0.167.0",
            appServerAvailable: true,
            processState: "ready",
            codexHome: "/tmp/.codex",
            platformOs: "linux",
            accountSummary: null,
            lastError: null,
            handshakeDurationMs: 8,
          };
        case "list_models":
          return [];
        case "list_threads":
          return { threads: [savedDetail.summary], nextCursor: null };
        case "resume_thread":
          return savedDetail;
        case "update_settings":
          updateSettingsCalls++;
          return (args as { settings: AppSettings }).settings;
        case "codex_rpc": {
          const method = (args as { method?: string })?.method;
          if (method === "skills/list") return skillsPending;
          if (method === "threadSection/list") return sectionsPending;
          return undefined;
        }
        default:
          return undefined;
      }
    });

    await store.bootstrap();

    expect(store.activeThread?.summary.id).toBe("t-fast");
    expect(callOrder).toContain("resume_thread");
    expect(updateSettingsCalls).toBe(0);

    resolveSkills({ data: [] });
    resolveSections({ sections: [] });
  });

  it("preserves activeThread model and effort when resume_thread resolves before list_models", async () => {
    const store = new CodexAppStore();
    const mockedInvoke = vi.mocked(invoke);

    let resolveModels!: (v: ModelOption[]) => void;
    const modelsPromise = new Promise<ModelOption[]>((r) => {
      resolveModels = r;
    });

    const savedSettings: AppSettings = {
      recentProjects: ["/tmp/project"],
      activeProject: "/tmp/project",
      activeThreadId: "t-race",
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

    const models: ModelOption[] = [
      {
        id: "m-default",
        model: "gpt-5.4",
        displayName: "GPT-5.4",
        description: "",
        isDefault: true,
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [{ effort: "medium", description: "Balanced" }],
        inputModalities: ["text"],
        supportsMultiAgent: false,
      },
      {
        id: "m-thread",
        model: "gpt-5.3",
        displayName: "GPT-5.3",
        description: "",
        isDefault: false,
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [
          { effort: "low", description: "Fast" },
          { effort: "medium", description: "Balanced" },
        ],
        inputModalities: ["text"],
        supportsMultiAgent: false,
      },
    ];

    const savedDetail: ThreadDetail = {
      summary: {
        ...makeSummary("t-race"),
        model: "gpt-5.3",
        reasoningEffort: "low",
      },
      turns: [],
    };

    mockedInvoke.mockImplementation(async (cmd) => {
      switch (cmd) {
        case "get_settings":
          return savedSettings;
        case "connect_stream":
          return {
            installed: true,
            binaryPath: "/usr/bin/codex",
            version: "0.167.0",
            appServerAvailable: true,
            processState: "ready",
            codexHome: "/tmp/.codex",
            platformOs: "linux",
            accountSummary: null,
            lastError: null,
            handshakeDurationMs: 5,
          };
        case "list_models":
          return modelsPromise;
        case "list_threads":
          return { threads: [savedDetail.summary], nextCursor: null };
        case "resume_thread":
          return savedDetail;
        default:
          return undefined;
      }
    });

    const bootPromise = store.bootstrap();
    await new Promise((r) => setTimeout(r, 10));
    expect(store.activeThread?.summary.id).toBe("t-race");
    expect(store.selectedModel).toBe("gpt-5.3");
    expect(store.selectedEffort).toBe("low");

    resolveModels(models);
    await bootPromise;

    expect(store.selectedModel).toBe("gpt-5.3");
    expect(store.selectedEffort).toBe("low");
  });

  it("isolates non-critical skills and sections failures during bootstrap", async () => {
    const store = new CodexAppStore();
    const mockedInvoke = vi.mocked(invoke);

    const savedSettings: AppSettings = {
      recentProjects: ["/tmp/project"],
      activeProject: "/tmp/project",
      activeThreadId: "t-ok",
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

    mockedInvoke.mockImplementation(async (cmd) => {
      switch (cmd) {
        case "get_settings":
          return savedSettings;
        case "connect_stream":
          return {
            installed: true,
            binaryPath: "/usr/bin/codex",
            version: "0.167.0",
            appServerAvailable: true,
            processState: "ready",
            codexHome: "/tmp/.codex",
            platformOs: "linux",
            accountSummary: null,
            lastError: null,
            handshakeDurationMs: 5,
          };
        case "list_models":
          return [];
        case "list_threads":
          return { threads: [makeSummary("t-ok")], nextCursor: null };
        case "resume_thread":
          return { summary: makeSummary("t-ok"), turns: [] };
        case "codex_rpc":
          throw new Error("RPC unavailable");
        default:
          return undefined;
      }
    });

    await store.bootstrap();

    expect(store.activeThread?.summary.id).toBe("t-ok");
    expect(store.uiError).toBeNull();
  });
});

describe("CodexAppStore memoized diffs & inspector state persistence", () => {
  it("memoizes parsedLatestDiff and parsedRemoteDiff and preserves inspector state across drawer toggles", () => {
    const store = new CodexAppStore();
    const sampleDiff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1 +1 @@",
      "-const a = 1;",
      "+const a = 2;",
    ].join("\n");

    store.activeThread = {
      summary: makeSummary("t-diff"),
      turns: [
        {
          id: "turn-d1",
          rootTurnId: null,
          state: "completed",
          items: [],
          diff: sampleDiff,
          planExplanation: null,
          planSteps: [],
          errorMessage: null,
          startedAt: 1,
          completedAt: 2,
          durationMs: 1,
        },
      ],
    };
    store.remoteDiffText = sampleDiff;

    const firstLatest = store.parsedLatestDiff;
    const secondLatest = store.parsedLatestDiff;
    expect(firstLatest).toBe(secondLatest);
    expect(store.diffFileCount).toBe(1);
    expect(store.parsedRemoteDiff.length).toBe(1);

    store.activityOpen = true;
    store.inspectorFsPath = "/tmp/project/src";
    store.inspectorWatchId = "watch-123";
    store.inspectorDiffScope = "remote";
    store.inspectorExecId = "exec-456";

    store.activityOpen = false;
    store.activityOpen = true;

    expect(store.inspectorFsPath).toBe("/tmp/project/src");
    expect(store.inspectorWatchId).toBe("watch-123");
    expect(store.inspectorDiffScope).toBe("remote");
    expect(store.inspectorExecId).toBe("exec-456");
  });

  it("tracks loadingThreadId and threadLoadKind accurately across concurrent openThread calls", async () => {
    const store = new CodexAppStore();
    let resolveFirst!: (val: unknown) => void;
    let resolveSecond!: (val: unknown) => void;
    const firstPromise = new Promise((r) => {
      resolveFirst = r;
    });
    const secondPromise = new Promise((r) => {
      resolveSecond = r;
    });

    vi.mocked(invoke).mockImplementation((cmd: string, rawArgs?: unknown) => {
      const args = rawArgs as Record<string, unknown> | undefined;
      if (cmd === "resume_thread" && args?.threadId === "t-1") return firstPromise;
      if (cmd === "resume_thread" && args?.threadId === "t-2") return secondPromise;
      if (cmd === "save_settings") return Promise.resolve(args?.settings);
      return Promise.resolve(null);
    });

    const p1 = store.openThread("t-1");
    expect(store.threadLoading).toBe(true);
    expect(store.loadingThreadId).toBe("t-1");
    expect(store.threadLoadKind).toBe("open");

    const p2 = store.openThread("t-2");
    expect(store.threadLoading).toBe(true);
    expect(store.loadingThreadId).toBe("t-2");
    expect(store.threadLoadKind).toBe("open");

    resolveFirst({
      summary: {
        id: "t-1",
        name: "First",
        preview: "",
        cwd: "/repo",
        createdAt: 1,
        updatedAt: 1,
        archived: false,
        state: "idle",
        model: null,
        reasoningEffort: null,
        sectionId: null,
        sectionName: null,
      },
      turns: [],
      latestDiff: null,
    });
    await p1;

    expect(store.threadLoading).toBe(true);
    expect(store.loadingThreadId).toBe("t-2");
    expect(store.threadLoadKind).toBe("open");

    resolveSecond({
      summary: {
        id: "t-2",
        name: "Second",
        preview: "",
        cwd: "/repo",
        createdAt: 2,
        updatedAt: 2,
        archived: false,
        state: "idle",
        model: null,
        reasoningEffort: null,
        sectionId: null,
        sectionName: null,
      },
      turns: [],
      latestDiff: null,
    });
    await p2;

    expect(store.threadLoading).toBe(false);
    expect(store.loadingThreadId).toBeNull();
    expect(store.threadLoadKind).toBeNull();
    expect(store.activeThread?.summary.id).toBe("t-2");
  });

  it("loads older turns via list_thread_turns, deduplicates by id, and updates turnsCursor", async () => {
    const store = new CodexAppStore();
    const existingTurn: TurnRecord = {
      id: "turn-2",
      rootTurnId: null,
      state: "completed",
      items: [],
      diff: null,
      planExplanation: null,
      planSteps: [],
      errorMessage: null,
      startedAt: 2,
      completedAt: 3,
      durationMs: 1,
    };
    const olderTurn: TurnRecord = {
      ...existingTurn,
      id: "turn-1",
      startedAt: 1,
      completedAt: 2,
    };
    store.activeThread = {
      summary: makeSummary("t-page"),
      turns: [existingTurn],
    };
    store.turnsHasMore = true;

    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "list_thread_turns") {
        return Promise.resolve([[olderTurn, existingTurn], "cursor-2"]);
      }
      return Promise.resolve(null);
    });

    await store.loadOlderTurns(20);
    expect(store.activeThread?.turns.map((t) => t.id)).toEqual(["turn-1", "turn-2"]);
    expect(store.turnsCursor).toBe("cursor-2");
    expect(store.turnsHasMore).toBe(true);
    expect(store.turnsLoadingOlder).toBe(false);
  });

  it("auto-paginates when filtering by section until a matching thread is loaded", async () => {
    const store = new CodexAppStore();
    store.threads = [{ ...makeSummary("t-a"), sectionId: "sec-1", sectionName: "One" }];
    store.threadsCursor = "cursor-1";

    vi.mocked(invoke).mockImplementation((cmd: string, rawArgs?: unknown) => {
      const args = rawArgs as Record<string, unknown> | undefined;
      if (cmd === "list_threads" && args?.cursor === "cursor-1") {
        return Promise.resolve({
          threads: [{ ...makeSummary("t-b"), sectionId: "sec-1", sectionName: "One" }],
          nextCursor: "cursor-2",
        });
      }
      if (cmd === "list_threads" && args?.cursor === "cursor-2") {
        return Promise.resolve({
          threads: [{ ...makeSummary("t-c"), sectionId: "sec-2", sectionName: "Two" }],
          nextCursor: null,
        });
      }
      return Promise.resolve(null);
    });

    await store.setSectionFilter("sec-2");
    expect(store.activeSectionFilter).toBe("sec-2");
    expect(store.threads.some((t) => t.id === "t-c" && t.sectionId === "sec-2")).toBe(true);
    expect(store.threadsCursor).toBeNull();
  });
});
