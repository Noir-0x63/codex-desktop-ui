use std::collections::{HashMap, HashSet, VecDeque};
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tauri::ipc::Channel;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, Command};
use tokio::sync::{Mutex, RwLock, mpsc};
use tokio::task::JoinHandle;

use crate::codex::discovery::{DiscoveredCodex, probe_codex};
use crate::codex::jsonl::JsonlDecoder;
use crate::codex::protocol::{
    adapt_notification, adapt_server_request, parse_account_summary, parse_model_list,
    parse_thread_detail, parse_thread_list, parse_turn_record, thread_needs_hydration,
};
use crate::codex::rpc::{
    IncomingMessage, OutgoingNotification, OutgoingRequest, OutgoingResponse, RpcCorrelation,
    RpcErrorObject, RpcId, parse_incoming_line,
};
use crate::codex::state::{can_transition_process, transition_process};
use crate::diagnostics::{DiagnosticCollector, redact_secrets};
use crate::domain::{
    AccountSummary, ApprovalDecisionInput, ApprovalStatus, CodexStatus, ModelOption, ProcessState,
    StreamEvent, ThreadDetail, ThreadPage, TurnRecord, UserInputAttachment,
};
use crate::error::AppError;

const RPC_TIMEOUT_MS: u64 = 30_000;
const MAX_MODEL_PAGES: usize = 50;
const MAX_STDERR_TAIL: usize = 6;

const ALLOWED_RPC_METHODS: &[&str] = &[
    "thread/unsubscribe",
    "thread/goal/set",
    "thread/goal/get",
    "thread/goal/clear",
    "thread/metadata/update",
    "thread/attachment/add",
    "thread/attachment/list",
    "thread/attachmentOwner/list",
    "thread/attachment/remove",
    "thread/section/move",
    "thread/compact/start",
    "thread/shellCommand",
    "thread/approveGuardianDeniedAction",
    "thread/revert",
    "threadSection/list",
    "threadSection/create",
    "threadSection/update",
    "threadSection/delete",
    "thread/loaded/list",
    "thread/items/list",
    "thread/inject_items",
    "skills/list",
    "skills/extraRoots/set",
    "skills/config/write",
    "hooks/list",
    "marketplace/add",
    "marketplace/remove",
    "marketplace/upgrade",
    "plugin/list",
    "plugin/installed",
    "plugin/reconcile",
    "plugin/read",
    "plugin/skill/read",
    "plugin/share/save",
    "plugin/share/updateTargets",
    "plugin/share/list",
    "plugin/share/checkout",
    "plugin/share/delete",
    "plugin/install",
    "plugin/uninstall",
    "app/read",
    "app/list",
    "app/installed",
    "fs/readFile",
    "fs/writeFile",
    "fs/createDirectory",
    "fs/getMetadata",
    "fs/readDirectory",
    "fs/remove",
    "fs/copy",
    "fs/watch",
    "fs/unwatch",
    "review/start",
    "account/gatewayOAuth/read",
    "account/gatewayOAuth/login",
    "account/gatewayOAuth/cancel",
    "modelProvider/capabilities/read",
    "experimentalFeature/list",
    "permissionProfile/list",
    "experimentalFeature/enablement/set",
    "mcpServer/oauth/login",
    "config/mcpServer/reload",
    "mcpServerStatus/list",
    "mcpServer/resource/read",
    "mcpServer/tool/call",
    "windowsSandbox/setupStart",
    "windowsSandbox/readiness",
    "account/login/start",
    "account/login/cancel",
    "account/logout",
    "account/rateLimits/read",
    "account/rateLimitResetCredit/consume",
    "account/usage/read",
    "account/workspaceMessages/read",
    "account/sendAddCreditsNudgeEmail",
    "feedback/upload",
    "feedback/save",
    "command/exec",
    "command/exec/write",
    "command/exec/terminate",
    "command/exec/resize",
    "config/read",
    "externalAgentConfig/detect",
    "externalAgentConfig/import",
    "externalAgentConfig/import/recordHistory",
    "externalAgentConfig/import/readHistories",
    "config/value/write",
    "config/batchWrite",
    "configRequirements/read",
    "getConversationSummary",
    "gitDiffToRemote",
    "getAuthStatus",
    "fuzzyFileSearch",
];

pub fn is_allowed_rpc_method(method: &str) -> bool {
    ALLOWED_RPC_METHODS.contains(&method)
}

#[derive(Clone)]
struct PendingApproval {
    rpc_id: RpcId,
    method: String,
    thread_id: String,
    turn_id: String,
    proposed_execpolicy: Option<Value>,
    proposed_network_policies: Option<Value>,
}

struct ActiveChild {
    child: Child,
    stdin_tx: mpsc::Sender<String>,
    stdout_task: JoinHandle<()>,
    stderr_task: JoinHandle<()>,
}

pub struct ProcessManager {
    lifecycle_lock: Mutex<()>,
    generation: Arc<AtomicU64>,
    state: Arc<RwLock<ProcessState>>,
    discovered: Arc<RwLock<Option<DiscoveredCodex>>>,
    codex_home: Arc<RwLock<Option<String>>>,
    platform_os: Arc<RwLock<Option<String>>>,
    last_error: Arc<RwLock<Option<String>>>,
    handshake_ms: Arc<RwLock<Option<u64>>>,
    correlation: Arc<RpcCorrelation>,
    pending_approvals: Arc<Mutex<HashMap<String, PendingApproval>>>,
    stderr_tail: Arc<Mutex<VecDeque<String>>>,
    channel: Arc<RwLock<Option<Channel<StreamEvent>>>>,
    active: Arc<Mutex<Option<ActiveChild>>>,
    diagnostics: DiagnosticCollector,
    binary_override: Arc<RwLock<Option<String>>>,
}

impl ProcessManager {
    pub fn new(diagnostics: DiagnosticCollector, binary_override: Option<String>) -> Self {
        Self {
            lifecycle_lock: Mutex::new(()),
            generation: Arc::new(AtomicU64::new(0)),
            state: Arc::new(RwLock::new(ProcessState::Stopped)),
            discovered: Arc::new(RwLock::new(None)),
            codex_home: Arc::new(RwLock::new(None)),
            platform_os: Arc::new(RwLock::new(None)),
            last_error: Arc::new(RwLock::new(None)),
            handshake_ms: Arc::new(RwLock::new(None)),
            correlation: Arc::new(RpcCorrelation::new()),
            pending_approvals: Arc::new(Mutex::new(HashMap::new())),
            stderr_tail: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_STDERR_TAIL))),
            channel: Arc::new(RwLock::new(None)),
            active: Arc::new(Mutex::new(None)),
            diagnostics,
            binary_override: Arc::new(RwLock::new(binary_override)),
        }
    }

    pub async fn set_channel(&self, chan: Channel<StreamEvent>) {
        *self.channel.write().await = Some(chan);
    }

    pub async fn set_binary_override(&self, path: Option<String>) {
        *self.binary_override.write().await = path;
        *self.discovered.write().await = None;
    }

    async fn emit(&self, event: StreamEvent) {
        if let Some(chan) = self.channel.read().await.as_ref() {
            let _ = chan.send(event);
        }
    }

    async fn set_process_state(&self, next: ProcessState, reason: Option<String>) {
        let current = *self.state.read().await;
        let resolved = if can_transition_process(current, next) {
            transition_process(current, next).unwrap_or(next)
        } else {
            next
        };
        *self.state.write().await = resolved;
        if let Some(ref r) = reason {
            *self.last_error.write().await = Some(r.clone());
        } else if resolved == ProcessState::Ready {
            *self.last_error.write().await = None;
        }
        self.emit(StreamEvent::ProcessStateChanged {
            state: resolved,
            reason,
        })
        .await;
    }

    pub async fn start(&self) -> Result<CodexStatus, AppError> {
        let _lifecycle = self.lifecycle_lock.lock().await;
        self.start_locked().await
    }

    async fn start_locked(&self) -> Result<CodexStatus, AppError> {
        {
            let current = *self.state.read().await;
            if current == ProcessState::Ready {
                return self.status().await;
            }
        }

        self.shutdown_locked(true).await;
        self.set_process_state(ProcessState::Starting, None).await;

        let override_path = self.binary_override.read().await.clone();
        let existing_discovered = if override_path.is_none() {
            self.discovered.read().await.clone()
        } else {
            None
        };
        let discovered = match existing_discovered {
            Some(d) => d,
            None => match probe_codex(override_path.as_deref()).await {
                Ok(d) => d,
                Err(e) => {
                    self.diagnostics.record("discovery", &e.to_string());
                    self.set_process_state(ProcessState::Failed, Some(e.to_string()))
                        .await;
                    return Err(e);
                }
            },
        };
        *self.discovered.write().await = Some(discovered.clone());
        self.diagnostics.record(
            "discovery",
            &format!(
                "Resolved {} ({})",
                discovered.binary_path.display(),
                discovered.version
            ),
        );

        let mut cmd = Command::new(&discovered.binary_path);
        cmd.arg("app-server")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let err = AppError::Process(format!("Failed to spawn codex app-server: {e}"));
                self.diagnostics.record("process", &err.to_string());
                self.set_process_state(ProcessState::Failed, Some(err.to_string()))
                    .await;
                return Err(err);
            }
        };

        let process_gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.stderr_tail.lock().await.clear();

        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::Process("Missing child stdin".to_string()))?;
        let mut stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::Process("Missing child stdout".to_string()))?;
        let mut stderr = child
            .stderr
            .take()
            .ok_or_else(|| AppError::Process("Missing child stderr".to_string()))?;

        let (stdin_tx, mut stdin_rx) = mpsc::channel::<String>(256);
        let diag_writer = self.diagnostics.clone();
        tokio::spawn(async move {
            while let Some(line) = stdin_rx.recv().await {
                if let Err(e) = stdin.write_all(line.as_bytes()).await {
                    diag_writer.record("stdin", &format!("Write failed: {e}"));
                    break;
                }
                if let Err(e) = stdin.write_all(b"\n").await {
                    diag_writer.record("stdin", &format!("Newline write failed: {e}"));
                    break;
                }
                let _ = stdin.flush().await;
            }
        });

        let diag_err = self.diagnostics.clone();
        let stderr_tail = Arc::clone(&self.stderr_tail);
        let stderr_task = tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            loop {
                match stderr.read(&mut buf).await {
                    Ok(0) => break,
                    Ok(n) => {
                        let text = String::from_utf8_lossy(&buf[..n]);
                        for line in text.lines() {
                            let trimmed = line.trim();
                            if !trimmed.is_empty() {
                                diag_err.record("stderr", trimmed);
                                let mut tail = stderr_tail.lock().await;
                                if tail.len() >= MAX_STDERR_TAIL {
                                    tail.pop_front();
                                }
                                tail.push_back(redact_secrets(trimmed));
                            }
                        }
                    }
                    Err(e) => {
                        diag_err.record("stderr", &format!("Read error: {e}"));
                        break;
                    }
                }
            }
        });

        let correlation = Arc::clone(&self.correlation);
        let pending_approvals = Arc::clone(&self.pending_approvals);
        let channel_ref = Arc::clone(&self.channel);
        let state_ref = Arc::clone(&self.state);
        let last_err_ref = Arc::clone(&self.last_error);
        let gen_ref = Arc::clone(&self.generation);
        let stderr_tail_out = Arc::clone(&self.stderr_tail);
        let diag_out = self.diagnostics.clone();
        let stdin_tx_reply = stdin_tx.clone();

        let stdout_task = tokio::spawn(async move {
            let mut decoder = JsonlDecoder::new();
            let mut buf = [0u8; 16384];
            loop {
                match stdout.read(&mut buf).await {
                    Ok(0) => {
                        if let Ok(Some(line)) = decoder.finish() {
                            Self::handle_line(
                                &line,
                                &correlation,
                                &pending_approvals,
                                &channel_ref,
                                &stdin_tx_reply,
                                &diag_out,
                            )
                            .await;
                        }
                        break;
                    }
                    Ok(n) => match decoder.push_chunk(&buf[..n]) {
                        Ok(lines) => {
                            for line in lines {
                                Self::handle_line(
                                    &line,
                                    &correlation,
                                    &pending_approvals,
                                    &channel_ref,
                                    &stdin_tx_reply,
                                    &diag_out,
                                )
                                .await;
                            }
                        }
                        Err(e) => {
                            diag_out.record("stdout", &e.to_string());
                            correlation
                                .cancel_all("App Server response exceeded frame buffer")
                                .await;
                        }
                    },
                    Err(e) => {
                        diag_out.record("stdout", &format!("Read error: {e}"));
                        break;
                    }
                }
            }

            if gen_ref.load(Ordering::SeqCst) != process_gen {
                return;
            }

            correlation
                .cancel_all("App Server stdout stream closed")
                .await;
            let current = *state_ref.read().await;
            if current != ProcessState::Stopped && current != ProcessState::Restarting {
                let tail_lines: Vec<String> =
                    stderr_tail_out.lock().await.iter().cloned().collect();
                let msg = if tail_lines.is_empty() {
                    "App Server process terminated unexpectedly".to_string()
                } else {
                    format!(
                        "App Server process terminated unexpectedly: {}",
                        tail_lines.join(" | ")
                    )
                };
                *state_ref.write().await = ProcessState::Failed;
                *last_err_ref.write().await = Some(msg.clone());
                if let Some(chan) = channel_ref.read().await.as_ref() {
                    let _ = chan.send(StreamEvent::ProcessStateChanged {
                        state: ProcessState::Failed,
                        reason: Some(msg),
                    });
                }
            }
        });

        *self.active.lock().await = Some(ActiveChild {
            child,
            stdin_tx,
            stdout_task,
            stderr_task,
        });

        self.set_process_state(ProcessState::Initializing, None)
            .await;

        let started = Instant::now();
        let init_params = json!({
            "clientInfo": {
                "name": "codex-desktop-ui",
                "title": "Codex Desktop UI",
                "version": env!("CARGO_PKG_VERSION"),
            },
            "capabilities": {
                "experimentalApi": true,
            }
        });

        let init_res = match self.request("initialize", Some(init_params)).await {
            Ok(v) => v,
            Err(e) => {
                self.diagnostics.record("handshake", &e.to_string());
                self.set_process_state(ProcessState::Failed, Some(e.to_string()))
                    .await;
                return Err(e);
            }
        };

        if let Err(e) = self.notify("initialized", None).await {
            self.set_process_state(ProcessState::Failed, Some(e.to_string()))
                .await;
            return Err(e);
        }

        let elapsed = started.elapsed().as_millis() as u64;
        *self.handshake_ms.write().await = Some(elapsed);
        *self.codex_home.write().await = init_res
            .get("codexHome")
            .and_then(|x| x.as_str())
            .map(redact_secrets);
        *self.platform_os.write().await = init_res
            .get("platformOs")
            .and_then(|x| x.as_str())
            .map(str::to_string);

        self.diagnostics.record(
            "handshake",
            &format!("Initialized App Server in {elapsed}ms"),
        );
        self.set_process_state(ProcessState::Ready, None).await;
        self.status().await
    }

    async fn handle_line(
        line: &str,
        correlation: &RpcCorrelation,
        pending_approvals: &Mutex<HashMap<String, PendingApproval>>,
        channel_ref: &RwLock<Option<Channel<StreamEvent>>>,
        stdin_tx: &mpsc::Sender<String>,
        diag: &DiagnosticCollector,
    ) {
        let msg = match parse_incoming_line(line) {
            Ok(m) => m,
            Err(e) => {
                diag.record("protocol", &format!("Unparseable JSONL line: {e}"));
                return;
            }
        };

        match msg {
            IncomingMessage::Response { id, result } => {
                if let Err(e) = correlation.resolve(&id, result).await {
                    diag.record("rpc", &e.to_string());
                }
            }
            IncomingMessage::Notification { method, params } => {
                let events = adapt_notification(&method, &params);
                for ev in &events {
                    match ev {
                        StreamEvent::ApprovalResolved { request_id, .. } => {
                            pending_approvals.lock().await.remove(request_id);
                        }
                        StreamEvent::TurnCompleted {
                            thread_id, turn, ..
                        } => {
                            pending_approvals.lock().await.retain(|_, p| {
                                !(p.thread_id == *thread_id && p.turn_id == turn.id)
                            });
                        }
                        _ => {}
                    }
                }
                if let Some(chan) = channel_ref.read().await.as_ref() {
                    for ev in events {
                        let _ = chan.send(ev);
                    }
                }
            }
            IncomingMessage::ServerRequest { id, method, params } => {
                let req_key = id.to_string();
                let adapted = adapt_server_request(req_key.clone(), &method, &params);
                if let Some(approval) = adapted {
                    pending_approvals.lock().await.insert(
                        req_key,
                        PendingApproval {
                            rpc_id: id,
                            method,
                            thread_id: approval.thread_id.clone(),
                            turn_id: approval.turn_id.clone(),
                            proposed_execpolicy: params.get("proposedExecpolicyAmendment").cloned(),
                            proposed_network_policies: params
                                .get("proposedNetworkPolicyAmendments")
                                .cloned(),
                        },
                    );
                    if let Some(chan) = channel_ref.read().await.as_ref() {
                        let _ = chan.send(StreamEvent::ApprovalRequested { approval });
                    }
                } else {
                    diag.record(
                        "server_request",
                        &format!("Unsupported server request method: {method}"),
                    );
                    let err_resp = OutgoingResponse {
                        id,
                        result: None,
                        error: Some(RpcErrorObject {
                            code: -32601,
                            message: format!("Unsupported client request: {method}"),
                            data: None,
                        }),
                    };
                    if let Ok(json) = serde_json::to_string(&err_resp) {
                        let _ = stdin_tx.send(json).await;
                    }
                }
            }
        }
    }

    pub async fn restart(&self) -> Result<CodexStatus, AppError> {
        let _lifecycle = self.lifecycle_lock.lock().await;
        self.set_process_state(ProcessState::Restarting, None).await;
        self.shutdown_locked(false).await;
        self.start_locked().await
    }

    pub async fn shutdown(&self) {
        let _lifecycle = self.lifecycle_lock.lock().await;
        self.shutdown_locked(true).await;
    }

    async fn shutdown_locked(&self, emit_stopped: bool) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        let prev = *self.state.read().await;
        if emit_stopped && prev != ProcessState::Stopped {
            *self.state.write().await = ProcessState::Stopped;
        }
        self.correlation.cancel_all("App Server stopped").await;
        self.pending_approvals.lock().await.clear();
        let active_opt = self.active.lock().await.take();
        if let Some(mut active) = active_opt {
            drop(active.stdin_tx);
            active.stdout_task.abort();
            active.stderr_task.abort();
            let _ = active.child.kill().await;
            let _ = active.child.wait().await;
        }
        if emit_stopped && prev != ProcessState::Stopped {
            self.emit(StreamEvent::ProcessStateChanged {
                state: ProcessState::Stopped,
                reason: None,
            })
            .await;
        }
    }

    async fn send_raw(&self, payload: String) -> Result<(), AppError> {
        let tx = {
            let guard = self.active.lock().await;
            guard
                .as_ref()
                .map(|a| a.stdin_tx.clone())
                .ok_or_else(|| AppError::Process("App Server is not running".to_string()))?
        };
        tx.send(payload).await.map_err(|_| {
            AppError::Process("Failed to queue message to App Server stdin".to_string())
        })
    }

    async fn notify(&self, method: &str, params: Option<Value>) -> Result<(), AppError> {
        let msg = OutgoingNotification {
            method: method.to_string(),
            params,
        };
        let json = serde_json::to_string(&msg)?;
        self.send_raw(json).await
    }

    async fn request(&self, method: &str, params: Option<Value>) -> Result<Value, AppError> {
        let (id, rx) = self.correlation.register().await;
        let msg = OutgoingRequest {
            id: id.clone(),
            method: method.to_string(),
            params,
        };
        let json = serde_json::to_string(&msg)?;
        if let Err(e) = self.send_raw(json).await {
            self.correlation.cancel(&id).await;
            return Err(e);
        }

        match tokio::time::timeout(Duration::from_millis(RPC_TIMEOUT_MS), rx).await {
            Ok(Ok(Ok(value))) => Ok(value),
            Ok(Ok(Err(rpc_err))) => Err(AppError::Protocol {
                code: rpc_err.code,
                message: rpc_err.message,
            }),
            Ok(Err(_)) => Err(AppError::Process(
                "Response channel closed before reply".to_string(),
            )),
            Err(_) => {
                self.correlation.cancel(&id).await;
                Err(AppError::Timeout(RPC_TIMEOUT_MS))
            }
        }
    }

    async fn ensure_ready(&self) -> Result<(), AppError> {
        let state = *self.state.read().await;
        if state != ProcessState::Ready {
            self.start().await?;
        }
        Ok(())
    }

    pub async fn cached_status(&self) -> CodexStatus {
        let discovered = self.discovered.read().await.clone();
        let state = *self.state.read().await;
        CodexStatus {
            installed: discovered.is_some(),
            binary_path: discovered
                .as_ref()
                .map(|d| d.binary_path.display().to_string()),
            version: discovered.as_ref().map(|d| d.version.clone()),
            app_server_available: discovered.as_ref().is_some_and(|d| d.app_server_available),
            process_state: state,
            codex_home: self.codex_home.read().await.clone(),
            platform_os: self.platform_os.read().await.clone(),
            account_summary: None,
            last_error: self.last_error.read().await.clone(),
            handshake_duration_ms: *self.handshake_ms.read().await,
        }
    }

    pub async fn status(&self) -> Result<CodexStatus, AppError> {
        let override_path = self.binary_override.read().await.clone();
        let discovered = if let Some(d) = self.discovered.read().await.clone() {
            Some(d)
        } else {
            let probed = probe_codex(override_path.as_deref()).await.ok();
            if let Some(ref d) = probed {
                *self.discovered.write().await = Some(d.clone());
            }
            probed
        };

        let state = *self.state.read().await;
        let account_summary = if state == ProcessState::Ready {
            self.read_account().await.ok()
        } else {
            None
        };

        Ok(CodexStatus {
            installed: discovered.is_some(),
            binary_path: discovered
                .as_ref()
                .map(|d| d.binary_path.display().to_string()),
            version: discovered.as_ref().map(|d| d.version.clone()),
            app_server_available: discovered.as_ref().is_some_and(|d| d.app_server_available),
            process_state: state,
            codex_home: self.codex_home.read().await.clone(),
            platform_os: self.platform_os.read().await.clone(),
            account_summary,
            last_error: self.last_error.read().await.clone(),
            handshake_duration_ms: *self.handshake_ms.read().await,
        })
    }

    pub async fn read_account(&self) -> Result<AccountSummary, AppError> {
        let val = self
            .request("account/read", Some(json!({ "refreshToken": false })))
            .await?;
        Ok(parse_account_summary(&val))
    }

    pub async fn list_models(&self) -> Result<Vec<ModelOption>, AppError> {
        self.ensure_ready().await?;
        let mut all = Vec::new();
        let mut cursor: Option<String> = None;
        let mut seen_cursors = HashSet::new();
        for _ in 0..MAX_MODEL_PAGES {
            let params = json!({
                "cursor": cursor,
                "limit": 100,
                "includeHidden": false
            });
            let val = self.request("model/list", Some(params)).await?;
            let (page, next) = parse_model_list(&val);
            all.extend(page);
            match next {
                Some(ref next_cursor)
                    if !next_cursor.is_empty() && seen_cursors.insert(next_cursor.clone()) =>
                {
                    cursor = Some(next_cursor.clone());
                }
                _ => break,
            }
        }
        Ok(all)
    }

    pub async fn list_threads(
        &self,
        cwd: Option<String>,
        search_term: Option<String>,
        archived: Option<bool>,
        cursor: Option<String>,
        limit: Option<u32>,
    ) -> Result<ThreadPage, AppError> {
        self.ensure_ready().await?;
        let params = json!({
            "cwd": cwd,
            "searchTerm": search_term,
            "archived": archived,
            "cursor": cursor,
            "limit": limit.unwrap_or(30),
            "sortKey": "updated_at",
            "sortDirection": "desc"
        });
        let val = self.request("thread/list", Some(params)).await?;
        Ok(parse_thread_list(&val))
    }

    pub async fn start_thread(
        &self,
        cwd: String,
        model: Option<String>,
        approval_policy: Option<String>,
        sandbox: Option<String>,
    ) -> Result<ThreadDetail, AppError> {
        self.ensure_ready().await?;
        let params = json!({
            "cwd": cwd,
            "model": model,
            "approvalPolicy": approval_policy,
            "sandbox": sandbox,
            "serviceName": "codex-desktop-ui"
        });
        let val = self.request("thread/start", Some(params)).await?;
        Ok(parse_thread_detail(&val))
    }

    async fn hydrate_turns_if_needed(&self, raw: &Value, mut detail: ThreadDetail) -> ThreadDetail {
        if thread_needs_hydration(raw) && !detail.summary.id.is_empty() {
            let mut full_turns = Vec::new();
            let mut cursor: Option<String> = None;
            for _ in 0..20 {
                match self
                    .list_thread_turns(detail.summary.id.clone(), cursor.clone(), Some(50))
                    .await
                {
                    Ok((turns, next)) => {
                        full_turns.extend(turns);
                        if next.is_none() {
                            break;
                        }
                        cursor = next;
                    }
                    Err(_) => break,
                }
            }
            if !full_turns.is_empty() {
                detail.turns = full_turns;
            }
        }
        detail
    }

    pub async fn read_thread(
        &self,
        thread_id: String,
        include_turns: bool,
    ) -> Result<ThreadDetail, AppError> {
        self.ensure_ready().await?;
        let params = json!({
            "threadId": thread_id,
            "includeTurns": include_turns,
        });
        let val = self.request("thread/read", Some(params)).await?;
        let detail = parse_thread_detail(&val);
        if include_turns {
            Ok(self.hydrate_turns_if_needed(&val, detail).await)
        } else {
            Ok(detail)
        }
    }

    pub async fn resume_thread(
        &self,
        thread_id: String,
        cwd: Option<String>,
        model: Option<String>,
        approval_policy: Option<String>,
        sandbox: Option<String>,
    ) -> Result<ThreadDetail, AppError> {
        self.ensure_ready().await?;
        let params = json!({
            "threadId": thread_id,
            "cwd": cwd,
            "model": model,
            "approvalPolicy": approval_policy,
            "sandbox": sandbox,
            "excludeTurns": false
        });
        let val = self.request("thread/resume", Some(params)).await?;
        let detail = parse_thread_detail(&val);
        Ok(self.hydrate_turns_if_needed(&val, detail).await)
    }

    pub async fn list_thread_turns(
        &self,
        thread_id: String,
        cursor: Option<String>,
        limit: Option<u32>,
    ) -> Result<(Vec<TurnRecord>, Option<String>), AppError> {
        self.ensure_ready().await?;
        let params = json!({
            "threadId": thread_id,
            "cursor": cursor,
            "limit": limit.unwrap_or(20),
            "includeItems": true
        });
        let val = self.request("thread/turns/list", Some(params)).await?;
        let turns = val
            .get("data")
            .and_then(|x| x.as_array())
            .map(|arr| arr.iter().map(parse_turn_record).collect())
            .unwrap_or_default();
        let next = val
            .get("nextCursor")
            .and_then(|x| x.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        Ok((turns, next))
    }

    pub async fn fork_thread(
        &self,
        thread_id: String,
        cwd: Option<String>,
    ) -> Result<ThreadDetail, AppError> {
        self.ensure_ready().await?;
        let params = json!({
            "threadId": thread_id,
            "cwd": cwd,
        });
        let val = self.request("thread/fork", Some(params)).await?;
        Ok(parse_thread_detail(&val))
    }

    pub async fn rename_thread(&self, thread_id: String, name: String) -> Result<(), AppError> {
        self.ensure_ready().await?;
        let params = json!({
            "threadId": thread_id,
            "name": name,
        });
        self.request("thread/name/set", Some(params)).await?;
        Ok(())
    }

    pub async fn archive_thread(&self, thread_id: String, archive: bool) -> Result<(), AppError> {
        self.ensure_ready().await?;
        let method = if archive {
            "thread/archive"
        } else {
            "thread/unarchive"
        };
        self.request(method, Some(json!({ "threadId": thread_id })))
            .await?;
        Ok(())
    }

    pub async fn delete_thread(&self, thread_id: String) -> Result<(), AppError> {
        self.ensure_ready().await?;
        self.request("thread/delete", Some(json!({ "threadId": thread_id })))
            .await?;
        Ok(())
    }

    pub async fn call_rpc(&self, method: String, params: Option<Value>) -> Result<Value, AppError> {
        if !is_allowed_rpc_method(&method) {
            return Err(AppError::InvalidState(format!(
                "RPC method is not in the allowed App Server surface: {method}"
            )));
        }
        self.ensure_ready().await?;
        self.request(&method, params).await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn start_turn(
        &self,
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
        self.ensure_ready().await?;
        let input = build_user_input(&text, attachments);
        let params = json!({
            "threadId": thread_id,
            "input": input,
            "cwd": cwd,
            "model": model,
            "effort": effort,
            "approvalPolicy": approval_policy,
            "serviceTier": service_tier,
            "outputSchema": output_schema,
        });
        let val = self.request("turn/start", Some(params)).await?;
        let turn_val = val.get("turn").unwrap_or(&val);
        Ok(parse_turn_record(turn_val))
    }

    pub async fn steer_turn(
        &self,
        thread_id: String,
        expected_turn_id: String,
        text: String,
        attachments: Vec<UserInputAttachment>,
    ) -> Result<(), AppError> {
        self.ensure_ready().await?;
        let input = build_user_input(&text, attachments);
        let params = json!({
            "threadId": thread_id,
            "expectedTurnId": expected_turn_id,
            "input": input,
        });
        self.request("turn/steer", Some(params)).await?;
        Ok(())
    }

    pub async fn interrupt_turn(&self, thread_id: String, turn_id: String) -> Result<(), AppError> {
        self.ensure_ready().await?;
        self.request(
            "turn/interrupt",
            Some(json!({
                "threadId": thread_id,
                "turnId": turn_id,
            })),
        )
        .await?;
        Ok(())
    }

    pub async fn respond_approval(
        &self,
        request_id: String,
        decision: ApprovalDecisionInput,
    ) -> Result<(), AppError> {
        let pending = self
            .pending_approvals
            .lock()
            .await
            .get(&request_id)
            .cloned()
            .ok_or_else(|| AppError::ApprovalNotFound(request_id.clone()))?;

        let (result_payload, resolved_status) = match (&pending.method[..], decision) {
            (
                "item/commandExecution/requestApproval" | "execCommandApproval",
                ApprovalDecisionInput::Command { decision },
            ) => {
                let status = match decision.as_str() {
                    "decline" => ApprovalStatus::Declined,
                    "cancel" => ApprovalStatus::Cancelled,
                    _ => ApprovalStatus::Approved,
                };
                let payload = match decision.as_str() {
                    "acceptWithExecpolicyAmendment" => {
                        if let Some(amendment) = pending.proposed_execpolicy.clone() {
                            json!({
                                "decision": {
                                    "acceptWithExecpolicyAmendment": {
                                        "execpolicy_amendment": amendment
                                    }
                                }
                            })
                        } else {
                            json!({ "decision": "accept" })
                        }
                    }
                    "applyNetworkPolicyAmendment" => {
                        if let Some(first) = pending
                            .proposed_network_policies
                            .as_ref()
                            .and_then(|v| v.as_array())
                            .and_then(|a| a.first())
                        {
                            json!({
                                "decision": {
                                    "applyNetworkPolicyAmendment": {
                                        "network_policy_amendment": first
                                    }
                                }
                            })
                        } else {
                            json!({ "decision": "accept" })
                        }
                    }
                    other => json!({ "decision": other }),
                };
                (payload, status)
            }
            (
                "item/fileChange/requestApproval" | "applyPatchApproval",
                ApprovalDecisionInput::FileChange { decision },
            ) => {
                let status = match decision.as_str() {
                    "decline" => ApprovalStatus::Declined,
                    "cancel" => ApprovalStatus::Cancelled,
                    _ => ApprovalStatus::Approved,
                };
                (json!({ "decision": decision }), status)
            }
            (
                "item/permissions/requestApproval",
                ApprovalDecisionInput::Permissions { permissions, scope },
            ) => {
                let granted = permissions.as_object().is_some_and(|m| !m.is_empty());
                let status = if granted {
                    ApprovalStatus::Approved
                } else {
                    ApprovalStatus::Declined
                };
                (
                    json!({
                        "permissions": permissions,
                        "scope": scope
                    }),
                    status,
                )
            }
            ("item/tool/requestUserInput", ApprovalDecisionInput::UserInput { answers }) => {
                (json!({ "answers": answers }), ApprovalStatus::Approved)
            }
            (
                "mcpServer/elicitation/request",
                ApprovalDecisionInput::McpElicitation { action, content },
            ) => {
                let status = match action.as_str() {
                    "decline" => ApprovalStatus::Declined,
                    "cancel" => ApprovalStatus::Cancelled,
                    _ => ApprovalStatus::Approved,
                };
                (
                    json!({
                        "action": action,
                        "content": content,
                        "_meta": null
                    }),
                    status,
                )
            }
            (
                "item/tool/call",
                ApprovalDecisionInput::DynamicToolCall {
                    success,
                    output_text,
                },
            ) => {
                let status = if success {
                    ApprovalStatus::Approved
                } else {
                    ApprovalStatus::Declined
                };
                (
                    json!({
                        "contentItems": [{ "type": "inputText", "text": output_text }],
                        "success": success
                    }),
                    status,
                )
            }
            _ => {
                return Err(AppError::InvalidState(format!(
                    "Mismatched approval response for method {}",
                    pending.method
                )));
            }
        };

        let resp = OutgoingResponse {
            id: pending.rpc_id,
            result: Some(result_payload),
            error: None,
        };
        let json = serde_json::to_string(&resp)?;
        self.send_raw(json).await?;
        self.pending_approvals.lock().await.remove(&request_id);

        self.emit(StreamEvent::ApprovalResolved {
            request_id,
            thread_id: pending.thread_id,
            status: resolved_status,
        })
        .await;

        Ok(())
    }
}

fn build_user_input(text: &str, attachments: Vec<UserInputAttachment>) -> Vec<Value> {
    let mut input = Vec::new();
    if !text.is_empty() {
        input.push(json!({
            "type": "text",
            "text": text,
            "text_elements": []
        }));
    }
    for att in attachments {
        match att.kind.as_str() {
            "localImage" => input.push(json!({
                "type": "localImage",
                "path": att.path,
            })),
            "image" => input.push(json!({
                "type": "image",
                "url": att.path,
            })),
            "localAudio" => input.push(json!({
                "type": "localAudio",
                "path": att.path,
            })),
            "audio" => input.push(json!({
                "type": "audio",
                "url": att.path,
            })),
            "skill" => input.push(json!({
                "type": "skill",
                "name": att.name.unwrap_or_else(|| att.path.clone()),
                "path": att.path,
            })),
            "mention" => input.push(json!({
                "type": "mention",
                "name": att.name.unwrap_or_else(|| att.path.clone()),
                "path": att.path,
            })),
            _ => {}
        }
    }
    input
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_rpc_allowlist() {
        assert!(is_allowed_rpc_method("review/start"));
        assert!(is_allowed_rpc_method("fuzzyFileSearch"));
        assert!(is_allowed_rpc_method("mcpServerStatus/list"));
        assert!(!is_allowed_rpc_method("arbitrary/shell"));
        assert!(!is_allowed_rpc_method(""));
    }

    #[test]
    fn parses_model_and_thread_payloads() {
        let model_json = json!({
            "data": [
                {
                    "id": "gpt-5.4",
                    "model": "gpt-5.4",
                    "displayName": "GPT-5.4",
                    "description": "Flagship coding model",
                    "hidden": false,
                    "isDefault": true,
                    "defaultReasoningEffort": "medium",
                    "supportedReasoningEfforts": [
                        { "reasoningEffort": "low", "description": "Fast" },
                        { "reasoningEffort": "medium", "description": "Balanced" },
                        { "reasoningEffort": "high", "description": "Deep" }
                    ],
                    "inputModalities": ["text", "image"]
                }
            ],
            "nextCursor": null
        });
        let (models, next) = parse_model_list(&model_json);
        assert!(next.is_none());
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].display_name, "GPT-5.4");
        assert_eq!(models[0].supported_reasoning_efforts.len(), 3);

        let err = RpcErrorObject {
            code: -32600,
            message: "Invalid request".to_string(),
            data: None,
        };
        assert_eq!(err.code, -32600);
    }
}
