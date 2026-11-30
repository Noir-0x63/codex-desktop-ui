export type ProcessState =
  | "stopped"
  | "starting"
  | "initializing"
  | "ready"
  | "degraded"
  | "restarting"
  | "failed";

export type ThreadState =
  | "unloaded"
  | "idle"
  | "active"
  | "archived"
  | "error";

export type TurnState =
  | "pending"
  | "running"
  | "waitingApproval"
  | "completed"
  | "interrupted"
  | "failed";

export type ApprovalStatus =
  | "pending"
  | "approved"
  | "declined"
  | "expired"
  | "cancelled";

export type ActivityVerbosity = "summary" | "normal" | "detailed" | "debug";

export type ThemeMode = "dark" | "light" | "system";

export type TextSize = "small" | "default" | "large";

export interface WindowBounds {
  width: number;
  height: number;
}

export interface AppSettings {
  recentProjects: string[];
  activeProject: string | null;
  activeThreadId: string | null;
  sidebarOpen: boolean;
  theme: ThemeMode;
  reducedMotion: boolean;
  textSize: TextSize;
  activityVerbosity: ActivityVerbosity;
  experimentalFeatures: boolean;
  codexBinaryOverride: string | null;
  defaultModel: string | null;
  defaultEffort: string | null;
  defaultApprovalPolicy: string;
  defaultSandboxMode: string;
  windowBounds: WindowBounds;
}

export interface AccountSummary {
  authMode: string | null;
  email: string | null;
  planType: string | null;
  requiresOpenaiAuth: boolean;
}

export interface CodexStatus {
  installed: boolean;
  binaryPath: string | null;
  version: string | null;
  appServerAvailable: boolean;
  processState: ProcessState;
  codexHome: string | null;
  platformOs: string | null;
  accountSummary: AccountSummary | null;
  lastError: string | null;
  handshakeDurationMs: number | null;
}

export interface ReasoningEffortOption {
  effort: string;
  description: string;
}

export interface ModelOption {
  id: string;
  model: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  defaultReasoningEffort: string;
  supportedReasoningEfforts: ReasoningEffortOption[];
  inputModalities: string[];
  supportsMultiAgent: boolean;
  defaultServiceTier?: string | null;
  serviceTiers?: string[];
}

export interface ThreadSummary {
  id: string;
  name: string | null;
  preview: string;
  cwd: string;
  model: string | null;
  modelProvider: string;
  reasoningEffort: string | null;
  createdAt: number;
  updatedAt: number;
  state: ThreadState;
  parentThreadId: string | null;
  forkedFromId: string | null;
  agentNickname: string | null;
  agentRole: string | null;
  sourceKind: string;
  sectionId?: string | null;
  sectionName?: string | null;
}

export interface ThreadPage {
  threads: ThreadSummary[];
  nextCursor: string | null;
}

export interface FileChangeEntry {
  path: string;
  kind: string;
  diff: string;
}

export interface PlanStepEntry {
  step: string;
  status: string;
}

export interface QuestionOptionEntry {
  label: string;
  description: string;
}

export interface UserInputQuestionEntry {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: QuestionOptionEntry[];
}

export type TurnItem =
  | {
      kind: "userMessage";
      id: string;
      text: string;
      attachments: string[];
      startedAtMs: number | null;
    }
  | {
      kind: "agentMessage";
      id: string;
      text: string;
      phase: string | null;
      startedAtMs: number | null;
      completedAtMs: number | null;
    }
  | {
      kind: "hookPrompt";
      id: string;
      fragments: string[];
    }
  | {
      kind: "reasoning";
      id: string;
      summary: string[];
      content: string[];
      startedAtMs: number | null;
      completedAtMs: number | null;
    }
  | {
      kind: "plan";
      id: string;
      text: string;
      startedAtMs: number | null;
      completedAtMs: number | null;
    }
  | {
      kind: "commandExecution";
      id: string;
      command: string;
      cwd: string;
      processId: string | null;
      status: string;
      output: string;
      exitCode: number | null;
      durationMs: number | null;
      startedAtMs: number | null;
      completedAtMs: number | null;
    }
  | {
      kind: "fileChange";
      id: string;
      status: string;
      changes: FileChangeEntry[];
      startedAtMs: number | null;
      completedAtMs: number | null;
    }
  | {
      kind: "mcpToolCall";
      id: string;
      server: string;
      tool: string;
      status: string;
      arguments: unknown;
      result: unknown;
      error: string | null;
      durationMs: number | null;
    }
  | {
      kind: "dynamicToolCall";
      id: string;
      namespace: string | null;
      tool: string;
      status: string;
      arguments: unknown;
      success: boolean | null;
      output: string | null;
      durationMs: number | null;
    }
  | {
      kind: "functionCallOutput";
      id: string;
      name: string;
      namespace: string | null;
      output: string;
    }
  | {
      kind: "collabAgentCall";
      id: string;
      tool: string;
      status: string;
      senderThreadId: string;
      receiverThreadIds: string[];
      prompt: string | null;
      model: string | null;
    }
  | {
      kind: "subAgentActivity";
      id: string;
      kindLabel?: string;
      agentThreadId: string;
      agentPath: string;
      model: string | null;
      reasoningEffort: string | null;
    }
  | {
      kind: "webSearch";
      id: string;
      query: string;
      action?: unknown;
      results?: unknown[] | null;
    }
  | {
      kind: "imageView";
      id: string;
      path: string;
    }
  | {
      kind: "imageGeneration";
      id: string;
      status: string;
      revisedPrompt: string | null;
      result: string | null;
      savedPath?: string | null;
    }
  | {
      kind: "sleep";
      id: string;
      durationMs: number | null;
      status: string | null;
    }
  | {
      kind: "reviewMode";
      id: string;
      entered: boolean;
      review: string;
    }
  | {
      kind: "contextCompaction";
      id: string;
    }
  | {
      kind: "unknownItem";
      id: string;
      rawType: string;
      payload: unknown;
    };

export interface TurnRecord {
  id: string;
  rootTurnId: string | null;
  state: TurnState;
  items: TurnItem[];
  diff: string | null;
  planSteps: PlanStepEntry[];
  planExplanation: string | null;
  errorMessage: string | null;
  startedAt: number | null;
  completedAt: number | null;
  durationMs: number | null;
}

export interface ThreadDetail {
  summary: ThreadSummary;
  turns: TurnRecord[];
}

export type ApprovalPayload =
  | {
      kind: "commandExecution";
      command: string;
      cwd: string;
      reason: string | null;
      approvalKind: string;
      hasExecpolicyAmendment: boolean;
      networkHost: string | null;
    }
  | {
      kind: "fileChange";
      reason: string | null;
      grantRoot: string | null;
    }
  | {
      kind: "permissions";
      reason: string | null;
      permissions: unknown;
    }
  | {
      kind: "userInput";
      questions: UserInputQuestionEntry[];
    }
  | {
      kind: "mcpElicitation";
      serverName: string;
      mode: string;
      message: string;
      url: string | null;
      elicitationId: string | null;
      requestedSchema: unknown;
    }
  | {
      kind: "dynamicToolCall";
      callId: string;
      namespace: string | null;
      tool: string;
      arguments: unknown;
    };

export interface ApprovalRequest {
  requestId: string;
  threadId: string;
  turnId: string;
  itemId: string;
  status: ApprovalStatus;
  startedAtMs: number;
  payload: ApprovalPayload;
}

export type ApprovalDecisionInput =
  | { kind: "command"; decision: string }
  | { kind: "fileChange"; decision: string }
  | { kind: "permissions"; permissions: unknown; scope: string }
  | { kind: "userInput"; answers: Record<string, { answers: string[] }> }
  | { kind: "mcpElicitation"; action: string; content: unknown }
  | { kind: "dynamicToolCall"; success: boolean; outputText: string };

export interface ActivityEntry {
  id: string;
  threadId: string;
  turnId: string | null;
  itemId: string | null;
  timestampMs: number;
  category: string;
  level: ActivityVerbosity;
  title: string;
  detail: string | null;
  status: string;
  experimental: boolean;
  rawPayload: unknown;
}

export interface UserInputAttachment {
  kind: "localImage" | "image" | "localAudio" | "audio" | "skill" | "mention";
  path: string;
  name: string | null;
}

export interface TokenUsageSummary {
  threadId: string;
  turnId: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  totalTokens: number;
  modelContextWindow?: number | null;
}

export type StreamEvent =
  | { event: "processStateChanged"; state: ProcessState; reason: string | null }
  | { event: "threadStarted"; thread: ThreadSummary }
  | { event: "threadStatusChanged"; threadId: string; state: ThreadState }
  | { event: "threadNameUpdated"; threadId: string; name: string | null }
  | { event: "threadArchived"; threadId: string; archived: boolean }
  | { event: "threadDeleted"; threadId: string }
  | { event: "threadReverted"; threadId: string; beforeTurnId: string | null }
  | { event: "threadCompacted"; threadId: string; turnId: string }
  | { event: "threadQueueChanged"; threadId: string; queue: unknown }
  | { event: "threadGoalUpdated"; threadId: string; goal: unknown }
  | { event: "threadSectionChanged"; threadId: string; section: unknown }
  | { event: "turnStarted"; threadId: string; turn: TurnRecord }
  | { event: "turnCompleted"; threadId: string; turn: TurnRecord }
  | { event: "turnDiffUpdated"; threadId: string; turnId: string; diff: string }
  | {
      event: "turnPlanUpdated";
      threadId: string;
      turnId: string;
      explanation: string | null;
      plan: PlanStepEntry[];
    }
  | { event: "itemStarted"; threadId: string; turnId: string; item: TurnItem }
  | { event: "itemCompleted"; threadId: string; turnId: string; item: TurnItem }
  | {
      event: "agentMessageDelta";
      threadId: string;
      turnId: string;
      itemId: string;
      delta: string;
    }
  | {
      event: "planDelta";
      threadId: string;
      turnId: string;
      itemId: string;
      delta: string;
    }
  | {
      event: "reasoningDelta";
      threadId: string;
      turnId: string;
      itemId: string;
      delta: string;
      isSummary: boolean;
    }
  | {
      event: "commandOutputDelta";
      threadId: string;
      turnId: string;
      itemId: string;
      delta: string;
    }
  | {
      event: "commandExecOutputDelta";
      processId: string;
      stream: string;
      delta: string;
    }
  | {
      event: "commandExecExited";
      processId: string;
      exitCode: number | null;
    }
  | {
      event: "fuzzySearchUpdated";
      sessionId: string;
      files: unknown;
      completed: boolean;
    }
  | {
      event: "fsChanged";
      path: string;
      kind: string;
    }
  | { event: "accountUpdated"; payload: unknown }
  | { event: "rateLimitsUpdated"; payload: unknown }
  | { event: "skillsChanged" }
  | { event: "approvalRequested"; approval: ApprovalRequest }
  | {
      event: "approvalResolved";
      requestId: string;
      threadId: string;
      status: ApprovalStatus;
    }
  | { event: "tokenUsageUpdated"; usage: TokenUsageSummary }
  | { event: "activityLogged"; entry: ActivityEntry }
  | { event: "warning"; title: string; message: string }
  | {
      event: "error";
      threadId: string | null;
      turnId: string | null;
      message: string;
      willRetry: boolean;
    }
  | { event: "unknownProtocolEvent"; method: string; payload: unknown };

export interface DiagnosticBundle {
  generatedAt: string;
  appVersion: string;
  os: string;
  arch: string;
  codexVersion: string | null;
  processState: ProcessState;
  activeProject: string | null;
  recentLogs: string[];
  settingsSummary: Record<string, unknown>;
}

export interface UiErrorPayload {
  code: string;
  message: string;
  recoveryHint: string;
  recoverable: boolean;
}

export interface ThreadSectionEntry {
  id: string;
  name: string;
}

export interface ThreadGoalEntry {
  objective?: string | null;
  status?: string | null;
  tokenBudget?: number | null;
}

export interface FuzzyFileResult {
  root: string;
  path: string;
  matchType: string;
  score: number;
}

export interface FsDirEntry {
  fileName: string;
  isDirectory: boolean;
  isFile: boolean;
}

export interface SkillMetadata {
  name: string;
  description: string;
  shortDescription?: string | null;
  path: string;
  enabled: boolean;
  scope: string;
}

export interface McpServerStatusEntry {
  name: string;
  authStatus: string;
  tools: Record<string, unknown>;
  resources: unknown[];
  resourceTemplates: unknown[];
}

export interface ExperimentalFeatureEntry {
  name: string;
  stage: string;
  enabled: boolean;
  defaultEnabled: boolean;
  displayName?: string | null;
  description?: string | null;
}

export interface MediaPreviewTarget {
  kind: "image" | "audio" | "video" | "pdf";
  src: string;
  title: string;
  subtitle?: string | null;
}
