import type { UiErrorPayload } from "../types/domain";

export function basename(filePath: string): string {
  if (!filePath) return "";
  const normalized = filePath.replace(/\/+$/, "");
  if (!normalized) return "/";
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) || "/" : normalized;
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const secs = ms / 1000;
  if (Number(secs.toFixed(1)) < 60) return `${secs.toFixed(1)}s`;
  const totalSeconds = Math.round(secs);
  const mins = Math.floor(totalSeconds / 60);
  const rem = totalSeconds % 60;
  return `${mins}m ${rem}s`;
}

export function formatRelativeTime(unixSeconds: number): string {
  if (!unixSeconds) return "";
  const nowSec = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, nowSec - unixSeconds);
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  const days = Math.floor(diff / 86400);
  if (days < 30) return `${days}d ago`;
  return new Date(unixSeconds * 1000).toLocaleDateString();
}

export function formatClockMs(tsMs: number): string {
  const d = new Date(tsMs);
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatTokens(count: number): string {
  if (count < 1000) return `${count}`;
  if (count < 1_000_000) return `${(count / 1000).toFixed(1)}k`;
  return `${(count / 1_000_000).toFixed(2)}M`;
}

export function parseUiError(err: unknown): UiErrorPayload {
  if (typeof err === "object" && err !== null) {
    const record = err as Record<string, unknown>;
    if (typeof record.message === "string") {
      return {
        code: typeof record.code === "string" ? record.code : "unknown",
        message: record.message,
        recoveryHint:
          typeof record.recoveryHint === "string"
            ? record.recoveryHint
            : "Retry the action or inspect diagnostics.",
        recoverable: typeof record.recoverable === "boolean" ? record.recoverable : true,
      };
    }
  }
  return {
    code: "unknown",
    message: typeof err === "string" ? err : "Unexpected error",
    recoveryHint: "Retry the action or restart App Server.",
    recoverable: true,
  };
}
