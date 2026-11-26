use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Codex CLI not found: {0}")]
    CodexNotFound(String),

    #[error("Codex CLI is incompatible or missing app-server: {0}")]
    CodexIncompatible(String),

    #[error("Process lifecycle error: {0}")]
    Process(String),

    #[error("Protocol error ({code}): {message}")]
    Protocol { code: i64, message: String },

    #[error("Request timed out after {0}ms")]
    Timeout(u64),

    #[error("Invalid state transition: {0}")]
    InvalidState(String),

    #[error("Approval request not found: {0}")]
    ApprovalNotFound(String),

    #[error("Settings error: {0}")]
    Settings(String),

    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UiErrorPayload {
    pub code: String,
    pub message: String,
    pub recovery_hint: String,
    pub recoverable: bool,
}

fn classify_protocol_error(code: i64, message: &str) -> (&'static str, String) {
    let lower = message.to_ascii_lowercase();
    if lower.contains("unauthorized")
        || lower.contains("not authenticated")
        || lower.contains("login")
        || lower.contains("api key")
        || lower.contains("401")
    {
        return (
            "auth_required",
            "Run `codex login` in your terminal or verify your API credentials, then retry."
                .to_string(),
        );
    }
    if lower.contains("rate limit")
        || lower.contains("usage limit")
        || lower.contains("quota")
        || lower.contains("429")
    {
        return (
            "rate_limited",
            "Usage or rate limit reached. Wait briefly or switch model/account before retrying."
                .to_string(),
        );
    }
    if lower.contains("context") && (lower.contains("length") || lower.contains("window")) {
        return (
            "context_exceeded",
            "Context window exceeded. Start a new thread or fork from a previous turn.".to_string(),
        );
    }
    if code == -32601 || lower.contains("not found") || lower.contains("unsupported") {
        return (
            "unsupported_method",
            "Your local Codex CLI version may not support this operation. Check `codex --version`."
                .to_string(),
        );
    }
    (
        "protocol_error",
        "Inspect diagnostics or restart the local App Server connection.".to_string(),
    )
}

impl AppError {
    pub fn to_ui_payload(&self) -> UiErrorPayload {
        match self {
            Self::CodexNotFound(msg) => UiErrorPayload {
                code: "codex_not_found".to_string(),
                message: msg.clone(),
                recovery_hint: "Install Codex CLI and ensure `codex` is in your PATH, or set a custom binary path in Settings.".to_string(),
                recoverable: true,
            },
            Self::CodexIncompatible(msg) => UiErrorPayload {
                code: "codex_incompatible".to_string(),
                message: msg.clone(),
                recovery_hint: "Update Codex CLI to a version that supports `codex app-server`.".to_string(),
                recoverable: true,
            },
            Self::Process(msg) => UiErrorPayload {
                code: "process_error".to_string(),
                message: msg.clone(),
                recovery_hint: "Restart the local App Server process and resume the active thread.".to_string(),
                recoverable: true,
            },
            Self::Protocol { code, message } => {
                let (kind, hint) = classify_protocol_error(*code, message);
                UiErrorPayload {
                    code: format!("{kind}_{code}"),
                    message: message.clone(),
                    recovery_hint: hint,
                    recoverable: true,
                }
            }
            Self::Timeout(ms) => UiErrorPayload {
                code: "timeout".to_string(),
                message: format!("App Server request timed out after {ms} ms"),
                recovery_hint: "Check local process health or restart App Server and retry.".to_string(),
                recoverable: true,
            },
            Self::InvalidState(msg) => UiErrorPayload {
                code: "invalid_state".to_string(),
                message: msg.clone(),
                recovery_hint: "Refresh the thread state or restart App Server.".to_string(),
                recoverable: true,
            },
            Self::ApprovalNotFound(id) => UiErrorPayload {
                code: "approval_not_found".to_string(),
                message: format!("Approval request {id} is no longer pending"),
                recovery_hint: "The turn may have been interrupted or completed.".to_string(),
                recoverable: true,
            },
            Self::Settings(msg) => UiErrorPayload {
                code: "settings_error".to_string(),
                message: msg.clone(),
                recovery_hint: "Check configuration directory permissions.".to_string(),
                recoverable: true,
            },
            Self::Io(err) => UiErrorPayload {
                code: "io_error".to_string(),
                message: err.to_string(),
                recovery_hint: "Verify file permissions and disk availability.".to_string(),
                recoverable: true,
            },
            Self::Serde(err) => UiErrorPayload {
                code: "serialization_error".to_string(),
                message: err.to_string(),
                recovery_hint: "Invalid or unexpected payload received; inspect diagnostics.".to_string(),
                recoverable: true,
            },
        }
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        self.to_ui_payload().serialize(serializer)
    }
}
