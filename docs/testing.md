# Testing

## Rust Suite (`src-tauri/` — 13 unit tests)

- `codex::jsonl::tests`: Split UTF-8 chunks (`decodes_split_chunks_and_utf8`), trailing EOF line (`handles_trailing_line_on_eof`), and large 250 KB payloads (`handles_large_lines_incrementally`).
- `codex::rpc::tests`: Request/response correlation and unknown ID rejection (`correlates_and_rejects_unknown_ids`), plus envelope classification (`parses_request_response_and_notification`).
- `codex::state::tests`: Process (`enforces_process_transitions`), turn/approval transitions (`enforces_turn_and_approval_transitions`), and authoritative completion reconciliation (`streaming_assembler_prefers_authoritative_completion`).
- `codex::manager::tests`: RPC method allowlist enforcement (`enforces_rpc_allowlist`) and model/thread payload parsing (`parses_model_and_thread_payloads`).
- `settings::tests`: Settings JSON roundtrip and missing-field fallback (`roundtrips_and_handles_missing_fields`).
- `diagnostics::tests`: Token/Bearer redaction (`redacts_tokens_and_bearer`) and ring-buffer capping (`collector_caps_buffer`).

## Web Suite (`tests/` — 20 tests across 4 files)

- `tests/diff.test.ts` (3 tests): Multi-file unified diff parsing and addition/deletion counts.
- `tests/markdown.test.ts` (3 tests): XSS sanitization (`<script>`, `<iframe>`, `<img>`, `javascript:` URLs) and external scheme validation.
- `tests/format.test.ts` (2 tests): Formatting and sanitization helpers.
- `tests/app-store.test.ts` (12 tests): Frame-batched delta flushing, approval lifecycle (including `mcpElicitation` and `dynamicToolCall`), mid-turn crash recovery, `steer_turn` vs `start_turn` with `serviceTier`/`outputSchema`, optimistic user message preservation, `commandExecOutputDelta` base64 decoding, `rateLimitsUpdated`, `threadReverted`, settings persistence, and sequence-counter race protection.

## Quality Gates

- `pnpm check:comments` (lexical zero-comment check across 49 source files: `.rs`, `.ts`, `.js`, `.mjs`, `.svelte`, `.css`, `.html`)
- `pnpm check` (`svelte-check --tsconfig ./tsconfig.json && tsc6 --noEmit`)
- `pnpm test` (`vitest run`)
- `pnpm build` (`vite build`)
- `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`
