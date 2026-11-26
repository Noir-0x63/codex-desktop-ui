use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::domain::AppSettings;
use crate::error::AppError;

static SAVE_LOCK: Mutex<()> = Mutex::new(());
static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

pub fn config_file_path() -> Result<PathBuf, AppError> {
    let base = if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME")
        && !xdg.trim().is_empty()
    {
        PathBuf::from(xdg)
    } else if let Ok(home) = std::env::var("HOME")
        && !home.trim().is_empty()
    {
        PathBuf::from(home).join(".config")
    } else {
        return Err(AppError::Settings(
            "Unable to resolve configuration directory".to_string(),
        ));
    };
    Ok(base.join("codex-desktop-ui").join("settings.json"))
}

pub fn load_settings_from_path(path: &Path) -> AppSettings {
    let Ok(raw) = fs::read_to_string(path) else {
        return AppSettings::default();
    };
    match serde_json::from_str(&raw) {
        Ok(parsed) => parsed,
        Err(_) => {
            let backup = path.with_extension("json.corrupt");
            let _ = fs::copy(path, backup);
            AppSettings::default()
        }
    }
}

pub fn load_settings() -> AppSettings {
    let Ok(path) = config_file_path() else {
        return AppSettings::default();
    };
    load_settings_from_path(&path)
}

pub fn save_settings_to_path(path: &Path, settings: &AppSettings) -> Result<(), AppError> {
    let _guard = SAVE_LOCK
        .lock()
        .map_err(|_| AppError::Settings("Settings save lock poisoned".to_string()))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(settings)?;
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let tmp_path = path.with_extension(format!("json.{pid}.{seq}.tmp"));
    fs::write(&tmp_path, json)?;
    if let Err(e) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(e.into());
    }
    Ok(())
}

pub fn save_settings(settings: &AppSettings) -> Result<(), AppError> {
    let path = config_file_path()?;
    save_settings_to_path(&path, settings)
}

pub fn push_recent_project(settings: &mut AppSettings, project_path: String) {
    settings.recent_projects.retain(|p| p != &project_path);
    settings.recent_projects.insert(0, project_path.clone());
    if settings.recent_projects.len() > 12 {
        settings.recent_projects.truncate(12);
    }
    settings.active_project = Some(project_path);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::ThemeMode;

    #[test]
    fn roundtrips_and_handles_missing_fields() {
        let dir = std::env::temp_dir().join(format!("codex-ui-settings-{}", std::process::id()));
        let path = dir.join("settings.json");
        let _ = fs::create_dir_all(&dir);

        fs::write(&path, r#"{"activeProject":"/tmp/repo","theme":"light"}"#).expect("seed");
        let loaded = load_settings_from_path(&path);
        assert_eq!(loaded.active_project.as_deref(), Some("/tmp/repo"));
        assert_eq!(loaded.theme, ThemeMode::Light);
        assert!(loaded.sidebar_open);

        let mut updated = loaded;
        updated.default_model = Some("gpt-5.4".to_string());
        updated.default_effort = Some("high".to_string());
        save_settings_to_path(&path, &updated).expect("save");

        let reloaded = load_settings_from_path(&path);
        assert_eq!(reloaded.default_model.as_deref(), Some("gpt-5.4"));
        assert_eq!(reloaded.default_effort.as_deref(), Some("high"));

        let _ = fs::remove_dir_all(&dir);
    }
}
