# ADR 0005: Security-Allowlisted `codex_rpc` Bridge

## Status

Accepted.

## Context

Supporting the broad surface of `codex app-server` features (account/usage/rate-limits, skills/hooks/apps, MCP tools/OAuth, plugins/marketplaces, filesystem browsing/watching, standalone `command/exec`, external config migration, review, thread sections/goals/compaction/revert) purely through bespoke one-off Tauri commands would duplicate serialization schemas without adding domain invariants. Conversely, exposing an unrestricted JSON-RPC passthrough to the untrusted WebView would violate the Tauri trust boundary.

## Decision

Expose high-frequency lifecycle and typed approval commands (`start_turn`, `steer_turn`, `respond_approval`, `get_settings`, `save_settings`, etc.) alongside a single `codex_rpc(method, params)` command guarded by an explicit server-side allowlist (`ALLOWED_RPC_METHODS` / `is_allowed_rpc_method` in `src-tauri/src/codex/manager.rs`), enforced by unit tests (`enforces_rpc_allowlist`).

## Consequences

- Unrecognized or unapproved JSON-RPC method names are rejected before reaching `codex app-server`.
- Protocol additions require explicit allowlist review in Rust while keeping frontend feature integration concise and strongly typed via `appStore.callRpc<T>()`.
