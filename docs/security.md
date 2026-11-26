# Security

## Trust Boundaries

- The WebView is untrusted relative to the Rust backend.
- Capabilities in `src-tauri/capabilities/default.json` expose only `core:default`, `dialog:allow-open`, and `opener:allow-open-url` restricted to `http://` and `https://`.
- `codex` is spawned via `tokio::process::Command` with structured arguments; no shell interpolation is ever used.
- Generic RPC passthrough via `codex_rpc` (`src-tauri/src/codex/manager.rs`) is strictly gated by `ALLOWED_RPC_METHODS` (`is_allowed_rpc_method`), rejecting unrecognized or arbitrary methods with `AppError`.

## Content & Secret Handling

- Markdown output is rendered with `html: false` and sanitized via `DOMPurify` with an explicit tag/attribute allowlist and `http/https/mailto` URL scheme enforcement.
- CSP in `src-tauri/tauri.conf.json` restricts scripts to `'self'`, blocks `object-src` and `frame-src`, and loads zero remote scripts or fonts.
- `src-tauri/src/diagnostics.rs` redacts API keys, Bearer tokens, environment secret assignments, and `$HOME` paths before storing or exporting diagnostic logs.
- Interactive server-initiated approval/input requests (`commandExecution`, `fileChange`, `permissions`, `userInput`, `mcpElicitation`, `dynamicToolCall`) always require explicit user response via `respond_approval`.
- No OAuth tokens or conversation transcripts are duplicated in WebView storage (`localStorage`/`sessionStorage`).

## Vulnerability Disclosure

Security vulnerabilities must be reported privately via **GitHub Security Advisories (GHSA)** rather than public issues:

- https://github.com/Noir-0x63/codex-desktop-ui/security/advisories/new

Supported versions, disclosure scope (`in-scope` / `out-of-scope`), and reporting guidelines are defined in [SECURITY.md](../SECURITY.md).

