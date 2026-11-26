import type MarkdownItCtorType from "markdown-it";
import type DOMPurifyType from "dompurify";
import type { HLJSApi } from "highlight.js";

type MarkdownItInstance = InstanceType<typeof MarkdownItCtorType>;

let mdInstance: MarkdownItInstance | null = null;
let purifyInstance: typeof DOMPurifyType | null = null;
let hljsInstance: HLJSApi | null = null;
let hljsCorePromise: Promise<HLJSApi> | null = null;
let pipelinePromise: Promise<{ md: MarkdownItInstance; purify: typeof DOMPurifyType }> | null = null;
const loadedLangs = new Set<string>();
const inFlightLangs = new Map<string, Promise<void>>();

const ALLOWED_SCHEMES = new Set(["http:", "https:", "mailto:"]);

const LANG_IMPORTERS: Record<string, () => Promise<{ default: unknown }>> = {
  typescript: () => import("highlight.js/lib/languages/typescript"),
  ts: () => import("highlight.js/lib/languages/typescript"),
  javascript: () => import("highlight.js/lib/languages/javascript"),
  js: () => import("highlight.js/lib/languages/javascript"),
  rust: () => import("highlight.js/lib/languages/rust"),
  rs: () => import("highlight.js/lib/languages/rust"),
  python: () => import("highlight.js/lib/languages/python"),
  py: () => import("highlight.js/lib/languages/python"),
  bash: () => import("highlight.js/lib/languages/bash"),
  sh: () => import("highlight.js/lib/languages/bash"),
  shell: () => import("highlight.js/lib/languages/bash"),
  json: () => import("highlight.js/lib/languages/json"),
  css: () => import("highlight.js/lib/languages/css"),
  xml: () => import("highlight.js/lib/languages/xml"),
  html: () => import("highlight.js/lib/languages/xml"),
  svelte: () => import("highlight.js/lib/languages/xml"),
  sql: () => import("highlight.js/lib/languages/sql"),
  yaml: () => import("highlight.js/lib/languages/yaml"),
  yml: () => import("highlight.js/lib/languages/yaml"),
  toml: () => import("highlight.js/lib/languages/ini"),
  diff: () => import("highlight.js/lib/languages/diff"),
  markdown: () => import("highlight.js/lib/languages/markdown"),
  md: () => import("highlight.js/lib/languages/markdown"),
};

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function ensureHighlightCore(): Promise<HLJSApi> {
  if (hljsInstance) return hljsInstance;
  if (!hljsCorePromise) {
    hljsCorePromise = import("highlight.js/lib/core").then((mod) => {
      hljsInstance = mod.default;
      return hljsInstance;
    });
  }
  return hljsCorePromise;
}

export async function preloadLanguages(markdown: string): Promise<boolean> {
  const fenceRegex = /```([a-zA-Z0-9_-]+)/g;
  const tasks: Array<Promise<boolean>> = [];
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(markdown)) !== null) {
    const lang = (match[1] ?? "").toLowerCase();
    if (!lang || loadedLangs.has(lang)) continue;
    const importer = LANG_IMPORTERS[lang];
    if (!importer) continue;
    const existing = inFlightLangs.get(lang);
    if (existing) {
      tasks.push(existing.then(() => false));
      continue;
    }
    const task = (async () => {
      const [hljs, langMod] = await Promise.all([ensureHighlightCore(), importer()]);
      if (!loadedLangs.has(lang)) {
        hljs.registerLanguage(lang, langMod.default as Parameters<HLJSApi["registerLanguage"]>[1]);
        loadedLangs.add(lang);
      }
    })().finally(() => {
      inFlightLangs.delete(lang);
    });
    inFlightLangs.set(lang, task);
    tasks.push(task.then(() => true));
  }
  if (tasks.length === 0) return false;
  const results = await Promise.all(tasks);
  return results.some(Boolean);
}

function buildFenceHtml(code: string, lang: string): string {
  const normalized = lang.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  let inner = escapeHtml(code);
  let codeClass = "";

  if (hljsInstance && normalized && hljsInstance.getLanguage(normalized)) {
    try {
      inner = hljsInstance.highlight(code, {
        language: normalized,
        ignoreIllegals: true,
      }).value;
      codeClass = `hljs language-${escapeHtml(normalized)}`;
    } catch {
      inner = escapeHtml(code);
      codeClass = "";
    }
  }

  const label = normalized || "text";
  const preAttr = normalized ? ` data-lang="${escapeHtml(normalized)}"` : "";
  const classAttr = codeClass ? ` class="${codeClass}"` : "";
  return `<div class="code-block-wrap"><div class="code-block-head"><span class="code-lang">${escapeHtml(label)}</span><button type="button" class="code-copy-btn" data-copy-code="true" aria-label="Copy code">Copy</button></div><pre class="code-block"${preAttr}><code${classAttr}>${inner}</code></pre></div>`;
}

async function ensureMarkdownPipeline(): Promise<{
  md: MarkdownItInstance;
  purify: typeof DOMPurifyType;
}> {
  if (mdInstance && purifyInstance) {
    return { md: mdInstance, purify: purifyInstance };
  }
  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      const [MarkdownItMod, DOMPurifyMod] = await Promise.all([
        import("markdown-it"),
        import("dompurify"),
      ]);
      if (!mdInstance) {
        const MarkdownItCtor = MarkdownItMod.default;
        const md = new MarkdownItCtor({
          html: false,
          linkify: true,
          typographer: false,
          breaks: true,
        });
        md.renderer.rules.fence = (tokens, idx) => {
          const token = tokens[idx];
          if (!token) return "";
          return buildFenceHtml(token.content, token.info);
        };
        mdInstance = md;
      }
      if (!purifyInstance) {
        const maybeFactory = DOMPurifyMod.default as unknown as {
          sanitize?: typeof DOMPurifyType.sanitize;
          (win: Window): typeof DOMPurifyType;
        };
        if (typeof maybeFactory.sanitize === "function") {
          purifyInstance = DOMPurifyMod.default;
        } else {
          purifyInstance = maybeFactory(window);
        }
      }
      return { md: mdInstance, purify: purifyInstance };
    })();
  }
  return pipelinePromise;
}

export function isSafeExternalUrl(href: string): boolean {
  try {
    const parsed = new URL(href);
    return ALLOWED_SCHEMES.has(parsed.protocol);
  } catch {
    return false;
  }
}

function sanitizeRenderedHtml(
  source: string,
  md: MarkdownItInstance,
  purify: typeof DOMPurifyType,
): string {
  const rawHtml = md.render(source);
  const clean = purify.sanitize(rawHtml, {
    ALLOWED_TAGS: [
      "p",
      "br",
      "strong",
      "em",
      "del",
      "code",
      "pre",
      "blockquote",
      "ul",
      "ol",
      "li",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "hr",
      "a",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "span",
      "div",
      "button",
    ],
    ALLOWED_ATTR: [
      "href",
      "class",
      "data-lang",
      "data-copy-code",
      "type",
      "aria-label",
      "rel",
      "target",
    ],
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "input"],
    FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover", "style"],
  });

  if (typeof document === "undefined") {
    return clean;
  }

  const template = document.createElement("template");
  template.innerHTML = clean;
  const anchors = template.content.querySelectorAll("a");
  for (const anchor of anchors) {
    const href = anchor.getAttribute("href") ?? "";
    if (!isSafeExternalUrl(href)) {
      anchor.removeAttribute("href");
      anchor.setAttribute("data-blocked-url", "true");
    } else {
      anchor.setAttribute("rel", "noopener noreferrer");
      anchor.setAttribute("target", "_blank");
    }
  }
  return template.innerHTML;
}

export function renderSafeMarkdownSync(source: string): string | null {
  if (!mdInstance || !purifyInstance) return null;
  return sanitizeRenderedHtml(source, mdInstance, purifyInstance);
}

export async function renderSafeMarkdown(source: string): Promise<string> {
  const { md, purify } = await ensureMarkdownPipeline();
  return sanitizeRenderedHtml(source, md, purify);
}
