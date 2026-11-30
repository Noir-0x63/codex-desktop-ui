use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

use crate::diagnostics::redact_secrets;
use crate::domain::{
    AccountSummary, ActivityEntry, ActivityVerbosity, ApprovalPayload, ApprovalRequest,
    ApprovalStatus, FileChangeEntry, ModelOption, PlanStepEntry, QuestionOptionEntry,
    ReasoningEffortOption, StreamEvent, ThreadDetail, ThreadPage, ThreadState, ThreadSummary,
    TokenUsageSummary, TurnItem, TurnRecord, TurnState, UserInputQuestionEntry,
};

static SYNTHETIC_SEQ: AtomicU64 = AtomicU64::new(1);

fn next_synthetic_id(prefix: &str) -> String {
    let seq = SYNTHETIC_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}-{seq}")
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn str_field(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(|x| x.as_str()).map(str::to_string)
}

fn i64_field(v: &Value, key: &str) -> Option<i64> {
    v.get(key).and_then(|x| x.as_i64())
}

fn extract_text_vec(v: &Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|elem| {
                    elem.as_str()
                        .map(str::to_string)
                        .or_else(|| str_field(elem, "text"))
                        .or_else(|| str_field(elem, "summary"))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn extract_command_string(v: &Value) -> String {
    str_field(v, "command").unwrap_or_else(|| {
        v.get("command")
            .and_then(|c| c.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|s| s.as_str())
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .unwrap_or_default()
    })
}

pub fn parse_account_summary(v: &Value) -> AccountSummary {
    let requires_openai_auth = v
        .get("requiresOpenaiAuth")
        .and_then(|x| x.as_bool())
        .unwrap_or(false);
    let account = v.get("account");
    match account {
        Some(acc) if !acc.is_null() => {
            let auth_mode = str_field(acc, "type");
            let email = str_field(acc, "email");
            let plan_type = str_field(acc, "planType");
            AccountSummary {
                auth_mode,
                email,
                plan_type,
                requires_openai_auth,
            }
        }
        _ => AccountSummary {
            auth_mode: None,
            email: None,
            plan_type: None,
            requires_openai_auth,
        },
    }
}

pub fn parse_model_list(v: &Value) -> (Vec<ModelOption>, Option<String>) {
    let next_cursor = str_field(v, "nextCursor").filter(|s| !s.is_empty());
    let mut models = Vec::new();
    if let Some(arr) = v.get("data").and_then(|x| x.as_array()) {
        for item in arr {
            let hidden = item
                .get("hidden")
                .and_then(|x| x.as_bool())
                .unwrap_or(false);
            if hidden {
                continue;
            }
            let id = str_field(item, "id").unwrap_or_default();
            let model = str_field(item, "model").unwrap_or_else(|| id.clone());
            let display_name = str_field(item, "displayName").unwrap_or_else(|| model.clone());
            let description = str_field(item, "description").unwrap_or_default();
            let is_default = item
                .get("isDefault")
                .and_then(|x| x.as_bool())
                .unwrap_or(false);
            let default_reasoning_effort =
                str_field(item, "defaultReasoningEffort").unwrap_or_else(|| "medium".to_string());

            let supported_reasoning_efforts = item
                .get("supportedReasoningEfforts")
                .and_then(|x| x.as_array())
                .map(|efforts| {
                    efforts
                        .iter()
                        .filter_map(|e| {
                            let effort = str_field(e, "reasoningEffort")
                                .or_else(|| str_field(e, "effort"))?;
                            let desc = str_field(e, "description").unwrap_or_default();
                            Some(ReasoningEffortOption {
                                effort,
                                description: desc,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();

            let input_modalities = item
                .get("inputModalities")
                .and_then(|x| x.as_array())
                .map(|mods| {
                    mods.iter()
                        .filter_map(|m| m.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_else(|| vec!["text".to_string()]);

            let supports_multi_agent = item.get("multiAgentVersion").is_some_and(|m| !m.is_null());
            let default_service_tier = str_field(item, "defaultServiceTier");
            let service_tiers = item
                .get("serviceTiers")
                .and_then(|x| x.as_array())
                .map(|tiers| {
                    tiers
                        .iter()
                        .filter_map(|t| {
                            t.as_str()
                                .map(str::to_string)
                                .or_else(|| str_field(t, "id"))
                                .or_else(|| str_field(t, "tier"))
                        })
                        .collect()
                })
                .unwrap_or_default();

            models.push(ModelOption {
                id,
                model,
                display_name,
                description,
                is_default,
                default_reasoning_effort,
                supported_reasoning_efforts,
                input_modalities,
                supports_multi_agent,
                default_service_tier,
                service_tiers,
            });
        }
    }
    (models, next_cursor)
}

pub fn parse_thread_state(status: &Value) -> ThreadState {
    if let Some(s) = status.as_str() {
        return match s {
            "active" => ThreadState::Active,
            "idle" => ThreadState::Idle,
            "notLoaded" => ThreadState::Unloaded,
            "archived" => ThreadState::Archived,
            "systemError" => ThreadState::Error,
            _ => ThreadState::Idle,
        };
    }
    if let Some(t) = str_field(status, "type") {
        return match t.as_str() {
            "active" => ThreadState::Active,
            "idle" => ThreadState::Idle,
            "notLoaded" => ThreadState::Unloaded,
            "systemError" => ThreadState::Error,
            _ => ThreadState::Idle,
        };
    }
    ThreadState::Idle
}

pub fn parse_thread_summary(v: &Value) -> ThreadSummary {
    let id = str_field(v, "id").unwrap_or_default();
    let name = str_field(v, "name");
    let preview = str_field(v, "preview").unwrap_or_default();
    let cwd = str_field(v, "cwd").unwrap_or_default();
    let model = str_field(v, "model");
    let model_provider = str_field(v, "modelProvider").unwrap_or_else(|| "openai".to_string());
    let reasoning_effort = str_field(v, "reasoningEffort");
    let created_at = i64_field(v, "createdAt").unwrap_or(0);
    let updated_at = i64_field(v, "updatedAt").unwrap_or(created_at);
    let state = v
        .get("status")
        .map(parse_thread_state)
        .unwrap_or(ThreadState::Idle);
    let parent_thread_id = str_field(v, "parentThreadId");
    let forked_from_id = str_field(v, "forkedFromId");
    let agent_nickname = str_field(v, "agentNickname");
    let agent_role = str_field(v, "agentRole");
    let source_kind = v
        .get("source")
        .and_then(|s| {
            s.as_str()
                .map(str::to_string)
                .or_else(|| str_field(s, "type"))
        })
        .unwrap_or_else(|| "appServer".to_string());
    let section_id = v.get("section").and_then(|s| str_field(s, "id"));
    let section_name = v.get("section").and_then(|s| str_field(s, "name"));

    ThreadSummary {
        id,
        name,
        preview,
        cwd,
        model,
        model_provider,
        reasoning_effort,
        created_at,
        updated_at,
        state,
        parent_thread_id,
        forked_from_id,
        agent_nickname,
        agent_role,
        source_kind,
        section_id,
        section_name,
    }
}

pub fn parse_thread_list(v: &Value) -> ThreadPage {
    let next_cursor = str_field(v, "nextCursor").filter(|s| !s.is_empty());
    let threads = v
        .get("data")
        .and_then(|x| x.as_array())
        .map(|arr| arr.iter().map(parse_thread_summary).collect())
        .unwrap_or_default();
    ThreadPage {
        threads,
        next_cursor,
    }
}

pub fn parse_turn_state(status: Option<&str>) -> TurnState {
    match status {
        Some("inProgress") | Some("in_progress") | Some("running") => TurnState::Running,
        Some("waitingApproval") | Some("waiting_approval") => TurnState::WaitingApproval,
        Some("completed") => TurnState::Completed,
        Some("interrupted") => TurnState::Interrupted,
        Some("failed") => TurnState::Failed,
        _ => TurnState::Pending,
    }
}

pub fn parse_thread_item(v: &Value) -> TurnItem {
    let item_type = str_field(v, "type").unwrap_or_else(|| "unknown".to_string());
    let id = str_field(v, "id").unwrap_or_else(|| next_synthetic_id("item"));
    let started_at_ms = i64_field(v, "startedAtMs");
    let completed_at_ms = i64_field(v, "completedAtMs");

    match item_type.as_str() {
        "userMessage" => {
            let mut text_parts = Vec::new();
            let mut attachments = Vec::new();
            if let Some(content) = v.get("content").and_then(|x| x.as_array()) {
                for c in content {
                    match str_field(c, "type").as_deref() {
                        Some("text") => {
                            if let Some(t) = str_field(c, "text") {
                                text_parts.push(t);
                            }
                        }
                        Some("localImage") | Some("image") => {
                            if let Some(p) = str_field(c, "path").or_else(|| str_field(c, "url")) {
                                attachments.push(p);
                            }
                        }
                        Some("localAudio") | Some("audio") => {
                            if let Some(p) = str_field(c, "path").or_else(|| str_field(c, "url")) {
                                attachments.push(p);
                            }
                        }
                        Some("mention") | Some("skill") => {
                            if let Some(n) = str_field(c, "name") {
                                attachments.push(format!("@{n}"));
                            }
                        }
                        _ => {}
                    }
                }
            }
            TurnItem::UserMessage {
                id,
                text: text_parts.join("\n"),
                attachments,
                started_at_ms,
            }
        }
        "agentMessage" => TurnItem::AgentMessage {
            id,
            text: str_field(v, "text").unwrap_or_default(),
            phase: str_field(v, "phase"),
            started_at_ms,
            completed_at_ms,
        },
        "hookPrompt" => {
            let fragments = v
                .get("fragments")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|f| {
                            str_field(f, "text").or_else(|| f.as_str().map(str::to_string))
                        })
                        .collect()
                })
                .unwrap_or_default();
            TurnItem::HookPrompt { id, fragments }
        }
        "reasoning" => TurnItem::Reasoning {
            id,
            summary: extract_text_vec(v, "summary"),
            content: extract_text_vec(v, "content"),
            started_at_ms,
            completed_at_ms,
        },
        "plan" => TurnItem::Plan {
            id,
            text: str_field(v, "text").unwrap_or_default(),
            started_at_ms,
            completed_at_ms,
        },
        "commandExecution" => TurnItem::CommandExecution {
            id,
            command: extract_command_string(v),
            cwd: str_field(v, "cwd").unwrap_or_default(),
            process_id: str_field(v, "processId"),
            status: str_field(v, "status").unwrap_or_else(|| "inProgress".to_string()),
            output: str_field(v, "aggregatedOutput").unwrap_or_default(),
            exit_code: v.get("exitCode").and_then(|x| x.as_i64()).map(|n| n as i32),
            duration_ms: i64_field(v, "durationMs"),
            started_at_ms,
            completed_at_ms,
        },
        "fileChange" => {
            let changes = v
                .get("changes")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .map(|c| {
                            let kind = c
                                .get("kind")
                                .and_then(|k| {
                                    k.as_str()
                                        .map(str::to_string)
                                        .or_else(|| str_field(k, "type"))
                                })
                                .unwrap_or_else(|| "update".to_string());
                            FileChangeEntry {
                                path: str_field(c, "path").unwrap_or_default(),
                                kind,
                                diff: str_field(c, "diff").unwrap_or_default(),
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            TurnItem::FileChange {
                id,
                status: str_field(v, "status").unwrap_or_else(|| "inProgress".to_string()),
                changes,
                started_at_ms,
                completed_at_ms,
            }
        }
        "mcpToolCall" => TurnItem::McpToolCall {
            id,
            server: str_field(v, "server").unwrap_or_default(),
            tool: str_field(v, "tool").unwrap_or_default(),
            status: str_field(v, "status").unwrap_or_else(|| "inProgress".to_string()),
            arguments: v.get("arguments").cloned().unwrap_or(Value::Null),
            result: v.get("result").cloned(),
            error: v
                .get("error")
                .and_then(|e| str_field(e, "message").or_else(|| e.as_str().map(str::to_string))),
            duration_ms: i64_field(v, "durationMs"),
        },
        "dynamicToolCall" => {
            let output = v.get("contentItems").and_then(|x| x.as_array()).map(|arr| {
                arr.iter()
                    .filter_map(|item| str_field(item, "text").or_else(|| Some(item.to_string())))
                    .collect::<Vec<_>>()
                    .join("\n")
            });
            TurnItem::DynamicToolCall {
                id,
                namespace: str_field(v, "namespace"),
                tool: str_field(v, "tool").unwrap_or_default(),
                status: str_field(v, "status").unwrap_or_else(|| "inProgress".to_string()),
                arguments: v.get("arguments").cloned().unwrap_or(Value::Null),
                success: v.get("success").and_then(|x| x.as_bool()),
                output,
                duration_ms: i64_field(v, "durationMs"),
            }
        }
        "functionCallOutput" => {
            let out_str = v
                .get("output")
                .map(|o| {
                    o.as_str()
                        .map(str::to_string)
                        .unwrap_or_else(|| o.to_string())
                })
                .unwrap_or_default();
            TurnItem::FunctionCallOutput {
                id,
                name: str_field(v, "name").unwrap_or_default(),
                namespace: str_field(v, "namespace"),
                output: out_str,
            }
        }
        "collabAgentToolCall" => TurnItem::CollabAgentCall {
            id,
            tool: str_field(v, "tool").unwrap_or_else(|| "collab".to_string()),
            status: str_field(v, "status").unwrap_or_else(|| "inProgress".to_string()),
            sender_thread_id: str_field(v, "senderThreadId").unwrap_or_default(),
            receiver_thread_ids: v
                .get("receiverThreadIds")
                .and_then(|x| x.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|s| s.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default(),
            prompt: str_field(v, "prompt"),
            model: str_field(v, "model"),
        },
        "subAgentActivity" => TurnItem::SubAgentActivity {
            id,
            kind_label: str_field(v, "kind").unwrap_or_else(|| "activity".to_string()),
            agent_thread_id: str_field(v, "agentThreadId").unwrap_or_default(),
            agent_path: str_field(v, "agentPath").unwrap_or_default(),
            model: str_field(v, "model"),
            reasoning_effort: str_field(v, "reasoningEffort"),
        },
        "webSearch" => TurnItem::WebSearch {
            id,
            query: str_field(v, "query").unwrap_or_default(),
            action: v.get("action").filter(|val| !val.is_null()).cloned(),
            results: v.get("results").and_then(|val| val.as_array()).cloned(),
        },
        "imageView" => TurnItem::ImageView {
            id,
            path: str_field(v, "path").unwrap_or_default(),
        },
        "imageGeneration" => TurnItem::ImageGeneration {
            id,
            status: str_field(v, "status").unwrap_or_else(|| "inProgress".to_string()),
            revised_prompt: str_field(v, "revisedPrompt"),
            result: str_field(v, "result"),
            saved_path: str_field(v, "savedPath"),
        },
        "sleep" => TurnItem::Sleep {
            id,
            duration_ms: i64_field(v, "durationMs"),
            status: str_field(v, "status"),
        },
        "enteredReviewMode" => TurnItem::ReviewMode {
            id,
            entered: true,
            review: str_field(v, "review").unwrap_or_default(),
        },
        "exitedReviewMode" => TurnItem::ReviewMode {
            id,
            entered: false,
            review: str_field(v, "review").unwrap_or_default(),
        },
        "contextCompaction" => TurnItem::ContextCompaction { id },
        _ => TurnItem::UnknownItem {
            id,
            raw_type: item_type,
            payload: v.clone(),
        },
    }
}

pub fn parse_turn_record(v: &Value) -> TurnRecord {
    let id = str_field(v, "id").unwrap_or_default();
    let root_turn_id = str_field(v, "rootTurnId");
    let state = parse_turn_state(v.get("status").and_then(|s| s.as_str()));
    let items = v
        .get("items")
        .and_then(|x| x.as_array())
        .map(|arr| arr.iter().map(parse_thread_item).collect())
        .unwrap_or_default();
    let diff = str_field(v, "diff");
    let plan_steps = v
        .get("plan")
        .and_then(|x| x.as_array())
        .map(|arr| {
            arr.iter()
                .map(|s| PlanStepEntry {
                    step: str_field(s, "step").unwrap_or_default(),
                    status: str_field(s, "status").unwrap_or_else(|| "pending".to_string()),
                })
                .collect()
        })
        .unwrap_or_default();
    let plan_explanation = str_field(v, "planExplanation");
    let error_message = v
        .get("error")
        .and_then(|e| str_field(e, "message").or_else(|| e.as_str().map(str::to_string)))
        .map(|msg| redact_secrets(&msg));
    TurnRecord {
        id,
        root_turn_id,
        state,
        items,
        diff,
        plan_steps,
        plan_explanation,
        error_message,
        started_at: i64_field(v, "startedAt"),
        completed_at: i64_field(v, "completedAt"),
        duration_ms: i64_field(v, "durationMs"),
    }
}

pub fn parse_thread_detail(v: &Value) -> ThreadDetail {
    let thread_val = v.get("thread").unwrap_or(v);
    let summary = parse_thread_summary(thread_val);
    let turns = thread_val
        .get("turns")
        .and_then(|x| x.as_array())
        .map(|arr| arr.iter().map(parse_turn_record).collect())
        .unwrap_or_default();
    ThreadDetail { summary, turns }
}

pub fn thread_needs_hydration(v: &Value) -> bool {
    let thread_val = v.get("thread").unwrap_or(v);
    let Some(turns) = thread_val.get("turns").and_then(|x| x.as_array()) else {
        return false;
    };
    if turns.is_empty() {
        return false;
    }
    turns.iter().any(|turn| {
        let view = str_field(turn, "itemsView");
        view.as_deref() == Some("notLoaded") || view.as_deref() == Some("summary")
    })
}

struct ActivityLogSpec<'a> {
    thread_id: String,
    turn_id: Option<String>,
    item_id: Option<String>,
    category: &'a str,
    level: ActivityVerbosity,
    title: String,
    detail: Option<String>,
    status: &'a str,
    experimental: bool,
}

fn log_entry(spec: ActivityLogSpec<'_>) -> StreamEvent {
    StreamEvent::ActivityLogged {
        entry: ActivityEntry {
            id: next_synthetic_id("act"),
            thread_id: spec.thread_id,
            turn_id: spec.turn_id,
            item_id: spec.item_id,
            timestamp_ms: now_ms(),
            category: spec.category.to_string(),
            level: spec.level,
            title: spec.title,
            detail: spec.detail,
            status: spec.status.to_string(),
            experimental: spec.experimental,
            raw_payload: None,
        },
    }
}

pub fn adapt_notification(method: &str, params: &Value) -> Vec<StreamEvent> {
    let mut events = Vec::new();
    match method {
        "thread/started" => {
            if let Some(thread_val) = params.get("thread") {
                events.push(StreamEvent::ThreadStarted {
                    thread: parse_thread_summary(thread_val),
                });
            }
        }
        "thread/status/changed" => {
            if let Some(thread_id) = str_field(params, "threadId") {
                let state = params
                    .get("status")
                    .map(parse_thread_state)
                    .unwrap_or(ThreadState::Idle);
                events.push(StreamEvent::ThreadStatusChanged { thread_id, state });
            }
        }
        "thread/readState/changed" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id: None,
                item_id: None,
                category: "thread",
                level: ActivityVerbosity::Debug,
                title: "Read state updated".to_string(),
                detail: None,
                status: "updated",
                experimental: false,
            }));
        }
        "thread/name/updated" => {
            if let Some(thread_id) = str_field(params, "threadId") {
                events.push(StreamEvent::ThreadNameUpdated {
                    thread_id,
                    name: str_field(params, "name"),
                });
            }
        }
        "thread/archived" => {
            if let Some(thread_id) = str_field(params, "threadId") {
                events.push(StreamEvent::ThreadArchived {
                    thread_id,
                    archived: true,
                });
            }
        }
        "thread/unarchived" => {
            if let Some(thread_id) = str_field(params, "threadId") {
                events.push(StreamEvent::ThreadArchived {
                    thread_id,
                    archived: false,
                });
            }
        }
        "thread/deleted" => {
            if let Some(thread_id) = str_field(params, "threadId") {
                events.push(StreamEvent::ThreadDeleted { thread_id });
            }
        }
        "thread/closed" => {
            if let Some(thread_id) = str_field(params, "threadId") {
                events.push(StreamEvent::ThreadStatusChanged {
                    thread_id,
                    state: ThreadState::Unloaded,
                });
            }
        }
        "thread/reverted" => {
            if let Some(thread_id) = str_field(params, "threadId") {
                events.push(StreamEvent::ThreadReverted {
                    thread_id,
                    before_turn_id: str_field(params, "beforeTurnId"),
                });
            }
        }
        "thread/compacted" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId").unwrap_or_default();
            events.push(StreamEvent::ThreadCompacted {
                thread_id: thread_id.clone(),
                turn_id: turn_id.clone(),
            });
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id: Some(turn_id),
                item_id: None,
                category: "context",
                level: ActivityVerbosity::Normal,
                title: "Context compacted".to_string(),
                detail: None,
                status: "completed",
                experimental: false,
            }));
        }
        "thread/queue/changed" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            events.push(StreamEvent::ThreadQueueChanged {
                thread_id,
                queue: params.clone(),
            });
        }
        "thread/goal/updated" | "thread/goal/cleared" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            events.push(StreamEvent::ThreadGoalUpdated {
                thread_id,
                goal: if method == "thread/goal/cleared" {
                    Value::Null
                } else {
                    params.clone()
                },
            });
        }
        "thread/section/changed" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            events.push(StreamEvent::ThreadSectionChanged {
                thread_id,
                section: params.clone(),
            });
        }
        "thread/attachment/updated"
        | "thread/prediction/updated"
        | "project/changed"
        | "thread/project/updated"
        | "thread/environment/connected"
        | "thread/environment/disconnected"
        | "thread/settings/updated" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id: None,
                item_id: None,
                category: "thread",
                level: ActivityVerbosity::Detailed,
                title: method.to_string(),
                detail: None,
                status: "updated",
                experimental: false,
            }));
        }
        "skills/changed" => {
            events.push(StreamEvent::SkillsChanged);
        }
        "turn/started" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            if let Some(turn_val) = params.get("turn") {
                let turn = parse_turn_record(turn_val);
                let turn_id = turn.id.clone();
                events.push(StreamEvent::TurnStarted {
                    thread_id: thread_id.clone(),
                    turn,
                });
                events.push(log_entry(ActivityLogSpec {
                    thread_id,
                    turn_id: Some(turn_id),
                    item_id: None,
                    category: "turn",
                    level: ActivityVerbosity::Normal,
                    title: "Turn started".to_string(),
                    detail: None,
                    status: "running",
                    experimental: false,
                }));
            }
        }
        "turn/completed" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            if let Some(turn_val) = params.get("turn") {
                let turn = parse_turn_record(turn_val);
                let turn_id = turn.id.clone();
                let status_label = format!("{:?}", turn.state).to_lowercase();
                events.push(StreamEvent::TurnCompleted {
                    thread_id: thread_id.clone(),
                    turn,
                });
                events.push(log_entry(ActivityLogSpec {
                    thread_id,
                    turn_id: Some(turn_id),
                    item_id: None,
                    category: "turn",
                    level: ActivityVerbosity::Summary,
                    title: format!("Turn {status_label}"),
                    detail: None,
                    status: &status_label,
                    experimental: false,
                }));
            }
        }
        "turn/diff/updated" => {
            if let Some(diff) = str_field(params, "diff") {
                let thread_id = str_field(params, "threadId").unwrap_or_default();
                let turn_id = str_field(params, "turnId").unwrap_or_default();
                events.push(StreamEvent::TurnDiffUpdated {
                    thread_id,
                    turn_id,
                    diff,
                });
            }
        }
        "turn/plan/updated" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId").unwrap_or_default();
            let explanation = str_field(params, "explanation");
            let plan: Vec<PlanStepEntry> = params
                .get("plan")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .map(|s| PlanStepEntry {
                            step: str_field(s, "step").unwrap_or_default(),
                            status: str_field(s, "status").unwrap_or_else(|| "pending".to_string()),
                        })
                        .collect()
                })
                .unwrap_or_default();
            events.push(StreamEvent::TurnPlanUpdated {
                thread_id: thread_id.clone(),
                turn_id: turn_id.clone(),
                explanation,
                plan: plan.clone(),
            });
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id: Some(turn_id),
                item_id: None,
                category: "plan",
                level: ActivityVerbosity::Normal,
                title: format!("Plan updated ({} steps)", plan.len()),
                detail: None,
                status: "updated",
                experimental: false,
            }));
        }
        "hook/started" | "hook/completed" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId");
            let status = if method == "hook/started" {
                "running"
            } else {
                "completed"
            };
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id,
                item_id: None,
                category: "hook",
                level: ActivityVerbosity::Normal,
                title: format!("Hook {status}"),
                detail: str_field(params, "hookName").or_else(|| str_field(params, "event")),
                status,
                experimental: false,
            }));
        }
        "item/started" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId").unwrap_or_default();
            if let Some(item_val) = params.get("item") {
                let item = parse_thread_item(item_val);
                if let Some(entry) = activity_for_item(&thread_id, &turn_id, &item, "started") {
                    events.push(StreamEvent::ActivityLogged { entry });
                }
                events.push(StreamEvent::ItemStarted {
                    thread_id,
                    turn_id,
                    item,
                });
            }
        }
        "item/completed" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId").unwrap_or_default();
            if let Some(item_val) = params.get("item") {
                let item = parse_thread_item(item_val);
                if let Some(entry) = activity_for_item(&thread_id, &turn_id, &item, "completed") {
                    events.push(StreamEvent::ActivityLogged { entry });
                }
                events.push(StreamEvent::ItemCompleted {
                    thread_id,
                    turn_id,
                    item,
                });
            }
        }
        "item/autoApprovalReview/started"
        | "item/autoApprovalReview/completed"
        | "autoApprovalReview/strictReviewRequired" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId");
            let item_id = str_field(params, "itemId");
            let status = if method.ends_with("started") {
                "reviewing"
            } else if method.contains("strict") {
                "strictReview"
            } else {
                "reviewed"
            };
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id,
                item_id,
                category: "guardian",
                level: ActivityVerbosity::Normal,
                title: method.to_string(),
                detail: str_field(params, "decision").or_else(|| str_field(params, "reason")),
                status,
                experimental: false,
            }));
        }
        "rawResponseItem/completed" | "rawResponse/completed" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id: str_field(params, "turnId"),
                item_id: None,
                category: "debug",
                level: ActivityVerbosity::Debug,
                title: method.to_string(),
                detail: None,
                status: "completed",
                experimental: false,
            }));
        }
        "item/agentMessage/delta" => {
            events.push(StreamEvent::AgentMessageDelta {
                thread_id: str_field(params, "threadId").unwrap_or_default(),
                turn_id: str_field(params, "turnId").unwrap_or_default(),
                item_id: str_field(params, "itemId").unwrap_or_default(),
                delta: str_field(params, "delta").unwrap_or_default(),
            });
        }
        "item/plan/delta" => {
            events.push(StreamEvent::PlanDelta {
                thread_id: str_field(params, "threadId").unwrap_or_default(),
                turn_id: str_field(params, "turnId").unwrap_or_default(),
                item_id: str_field(params, "itemId").unwrap_or_default(),
                delta: str_field(params, "delta").unwrap_or_default(),
            });
        }
        "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => {
            events.push(StreamEvent::ReasoningDelta {
                thread_id: str_field(params, "threadId").unwrap_or_default(),
                turn_id: str_field(params, "turnId").unwrap_or_default(),
                item_id: str_field(params, "itemId").unwrap_or_default(),
                delta: str_field(params, "delta").unwrap_or_default(),
                is_summary: method == "item/reasoning/summaryTextDelta",
            });
        }
        "item/reasoning/summaryPartAdded" => {
            events.push(StreamEvent::ReasoningDelta {
                thread_id: str_field(params, "threadId").unwrap_or_default(),
                turn_id: str_field(params, "turnId").unwrap_or_default(),
                item_id: str_field(params, "itemId").unwrap_or_default(),
                delta: "\n".to_string(),
                is_summary: true,
            });
        }
        "item/commandExecution/outputDelta" => {
            events.push(StreamEvent::CommandOutputDelta {
                thread_id: str_field(params, "threadId").unwrap_or_default(),
                turn_id: str_field(params, "turnId").unwrap_or_default(),
                item_id: str_field(params, "itemId").unwrap_or_default(),
                delta: str_field(params, "delta").unwrap_or_default(),
            });
        }
        "item/commandExecution/terminalInteraction" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId").unwrap_or_default();
            let item_id = str_field(params, "itemId").unwrap_or_default();
            if let Some(stdin_text) = str_field(params, "stdin")
                && !stdin_text.is_empty()
            {
                events.push(StreamEvent::CommandOutputDelta {
                    thread_id: thread_id.clone(),
                    turn_id: turn_id.clone(),
                    item_id: item_id.clone(),
                    delta: format!("\n> {stdin_text}\n"),
                });
            }
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id: Some(turn_id),
                item_id: Some(item_id),
                category: "command",
                level: ActivityVerbosity::Detailed,
                title: "Terminal interaction".to_string(),
                detail: str_field(params, "processId"),
                status: "active",
                experimental: false,
            }));
        }
        "command/exec/outputDelta" | "process/outputDelta" => {
            let process_id = str_field(params, "processId").unwrap_or_default();
            let stream = str_field(params, "stream").unwrap_or_else(|| "stdout".to_string());
            let delta = str_field(params, "deltaBase64")
                .or_else(|| str_field(params, "delta"))
                .unwrap_or_default();
            events.push(StreamEvent::CommandExecOutputDelta {
                process_id,
                stream,
                delta,
            });
        }
        "process/exited" => {
            let process_id = str_field(params, "processId").unwrap_or_default();
            let exit_code = params
                .get("exitCode")
                .and_then(|x| x.as_i64())
                .map(|n| n as i32);
            events.push(StreamEvent::CommandExecExited {
                process_id,
                exit_code,
            });
        }
        "item/fileChange/patchUpdated" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId").unwrap_or_default();
            let item_id = str_field(params, "itemId").unwrap_or_default();
            if let Some(diff) = str_field(params, "diff") {
                events.push(StreamEvent::TurnDiffUpdated {
                    thread_id: thread_id.clone(),
                    turn_id: turn_id.clone(),
                    diff,
                });
            }
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id: Some(turn_id),
                item_id: Some(item_id),
                category: "fileChange",
                level: ActivityVerbosity::Detailed,
                title: "Patch updated".to_string(),
                detail: str_field(params, "path"),
                status: "updated",
                experimental: false,
            }));
        }
        "item/fileChange/outputDelta" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId").unwrap_or_default();
            let item_id = str_field(params, "itemId").unwrap_or_default();
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id: Some(turn_id),
                item_id: Some(item_id),
                category: "fileChange",
                level: ActivityVerbosity::Debug,
                title: "File change output".to_string(),
                detail: str_field(params, "delta"),
                status: "inProgress",
                experimental: false,
            }));
        }
        "item/mcpToolCall/progress" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId").unwrap_or_default();
            let item_id = str_field(params, "itemId").unwrap_or_default();
            let message =
                str_field(params, "message").unwrap_or_else(|| "MCP progress".to_string());
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id: Some(turn_id),
                item_id: Some(item_id),
                category: "mcp",
                level: ActivityVerbosity::Normal,
                title: message,
                detail: None,
                status: "inProgress",
                experimental: false,
            }));
        }
        "mcpServer/oauthLogin/completed"
        | "mcpServer/startupStatus/updated"
        | "mcpServer/event/stream/notification" => {
            events.push(log_entry(ActivityLogSpec {
                thread_id: String::new(),
                turn_id: None,
                item_id: None,
                category: "mcp",
                level: ActivityVerbosity::Normal,
                title: method.to_string(),
                detail: str_field(params, "name").or_else(|| str_field(params, "serverName")),
                status: str_field(params, "status").as_deref().unwrap_or("updated"),
                experimental: false,
            }));
        }
        "fuzzyFileSearch/sessionUpdated" | "fuzzyFileSearch/sessionCompleted" => {
            let session_id = str_field(params, "sessionId").unwrap_or_default();
            let files = params.get("files").cloned().unwrap_or(Value::Array(vec![]));
            events.push(StreamEvent::FuzzySearchUpdated {
                session_id,
                files,
                completed: method == "fuzzyFileSearch/sessionCompleted",
            });
        }
        "fs/changed" => {
            events.push(StreamEvent::FsChanged {
                path: str_field(params, "path").unwrap_or_default(),
                kind: str_field(params, "kind").unwrap_or_else(|| "modified".to_string()),
            });
        }
        "thread/tokenUsage/updated" => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            let turn_id = str_field(params, "turnId").unwrap_or_default();
            if let Some(usage_obj) = params.get("tokenUsage")
                && let Some(selected) = usage_obj.get("last").or_else(|| usage_obj.get("total"))
            {
                events.push(StreamEvent::TokenUsageUpdated {
                    usage: TokenUsageSummary {
                        thread_id,
                        turn_id,
                        input_tokens: i64_field(selected, "inputTokens").unwrap_or(0),
                        output_tokens: i64_field(selected, "outputTokens").unwrap_or(0),
                        cached_input_tokens: i64_field(selected, "cachedInputTokens").unwrap_or(0),
                        total_tokens: i64_field(selected, "totalTokens").unwrap_or(0),
                        model_context_window: i64_field(usage_obj, "modelContextWindow"),
                    },
                });
            }
        }
        "serverRequest/resolved" => {
            if let Some(req_id) = params.get("requestId").map(|v| match v {
                Value::Number(n) => n.to_string(),
                Value::String(s) => s.clone(),
                _ => v.to_string(),
            }) {
                let status = match str_field(params, "decision").as_deref() {
                    Some("decline") => ApprovalStatus::Declined,
                    Some("cancel") => ApprovalStatus::Cancelled,
                    _ => ApprovalStatus::Approved,
                };
                events.push(StreamEvent::ApprovalResolved {
                    request_id: req_id,
                    thread_id: str_field(params, "threadId").unwrap_or_default(),
                    status,
                });
            }
        }
        "account/login/completed" => {
            let success = params
                .get("success")
                .and_then(|x| x.as_bool())
                .unwrap_or(true);
            if success {
                events.push(StreamEvent::AccountUpdated {
                    payload: params.clone(),
                });
            } else {
                let msg = str_field(params, "error").unwrap_or_else(|| {
                    "Codex login failed. Run `codex login` or retry in Account settings."
                        .to_string()
                });
                events.push(StreamEvent::Error {
                    thread_id: None,
                    turn_id: None,
                    message: redact_secrets(&msg),
                    will_retry: false,
                });
            }
        }
        "account/updated" | "account/gatewayOAuth/changed" => {
            events.push(StreamEvent::AccountUpdated {
                payload: params.clone(),
            });
        }
        "account/rateLimits/updated" => {
            events.push(StreamEvent::RateLimitsUpdated {
                payload: params.clone(),
            });
        }
        "app/list/updated"
        | "remoteControl/status/changed"
        | "externalAgentConfig/import/progress"
        | "externalAgentConfig/import/completed"
        | "model/rerouted"
        | "model/verification"
        | "modelProvider/authRecoveryStarted"
        | "modelProvider/authRecoveryCompleted"
        | "turn/moderationMetadata"
        | "model/safetyBuffering/updated"
        | "windowsSandbox/setupCompleted" => {
            events.push(log_entry(ActivityLogSpec {
                thread_id: str_field(params, "threadId").unwrap_or_default(),
                turn_id: str_field(params, "turnId"),
                item_id: None,
                category: "system",
                level: ActivityVerbosity::Normal,
                title: method.to_string(),
                detail: str_field(params, "reason").or_else(|| str_field(params, "message")),
                status: "info",
                experimental: false,
            }));
        }
        m if m.starts_with("thread/realtime/") => {
            let thread_id = str_field(params, "threadId").unwrap_or_default();
            events.push(log_entry(ActivityLogSpec {
                thread_id,
                turn_id: None,
                item_id: None,
                category: "realtime",
                level: ActivityVerbosity::Detailed,
                title: m.to_string(),
                detail: str_field(params, "delta").or_else(|| str_field(params, "text")),
                status: "active",
                experimental: true,
            }));
        }
        "warning"
        | "guardianWarning"
        | "configWarning"
        | "deprecationNotice"
        | "windows/worldWritableWarning" => {
            let title = match method {
                "configWarning" => "Configuration Warning",
                "deprecationNotice" => "Deprecation Notice",
                "guardianWarning" => "Guardian Warning",
                "windows/worldWritableWarning" => "Filesystem Permission Warning",
                _ => "Warning",
            };
            let message = str_field(params, "summary")
                .or_else(|| str_field(params, "message"))
                .unwrap_or_else(|| params.to_string());
            events.push(StreamEvent::Warning {
                title: title.to_string(),
                message: redact_secrets(&message),
            });
        }
        "error" => {
            let base_msg = params
                .get("error")
                .and_then(|e| str_field(e, "message"))
                .or_else(|| str_field(params, "message"))
                .unwrap_or_else(|| "Unknown App Server error".to_string());
            let extra = params
                .get("error")
                .and_then(|e| str_field(e, "additionalDetails"));
            let full_msg = match extra {
                Some(d) if !d.is_empty() => format!("{base_msg} ({d})"),
                _ => base_msg,
            };
            let will_retry = params
                .get("willRetry")
                .and_then(|x| x.as_bool())
                .unwrap_or(false);
            events.push(StreamEvent::Error {
                thread_id: str_field(params, "threadId"),
                turn_id: str_field(params, "turnId"),
                message: redact_secrets(&full_msg),
                will_retry,
            });
        }
        other => {
            events.push(StreamEvent::UnknownProtocolEvent {
                method: other.to_string(),
                payload: params.clone(),
            });
        }
    }
    events
}

fn activity_for_item(
    thread_id: &str,
    turn_id: &str,
    item: &TurnItem,
    phase: &str,
) -> Option<ActivityEntry> {
    let ts = now_ms();
    match item {
        TurnItem::CommandExecution {
            id,
            command,
            cwd,
            process_id,
            status,
            exit_code,
            duration_ms,
            ..
        } => {
            let mut detail_parts = vec![format!("cwd: {}", redact_secrets(cwd))];
            if let Some(pid) = process_id {
                detail_parts.push(format!("pid: {pid} (experimental)"));
            }
            if let Some(code) = exit_code {
                detail_parts.push(format!("exit: {code}"));
            }
            if let Some(dur) = duration_ms {
                detail_parts.push(format!("{dur}ms"));
            }
            Some(ActivityEntry {
                id: format!("act-{id}-{phase}"),
                thread_id: thread_id.to_string(),
                turn_id: Some(turn_id.to_string()),
                item_id: Some(id.clone()),
                timestamp_ms: ts,
                category: "command".to_string(),
                level: ActivityVerbosity::Normal,
                title: command.clone(),
                detail: Some(detail_parts.join(" · ")),
                status: status.clone(),
                experimental: process_id.is_some(),
                raw_payload: None,
            })
        }
        TurnItem::FileChange {
            id,
            status,
            changes,
            ..
        } => {
            let paths: Vec<String> = changes.iter().map(|c| c.path.clone()).collect();
            Some(ActivityEntry {
                id: format!("act-{id}-{phase}"),
                thread_id: thread_id.to_string(),
                turn_id: Some(turn_id.to_string()),
                item_id: Some(id.clone()),
                timestamp_ms: ts,
                category: "fileChange".to_string(),
                level: ActivityVerbosity::Normal,
                title: format!("Modified {} file(s)", changes.len()),
                detail: Some(paths.join(", ")),
                status: status.clone(),
                experimental: false,
                raw_payload: None,
            })
        }
        TurnItem::McpToolCall {
            id,
            server,
            tool,
            status,
            duration_ms,
            ..
        } => Some(ActivityEntry {
            id: format!("act-{id}-{phase}"),
            thread_id: thread_id.to_string(),
            turn_id: Some(turn_id.to_string()),
            item_id: Some(id.clone()),
            timestamp_ms: ts,
            category: "mcp".to_string(),
            level: ActivityVerbosity::Normal,
            title: format!("{server}::{tool}"),
            detail: duration_ms.map(|d| format!("{d}ms")),
            status: status.clone(),
            experimental: false,
            raw_payload: None,
        }),
        TurnItem::DynamicToolCall {
            id,
            tool,
            status,
            duration_ms,
            ..
        } => Some(ActivityEntry {
            id: format!("act-{id}-{phase}"),
            thread_id: thread_id.to_string(),
            turn_id: Some(turn_id.to_string()),
            item_id: Some(id.clone()),
            timestamp_ms: ts,
            category: "tool".to_string(),
            level: ActivityVerbosity::Normal,
            title: tool.clone(),
            detail: duration_ms.map(|d| format!("{d}ms")),
            status: status.clone(),
            experimental: false,
            raw_payload: None,
        }),
        TurnItem::CollabAgentCall {
            id,
            tool,
            status,
            receiver_thread_ids,
            model,
            ..
        } => Some(ActivityEntry {
            id: format!("act-{id}-{phase}"),
            thread_id: thread_id.to_string(),
            turn_id: Some(turn_id.to_string()),
            item_id: Some(id.clone()),
            timestamp_ms: ts,
            category: "subagent".to_string(),
            level: ActivityVerbosity::Normal,
            title: format!("Subagent {tool} ({})", receiver_thread_ids.join(", ")),
            detail: model.clone(),
            status: status.clone(),
            experimental: true,
            raw_payload: None,
        }),
        TurnItem::SubAgentActivity {
            id,
            kind_label,
            agent_thread_id,
            agent_path,
            model,
            ..
        } => Some(ActivityEntry {
            id: format!("act-{id}-{phase}"),
            thread_id: thread_id.to_string(),
            turn_id: Some(turn_id.to_string()),
            item_id: Some(id.clone()),
            timestamp_ms: ts,
            category: "subagent".to_string(),
            level: ActivityVerbosity::Detailed,
            title: format!("Subagent {kind_label}: {agent_path}"),
            detail: Some(format!(
                "thread: {agent_thread_id}{}",
                model
                    .as_deref()
                    .map(|m| format!(" · {m}"))
                    .unwrap_or_default()
            )),
            status: phase.to_string(),
            experimental: true,
            raw_payload: None,
        }),
        TurnItem::WebSearch { id, query, .. } => Some(ActivityEntry {
            id: format!("act-{id}-{phase}"),
            thread_id: thread_id.to_string(),
            turn_id: Some(turn_id.to_string()),
            item_id: Some(id.clone()),
            timestamp_ms: ts,
            category: "search".to_string(),
            level: ActivityVerbosity::Detailed,
            title: format!("Web search: {query}"),
            detail: None,
            status: phase.to_string(),
            experimental: false,
            raw_payload: None,
        }),
        _ => None,
    }
}

pub fn adapt_server_request(
    request_id: String,
    method: &str,
    params: &Value,
) -> Option<ApprovalRequest> {
    let thread_id = str_field(params, "threadId")
        .or_else(|| str_field(params, "conversationId"))
        .unwrap_or_default();
    let turn_id = str_field(params, "turnId").unwrap_or_default();
    let item_id = str_field(params, "itemId")
        .or_else(|| str_field(params, "callId"))
        .unwrap_or_default();
    let started_at_ms = i64_field(params, "startedAtMs").unwrap_or_else(now_ms);

    let payload = match method {
        "item/commandExecution/requestApproval" | "execCommandApproval" => {
            let command = str_field(params, "command").unwrap_or_else(|| {
                params
                    .get("command")
                    .and_then(|c| c.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|s| s.as_str())
                            .collect::<Vec<_>>()
                            .join(" ")
                    })
                    .unwrap_or_else(|| "(command unavailable)".to_string())
            });
            let cwd = str_field(params, "cwd").unwrap_or_default();
            let reason = str_field(params, "reason");
            let approval_kind = str_field(params, "kind").unwrap_or_else(|| "command".to_string());
            let has_execpolicy_amendment = params
                .get("proposedExecpolicyAmendment")
                .is_some_and(|x| !x.is_null());
            let network_host = params
                .get("networkApprovalContext")
                .and_then(|c| str_field(c, "host"));
            ApprovalPayload::CommandExecution {
                command,
                cwd,
                reason,
                approval_kind,
                has_execpolicy_amendment,
                network_host,
            }
        }
        "item/fileChange/requestApproval" | "applyPatchApproval" => ApprovalPayload::FileChange {
            reason: str_field(params, "reason"),
            grant_root: str_field(params, "grantRoot"),
        },
        "item/permissions/requestApproval" => ApprovalPayload::Permissions {
            reason: str_field(params, "reason"),
            permissions: params.get("permissions").cloned().unwrap_or(Value::Null),
        },
        "item/tool/requestUserInput" => {
            let questions = params
                .get("questions")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .map(|q| {
                            let options = q
                                .get("options")
                                .and_then(|o| o.as_array())
                                .map(|opts| {
                                    opts.iter()
                                        .map(|opt| QuestionOptionEntry {
                                            label: str_field(opt, "label").unwrap_or_default(),
                                            description: str_field(opt, "description")
                                                .unwrap_or_default(),
                                        })
                                        .collect()
                                })
                                .unwrap_or_default();
                            UserInputQuestionEntry {
                                id: str_field(q, "id").unwrap_or_default(),
                                header: str_field(q, "header").unwrap_or_default(),
                                question: str_field(q, "question").unwrap_or_default(),
                                is_other: q
                                    .get("isOther")
                                    .and_then(|b| b.as_bool())
                                    .unwrap_or(false),
                                is_secret: q
                                    .get("isSecret")
                                    .and_then(|b| b.as_bool())
                                    .unwrap_or(false),
                                options,
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            ApprovalPayload::UserInput { questions }
        }
        "mcpServer/elicitation/request" => ApprovalPayload::McpElicitation {
            server_name: str_field(params, "serverName").unwrap_or_default(),
            mode: str_field(params, "mode").unwrap_or_else(|| "form".to_string()),
            message: str_field(params, "message").unwrap_or_default(),
            url: str_field(params, "url"),
            elicitation_id: str_field(params, "elicitationId"),
            requested_schema: params.get("requestedSchema").cloned(),
        },
        "item/tool/call" => ApprovalPayload::DynamicToolCall {
            call_id: str_field(params, "callId").unwrap_or_default(),
            namespace: str_field(params, "namespace"),
            tool: str_field(params, "tool").unwrap_or_default(),
            arguments: params.get("arguments").cloned().unwrap_or(Value::Null),
        },
        _ => return None,
    };

    Some(ApprovalRequest {
        request_id,
        thread_id,
        turn_id,
        item_id,
        status: ApprovalStatus::Pending,
        started_at_ms,
        payload,
    })
}
