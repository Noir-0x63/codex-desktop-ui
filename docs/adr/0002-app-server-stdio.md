# ADR 0002: Codex App Server over stdio JSONL

## Status
Accepted

## Decision
Integrate with `codex app-server` via JSON-RPC over stdio JSONL with separate `stdout` and `stderr` pipes and a single serialized `stdin` writer, rather than PTY/ANSI scraping or experimental WebSocket transport.
