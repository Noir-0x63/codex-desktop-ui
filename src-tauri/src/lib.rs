pub mod codex;
pub mod diagnostics;
pub mod domain;
pub mod error;
pub mod settings;

use std::sync::{Arc, Mutex as StdMutex};

use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{LogicalSize, Manager, State, WindowEvent};
use tokio::sync::RwLock;

use crate::codex::manager::ProcessManager;
use crate::diagnostics::DiagnosticCollector;
use crate::domain::{
    AppSettings, ApprovalDecisionInput, CodexStatus, DiagnosticBundle, ModelOption, ProcessState,
    StreamEvent, ThreadDetail, ThreadPage, TurnRecord, UserInputAttachment, WindowBounds,
};
use crate::error::AppError;
use crate::settings::{load_settings, push_recent_project, save_settings};

pub struct AppState {
    pub manager: Arc<ProcessManager>,
    pub settings: Arc<RwLock<AppSettings>>,
    pub window_bounds: Arc<StdMutex<WindowBounds>>,
    pub diagnostics: DiagnosticCollector,
}

#[tauri::command]
async fn connect_stream(
    state: State<'_, AppState>,
    on_event: Channel<StreamEvent>,
) -> Result<CodexStatus, AppError> {
    state.manager.set_channel(on_event).await;
    let status = state.manager.status().await?;
    if status.process_state == ProcessState::Stopped && status.installed {
        return state.manager.start().await;
    }
    Ok(status)
}

#[tauri::command]
async fn get_codex_status(state: State<'_, AppState>) -> Result<CodexStatus, AppError> {
    state.manager.status().await
}

#[tauri::command]
async fn start_codex_server(state: State<'_, AppState>) -> Result<CodexStatus, AppError> {
    state.manager.start().await
}

#[tauri::command]
async fn restart_codex_server(state: State<'_, AppState>) -> Result<CodexStatus, AppError> {
    state.manager.restart().await
}

#[tauri::command]
async fn list_models(state: State<'_, AppState>) -> Result<Vec<ModelOption>, AppError> {
    state.manager.list_models().await
}

#[tauri::command]
async fn list_threads(
    state: State<'_, AppState>,
    cwd: Option<String>,
    search_term: Option<String>,
    archived: Option<bool>,
    cursor: Option<String>,
    limit: Option<u32>,
) -> Result<ThreadPage, AppError> {
    state
        .manager
        .list_threads(cwd, search_term, archived, cursor, limit)
        .await
}

#[tauri::command]
async fn start_thread(
    state: State<'_, AppState>,
    cwd: String,
    model: Option<String>,
    approval_policy: Option<String>,
    sandbox: Option<String>,
) -> Result<ThreadDetail, AppError> {
    state
        .manager
        .start_thread(cwd, model, approval_policy, sandbox)
        .await
}

#[tauri::command]
async fn read_thread(
    state: State<'_, AppState>,
    thread_id: String,
    include_turns: bool,
) -> Result<ThreadDetail, AppError> {
    state.manager.read_thread(thread_id, include_turns).await
}

#[tauri::command]
async fn resume_thread(
    state: State<'_, AppState>,
    thread_id: String,
    cwd: Option<String>,
    model: Option<String>,
    approval_policy: Option<String>,
    sandbox: Option<String>,
) -> Result<ThreadDetail, AppError> {
    state
        .manager
        .resume_thread(thread_id, cwd, model, approval_policy, sandbox)
        .await
}

#[tauri::command]
async fn list_thread_turns(
    state: State<'_, AppState>,
    thread_id: String,
    cursor: Option<String>,
    limit: Option<u32>,
) -> Result<(Vec<TurnRecord>, Option<String>), AppError> {
    state
        .manager
        .list_thread_turns(thread_id, cursor, limit)
        .await
}

#[tauri::command]
async fn fork_thread(
    state: State<'_, AppState>,
    thread_id: String,
    cwd: Option<String>,
) -> Result<ThreadDetail, AppError> {
    state.manager.fork_thread(thread_id, cwd).await
}

#[tauri::command]
async fn rename_thread(
    state: State<'_, AppState>,
    thread_id: String,
    name: String,
) -> Result<(), AppError> {
    state.manager.rename_thread(thread_id, name).await
}

#[tauri::command]
async fn archive_thread(
    state: State<'_, AppState>,
    thread_id: String,
    archive: bool,
) -> Result<(), AppError> {
    state.manager.archive_thread(thread_id, archive).await
}

#[tauri::command]
async fn delete_thread(state: State<'_, AppState>, thread_id: String) -> Result<(), AppError> {
    state.manager.delete_thread(thread_id).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn start_turn(
    state: State<'_, AppState>,
    thread_id: String,
    text: String,
    attachments: Vec<UserInputAttachment>,
    cwd: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    approval_policy: Option<String>,
    service_tier: Option<String>,
    output_schema: Option<Value>,
) -> Result<TurnRecord, AppError> {
    state
        .manager
        .start_turn(
            thread_id,
            text,
            attachments,
            cwd,
            model,
            effort,
            approval_policy,
            service_tier,
            output_schema,
        )
        .await
}

#[tauri::command]
async fn codex_rpc(
    state: State<'_, AppState>,
    method: String,
    params: Option<Value>,
) -> Result<Value, AppError> {
    state.manager.call_rpc(method, params).await
}

#[tauri::command]
async fn steer_turn(
    state: State<'_, AppState>,
    thread_id: String,
    expected_turn_id: String,
    text: String,
    attachments: Vec<UserInputAttachment>,
) -> Result<(), AppError> {
    state
        .manager
        .steer_turn(thread_id, expected_turn_id, text, attachments)
        .await
}

#[tauri::command]
async fn interrupt_turn(
    state: State<'_, AppState>,
    thread_id: String,
    turn_id: String,
) -> Result<(), AppError> {
    state.manager.interrupt_turn(thread_id, turn_id).await
}

#[tauri::command]
async fn respond_approval(
    state: State<'_, AppState>,
    request_id: String,
    decision: ApprovalDecisionInput,
) -> Result<(), AppError> {
    state.manager.respond_approval(request_id, decision).await
}

#[tauri::command]
async fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, AppError> {
    let mut snapshot = state.settings.read().await.clone();
    if let Ok(bounds) = state.window_bounds.lock() {
        snapshot.window_bounds = bounds.clone();
    }
    Ok(snapshot)
}

#[tauri::command]
async fn update_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, AppError> {
    let mut guard = state.settings.write().await;
    let mut next = settings;
    if let Ok(bounds) = state.window_bounds.lock() {
        next.window_bounds = bounds.clone();
    }
    save_settings(&next)?;
    let override_changed = guard.codex_binary_override != next.codex_binary_override;
    *guard = next.clone();
    drop(guard);
    if override_changed {
        state
            .manager
            .set_binary_override(next.codex_binary_override.clone())
            .await;
    }
    Ok(next)
}

#[tauri::command]
async fn select_project(
    state: State<'_, AppState>,
    project_path: String,
) -> Result<AppSettings, AppError> {
    let mut guard = state.settings.write().await;
    let mut next = guard.clone();
    if let Ok(bounds) = state.window_bounds.lock() {
        next.window_bounds = bounds.clone();
    }
    if next.active_project.as_deref() != Some(project_path.as_str()) {
        next.active_thread_id = None;
    }
    push_recent_project(&mut next, project_path);
    save_settings(&next)?;
    *guard = next.clone();
    Ok(next)
}

#[tauri::command]
async fn export_diagnostics(state: State<'_, AppState>) -> Result<DiagnosticBundle, AppError> {
    let status = state.manager.cached_status().await;
    let settings = state.settings.read().await.clone();
    Ok(state
        .diagnostics
        .build_bundle(status.version, status.process_state, &settings))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_settings = load_settings();
    let diagnostics = DiagnosticCollector::default();
    let manager = Arc::new(ProcessManager::new(
        diagnostics.clone(),
        initial_settings.codex_binary_override.clone(),
    ));
    let initial_bounds = initial_settings.window_bounds.clone();
    let window_bounds = Arc::new(StdMutex::new(initial_bounds.clone()));
    let app_state = AppState {
        manager: Arc::clone(&manager),
        settings: Arc::new(RwLock::new(initial_settings)),
        window_bounds,
        diagnostics,
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .setup(move |app| {
            if let Some(win) = app.get_webview_window("main")
                && initial_bounds.width >= 840
                && initial_bounds.height >= 560
            {
                let _ = win.set_size(LogicalSize::new(
                    f64::from(initial_bounds.width),
                    f64::from(initial_bounds.height),
                ));
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::Resized(size) => {
                    if size.width >= 840 && size.height >= 560 {
                        let scale = window.scale_factor().unwrap_or(1.0);
                        let logical = size.to_logical::<u32>(scale);
                        if logical.width >= 840 && logical.height >= 560 {
                            let state = window.state::<AppState>();
                            if let Ok(mut bounds) = state.window_bounds.lock() {
                                bounds.width = logical.width;
                                bounds.height = logical.height;
                            }
                        }
                    }
                }
                WindowEvent::CloseRequested { .. } => {
                    let state = window.state::<AppState>();
                    let bounds_snapshot = state.window_bounds.lock().ok().map(|b| b.clone());
                    let mut settings_snapshot = state.settings.blocking_read().clone();
                    if let Some(bounds) = bounds_snapshot {
                        settings_snapshot.window_bounds = bounds;
                    }
                    let _ = save_settings(&settings_snapshot);
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            connect_stream,
            get_codex_status,
            start_codex_server,
            restart_codex_server,
            list_models,
            list_threads,
            start_thread,
            read_thread,
            resume_thread,
            list_thread_turns,
            fork_thread,
            rename_thread,
            archive_thread,
            delete_thread,
            start_turn,
            steer_turn,
            codex_rpc,
            interrupt_turn,
            respond_approval,
            get_settings,
            update_settings,
            select_project,
            export_diagnostics,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
