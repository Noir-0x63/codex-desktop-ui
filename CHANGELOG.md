# Changelog

## Unreleased

- Integrated extended Codex App Server protocol support (`codex-cli 0.167.0`), including all 19 `TurnItem` variants, `turn/steer`, `review/start`, `thread/compact/start`, `thread/revert`, `thread/shellCommand`, `thread/goal/*`, `getConversationSummary`, `threadSection/*`, `gitDiffToRemote`, `fuzzyFileSearch`, `skills/*`, `hooks/list`, `app/*`, `mcpServer/*`, `plugin/*`, `marketplace/*`, `fs/*`, `command/exec*`, `account/*`, `config/*`, `experimentalFeature/*`, and `externalAgentConfig/*`.
- Added security-allowlisted `codex_rpc` IPC bridge in `src-tauri/src/codex/manager.rs`.
- Added `WorkspaceHubModal.svelte` (`Ctrl+Shift+H`) for account/usage/feedback, skills/hooks/apps, MCP servers/plugins, and config/experimental flags/migrations.
- Upgraded `Composer.svelte` with `/` slash-command menu, `@` fuzzy file & skill autocomplete, `localAudio` attachments, `Options` popover (`serviceTier`, `outputSchema`), and live `Steer` control during running turns.
- Upgraded `Sidebar.svelte` with thread section filtering/assignment, thread goals, compacting, and summarization.
- Upgraded `ActivityPanel.svelte` with `Files` browser/editor/watcher, `Remote Branch` diff comparison, and interactive `Exec / Shell` runner.
- Upgraded `ToolCallCard.svelte`, `TurnCard.svelte`, and `ApprovalBanner.svelte` with inline streaming animations, per-turn revert, `mcpElicitation`, and `dynamicToolCall` approvals.
- Fixed persistent user/workspace settings preservation across restarts and ensured user prompts remain visible after turn completion.

## 0.1.0

- Initial end-to-end implementation of Codex Desktop UI on Tauri 2, Rust, Svelte 5, and TypeScript.
- Local `codex app-server` discovery, stdio JSONL transport, and JSON-RPC correlation.
- Workspace selection, thread lifecycle management (create, resume, fork, rename, archive, delete, search, paginate).
- Streaming turn rendering with frame-batched deltas, Markdown sanitization, and lazy-loaded syntax highlighting.
- Activity timeline with virtualized rendering, per-file diff navigation, experimental subagent grouping, and sanitized diagnostics export.
- Interactive approval banners for command execution, file changes, permissions, and user input.
- Monochrome carbon-black dark theme, light/system theme modes, glassmorphism composer, and keyboard command palette.
