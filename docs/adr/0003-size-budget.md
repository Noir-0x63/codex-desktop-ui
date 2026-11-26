# ADR 0003: Size & Performance Budget

## Status
Accepted

## Decision
Maintain a `<= 5 MiB` compressed own-payload target (`<= 8 MiB` ceiling) using native CSS, system fonts, inline SVGs, lazy-loaded Markdown/syntax-highlighting chunks, and Cargo release size optimizations (`opt-level = "z"`, `lto = true`, `codegen-units = 1`, `strip = true`).
