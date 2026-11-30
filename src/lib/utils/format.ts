import type { MediaPreviewTarget, UiErrorPayload } from "../types/domain";

const MEDIA_EXT_MAP: Record<string, { kind: MediaPreviewTarget["kind"]; mime: string }> = {
  png: { kind: "image", mime: "image/png" },
  jpg: { kind: "image", mime: "image/jpeg" },
  jpeg: { kind: "image", mime: "image/jpeg" },
  webp: { kind: "image", mime: "image/webp" },
  gif: { kind: "image", mime: "image/gif" },
  svg: { kind: "image", mime: "image/svg+xml" },
  mp3: { kind: "audio", mime: "audio/mpeg" },
  wav: { kind: "audio", mime: "audio/wav" },
  ogg: { kind: "audio", mime: "audio/ogg" },
  m4a: { kind: "audio", mime: "audio/mp4" },
  mp4: { kind: "video", mime: "video/mp4" },
  webm: { kind: "video", mime: "video/webm" },
  pdf: { kind: "pdf", mime: "application/pdf" },
};

export function inferMediaFromPath(
  filePath: string,
  includeSvg = true,
): { kind: MediaPreviewTarget["kind"]; mime: string } | null {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  if (!ext || (!includeSvg && ext === "svg")) return null;
  return MEDIA_EXT_MAP[ext] ?? null;
}

export function isPreviewableArtifact(filePath: string): boolean {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  return ext === "html" || ext === "htm" || ext === "svg" || ext === "md";
}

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
