# ADR 0004: Local Codex Authentication Inheritance

## Status
Accepted

## Decision
Inherit the user's local Codex CLI authentication and configuration (`~/.codex/config.toml`) rather than implementing a custom OAuth flow or duplicating credentials in the WebView.
