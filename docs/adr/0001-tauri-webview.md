# ADR 0001: Tauri 2 + System WebView

## Status
Accepted

## Decision
Use Tauri 2 with Rust backend and Svelte 5 frontend over system WebKitGTK (`webkit2gtk-4.1` on Linux), WKWebView (macOS), and WebView2 (Windows), avoiding bundled Chromium and Node.js runtimes.
