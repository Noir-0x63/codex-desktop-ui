export interface DiffLine {
  kind: "add" | "del" | "hunk" | "context" | "meta";
  text: string;
}

export interface ParsedDiffFile {
  path: string;
  additions: number;
  deletions: number;
  lines: DiffLine[];
}

const EXTENDED_META_PREFIXES = [
  "index ",
  "new file mode ",
  "deleted file mode ",
  "old mode ",
  "new mode ",
  "similarity index ",
  "dissimilarity index ",
  "rename from ",
  "rename to ",
  "copy from ",
  "copy to ",
  "Binary files ",
  "GIT binary patch",
  "\\ No newline at end of file",
];

function stripDiffPrefix(rawPath: string, prefix: "a/" | "b/"): string {
  const trimmed = rawPath.trim();
  return trimmed.startsWith(prefix) ? trimmed.slice(2) : trimmed;
}

function isExtendedMetaLine(line: string): boolean {
  return EXTENDED_META_PREFIXES.some((p) => line.startsWith(p));
}

export function parseUnifiedDiff(raw: string): ParsedDiffFile[] {
  if (!raw.trim()) return [];
  const rawLines = raw.split(/\r?\n/);
  const files: ParsedDiffFile[] = [];
  let current: ParsedDiffFile | null = null;
  let sawTargetOrBody = false;

  for (const line of rawLines) {
    if (line.startsWith("diff --git ")) {
      if (current) files.push(current);
      const parts = line.split(" ");
      const rawB = parts[3] ?? "unknown";
      current = {
        path: stripDiffPrefix(rawB, "b/"),
        additions: 0,
        deletions: 0,
        lines: [{ kind: "meta", text: line }],
      };
      sawTargetOrBody = false;
      continue;
    }

    if (line.startsWith("--- ")) {
      if (!current || sawTargetOrBody) {
        if (current) files.push(current);
        const rawSource = line.slice(4).trim();
        const sourcePath = stripDiffPrefix(rawSource, "a/");
        current = {
          path: sourcePath && sourcePath !== "/dev/null" ? sourcePath : "patch",
          additions: 0,
          deletions: 0,
          lines: [],
        };
        sawTargetOrBody = false;
      } else if (current.path === "patch") {
        const rawSource = line.slice(4).trim();
        const sourcePath = stripDiffPrefix(rawSource, "a/");
        if (sourcePath && sourcePath !== "/dev/null") {
          current.path = sourcePath;
        }
      }
      current.lines.push({ kind: "meta", text: line });
      continue;
    }

    if (!current) {
      current = {
        path: "patch",
        additions: 0,
        deletions: 0,
        lines: [],
      };
      sawTargetOrBody = false;
    }

    if (line.startsWith("+++ ")) {
      const target = stripDiffPrefix(line.slice(4), "b/");
      if (target && target !== "/dev/null") {
        current.path = target;
      }
      sawTargetOrBody = true;
      current.lines.push({ kind: "meta", text: line });
    } else if (isExtendedMetaLine(line)) {
      current.lines.push({ kind: "meta", text: line });
    } else if (line.startsWith("@@")) {
      sawTargetOrBody = true;
      current.lines.push({ kind: "hunk", text: line });
    } else if (line.startsWith("+")) {
      sawTargetOrBody = true;
      current.additions++;
      current.lines.push({ kind: "add", text: line });
    } else if (line.startsWith("-")) {
      sawTargetOrBody = true;
      current.deletions++;
      current.lines.push({ kind: "del", text: line });
    } else {
      sawTargetOrBody = true;
      current.lines.push({ kind: "context", text: line });
    }
  }

  if (current) files.push(current);
  return files;
}

export const AUTO_COLLAPSE_DIFF_LINES = 300;
export const VIRTUALIZE_DIFF_LINES = 120;

export function shouldAutoCollapseDiffFile(lineCount: number, compact: boolean): boolean {
  return compact ? lineCount > 40 : lineCount > AUTO_COLLAPSE_DIFF_LINES;
}
