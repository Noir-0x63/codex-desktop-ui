# Codex Desktop UI

Local desktop interface for **Codex App Server**, built with **Tauri 2**, **Rust**, **Svelte 5**, **TypeScript**, and native **CSS**.

## Key Capabilities

- **Full App Server Protocol Integration**: Communicates with `codex app-server` over stdio JSON-RPC (JSONL) without PTY scraping, supporting streaming notifications, server requests, and a security-allowlisted `codex_rpc` bridge.
- **Workspace, Sections & Thread Lifecycle**: Select local project directories; organize threads into custom sections; create, resume, search, paginate, fork, rename, compact, summarize, set thread goals, revert before a turn, archive, and delete threads.
- **Real-Time Inline Streaming & Steering**: Frame-batched delta rendering, persistent user prompts across completed turns, inline collapsible `ToolCallCard` animations, live `Steer` redirection mid-turn, `serviceTier` and `outputSchema` turn options, plus `/` slash commands and `@` fuzzy file/skill autocomplete.
- **Inspector & Integrated Tooling**: Activity timeline (`summary`, `normal`, `detailed`, `debug`), per-file unified diff viewer with `Remote Branch` comparison (`gitDiffToRemote`), live `Files` browser/editor/watcher (`fs/*`), and interactive `Exec / Shell` process runner (`command/exec*`, `thread/shellCommand`).
- **Workspace Hub (`Ctrl+Shift+H`)**: Dedicated tabbed hub for Account authentication & rate-limit/usage tracking, Skills/Hooks/Apps, MCP servers & Plugins/Marketplaces, and Runtime Config/Experimental Features/External Agent Config migration.
- **Explicit Approvals & Recovery**: Interactive approval prompts for command execution, file changes, permissions, user input questionnaires, `mcpElicitation`, and `dynamicToolCall`, plus graceful mid-turn process recovery.
- **Monochrome Carbon Glass UI**: Zero visual saturation, carbon-black dark mode (plus light and system themes), smooth motion with `prefers-reduced-motion` support, and a glassmorphism prompt composer.

## Prerequisites

- **Codex CLI** installed and accessible on `PATH` (verified with `codex-cli 0.167.0`).
- **Node.js 26+** and **pnpm 12+**.
- **Rust** toolchain (`1.85+`, edition 2024) and Linux WebKitGTK development libraries (`webkit2gtk-4.1`).

## Quick Start

```bash
pnpm install
pnpm check:comments
pnpm check
pnpm test
pnpm build
pnpm tauri dev
```

## Production Build & Local Install

```bash
pnpm tauri build --bundles deb
install -Dm755 src-tauri/target/release/codex-desktop-ui ~/.local/bin/codex-desktop-ui
```

## Documentation

- [Specification](docs/specification.md)
- [Architecture](docs/architecture.md)
- [Security](docs/security.md)
- [Testing](docs/testing.md)
- [Release](docs/release.md)
- [User Guide](docs/user-guide.md)
- [Contributing](CONTRIBUTING.md)
- [Architecture Decision Records](docs/adr/0001-tauri-webview.md)
