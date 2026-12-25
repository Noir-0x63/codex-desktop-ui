import { describe, expect, it } from "vitest";
import {
  clearMarkdownBlockCache,
  getMarkdownBlockRenderCount,
  getMarkdownRenderRevision,
  isSafeExternalUrl,
  isSafeKatexStyle,
  preloadLanguages,
  preloadMath,
  renderSafeMarkdown,
  renderSafeMarkdownBlock,
  renderSafeMarkdownBlockSync,
  renderSafeMarkdownSync,
  sanitizeRawSvg,
} from "../src/lib/utils/markdown";
import { splitStableMarkdownBlocks } from "../src/lib/utils/markdownBlocks";

describe("markdown sanitization", () => {
  it("strips script tags, iframes, and event handlers", async () => {
    const hostile = [
      "Hello **world**",
      '<script>alert("xss")</script>',
      '<img src="x" onerror="alert(1)" />',
      '<iframe src="https://evil.example"></iframe>',
      "[click](javascript:alert(1))",
      "[safe](https://openai.com)",
    ].join("\n\n");

    const html = await renderSafeMarkdown(hostile);
    expect(html).toContain("<strong>world</strong>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="https://openai.com"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("renders fenced code blocks with copy metadata and supports sync render once initialized", async () => {
    const md = "```ts\nconst n = 1;\n```";
    await preloadLanguages(md);
    const html = await renderSafeMarkdown(md);
    expect(html).toContain('data-copy-code="true"');
    expect(html).toContain('data-lang="ts"');
    expect(html).not.toContain("onclick");

    const syncHtml = renderSafeMarkdownSync("```ts\nconst n = 2;\n```");
    expect(syncHtml).not.toBeNull();
    expect(syncHtml).toContain("const");
  });

  it("validates external URL schemes", () => {
    expect(isSafeExternalUrl("https://developers.openai.com/codex/app-server")).toBe(true);
    expect(isSafeExternalUrl("http://localhost:1420")).toBe(true);
    expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false);
  });

  it("renders KaTeX math safely without corrupting prices, env vars, or inline styles", async () => {
    const src = [
      "Cost is $100 and $200, path is $HOME and $PATH, code `$x + y$`.",
      "Inline math $E = mc^2$ and \\(a^2 + b^2 = c^2\\).",
      "",
      "$$",
      "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
      "$$",
      "",
      '<span style="background-image:url(https://evil.example)">hostile</span>',
    ].join("\n");

    const loaded = await preloadMath(src);
    expect(loaded).toBe(true);
    const html = await renderSafeMarkdown(src);

    expect(html).toContain("$100 and $200");
    expect(html).toContain("$HOME and $PATH");
    expect(html).toContain("<code>$x + y$</code>");
    expect(html).toContain("a^2 + b^2 = c^2");
    expect(html).toContain("katex");
    expect(html).toContain("katex-block-wrap");
    expect(html).not.toContain('<span style="background-image');
    expect(isSafeKatexStyle("top: -2.3em; margin-right: 0.05em;")).toBe(true);
    expect(isSafeKatexStyle("background: url(javascript:alert(1))")).toBe(false);
  });

  it("emits controlled mermaid containers and sanitizes raw SVG", async () => {
    const md = "```mermaid\ngraph TD\nA-->B\n```";
    const html = await renderSafeMarkdown(md);
    expect(html).toContain('data-mermaid-diagram="pending"');
    expect(html).toContain('data-mermaid-toggle="true"');

    const cleanSvg = sanitizeRawSvg(
      '<svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(1)</script><rect width="10" height="10"/></svg>',
    );
    expect(cleanSvg).toContain("<rect");
    expect(cleanSvg).not.toContain("<script");
    expect(cleanSvg).not.toContain("onload");
  });
});

describe("incremental markdown block partitioning and cache", () => {
  it("keeps unclosed code and mermaid fences in activeTail during streaming", () => {
    const partial = [
      "First paragraph.",
      "",
      "```mermaid",
      "graph TD",
      "  A --> B",
    ].join("\n");

    const duringStream = splitStableMarkdownBlocks(partial, true);
    expect(duringStream.committed).toHaveLength(1);
    expect(duringStream.committed[0]?.source).toBe("First paragraph.");
    expect(duringStream.activeTail).toContain("```mermaid");

    const closed = `${partial}\n\`\`\`\n\n`;
    const afterClose = splitStableMarkdownBlocks(closed, true);
    expect(afterClose.committed).toHaveLength(2);
    expect(afterClose.committed[0]?.key).toBe(duringStream.committed[0]?.key);
    expect(afterClose.committed[1]?.source).toContain("A --> B");
    expect(afterClose.activeTail).toBe("");
  });

  it("never splits unclosed display math, loose lists, or multi-paragraph blockquotes", () => {
    const unclosedMath = "Intro\n\n$$\nx^2 +\n\ny^2";
    const mathPart = splitStableMarkdownBlocks(unclosedMath, true);
    expect(mathPart.committed).toHaveLength(1);
    expect(mathPart.activeTail).toContain("x^2 +");
    expect(mathPart.activeTail).toContain("y^2");

    const looseList = "1. First item\n\n2. Second item\n\n3. Third item";
    const listPart = splitStableMarkdownBlocks(looseList, false);
    expect(listPart.committed).toHaveLength(1);
    expect(listPart.committed[0]?.source).toBe(looseList);

    const quote = "> Line one\n\n> Line two";
    const quotePart = splitStableMarkdownBlocks(quote, false);
    expect(quotePart.committed).toHaveLength(1);
    expect(quotePart.committed[0]?.source).toBe(quote);
  });

  it("preserves committed block keys and incurs zero redundant renders across streaming deltas", async () => {
    clearMarkdownBlockCache();
    await renderSafeMarkdownBlock("warmup");
    clearMarkdownBlockCache();

    const stablePrefix = [
      "## Architecture",
      "",
      "```ts\nconst stable = true;\n```",
      "",
      "Finalized paragraph.",
      "",
      "",
    ].join("\n");

    const delta1 = `${stablePrefix}Streaming word one`;
    const p1 = splitStableMarkdownBlocks(delta1, true);
    expect(p1.committed).toHaveLength(3);
    for (const chunk of p1.committed) {
      expect(renderSafeMarkdownBlockSync(chunk.source)).not.toBeNull();
    }
    expect(getMarkdownBlockRenderCount()).toBe(3);

    const delta2 = `${stablePrefix}Streaming word one two three`;
    const p2 = splitStableMarkdownBlocks(delta2, true);
    expect(p2.committed.map((c) => c.key)).toEqual(p1.committed.map((c) => c.key));
    for (const chunk of p2.committed) {
      expect(renderSafeMarkdownBlockSync(chunk.source)).not.toBeNull();
    }
    expect(getMarkdownBlockRenderCount()).toBe(3);
  });

  it("invalidates cached block output when a newly loaded language increments render revision", async () => {
    clearMarkdownBlockCache();
    const rustSnippet = "```rust\nfn main() { println!(\"ok\"); }\n```";
    const revBefore = getMarkdownRenderRevision();
    const firstHtml = await renderSafeMarkdownBlock(rustSnippet);
    expect(getMarkdownBlockRenderCount()).toBe(1);

    const loaded = await preloadLanguages(rustSnippet);
    if (loaded) {
      expect(getMarkdownRenderRevision()).toBeGreaterThan(revBefore);
      const secondHtml = renderSafeMarkdownBlockSync(rustSnippet);
      expect(secondHtml).not.toBeNull();
      expect(secondHtml).not.toBe(firstHtml);
      expect(getMarkdownBlockRenderCount()).toBe(2);
    }
  });
});
