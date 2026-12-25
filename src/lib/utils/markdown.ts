import type MarkdownItCtorType from "markdown-it";
import type DOMPurifyType from "dompurify";
import type { HLJSApi } from "highlight.js";
import type { KatexOptions } from "katex";

interface KatexModule {
  renderToString(tex: string, options?: KatexOptions): string;
}

interface MermaidApi {
  initialize(config: Record<string, unknown>): void;
  render(id: string, text: string): Promise<{ svg: string }>;
}

type MarkdownItInstance = InstanceType<typeof MarkdownItCtorType>;
type BlockState = Parameters<Parameters<MarkdownItInstance["block"]["ruler"]["before"]>[2]>[0];
type InlineState = Parameters<Parameters<MarkdownItInstance["inline"]["ruler"]["after"]>[2]>[0];

let mdInstance: MarkdownItInstance | null = null;
let purifyInstance: typeof DOMPurifyType | null = null;
let purifyHookInstalled = false;
let hljsInstance: HLJSApi | null = null;
let hljsCorePromise: Promise<HLJSApi> | null = null;
let katexInstance: KatexModule | null = null;
let katexPromise: Promise<KatexModule> | null = null;
let mermaidInstance: MermaidApi | null = null;
let mermaidPromise: Promise<MermaidApi> | null = null;
let mermaidThemeApplied: "dark" | "light" | null = null;
let mermaidSeq = 0;
let pipelinePromise: Promise<{ md: MarkdownItInstance; purify: typeof DOMPurifyType }> | null = null;
const loadedLangs = new Set<string>();
const inFlightLangs = new Map<string, Promise<void>>();
const MAX_BLOCK_CACHE_ENTRIES = 400;
let markdownRenderRevision = 0;
let blockRenderCount = 0;
const blockHtmlCache = new Map<string, string>();

const ALLOWED_SCHEMES = new Set(["http:", "https:", "mailto:"]);

const SAFE_KATEX_CSS_PROPS = new Set([
  "top",
  "bottom",
  "left",
  "right",
  "width",
  "min-width",
  "max-width",
  "height",
  "min-height",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "vertical-align",
  "border-bottom-width",
  "border-top-width",
  "position",
  "display",
  "font-size",
  "line-height",
  "color",
  "background-color",
]);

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

export function isSafeKatexStyle(styleValue: string): boolean {
  const lower = styleValue.toLowerCase();
  if (
    lower.includes("url(") ||
    lower.includes("expression(") ||
    lower.includes("@import") ||
    lower.includes("javascript:")
  ) {
    return false;
  }
  const declarations = styleValue
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (declarations.length === 0) return false;
  for (const decl of declarations) {
    const colonIdx = decl.indexOf(":");
    if (colonIdx <= 0) return false;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!SAFE_KATEX_CSS_PROPS.has(prop) || val.length === 0 || val.length > 80) {
      return false;
    }
    if (!/^[#(),.%a-zA-Z0-9\s+-]+$/.test(val)) {
      return false;
    }
  }
  return true;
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
    if (!lang || lang === "mermaid" || loadedLangs.has(lang)) continue;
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
        markdownRenderRevision += 1;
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

export async function preloadMath(markdown: string): Promise<boolean> {
  if (katexInstance) return false;
  const hasMathCandidate =
    markdown.includes("$$") ||
    markdown.includes("\\(") ||
    markdown.includes("\\[") ||
    /(^|[^\\])\$[^\s$][^$\n]*[^\s$]\$/.test(markdown);
  if (!hasMathCandidate) return false;
  if (!katexPromise) {
    katexPromise = Promise.all([
      import("katex"),
      import("katex/dist/katex.min.css"),
    ]).then(([mod]) => {
      const api = (mod.default ?? mod) as unknown as KatexModule;
      katexInstance = api;
      markdownRenderRevision += 1;
      return api;
    });
  }
  await katexPromise;
  return true;
}

function renderTexHtml(tex: string, displayMode: boolean): string {
  if (!katexInstance) {
    const tag = displayMode ? "div" : "span";
    return `<${tag} class="math-pending">${escapeHtml(tex)}</${tag}>`;
  }
  try {
    return katexInstance.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

function isWordOrDollarChar(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f ||
    code === 0x24
  );
}

function isValidInlineDollar(state: InlineState, pos: number): boolean {
  const max = state.posMax;
  const src = state.src;
  const afterOpen = src.charCodeAt(pos + 1);
  if (afterOpen === 0x24 || afterOpen === 0x20 || afterOpen === 0x09 || afterOpen === 0x0a) {
    return false;
  }
  const beforeOpen = pos > 0 ? src.charCodeAt(pos - 1) : 0;
  if (beforeOpen === 0x5c || isWordOrDollarChar(beforeOpen)) return false;

  let cursor = pos + 1;
  while (cursor < max) {
    const ch = src.charCodeAt(cursor);
    if (ch === 0x0a || ch === 0x60) return false;
    if (ch === 0x5c) {
      cursor += 2;
      continue;
    }
    if (ch === 0x24) {
      const prev = src.charCodeAt(cursor - 1);
      if (prev === 0x20 || prev === 0x09) return false;
      const afterClose = cursor + 1 < max ? src.charCodeAt(cursor + 1) : 0;
      if (isWordOrDollarChar(afterClose)) return false;
      return cursor > pos + 1;
    }
    cursor++;
  }
  return false;
}

function mathInlineRule(state: InlineState, silent: boolean): boolean {
  const start = state.pos;
  const src = state.src;
  const max = state.posMax;

  if (src.charCodeAt(start) === 0x5c && src.charCodeAt(start + 1) === 0x28) {
    let cursor = start + 2;
    while (cursor < max - 1) {
      if (src.charCodeAt(cursor) === 0x5c && src.charCodeAt(cursor + 1) === 0x29) {
        if (!silent) {
          const token = state.push("math_inline", "math", 0);
          token.content = src.slice(start + 2, cursor);
        }
        state.pos = cursor + 2;
        return true;
      }
      if (src.charCodeAt(cursor) === 0x0a) return false;
      cursor++;
    }
    return false;
  }

  if (src.charCodeAt(start) === 0x24) {
    if (!isValidInlineDollar(state, start)) return false;
    let cursor = start + 1;
    while (cursor < max) {
      if (src.charCodeAt(cursor) === 0x5c) {
        cursor += 2;
        continue;
      }
      if (src.charCodeAt(cursor) === 0x24) {
        if (!silent) {
          const token = state.push("math_inline", "math", 0);
          token.content = src.slice(start + 1, cursor);
        }
        state.pos = cursor + 1;
        return true;
      }
      cursor++;
    }
  }

  return false;
}

function mathBlockRule(
  state: BlockState,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  const bMarks = state.bMarks;
  const eMarks = state.eMarks;
  const tShift = state.tShift;
  let pos = (bMarks[startLine] ?? 0) + (tShift[startLine] ?? 0);
  let max = eMarks[startLine] ?? 0;
  if (pos + 2 > max) return false;

  const opener = state.src.slice(pos, pos + 2);
  if (opener !== "$$" && opener !== "\\[") return false;
  const closer = opener === "$$" ? "$$" : "\\]";

  const firstLine = state.src.slice(pos + 2, max);
  let nextLine = startLine;
  let found = false;
  let lastLineContent = "";

  const singleLineClose = firstLine.trim().endsWith(closer);
  if (singleLineClose) {
    lastLineContent = firstLine.trim().slice(0, -closer.length);
    found = true;
  } else {
    while (nextLine + 1 < endLine) {
      nextLine++;
      pos = (bMarks[nextLine] ?? 0) + (tShift[nextLine] ?? 0);
      max = eMarks[nextLine] ?? 0;
      if (pos < max && (tShift[nextLine] ?? 0) < state.sCount[nextLine]!) break;
      const slice = state.src.slice(pos, max).trim();
      if (slice.endsWith(closer)) {
        lastLineContent = slice.slice(0, -closer.length);
        found = true;
        break;
      }
    }
  }

  if (!found) return false;
  if (silent) return true;

  state.line = nextLine + 1;
  const token = state.push("math_block", "math", 0);
  token.block = true;
  token.map = [startLine, state.line];
  if (startLine === nextLine) {
    token.content = lastLineContent.trim();
  } else {
    const middle = state.getLines(startLine + 1, nextLine, tShift[startLine] ?? 0, false);
    token.content = `${firstLine}\n${middle}${lastLineContent}`.trim();
  }
  return true;
}

function buildFenceHtml(code: string, lang: string): string {
  const normalized = lang.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (normalized === "mermaid") {
    const escapedSource = escapeHtml(code);
    return `<div class="mermaid-block-wrap"><div class="code-block-head"><span class="code-lang">mermaid</span><div class="mermaid-head-actions"><button type="button" class="code-copy-btn" data-mermaid-toggle="true" aria-label="Toggle Mermaid source">Code</button><button type="button" class="code-copy-btn" data-copy-code="true" aria-label="Copy code">Copy</button></div></div><div class="mermaid-render" data-mermaid-diagram="pending"></div><pre class="code-block mermaid-source" data-lang="mermaid" hidden><code>${escapedSource}</code></pre></div>`;
  }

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
        md.block.ruler.before("fence", "math_block", mathBlockRule, {
          alt: ["paragraph", "reference", "blockquote", "list"],
        });
        md.inline.ruler.before("escape", "math_inline", mathInlineRule);
        md.renderer.rules.math_inline = (tokens, idx) => renderTexHtml(tokens[idx]?.content ?? "", false);
        md.renderer.rules.math_block = (tokens, idx) =>
          `<div class="katex-block-wrap">${renderTexHtml(tokens[idx]?.content ?? "", true)}</div>`;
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
      if (purifyInstance && !purifyHookInstalled) {
        purifyHookInstalled = true;
        purifyInstance.addHook("uponSanitizeAttribute", (node, data) => {
          if (data.attrName !== "style") return;
          const inKatex =
            node instanceof Element && node.closest(".katex, .katex-display") !== null;
          if (!inKatex || !isSafeKatexStyle(data.attrValue)) {
            data.keepAttr = false;
          }
        });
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
      "math",
      "semantics",
      "mrow",
      "mtext",
      "mn",
      "mo",
      "mi",
      "mspace",
      "mover",
      "munder",
      "munderover",
      "msup",
      "msub",
      "msubsup",
      "mfrac",
      "mroot",
      "msqrt",
      "mtable",
      "mtr",
      "mtd",
      "annotation",
      "svg",
      "path",
      "line",
      "rect",
      "g",
    ],
    ALLOWED_ATTR: [
      "href",
      "class",
      "style",
      "hidden",
      "data-lang",
      "data-copy-code",
      "data-mermaid-diagram",
      "data-mermaid-toggle",
      "type",
      "aria-label",
      "aria-hidden",
      "rel",
      "target",
      "xmlns",
      "mathvariant",
      "encoding",
      "viewBox",
      "d",
      "width",
      "height",
      "preserveAspectRatio",
      "x1",
      "y1",
      "x2",
      "y2",
      "x",
      "y",
    ],
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "input"],
    FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover"],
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

export function isMarkdownPipelineReady(): boolean {
  return mdInstance !== null && purifyInstance !== null;
}

export async function ensureMarkdownReady(): Promise<void> {
  await ensureMarkdownPipeline();
}

export function getMarkdownRenderRevision(): number {
  return markdownRenderRevision;
}

export function getMarkdownBlockRenderCount(): number {
  return blockRenderCount;
}

export function clearMarkdownBlockCache(): void {
  blockHtmlCache.clear();
  blockRenderCount = 0;
}

function readBlockCache(cacheKey: string): string | undefined {
  const cached = blockHtmlCache.get(cacheKey);
  if (cached === undefined) return undefined;
  blockHtmlCache.delete(cacheKey);
  blockHtmlCache.set(cacheKey, cached);
  return cached;
}

function writeBlockCache(cacheKey: string, html: string): void {
  if (blockHtmlCache.has(cacheKey)) {
    blockHtmlCache.delete(cacheKey);
  }
  blockHtmlCache.set(cacheKey, html);
  if (blockHtmlCache.size > MAX_BLOCK_CACHE_ENTRIES) {
    const oldestKey = blockHtmlCache.keys().next().value;
    if (oldestKey !== undefined) {
      blockHtmlCache.delete(oldestKey);
    }
  }
}

export function renderSafeMarkdownSync(source: string): string | null {
  if (!mdInstance || !purifyInstance) return null;
  return sanitizeRenderedHtml(source, mdInstance, purifyInstance);
}

export async function renderSafeMarkdown(source: string): Promise<string> {
  const { md, purify } = await ensureMarkdownPipeline();
  return sanitizeRenderedHtml(source, md, purify);
}

export function renderSafeMarkdownBlockSync(source: string): string | null {
  if (!source) return "";
  if (!mdInstance || !purifyInstance) return null;
  const cacheKey = `${markdownRenderRevision}\0${source}`;
  const cached = readBlockCache(cacheKey);
  if (cached !== undefined) return cached;
  blockRenderCount += 1;
  const html = sanitizeRenderedHtml(source, mdInstance, purifyInstance);
  writeBlockCache(cacheKey, html);
  return html;
}

export async function renderSafeMarkdownBlock(source: string): Promise<string> {
  if (!source) return "";
  const { md, purify } = await ensureMarkdownPipeline();
  const cacheKey = `${markdownRenderRevision}\0${source}`;
  const cached = readBlockCache(cacheKey);
  if (cached !== undefined) return cached;
  blockRenderCount += 1;
  const html = sanitizeRenderedHtml(source, md, purify);
  writeBlockCache(cacheKey, html);
  return html;
}

async function ensureMermaid(): Promise<MermaidApi> {
  if (!mermaidInstance) {
    if (!mermaidPromise) {
      mermaidPromise = import("mermaid").then((mod) => {
        const api = (mod.default ?? mod) as unknown as MermaidApi;
        mermaidInstance = api;
        return api;
      });
    }
    await mermaidPromise;
  }
  const activeTheme: "dark" | "light" =
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-theme") === "light"
      ? "light"
      : "dark";
  if (mermaidInstance && mermaidThemeApplied !== activeTheme) {
    mermaidThemeApplied = activeTheme;
    mermaidInstance.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables:
        activeTheme === "light"
          ? {
              darkMode: false,
              background: "#ffffff",
              mainBkg: "#f4f4f4",
              primaryColor: "#f0f0f0",
              primaryTextColor: "#141414",
              primaryBorderColor: "#d0d0d0",
              lineColor: "#525252",
              secondaryColor: "#e8e8e8",
              tertiaryColor: "#fafafa",
              edgeLabelBackground: "#ffffff",
              clusterBkg: "#f7f7f7",
              clusterBorder: "#d4d4d4",
              titleColor: "#141414",
              fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
              fontSize: "13px",
            }
          : {
              darkMode: true,
              background: "#121212",
              mainBkg: "#181818",
              primaryColor: "#1b1b1b",
              primaryTextColor: "#ececec",
              primaryBorderColor: "#333333",
              lineColor: "#8a8a8a",
              secondaryColor: "#141414",
              tertiaryColor: "#0c0c0c",
              edgeLabelBackground: "#161616",
              clusterBkg: "#101010",
              clusterBorder: "#292929",
              titleColor: "#ececec",
              fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
              fontSize: "13px",
            },
    });
  }
  return mermaidInstance!;
}

export async function renderSafeMermaidSvg(source: string): Promise<string | null> {
  const code = source.trim();
  if (!code) return null;
  const [{ purify }, mermaid] = await Promise.all([ensureMarkdownPipeline(), ensureMermaid()]);
  const id = `codex-mermaid-${++mermaidSeq}`;
  try {
    const { svg } = await mermaid.render(id, code);
    const sanitized = purify.sanitize(svg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      ADD_TAGS: ["foreignObject", "div", "span", "p", "br"],
      FORBID_TAGS: ["script", "iframe", "object", "embed"],
      FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover"],
    });
    return sanitized;
  } catch {
    if (typeof document !== "undefined") {
      document.getElementById(`d${id}`)?.remove();
    }
    return null;
  }
}

export function sanitizeRawSvg(svgSource: string): string {
  if (!purifyInstance) {
    return escapeHtml(svgSource);
  }
  return purifyInstance.sanitize(svgSource, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["script", "foreignObject", "iframe", "object", "embed"],
    FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover"],
  });
}
