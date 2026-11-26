# Release & Size Budget

## Measured Artifacts (Last Verified Release Build)

- Initial frontend production build (`pnpm build`):
  - Main JS chunk: `277.29 kB` uncompressed / `80.52 kB` gzip (`dist/assets/index-DBspUs7P.js`)
  - Stylesheet: `61.17 kB` uncompressed / `9.95 kB` gzip (`dist/assets/index-B2jCgL2g.css`)
  - Plus lazy-loaded `highlight.js` language chunks (`core`, `markdown`, `typescript`, `rust`, `python`, `bash`, etc.).
- Linux Debian bundle (`pnpm tauri build --bundles deb`):
  - `src-tauri/target/release/bundle/deb/Codex_0.1.0_amd64.deb`: `2.04 MiB` (`2.1M` in `ls -lh`).
- Stripped standalone ELF binary (`src-tauri/target/release/codex-desktop-ui`):
  - `4.6M` (within the `<= 5 MiB` own-payload target).
- System WebKitGTK (`webkit2gtk-4.1`) and Codex CLI are excluded from the app payload and declared as system prerequisites.

## Release Profile (`src-tauri/Cargo.toml`)

- `opt-level = "z"`
- `lto = true`
- `codegen-units = 1`
- `panic = "abort"`
- `strip = true`
