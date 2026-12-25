import { describe, expect, it } from "vitest";
import { AUTO_COLLAPSE_DIFF_LINES, parseUnifiedDiff, shouldAutoCollapseDiffFile } from "../src/lib/utils/diff";

describe("unified diff parser", () => {
  it("parses multiple files and counts additions and deletions", () => {
    const raw = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,2 +1,3 @@",
      " const x = 1;",
      "-const y = 2;",
      "+const y = 3;",
      "+const z = 4;",
      "diff --git a/src/b.ts b/src/b.ts",
      "--- a/src/b.ts",
      "+++ b/src/b.ts",
      "@@ -1,1 +1,1 @@",
      "-old",
      "+new",
    ].join("\n");

    const files = parseUnifiedDiff(raw);
    expect(files).toHaveLength(2);
    expect(files[0]?.path).toBe("src/a.ts");
    expect(files[0]?.additions).toBe(2);
    expect(files[0]?.deletions).toBe(1);
    expect(files[1]?.path).toBe("src/b.ts");
    expect(files[1]?.additions).toBe(1);
    expect(files[1]?.deletions).toBe(1);
  });

  it("starts a new ParsedDiffFile on --- without diff --git and marks extended headers as meta", () => {
    const raw = [
      "--- a/first.ts",
      "+++ b/first.ts",
      "@@ -1,1 +1,1 @@",
      "-a",
      "+b",
      "\\ No newline at end of file",
      "--- a/second.ts",
      "+++ b/second.ts",
      "@@ -1,1 +1,1 @@",
      "-c",
      "+d",
    ].join("\n");

    const files = parseUnifiedDiff(raw);
    expect(files).toHaveLength(2);
    expect(files[0]?.path).toBe("first.ts");
    expect(files[0]?.lines.some((l) => l.kind === "meta" && l.text.startsWith("\\ No newline"))).toBe(
      true,
    );
    expect(files[1]?.path).toBe("second.ts");
    expect(files[1]?.additions).toBe(1);
    expect(files[1]?.deletions).toBe(1);
  });

  it("classifies git extended headers as meta", () => {
    const raw = [
      "diff --git a/old.ts b/new.ts",
      "similarity index 90%",
      "rename from old.ts",
      "rename to new.ts",
      "new file mode 100644",
      "index 1111111..2222222 100644",
      "--- a/old.ts",
      "+++ b/new.ts",
      "@@ -1,1 +1,1 @@",
      "-oldLine",
      "+newLine",
    ].join("\n");

    const files = parseUnifiedDiff(raw);
    expect(files).toHaveLength(1);
    const metaLines = files[0]?.lines.filter((l) => l.kind === "meta") ?? [];
    expect(metaLines.length).toBe(8);
  });

  it("auto-collapses large diffs past 300 lines in full mode and 40 lines in compact mode", () => {
    expect(shouldAutoCollapseDiffFile(AUTO_COLLAPSE_DIFF_LINES, false)).toBe(false);
    expect(shouldAutoCollapseDiffFile(AUTO_COLLAPSE_DIFF_LINES + 1, false)).toBe(true);
    expect(shouldAutoCollapseDiffFile(40, true)).toBe(false);
    expect(shouldAutoCollapseDiffFile(41, true)).toBe(true);
  });
});
