import { describe, expect, it } from "vitest";
import {
  basename,
  formatDurationMs,
  inferMediaFromPath,
  isPreviewableArtifact,
} from "../src/lib/utils/format";

describe("format utilities", () => {
  it("handles root and trailing slashes in basename", () => {
    expect(basename("/")).toBe("/");
    expect(basename("///")).toBe("/");
    expect(basename("/home/user/project/")).toBe("project");
    expect(basename("relative/file.ts")).toBe("file.ts");
    expect(basename("")).toBe("");
  });

  it("formats durations cleanly across minute boundaries", () => {
    expect(formatDurationMs(420)).toBe("420ms");
    expect(formatDurationMs(1250)).toBe("1.3s");
    expect(formatDurationMs(59940)).toBe("59.9s");
    expect(formatDurationMs(59990)).toBe("1m 0s");
    expect(formatDurationMs(119900)).toBe("2m 0s");
    expect(formatDurationMs(null)).toBe("");
  });

  it("classifies media and previewable artifacts cleanly", () => {
    expect(inferMediaFromPath("diagram.png")).toEqual({ kind: "image", mime: "image/png" });
    expect(inferMediaFromPath("report.PDF")).toEqual({ kind: "pdf", mime: "application/pdf" });
    expect(inferMediaFromPath("vector.svg", true)).toEqual({ kind: "image", mime: "image/svg+xml" });
    expect(inferMediaFromPath("vector.svg", false)).toBeNull();
    expect(inferMediaFromPath("main.rs")).toBeNull();

    expect(isPreviewableArtifact("index.html")).toBe(true);
    expect(isPreviewableArtifact("chart.SVG")).toBe(true);
    expect(isPreviewableArtifact("NOTES.md")).toBe(true);
    expect(isPreviewableArtifact("script.ts")).toBe(false);
  });
});
