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

    let version_fut = async {
        tokio::time::timeout(
            PROBE_TIMEOUT,
            Command::new(&binary_path)
                .arg("--version")
                .kill_on_drop(true)
                .output(),
        )
        .await
        .map_err(|_| AppError::Process("Timed out checking codex --version".to_string()))?
        .map_err(|e| AppError::Process(format!("Failed to execute codex --version: {e}")))
    };

    let app_server_fut = async {
        tokio::time::timeout(
            PROBE_TIMEOUT,
            Command::new(&binary_path)
                .args(["app-server", "--help"])
                .kill_on_drop(true)
                .output(),
        )
        .await
        .map_err(|_| AppError::Process("Timed out probing codex app-server --help".to_string()))?
        .map_err(|e| AppError::Process(format!("Failed to probe codex app-server --help: {e}")))
    };

    let (version_output, app_server_output) = tokio::try_join!(version_fut, app_server_fut)?;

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

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::time::Instant;

    #[tokio::test]
    async fn probes_version_and_app_server_in_parallel() {
        let dir = std::env::temp_dir().join(format!("codex-probe-par-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let script_path = dir.join("mock-codex");
        let script = r#"#!/bin/sh
sleep 0.15
if [ "$1" = "--version" ]; then
  echo "codex-cli 0.167.0"
  exit 0
fi
if [ "$1" = "app-server" ] && [ "$2" = "--help" ]; then
  echo "usage: codex app-server"
  exit 0
fi
exit 1
"#;
        std::fs::write(&script_path, script).expect("write mock script");
        let mut perms = std::fs::metadata(&script_path).expect("meta").permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&script_path, perms).expect("chmod");

        let started = Instant::now();
        let res = probe_codex(script_path.to_str())
            .await
            .expect("parallel probe succeeds");
        let elapsed_ms = started.elapsed().as_millis();

        let _ = std::fs::remove_dir_all(&dir);

        assert_eq!(res.version, "codex-cli 0.167.0");
        assert!(res.app_server_available);
        assert!(elapsed_ms < 270, "expected parallel probe < 270ms, got {elapsed_ms}ms");
    }

    #[tokio::test]
    async fn rejects_incompatible_cli_without_app_server() {
        let dir = std::env::temp_dir().join(format!("codex-probe-incompat-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let script_path = dir.join("mock-codex-old");
        let script = r#"#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "codex-cli 0.1.0"
  exit 0
fi
exit 2
"#;
        std::fs::write(&script_path, script).expect("write mock script");
        let mut perms = std::fs::metadata(&script_path).expect("meta").permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&script_path, perms).expect("chmod");

        let err = probe_codex(script_path.to_str())
            .await
            .expect_err("should fail without app-server");

        let _ = std::fs::remove_dir_all(&dir);

        assert!(matches!(err, AppError::CodexIncompatible(_)));
    }
}
