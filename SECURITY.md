# Security Policy

## Supported Versions

Only the `main` branch (`0.1.x`) is actively maintained on a best-effort basis without a formal SLA.

| Version | Supported |
|---|---|
| `main` (`0.1.x`) | Yes |

## Reporting a Vulnerability

Please do not open public GitHub issues or pull requests for suspected security vulnerabilities.

Report issues privately through **GitHub Security Advisories (GHSA)**:

- https://github.com/Noir-0x63/codex-desktop-ui/security/advisories/new

Include reproduction steps, affected component (`src/` WebView vs. `src-tauri/` Rust core), and proof-of-concept details when possible.

## Scope

In scope:
- Bypasses of the `ALLOWED_RPC_METHODS` allowlist (`codex_rpc`) or Tauri capability/permission boundaries.
- XSS or CSP bypasses in Markdown/HTML rendering reaching privileged Tauri IPC.
- Execution of commands or filesystem writes without explicit user approval where required.
- Secret or credential leakage in diagnostic exports (`src-tauri/src/diagnostics.rs`).

Out of scope:
- Upstream vulnerabilities in `codex-cli`, `codex app-server`, WebKitGTK, Node.js, or Rust/npm ecosystem crates without a client-specific exploit path.
- Attacks that assume pre-existing arbitrary code execution outside the WebView sandbox.

For technical security architecture details, see [docs/security.md](docs/security.md).
