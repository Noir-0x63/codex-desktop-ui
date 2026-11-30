import { describe, expect, it } from "vitest";
import {
  isSafeExternalUrl,
  isSafeKatexStyle,
  preloadLanguages,
  preloadMath,
  renderSafeMarkdown,
  renderSafeMarkdownSync,
  sanitizeRawSvg,
} from "../src/lib/utils/markdown";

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
