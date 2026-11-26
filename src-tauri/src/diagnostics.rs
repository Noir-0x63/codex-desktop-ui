use std::collections::VecDeque;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::json;

use crate::domain::{AppSettings, DiagnosticBundle, ProcessState};

const MAX_LOG_ENTRIES: usize = 400;

static CACHED_HOME: OnceLock<Option<String>> = OnceLock::new();

fn home_dir() -> Option<&'static str> {
    CACHED_HOME
        .get_or_init(|| std::env::var("HOME").ok().filter(|h| !h.is_empty()))
        .as_deref()
}

#[derive(Clone, Default)]
pub struct DiagnosticCollector {
    entries: Arc<Mutex<VecDeque<String>>>,
}

impl DiagnosticCollector {
    pub fn record(&self, source: &str, message: &str) {
        let sanitized = redact_secrets(message);
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let line = format!("[{ts}] [{source}] {sanitized}");
        if let Ok(mut guard) = self.entries.lock() {
            if guard.len() >= MAX_LOG_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(line);
        }
    }

    pub fn snapshot(&self) -> Vec<String> {
        self.entries
            .lock()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn build_bundle(
        &self,
        codex_version: Option<String>,
        process_state: ProcessState,
        settings: &AppSettings,
    ) -> DiagnosticBundle {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        DiagnosticBundle {
            generated_at: format!("{ts}"),
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            os: std::env::consts::OS.to_string(),
            arch: std::env::consts::ARCH.to_string(),
            codex_version,
            process_state,
            active_project: settings.active_project.as_deref().map(redact_secrets),
            recent_logs: self.snapshot(),
            settings_summary: json!({
                "theme": settings.theme,
                "reducedMotion": settings.reduced_motion,
                "textSize": settings.text_size,
                "activityVerbosity": settings.activity_verbosity,
                "experimentalFeatures": settings.experimental_features,
                "defaultApprovalPolicy": settings.default_approval_policy,
                "defaultSandboxMode": settings.default_sandbox_mode,
                "recentProjectsCount": settings.recent_projects.len(),
                "hasBinaryOverride": settings.codex_binary_override.is_some(),
            }),
        }
    }
}

pub fn redact_secrets(input: &str) -> String {
    let home = home_dir();
    let has_home = home.is_some_and(|h| input.contains(h));
    let has_token_hint = input.contains("sk-")
        || input.contains("ghp_")
        || input.contains("gho_")
        || input.contains("github_pat_")
        || input.contains("xox")
        || input.contains("AIza")
        || input.contains("Bearer ")
        || input.contains("bearer ")
        || input.contains('=');

    if !has_home && !has_token_hint {
        return input.to_string();
    }

    let mut out = input.to_string();
    if let Some(h) = home {
        out = out.replace(h, "$HOME");
    }

    let prefixes = [
        "sk-proj-",
        "sk-",
        "ghp_",
        "gho_",
        "github_pat_",
        "xoxb-",
        "xoxp-",
        "AIza",
    ];
    for prefix in prefixes {
        if out.contains(prefix) {
            out = redact_prefixed_token(&out, prefix);
        }
    }

    if out.contains("Bearer ") || out.contains("bearer ") {
        out = redact_bearer(&out);
    }
    if out.contains('=') {
        out = redact_env_assignment(&out);
    }
    out
}

fn redact_prefixed_token(input: &str, prefix: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.find(prefix) {
        result.push_str(&rest[..idx]);
        let after = &rest[idx..];
        let token_len = after
            .char_indices()
            .take_while(|(_, c)| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .last()
            .map(|(i, c)| i + c.len_utf8())
            .unwrap_or(prefix.len());
        if token_len > prefix.len() + 6 {
            result.push_str("[REDACTED]");
            rest = &after[token_len..];
        } else {
            result.push_str(prefix);
            rest = &after[prefix.len()..];
        }
    }
    result.push_str(rest);
    result
}

fn redact_bearer(input: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let lower = input.to_ascii_lowercase();
    let mut cursor = 0;
    while let Some(rel) = lower[cursor..].find("bearer ") {
        let idx = cursor + rel;
        result.push_str(&input[cursor..idx]);
        result.push_str("Bearer [REDACTED]");
        let after = &input[idx + 7..];
        let skip = after
            .char_indices()
            .take_while(|(_, c)| !c.is_whitespace() && *c != '"' && *c != '\'')
            .last()
            .map(|(i, c)| i + c.len_utf8())
            .unwrap_or(0);
        cursor = idx + 7 + skip;
    }
    result.push_str(&input[cursor..]);
    result
}

fn redact_env_assignment(input: &str) -> String {
    let keys = [
        "api_key=",
        "token=",
        "secret=",
        "password=",
        "access_token=",
        "refresh_token=",
    ];
    let mut out = input.to_string();
    for key in keys {
        let lower = out.to_ascii_lowercase();
        if !lower.contains(key) {
            continue;
        }
        let mut next = String::with_capacity(out.len());
        let mut cursor = 0;
        while let Some(rel) = lower[cursor..].find(key) {
            let idx = cursor + rel;
            next.push_str(&out[cursor..idx + key.len()]);
            next.push_str("[REDACTED]");
            let after = &out[idx + key.len()..];
            let skip = after
                .char_indices()
                .take_while(|(_, c)| !c.is_whitespace() && *c != '"' && *c != '\'' && *c != '&')
                .last()
                .map(|(i, c)| i + c.len_utf8())
                .unwrap_or(0);
            cursor = idx + key.len() + skip;
        }
        next.push_str(&out[cursor..]);
        out = next;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_tokens_and_bearer() {
        let raw = "Authorization: bearer eyJhbGciOiJIUzI1NiJ9.secret api_key=sk-proj-1234567890abcdef OPENAI_API_KEY=sk-abcdef123456";
        let redacted = redact_secrets(raw);
        assert!(!redacted.contains("eyJhbGciOiJIUzI1NiJ9"));
        assert!(!redacted.contains("sk-proj-1234567890abcdef"));
        assert!(!redacted.contains("sk-abcdef123456"));
        assert!(redacted.contains("[REDACTED]"));
    }

    #[test]
    fn collector_caps_buffer() {
        let collector = DiagnosticCollector::default();
        for i in 0..450 {
            collector.record("test", &format!("entry {i}"));
        }
        let snap = collector.snapshot();
        assert_eq!(snap.len(), MAX_LOG_ENTRIES);
        assert!(snap.last().is_some_and(|s| s.contains("entry 449")));
    }
}
