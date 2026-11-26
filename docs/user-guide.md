# User Guide

## Getting Started

1. Ensure `codex` CLI is installed (`codex --version`). You can inspect or authenticate accounts directly inside **Codex Workspace Hub** (`Ctrl+Shift+H` -> **Account & Usage**).
2. Select a local project directory from the sidebar folder selector (`Ctrl+O`).
3. Choose your model, reasoning effort, approval policy, and sandbox mode in the glassmorphism composer. Use **Options** to configure `serviceTier` or a JSON `outputSchema`.

## Composer & Live Turns

- `/` commands: Open inline slash actions (`/review`, `/compact`, `/diff`, `/account`, `/skills`, `/mcp`, `/config`).
- `@` mentions: Fuzzy-search project files and enabled skills to attach them directly into your prompt.
- Attachments: Attach local images or audio when supported by the selected model (`inputModalities`).
- Mid-turn steering: Submit a prompt while a turn is running to redirect Codex live via `Steer` (`turn/steer`), or press `Esc` / **Stop** to interrupt.
- Per-turn revert: Hover any turn header to roll back conversation state before that turn (`thread/revert`).

## Sidebar & Inspector

- Organize threads with custom **Sections**, set per-thread **Goals**, or run **Compact context** and **Summarize** from each thread's `···` menu.
- Open the Inspector (`Ctrl+J`) for:
  - **Timeline**: Virtualized activity events with configurable verbosity (`summary`, `normal`, `detailed`, `debug`).
  - **Diffs**: Per-file diffs for the latest changed turn or **Remote Branch** (`gitDiffToRemote`).
  - **Files**: Browse, edit, save, watch (`fs/watch`), create folders, and delete workspace files via App Server RPCs.
  - **Agents**: Subagent tracking and interactive **Exec / Shell** process runner (`command/exec*` with stdin/termination, plus `thread/shellCommand`).
  - **Debug**: Raw thread/turn IDs and unrecognized protocol events.

## Keyboard Shortcuts

- `Ctrl+K`: Open Command Palette
- `Ctrl+Shift+H`: Open Codex Workspace Hub
- `Ctrl+B`: Toggle Sidebar
- `Ctrl+J`: Toggle Inspector / Activity Panel
- `Ctrl+N`: New Thread
- `Ctrl+O`: Open Project Folder
- `Ctrl+,`: Open Settings
- `Esc`: Close modal or interrupt active turn

## Troubleshooting

- Click the status dot in the top bar (or use the Command Palette action) to restart `codex app-server`.
- Export sanitized diagnostics from the Command Palette (`Export Sanitized Diagnostics`), or submit/save a feedback bundle in **Workspace Hub -> Account & Usage**.
