export interface MarkdownChunk {
  key: string;
  source: string;
}

export interface PartitionedMarkdown {
  committed: MarkdownChunk[];
  activeTail: string;
}

function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function matchFenceOpen(line: string): { char: string; len: number } | null {
  const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  if (!m) return null;
  const seq = m[1] ?? "";
  const ch = seq[0] ?? "";
  if (ch === "`" && line.slice(m[0].length).includes("`")) {
    return null;
  }
  return { char: ch, len: seq.length };
}

function isFenceClose(line: string, fenceChar: string, fenceLen: number): boolean {
  const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  if (!m) return false;
  const seq = m[1] ?? "";
  return seq[0] === fenceChar && seq.length >= fenceLen;
}

function isListLine(line: string): boolean {
  return /^ {0,3}(?:[-*+]|\d+[.)])\s+/.test(line);
}

function isBlockquoteLine(line: string): boolean {
  return /^ {0,3}>/.test(line);
}

function isIndentedContinuation(line: string): boolean {
  return /^(?: {2,}|\t)\S/.test(line);
}

function nextNonBlankLine(lines: string[], fromIdx: number): string | null {
  for (let i = fromIdx; i < lines.length; i++) {
    const l = lines[i] ?? "";
    if (l.trim().length > 0) return l;
  }
  return null;
}

export function splitStableMarkdownBlocks(
  source: string,
  isStreaming: boolean,
): PartitionedMarkdown {
  if (!source) {
    return { committed: [], activeTail: "" };
  }

  const lines = source.split("\n");
  const blocks: string[] = [];
  let currentLines: string[] = [];
  let fence: { char: string; len: number } | null = null;
  let inDollarMath = false;
  let inBracketMath = false;
  let currentKind: "normal" | "list" | "quote" = "normal";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (fence) {
      currentLines.push(line);
      if (isFenceClose(line, fence.char, fence.len)) {
        fence = null;
      }
      continue;
    }

    if (inDollarMath) {
      currentLines.push(line);
      if (trimmed === "$$" || (trimmed.endsWith("$$") && trimmed.length > 2)) {
        inDollarMath = false;
      }
      continue;
    }

    if (inBracketMath) {
      currentLines.push(line);
      if (trimmed === "\\]" || trimmed.endsWith("\\]")) {
        inBracketMath = false;
      }
      continue;
    }

    const openedFence = matchFenceOpen(line);
    if (openedFence) {
      fence = openedFence;
      currentLines.push(line);
      continue;
    }

    if (trimmed.startsWith("$$")) {
      currentLines.push(line);
      const rest = trimmed.slice(2);
      if (!rest.includes("$$")) {
        inDollarMath = true;
      }
      continue;
    }

    if (trimmed.startsWith("\\[")) {
      currentLines.push(line);
      if (!trimmed.includes("\\]")) {
        inBracketMath = true;
      }
      continue;
    }

    if (trimmed.length === 0) {
      if (currentLines.length === 0) continue;
      const upcoming = nextNonBlankLine(lines, i + 1);
      const keepTogether =
        upcoming !== null &&
        ((currentKind === "list" && (isListLine(upcoming) || isIndentedContinuation(upcoming))) ||
          (currentKind === "quote" && isBlockquoteLine(upcoming)));
      if (keepTogether) {
        currentLines.push(line);
      } else {
        blocks.push(currentLines.join("\n"));
        currentLines = [];
        currentKind = "normal";
      }
      continue;
    }

    if (currentLines.length === 0) {
      if (isListLine(line)) {
        currentKind = "list";
      } else if (isBlockquoteLine(line)) {
        currentKind = "quote";
      } else {
        currentKind = "normal";
      }
    }
    currentLines.push(line);
  }

  const hasOpenStructure = fence !== null || inDollarMath || inBracketMath;
  if (currentLines.length > 0) {
    blocks.push(currentLines.join("\n"));
  }

  if (blocks.length === 0) {
    return { committed: [], activeTail: "" };
  }

  const endsWithDoubleNewline = /\n\s*\n\s*$/.test(source);
  if (isStreaming && (hasOpenStructure || !endsWithDoubleNewline)) {
    const tail = blocks.pop() ?? "";
    const committed: MarkdownChunk[] = blocks.map((blockSrc, idx) => ({
      key: `${idx}-${fnv1a32(blockSrc)}`,
      source: blockSrc,
    }));
    return { committed, activeTail: tail };
  }

  const committed: MarkdownChunk[] = blocks.map((blockSrc, idx) => ({
    key: `${idx}-${fnv1a32(blockSrc)}`,
    source: blockSrc,
  }));
  return { committed, activeTail: "" };
}
