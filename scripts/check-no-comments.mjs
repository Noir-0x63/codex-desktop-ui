import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(["node_modules", "target", "dist", ".git", ".svelte-kit"]);
const CODE_EXTS = new Set([".rs", ".ts", ".js", ".mjs", ".svelte", ".css", ".html"]);

function walk(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, results);
    } else if (CODE_EXTS.has(path.extname(entry.name))) {
      results.push(full);
    }
  }
  return results;
}

function scanRust(src) {
  const findings = [];
  let i = 0;
  let line = 1;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (ch === "r" && (src[i + 1] === '"' || src[i + 1] === "#")) {
      let hashes = 0;
      let j = i + 1;
      while (j < n && src[j] === "#") {
        hashes++;
        j++;
      }
      if (src[j] === '"') {
        j++;
        while (j < n) {
          if (src[j] === "\n") line++;
          if (src[j] === '"') {
            let k = 0;
            while (k < hashes && src[j + 1 + k] === "#") k++;
            if (k === hashes) {
              j += 1 + hashes;
              break;
            }
          }
          j++;
        }
        i = j;
        continue;
      }
    }
    if (ch === '"') {
      i++;
      while (i < n) {
        if (src[i] === "\n") line++;
        if (src[i] === "\\") {
          i += 2;
          continue;
        }
        if (src[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "'" && src[i + 1] !== undefined) {
      if (src[i + 1] === "\\") {
        i += 3;
        while (i < n && src[i] !== "'" && src[i] !== "\n") i++;
        if (src[i] === "'") i++;
        continue;
      }
      if (src[i + 2] === "'") {
        i += 3;
        continue;
      }
    }
    if (ch === "/" && src[i + 1] === "/") {
      findings.push({ line, kind: "line comment" });
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      findings.push({ line, kind: "block comment" });
      i += 2;
      let depth = 1;
      while (i < n && depth > 0) {
        if (src[i] === "\n") line++;
        if (src[i] === "/" && src[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (src[i] === "*" && src[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      continue;
    }
    i++;
  }
  return findings;
}

function scanScriptOrCss(src, allowLineComments) {
  const findings = [];
  let i = 0;
  let line = 1;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      while (i < n) {
        if (src[i] === "\n") line++;
        if (src[i] === "\\") {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (allowLineComments && ch === "/" && src[i + 1] === "/") {
      const prev = i > 0 ? src[i - 1] : "";
      if (prev !== ":") {
        findings.push({ line, kind: "line comment" });
        while (i < n && src[i] !== "\n") i++;
        continue;
      }
    }
    if (ch === "/" && src[i + 1] === "*") {
      findings.push({ line, kind: "block comment" });
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") line++;
        i++;
      }
      i += 2;
      continue;
    }
    i++;
  }
  return findings;
}

function scanMarkup(src) {
  const findings = [];
  let idx = 0;
  while ((idx = src.indexOf("<!--", idx)) !== -1) {
    const line = src.slice(0, idx).split("\n").length;
    findings.push({ line, kind: "HTML comment" });
    idx += 4;
  }
  const blockRegex = /<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = blockRegex.exec(src)) !== null) {
    const tag = match[1].toLowerCase();
    const body = match[2];
    const headerLines = src.slice(0, match.index + match[0].indexOf(">") + 1).split("\n").length - 1;
    const sub = scanScriptOrCss(body, tag === "script");
    for (const f of sub) {
      findings.push({ line: headerLines + f.line, kind: `${tag} ${f.kind}` });
    }
  }
  return findings;
}

const files = walk(ROOT);
let totalErrors = 0;

for (const file of files) {
  const ext = path.extname(file);
  const src = fs.readFileSync(file, "utf8");
  let findings = [];
  if (ext === ".rs") {
    findings = scanRust(src);
  } else if (ext === ".ts" || ext === ".js" || ext === ".mjs") {
    findings = scanScriptOrCss(src, true);
  } else if (ext === ".css") {
    findings = scanScriptOrCss(src, false);
  } else if (ext === ".svelte" || ext === ".html") {
    findings = scanMarkup(src);
  }
  for (const f of findings) {
    console.error(`${path.relative(ROOT, file)}:${f.line}: forbidden ${f.kind}`);
    totalErrors++;
  }
}

if (totalErrors > 0) {
  console.error(`Found ${totalErrors} comment violation(s).`);
  process.exit(1);
}

console.log(`Zero-comment check passed across ${files.length} files.`);
