# Architecture

## System Overview

```mermaid
flowchart LR
  UI["Svelte 5 + TypeScript + CSS"] -->|Tauri IPC + Channel| Rust["Tauri 2 Rust Core"]
  Rust -->|JSON-RPC over stdio JSONL| Codex["codex app-server"]
  Codex -->FS["Project Filesystem & Codex State"]
```

## Layers

1. **Tauri Core (`src-tauri/src/`)**
   - `codex/discovery.rs`: Safe executable resolution without shell interpolation.
   - `codex/jsonl.rs`: Streaming UTF-8 JSONL line framing with bounded buffer.
   - `codex/rpc.rs`: Monotonic request IDs, `oneshot` correlation, timeout and exit cancellation.
   - `codex/protocol.rs`: Translates raw App Server JSON-RPC notifications and server requests into typed `domain::StreamEvent` and `domain::ApprovalRequest` values covering all 19 `TurnItem` variants and interactive approvals (`commandExecution`, `fileChange`, `permissions`, `userInput`, `mcpElicitation`, `dynamicToolCall`). Unrecognized events are preserved as `UnknownProtocolEvent` for the Debug view.
   - `codex/state.rs`: Explicit transition validation for `ProcessState`, `TurnState`, and `ApprovalStatus`, plus incremental delta reconciliation.
   - `codex/manager.rs`: Owns the child process, separate `stdout`/`stderr` reader tasks, serialized `stdin` writer task, `pending_approvals` map, `steer_turn`, and the `ALLOWED_RPC_METHODS`-enforced `call_rpc` dispatcher.
   - `settings.rs`: Persistent XDG JSON settings and window bounds storage across sessions.

2. **Web UI (`src/`)**
   - `stores/app.svelte.ts`: Reactive Svelte 5 runes store with `requestAnimationFrame` delta batching, mid-turn disconnect recovery, section/goal caches, streaming `command/exec` output decoding, and typed `callRpc` wrappers.
   - `utils/markdown.ts`: Lazy-loaded `markdown-it`, `DOMPurify`, and `highlight.js` language chunks.
   - `components/`:
     - Shell & navigation: `TopBar`, `Sidebar`, `CommandPalette`, `OnboardingEmpty`, `WorkspaceHubModal`, `SettingsModal`, `DiagnosticsModal`, `ConfirmModal`.
     - Conversation & input: `ConversationView`, `TurnCard`, `ToolCallCard`, `ApprovalBanner`, `Composer` (glassmorphism prompt bar with `/`, `@` autocomplete, `localAudio`/`localImage`, `serviceTier`, `outputSchema`, and mid-turn `Steer`).
     - Inspector: `ActivityPanel` (`Timeline`, `Diffs` with `Remote Branch`, `Files` via `fs/*`, `Agents` with `Exec / Shell`, and `Debug`) and `DiffViewer`.
