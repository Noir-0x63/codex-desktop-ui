use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProcessState {
    Stopped,
    Starting,
    Initializing,
    Ready,
    Degraded,
    Restarting,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ThreadState {
    Unloaded,
    Idle,
    Active,
    Archived,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TurnState {
    Pending,
    Running,
    WaitingApproval,
    Completed,
    Interrupted,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ApprovalStatus {
    Pending,
    Approved,
    Declined,
    Expired,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ActivityVerbosity {
    Summary,
    Normal,
    Detailed,
    Debug,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ThemeMode {
    Dark,
    Light,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TextSize {
    Small,
    Default,
    Large,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WindowBounds {
    pub width: u32,
    pub height: u32,
}

impl Default for WindowBounds {
    fn default() -> Self {
        Self {
            width: 1280,
            height: 760,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub recent_projects: Vec<String>,
    pub active_project: Option<String>,
    pub active_thread_id: Option<String>,
    pub sidebar_open: bool,
    pub theme: ThemeMode,
    pub reduced_motion: bool,
    pub text_size: TextSize,
    pub activity_verbosity: ActivityVerbosity,
    pub experimental_features: bool,
    pub codex_binary_override: Option<String>,
    pub default_model: Option<String>,
    pub default_effort: Option<String>,
    pub default_approval_policy: String,
    pub default_sandbox_mode: String,
    pub window_bounds: WindowBounds,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            recent_projects: Vec::new(),
            active_project: None,
            active_thread_id: None,
            sidebar_open: true,
            theme: ThemeMode::Dark,
            reduced_motion: false,
            text_size: TextSize::Default,
            activity_verbosity: ActivityVerbosity::Normal,
            experimental_features: false,
            codex_binary_override: None,
            default_model: None,
            default_effort: None,
            default_approval_policy: "on-request".to_string(),
            default_sandbox_mode: "workspace-write".to_string(),
            window_bounds: WindowBounds::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexStatus {
    pub installed: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub app_server_available: bool,
    pub process_state: ProcessState,
    pub codex_home: Option<String>,
    pub platform_os: Option<String>,
    pub account_summary: Option<AccountSummary>,
    pub last_error: Option<String>,
    pub handshake_duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSummary {
    pub auth_mode: Option<String>,
    pub email: Option<String>,
    pub plan_type: Option<String>,
    pub requires_openai_auth: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReasoningEffortOption {
    pub effort: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelOption {
    pub id: String,
    pub model: String,
    pub display_name: String,
    pub description: String,
    pub is_default: bool,
    pub default_reasoning_effort: String,
    pub supported_reasoning_efforts: Vec<ReasoningEffortOption>,
    pub input_modalities: Vec<String>,
    pub supports_multi_agent: bool,
    pub default_service_tier: Option<String>,
    pub service_tiers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadSummary {
    pub id: String,
    pub name: Option<String>,
    pub preview: String,
    pub cwd: String,
    pub model: Option<String>,
    pub model_provider: String,
    pub reasoning_effort: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub state: ThreadState,
    pub parent_thread_id: Option<String>,
    pub forked_from_id: Option<String>,
    pub agent_nickname: Option<String>,
    pub agent_role: Option<String>,
    pub source_kind: String,
    pub section_id: Option<String>,
    pub section_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadPage {
    pub threads: Vec<ThreadSummary>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChangeEntry {
    pub path: String,
    pub kind: String,
    pub diff: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanStepEntry {
    pub step: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuestionOptionEntry {
    pub label: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserInputQuestionEntry {
    pub id: String,
    pub header: String,
    pub question: String,
    pub is_other: bool,
    pub is_secret: bool,
    pub options: Vec<QuestionOptionEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(tag = "kind")]
pub enum TurnItem {
    #[serde(rename_all = "camelCase")]
    UserMessage {
        id: String,
        text: String,
        attachments: Vec<String>,
        started_at_ms: Option<i64>,
    },
    #[serde(rename_all = "camelCase")]
    AgentMessage {
        id: String,
        text: String,
        phase: Option<String>,
        started_at_ms: Option<i64>,
        completed_at_ms: Option<i64>,
    },
    #[serde(rename_all = "camelCase")]
    HookPrompt { id: String, fragments: Vec<String> },
    #[serde(rename_all = "camelCase")]
    Reasoning {
        id: String,
        summary: Vec<String>,
        content: Vec<String>,
        started_at_ms: Option<i64>,
        completed_at_ms: Option<i64>,
    },
    #[serde(rename_all = "camelCase")]
    Plan {
        id: String,
        text: String,
        started_at_ms: Option<i64>,
        completed_at_ms: Option<i64>,
    },
    #[serde(rename_all = "camelCase")]
    CommandExecution {
        id: String,
        command: String,
        cwd: String,
        process_id: Option<String>,
        status: String,
        output: String,
        exit_code: Option<i32>,
        duration_ms: Option<i64>,
        started_at_ms: Option<i64>,
        completed_at_ms: Option<i64>,
    },
    #[serde(rename_all = "camelCase")]
    FileChange {
        id: String,
        status: String,
        changes: Vec<FileChangeEntry>,
        started_at_ms: Option<i64>,
        completed_at_ms: Option<i64>,
    },
    #[serde(rename_all = "camelCase")]
    McpToolCall {
        id: String,
        server: String,
        tool: String,
        status: String,
        arguments: Value,
        result: Option<Value>,
        error: Option<String>,
        duration_ms: Option<i64>,
    },
    #[serde(rename_all = "camelCase")]
    DynamicToolCall {
        id: String,
        namespace: Option<String>,
        tool: String,
        status: String,
        arguments: Value,
        success: Option<bool>,
        output: Option<String>,
        duration_ms: Option<i64>,
    },
    #[serde(rename_all = "camelCase")]
    FunctionCallOutput {
        id: String,
        name: String,
        namespace: Option<String>,
        output: String,
    },
    #[serde(rename_all = "camelCase")]
    CollabAgentCall {
        id: String,
        tool: String,
        status: String,
        sender_thread_id: String,
        receiver_thread_ids: Vec<String>,
        prompt: Option<String>,
        model: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SubAgentActivity {
        id: String,
        kind_label: String,
        agent_thread_id: String,
        agent_path: String,
        model: Option<String>,
        reasoning_effort: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    WebSearch {
        id: String,
        query: String,
        action: Option<Value>,
        results: Option<Vec<Value>>,
    },
    #[serde(rename_all = "camelCase")]
    ImageView { id: String, path: String },
    #[serde(rename_all = "camelCase")]
    ImageGeneration {
        id: String,
        status: String,
        revised_prompt: Option<String>,
        result: Option<String>,
        saved_path: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Sleep {
        id: String,
        duration_ms: Option<i64>,
        status: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ReviewMode {
        id: String,
        entered: bool,
        review: String,
    },
    #[serde(rename_all = "camelCase")]
    ContextCompaction { id: String },
    #[serde(rename_all = "camelCase")]
    UnknownItem {
        id: String,
        raw_type: String,
        payload: Value,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnRecord {
    pub id: String,
    pub root_turn_id: Option<String>,
    pub state: TurnState,
    pub items: Vec<TurnItem>,
    pub diff: Option<String>,
    pub plan_steps: Vec<PlanStepEntry>,
    pub plan_explanation: Option<String>,
    pub error_message: Option<String>,
    pub started_at: Option<i64>,
    pub completed_at: Option<i64>,
    pub duration_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadDetail {
    pub summary: ThreadSummary,
    pub turns: Vec<TurnRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(tag = "kind")]
pub enum ApprovalPayload {
    #[serde(rename_all = "camelCase")]
    CommandExecution {
        command: String,
        cwd: String,
        reason: Option<String>,
        approval_kind: String,
        has_execpolicy_amendment: bool,
        network_host: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    FileChange {
        reason: Option<String>,
        grant_root: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Permissions {
        reason: Option<String>,
        permissions: Value,
    },
    #[serde(rename_all = "camelCase")]
    UserInput {
        questions: Vec<UserInputQuestionEntry>,
    },
    #[serde(rename_all = "camelCase")]
    McpElicitation {
        server_name: String,
        mode: String,
        message: String,
        url: Option<String>,
        elicitation_id: Option<String>,
        requested_schema: Option<Value>,
    },
    #[serde(rename_all = "camelCase")]
    DynamicToolCall {
        call_id: String,
        namespace: Option<String>,
        tool: String,
        arguments: Value,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequest {
    pub request_id: String,
    pub thread_id: String,
    pub turn_id: String,
    pub item_id: String,
    pub status: ApprovalStatus,
    pub started_at_ms: i64,
    pub payload: ApprovalPayload,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(tag = "kind")]
pub enum ApprovalDecisionInput {
    #[serde(rename_all = "camelCase")]
    Command { decision: String },
    #[serde(rename_all = "camelCase")]
    FileChange { decision: String },
    #[serde(rename_all = "camelCase")]
    Permissions { permissions: Value, scope: String },
    #[serde(rename_all = "camelCase")]
    UserInput { answers: Value },
    #[serde(rename_all = "camelCase")]
    McpElicitation {
        action: String,
        content: Option<Value>,
    },
    #[serde(rename_all = "camelCase")]
    DynamicToolCall { success: bool, output_text: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEntry {
    pub id: String,
    pub thread_id: String,
    pub turn_id: Option<String>,
    pub item_id: Option<String>,
    pub timestamp_ms: i64,
    pub category: String,
    pub level: ActivityVerbosity,
    pub title: String,
    pub detail: Option<String>,
    pub status: String,
    pub experimental: bool,
    pub raw_payload: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserInputAttachment {
    pub kind: String,
    pub path: String,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageSummary {
    pub thread_id: String,
    pub turn_id: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cached_input_tokens: i64,
    pub total_tokens: i64,
    pub model_context_window: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(tag = "event")]
pub enum StreamEvent {
    #[serde(rename_all = "camelCase")]
    ProcessStateChanged {
        state: ProcessState,
        reason: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ThreadStarted { thread: ThreadSummary },
    #[serde(rename_all = "camelCase")]
    ThreadStatusChanged {
        thread_id: String,
        state: ThreadState,
    },
    #[serde(rename_all = "camelCase")]
    ThreadNameUpdated {
        thread_id: String,
        name: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ThreadArchived { thread_id: String, archived: bool },
    #[serde(rename_all = "camelCase")]
    ThreadDeleted { thread_id: String },
    #[serde(rename_all = "camelCase")]
    ThreadReverted {
        thread_id: String,
        before_turn_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ThreadCompacted { thread_id: String, turn_id: String },
    #[serde(rename_all = "camelCase")]
    ThreadQueueChanged { thread_id: String, queue: Value },
    #[serde(rename_all = "camelCase")]
    ThreadGoalUpdated { thread_id: String, goal: Value },
    #[serde(rename_all = "camelCase")]
    ThreadSectionChanged { thread_id: String, section: Value },
    #[serde(rename_all = "camelCase")]
    TurnStarted { thread_id: String, turn: TurnRecord },
    #[serde(rename_all = "camelCase")]
    TurnCompleted { thread_id: String, turn: TurnRecord },
    #[serde(rename_all = "camelCase")]
    TurnDiffUpdated {
        thread_id: String,
        turn_id: String,
        diff: String,
    },
    #[serde(rename_all = "camelCase")]
    TurnPlanUpdated {
        thread_id: String,
        turn_id: String,
        explanation: Option<String>,
        plan: Vec<PlanStepEntry>,
    },
    #[serde(rename_all = "camelCase")]
    ItemStarted {
        thread_id: String,
        turn_id: String,
        item: TurnItem,
    },
    #[serde(rename_all = "camelCase")]
    ItemCompleted {
        thread_id: String,
        turn_id: String,
        item: TurnItem,
    },
    #[serde(rename_all = "camelCase")]
    AgentMessageDelta {
        thread_id: String,
        turn_id: String,
        item_id: String,
        delta: String,
    },
    #[serde(rename_all = "camelCase")]
    PlanDelta {
        thread_id: String,
        turn_id: String,
        item_id: String,
        delta: String,
    },
    #[serde(rename_all = "camelCase")]
    ReasoningDelta {
        thread_id: String,
        turn_id: String,
        item_id: String,
        delta: String,
        is_summary: bool,
    },
    #[serde(rename_all = "camelCase")]
    CommandOutputDelta {
        thread_id: String,
        turn_id: String,
        item_id: String,
        delta: String,
    },
    #[serde(rename_all = "camelCase")]
    CommandExecOutputDelta {
        process_id: String,
        stream: String,
        delta: String,
    },
    #[serde(rename_all = "camelCase")]
    CommandExecExited {
        process_id: String,
        exit_code: Option<i32>,
    },
    #[serde(rename_all = "camelCase")]
    FuzzySearchUpdated {
        session_id: String,
        files: Value,
        completed: bool,
    },
    #[serde(rename_all = "camelCase")]
    FsChanged { path: String, kind: String },
    #[serde(rename_all = "camelCase")]
    AccountUpdated { payload: Value },
    #[serde(rename_all = "camelCase")]
    RateLimitsUpdated { payload: Value },
    #[serde(rename_all = "camelCase")]
    SkillsChanged,
    #[serde(rename_all = "camelCase")]
    ApprovalRequested { approval: ApprovalRequest },
    #[serde(rename_all = "camelCase")]
    ApprovalResolved {
        request_id: String,
        thread_id: String,
        status: ApprovalStatus,
    },
    #[serde(rename_all = "camelCase")]
    TokenUsageUpdated { usage: TokenUsageSummary },
    #[serde(rename_all = "camelCase")]
    ActivityLogged { entry: ActivityEntry },
    #[serde(rename_all = "camelCase")]
    Warning { title: String, message: String },
    #[serde(rename_all = "camelCase")]
    Error {
        thread_id: Option<String>,
        turn_id: Option<String>,
        message: String,
        will_retry: bool,
    },
    #[serde(rename_all = "camelCase")]
    UnknownProtocolEvent { method: String, payload: Value },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticBundle {
    pub generated_at: String,
    pub app_version: String,
    pub os: String,
    pub arch: String,
    pub codex_version: Option<String>,
    pub process_state: ProcessState,
    pub active_project: Option<String>,
    pub recent_logs: Vec<String>,
    pub settings_summary: Value,
}
