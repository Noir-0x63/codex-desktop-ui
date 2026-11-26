# Contributing

## Engineering Standards

1. **Zero Comments in Code Files**: Every `.rs`, `.ts`, `.js`, `.mjs`, `.svelte`, `.css`, and `.html` file MUST contain zero comments (`//`, `/* */`, `///`, `<!-- -->`). Explanations belong in clear symbol names, types, tests, and Markdown documentation.
2. **Strict Type Safety**: TypeScript runs with `strict: true` and `noImplicitAny: true`. Avoid `any`, unchecked casts, or suppressions.
3. **Explicit State Machines**: Process, thread, turn, and approval states MUST use algebraic types (`enum` / discriminated unions).
4. **No Panics on External Input**: Rust code MUST return typed `AppError` values for I/O, process, filesystem, and protocol failures.

## Verification Checklist

Run all checks before submitting changes:

```bash
pnpm check:comments
pnpm check
pnpm test
pnpm build
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```
