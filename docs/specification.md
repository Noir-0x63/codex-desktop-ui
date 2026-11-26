# Specification

## Functional Requirements Coverage

| ID | Priority | Status | Implementation |
|---|---|---|---|
| FR-001 | P0 | Implemented | `src-tauri/src/codex/discovery.rs`, `src/lib/components/OnboardingEmpty.svelte` |
| FR-002 | P0 | Implemented | `src-tauri/src/codex/manager.rs` (`initialize` + `initialized` stdio JSONL) |
| FR-003 | P0 | Implemented | `src-tauri/src/settings.rs`, `src/lib/components/Sidebar.svelte` |
| FR-004 | P0 | Implemented | `thread/start`, `thread/list`, `thread/read`, `thread/resume`, `thread/revert`, `thread/compact/start`, `getConversationSummary` |
| FR-005 | P0 | Implemented | `turn/start`, `turn/steer` (`steer_turn`), frame-batched `agentMessageDelta` in `app.svelte.ts` |
| FR-006 | P0 | Implemented | `TurnCard.svelte` persistent prompts/turn headers, explicit `TurnState`, and per-turn revert |
| FR-007 | P0 | Implemented | `ApprovalBanner.svelte` and `respond_approval` (`commandExecution`, `fileChange`, `permissions`, `userInput`, `mcpElicitation`, `dynamicToolCall`) |
| FR-008 | P0 | Implemented | `ToolCallCard.svelte` inline animated cards for all 19 `TurnItem` types |
| FR-009 | P0 | Implemented | `DiffViewer.svelte` per-file navigation, `turn/diff/updated`, and `gitDiffToRemote` (`ActivityPanel.svelte`) |
| FR-010 | P0 | Implemented | `turn/interrupt` from `Composer.svelte`, `TurnCard.svelte`, and `Escape` |
| FR-011 | P0 | Implemented | `Composer.svelte` model, effort, approval policy, sandbox, `serviceTier`, and `outputSchema` controls |
| FR-012 | P0 | Implemented | `AppError::to_ui_payload`, `ConversationView.svelte`, `OnboardingEmpty.svelte` |
| FR-013 | P1 | Implemented | Search, archived filter, section grouping/filter, cursor pagination in `Sidebar.svelte` |
| FR-014 | P1 | Implemented | Rename, fork, compact, summarize, goal setting, section move, archive/unarchive, delete with `ConfirmModal.svelte` |
| FR-015 | P1 | Implemented | `ActivityPanel.svelte` (`Timeline`, `Diffs`, `Files` via `fs/*`, `Agents` + `Exec / Shell`, `Debug`) |
| FR-016 | P1 | Implemented | `localImage`, `localAudio` (`inputModalities`-gated), `/` slash commands, `@` `fuzzyFileSearch` and skills in `Composer.svelte` |
| FR-017 | P1 | Implemented | `CommandPalette.svelte`, `WorkspaceHubModal.svelte` (`Ctrl+Shift+H`), global shortcuts in `App.svelte`, `TextSize` control |
| FR-018 | P1 | Implemented | `dark` (carbon monochrome), `light`, `system` themes and `reducedMotion` in `app.css` & `SettingsModal.svelte` |
| FR-019 | P1 | Implemented | `AppSettings` persisted in XDG config dir without transcript duplication |
| FR-020 | P1 | Implemented | `DiagnosticCollector`, `redact_secrets`, `DiagnosticsModal.svelte`, `feedback/upload`, `feedback/save` |
| FR-021 | P1 | Implemented | Release profile (`opt-level = "z"`, `lto = true`, `strip = true`), `.deb` bundle (`2.04 MiB`), stripped binary (`4.6M`) |
| FR-022 | P1 | Implemented | `WorkspaceHubModal.svelte` (`Account & Usage`, `Skills & Hooks`, `MCP & Plugins`, `Config & Features`) backed by `codex_rpc` allowlist |
| FR-025 | P1 | Implemented | `ActivityPanel.svelte` `Agents` tab with subagent tracking and `command/exec*` / `thread/shellCommand` runner |
