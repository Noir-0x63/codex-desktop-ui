use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::process::Command;

use crate::error::AppError;

const PROBE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone)]
pub struct DiscoveredCodex {
    pub binary_path: PathBuf,
    pub version: String,
    pub app_server_available: bool,
}

pub fn resolve_codex_binary(override_path: Option<&str>) -> Result<PathBuf, AppError> {
    if let Some(custom) = override_path {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed);
            if is_executable_file(&candidate) {
                return Ok(candidate);
            }
            return Err(AppError::CodexNotFound(format!(
                "Configured binary path does not exist or is not executable: {trimmed}"
            )));
        }
    }

    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join("codex");
            if is_executable_file(&candidate) {
                return Ok(candidate);
            }
        }
    }

    if let Ok(home) = std::env::var("HOME") {
        let fallback_dirs = [
            PathBuf::from(&home).join(".local/bin/codex"),
            PathBuf::from(&home).join(".cargo/bin/codex"),
            PathBuf::from("/usr/local/bin/codex"),
            PathBuf::from("/usr/bin/codex"),
        ];
        for candidate in fallback_dirs {
            if is_executable_file(&candidate) {
                return Ok(candidate);
            }
        }
    }

    Err(AppError::CodexNotFound(
        "Could not locate `codex` in PATH or standard user binary directories".to_string(),
    ))
}

#[cfg(unix)]
fn is_executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    meta.is_file() && (meta.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_executable_file(path: &Path) -> bool {
    path.is_file()
}

pub async fn probe_codex(override_path: Option<&str>) -> Result<DiscoveredCodex, AppError> {
    let binary_path = resolve_codex_binary(override_path)?;

    let version_output = tokio::time::timeout(
        PROBE_TIMEOUT,
        Command::new(&binary_path)
            .arg("--version")
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| AppError::Process("Timed out checking codex --version".to_string()))?
    .map_err(|e| AppError::Process(format!("Failed to execute codex --version: {e}")))?;

    if !version_output.status.success() {
        let stderr = String::from_utf8_lossy(&version_output.stderr);
        return Err(AppError::CodexIncompatible(format!(
            "codex --version exited with {}: {}",
            version_output.status,
            stderr.trim()
        )));
    }

    let version = String::from_utf8_lossy(&version_output.stdout)
        .trim()
        .to_string();

    let app_server_output = tokio::time::timeout(
        PROBE_TIMEOUT,
        Command::new(&binary_path)
            .args(["app-server", "--help"])
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| AppError::Process("Timed out probing codex app-server --help".to_string()))?
    .map_err(|e| AppError::Process(format!("Failed to probe codex app-server --help: {e}")))?;

    let app_server_available = app_server_output.status.success();
    if !app_server_available {
        return Err(AppError::CodexIncompatible(
            "This version of Codex CLI does not support `codex app-server`".to_string(),
        ));
    }

    Ok(DiscoveredCodex {
        binary_path,
        version,
        app_server_available,
    })
}
