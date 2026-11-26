import { describe, expect, it } from "vitest";
import {
  isSafeExternalUrl,
  preloadLanguages,
  renderSafeMarkdown,
  renderSafeMarkdownSync,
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
});
