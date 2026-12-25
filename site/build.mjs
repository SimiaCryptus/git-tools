#!/usr/bin/env node
/**
 * Builds the unified static site for https://git.cognotik.com into dist-site/:
 *   /                — Gateway overview (all 4 Git tools, inline video showcase, install, docs)
 *   /scope/          — GitScope PWA (built with VITE_BASE_PATH=/scope/)
 *   /demos/<tool>/   — Full narrated demo series (MP4, VTT/SRT, screenshots, walkthrough reports)
 *   /docs/<slug>/    — Rendered Markdown documentation for the suite and each submodule
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const OUT_DIR = path.join(ROOT_DIR, "dist-site");
const SKIP_PWA = process.env.SKIP_PWA_BUILD === "1";

const TOOLS = [
  {
    id: "git-untangle",
    name: "git-untangle",
    badge: "CLI Suite · Rust",
    tagline: "Decompose tangled commits into verified atomic DAGs.",
    summary:
      "Separates mechanical churn from human decisions, computes Minimum Change Scripts (git mcs), stores span-anchored code reviews in Git notes (git review), and offers MCP-backed Git chat (git chat)—while proving byte-for-byte tree equivalence.",
    binaries: ["git-untangle", "git-review", "git-mcs", "git-chat", "git-mcp"],
    repoUrl: "https://github.com/SimiaCryptus/git-untangle",
    installCmd:
      "curl -fsSL https://raw.githubusercontent.com/SimiaCryptus/git-untangle/main/install.sh | sh",
    docPath: path.join(ROOT_DIR, "git-untangle", "README.md"),
    demoDir: path.join(ROOT_DIR, "git-untangle", "demo"),
    highlights: [
      "Deterministic offline mode (--no-llm) + optional LLM refinement",
      "Guaranteed HEAD^{tree} == tip^{tree} equivalence & --verify builds",
      "Git-notes-backed code reviews (refs/notes/review/*) & MCS recipes",
    ],
  },
  {
    id: "gitscope",
    name: "GitScope",
    badge: "Web PWA + Local Server",
    tagline: "Interactive visual Git workspace in your browser or terminal.",
    summary:
      "Explore topologically ordered D3 commit DAGs, side-by-side Monaco diffs, branch comparisons, working files, Git notes, submodules, and a built-in Git terminal—either offline in the browser PWA or backed by native Git via `git scope`.",
    binaries: ["git-scope", "Web PWA (/scope/)"],
    repoUrl: "https://github.com/SimiaCryptus/gitscope",
    installCmd:
      "curl -fsSL https://raw.githubusercontent.com/SimiaCryptus/gitscope/main/install.sh | sh",
    launchHref: "/scope/",
    docPath: path.join(ROOT_DIR, "gitscope", "README.md"),
    demoDir: path.join(ROOT_DIR, "gitscope", "demo"),
    highlights: [
      "Runs real Git objects in-browser (IndexedDB, local folders, ZIP, Smart-HTTP)",
      "Dockable split/floating panels & 13 WCAG-verified OKLCH themes",
      "Launch locally from any repo with `git scope`",
    ],
  },
  {
    id: "pgit",
    name: "pgit",
    badge: "CLI Wrapper · Rust",
    tagline: "Acquire repositories once; materialize working trees via hardlinks.",
    summary:
      "Maintains one durable central bare copy of every repository under ~/.pgit/repos/ and materializes ordinary, independent Git working trees via POSIX hardlinks—including safe branch-local submodule reconciliation.",
    binaries: ["pgit"],
    repoUrl: "https://github.com/SimiaCryptus/pgit",
    installCmd:
      "curl -fsSL https://raw.githubusercontent.com/SimiaCryptus/pgit/main/install.sh | sh",
    docPath: path.join(ROOT_DIR, "pgit", "README.md"),
    demoDir: path.join(ROOT_DIR, "pgit", "demo"),
    highlights: [
      "Boring standard Git working trees (plain git, IDEs, hooks all work)",
      "Disposable cache invariant: deleting ~/.pgit never corrupts checkouts",
      "Auto-reconciles branch-local submodules safely on `pgit switch`",
    ],
  },
  {
    id: "git-fs-watcher",
    name: "git-fs-watcher",
    badge: "Daemon + C-ABI · Linux",
    tagline: "Hardlink-mirrored live filesystem snapshots into Git.",
    summary:
      "Watches a directory tree with recursive Linux inotify, hardlink-mirrors tracked files into an independent Git repository (zero duplicate disk space), respects .gitignore, and batches automatic commits on configurable timers.",
    binaries: ["git-fs-watcher", "git-watch", "libgit_fs_watcher.{so,a}"],
    repoUrl: "https://github.com/acharneski/git-fs-watcher",
    installCmd:
      "curl -fsSL https://raw.githubusercontent.com/acharneski/git-fs-watcher/main/install.sh | sh",
    docPath: path.join(ROOT_DIR, "git-fs-watcher", "README.md"),
    demoDir: path.join(ROOT_DIR, "git-fs-watcher", "demo"),
    highlights: [
      "Zero-copy hardlink mirroring with independent .git history",
      "`git watch <branch>` wrapper pushes background snapshots recursively",
      "Embeddable C shared/static library with generated header",
    ],
  },
];

const DOC_PAGES = [
  {
    slug: "overview",
    title: "Suite Overview",
    subtitle: "Conceptual guide to the Cognotik Git Tools suite",
    sourcePath: path.join(ROOT_DIR, "COGNOTIK.md"),
  },
  ...TOOLS.map((t) => ({
    slug: t.id,
    title: t.name,
    subtitle: t.tagline,
    sourcePath: t.docPath,
    repoUrl: t.repoUrl,
    demoHref: `/${t.id}/demos/`,
    launchHref: t.launchHref,
  })),
];

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function renderInline(raw, repoUrl = "") {
  let out = escapeHtml(raw);
  // Images ![alt](src) -> skip broken local relative badges/images or render safely
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => {
    if (/^https?:\/\//.test(src)) {
      return `<img src="${src}" alt="${alt}" loading="lazy" class="md-badge">`;
    }
    return "";
  });
  // Links [label](href)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    let resolved = href;
    if (
      repoUrl &&
      !/^(?:https?:\/\/|\/|#|mailto:)/.test(href)
    ) {
      resolved = `${repoUrl.replace(/\/$/, "")}/blob/main/${href.replace(/^\.\//, "")}`;
    }
    const isExt = /^https?:\/\//.test(resolved);
    const target = isExt ? ' target="_blank" rel="noopener"' : "";
    return `<a href="${resolved}"${target}>${label}</a>`;
  });
  // Inline code
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  // Bold & italic
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[\s(])_([^_]+)_([\s.,;:!?)]|$)/g, "$1<em>$2</em>$3");
  return out;
}

/** Lightweight, deterministic GitHub-Flavored Markdown -> HTML renderer. */
function renderMarkdown(md, repoUrl = "") {
  const inline = (text) => renderInline(text, repoUrl);
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = line.match(/^```([\w-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "text";
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      const codeEsc = escapeHtml(codeLines.join("\n"));
      html.push(
        `<div class="code-block"><div class="code-head"><span>${escapeHtml(lang)}</span><button type="button" class="copy-btn" data-copy="${escapeHtml(codeLines.join("\n"))}">Copy</button></div><pre><code class="lang-${escapeHtml(lang)}">${codeEsc}</code></pre></div>`,
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+\s*$/.test(line.trim())) {
      html.push("<hr>");
      i++;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      const id = slugify(text);
      html.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote
    if (line.startsWith(">")) {
      const qLines = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        qLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      html.push(`<blockquote><p>${inline(qLines.join(" "))}</p></blockquote>`);
      continue;
    }

    // Table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const parseRow = (row) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseRow(line);
      i += 2; // skip header + separator
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      html.push(
        `<div class="table-wrap"><table><thead><tr>${headers
          .map((h) => `<th>${inline(h)}</th>`)
          .join("")}</tr></thead><tbody>${rows
          .map(
            (r) =>
              `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`,
          )
          .join("")}</tbody></table></div>`,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      html.push(
        `<ul>${items.map((it) => `<li>${inline(it)}</li>`).join("")}</ul>`,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      html.push(
        `<ol>${items.map((it) => `<li>${inline(it)}</li>`).join("")}</ol>`,
      );
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s|```|>|---|\s*[-*]\s+|\s*\d+\.\s+)/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    html.push(`<p>${inline(paraLines.join(" "))}</p>`);
  }

  return html.join("\n");
}

function loadSeriesData(tool) {
  const seriesJsonPath = path.join(tool.demoDir, "series", "series.json");
  if (!existsSync(seriesJsonPath)) {
    return { episodes: [] };
  }
  const manifest = JSON.parse(readFileSync(seriesJsonPath, "utf8"));
  const episodes = (manifest.episodes || []).map((ep) => {
    const base = `/${tool.id}/demos/${ep.slug}`;
    return {
      slug: ep.slug,
      title: ep.title,
      durationSec: ep.durationSec ?? 0,
      screenshots: ep.screenshots ?? 0,
      videoUrl: ep.hasVideo ? `${base}/video.mp4` : null,
      vttUrl: ep.hasVideo ? `${base}/video.vtt` : null,
      reportUrl: `${base}/`,
    };
  });
  return { episodes };
}

const SHARED_CSS = `
:root {
  --bg: #0b0f17;
  --bg-elev: #111827;
  --bg-card: #141c2c;
  --bg-code: #0d1320;
  --border: rgba(148, 163, 184, 0.18);
  --border-strong: rgba(56, 189, 248, 0.45);
  --text: #e5edf8;
  --text-muted: #94a3b8;
  --accent: #38bdf8;
  --accent-strong: #0ea5e9;
  --accent-soft: rgba(56, 189, 248, 0.12);
  --success: #34d399;
  --radius: 14px;
  --shadow: 0 18px 45px rgba(2, 6, 23, 0.45);
  color-scheme: dark;
}
:root[data-theme="light"] {
  --bg: #f8fafc;
  --bg-elev: #ffffff;
  --bg-card: #ffffff;
  --bg-code: #0f172a;
  --border: rgba(15, 23, 42, 0.12);
  --border-strong: rgba(2, 132, 199, 0.45);
  --text: #0f172a;
  --text-muted: #475569;
  --accent: #0284c7;
  --accent-strong: #0369a1;
  --accent-soft: rgba(2, 132, 199, 0.10);
  --success: #059669;
  --shadow: 0 12px 32px rgba(15, 23, 42, 0.08);
  color-scheme: light;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  background: radial-gradient(1200px 600px at 20% -10%, rgba(56, 189, 248, 0.14), transparent 60%), var(--bg);
  color: var(--text);
  line-height: 1.6;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.wrap { max-width: 1180px; margin: 0 auto; padding: 0 24px; }

/* Topbar */
.topbar {
  position: sticky; top: 0; z-index: 40;
  backdrop-filter: blur(14px);
  background: color-mix(in srgb, var(--bg) 82%, transparent);
  border-bottom: 1px solid var(--border);
}
.topbar-inner {
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px; min-height: 64px; flex-wrap: wrap;
}
.brand {
  display: inline-flex; align-items: center; gap: 10px;
  font-weight: 700; font-size: 1.05rem; color: var(--text);
}
.brand:hover { text-decoration: none; }
.brand img { width: 30px; height: 30px; border-radius: 7px; }
.nav-links { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
.nav-links a { color: var(--text-muted); font-size: 0.94rem; font-weight: 500; }
.nav-links a:hover, .nav-links a.active { color: var(--text); text-decoration: none; }
.nav-actions { display: flex; align-items: center; gap: 10px; }

.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  padding: 9px 16px; border-radius: 10px; font-weight: 600; font-size: 0.92rem;
  border: 1px solid var(--border); background: var(--bg-elev); color: var(--text);
  cursor: pointer; transition: border-color 0.15s, transform 0.15s, background 0.15s;
}
.btn:hover { border-color: var(--border-strong); text-decoration: none; transform: translateY(-1px); }
.btn-primary {
  background: linear-gradient(135deg, #0ea5e9, #2563eb);
  border-color: transparent; color: #fff;
  box-shadow: 0 8px 24px rgba(14, 165, 233, 0.28);
}
.btn-primary:hover { filter: brightness(1.06); color: #fff; }
.btn-sm { padding: 6px 12px; font-size: 0.84rem; border-radius: 8px; }

/* Hero */
.hero { padding: 72px 0 48px; }
.eyebrow {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 5px 12px; border-radius: 999px; font-size: 0.82rem; font-weight: 600;
  background: var(--accent-soft); color: var(--accent); border: 1px solid var(--border-strong);
  margin-bottom: 18px;
}
.hero h1 {
  margin: 0 0 16px; font-size: clamp(2.1rem, 4.4vw, 3.35rem);
  line-height: 1.12; letter-spacing: -0.025em; max-width: 18ch;
}
.hero-lead {
  margin: 0 0 28px; font-size: 1.12rem; color: var(--text-muted); max-width: 64ch;
}
.hero-cta { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 28px; }

.install-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  max-width: 760px; padding: 12px 14px; border-radius: 12px;
  background: var(--bg-code); border: 1px solid var(--border); color: #e2e8f0;
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.88rem; overflow-x: auto;
}
.install-bar code { white-space: nowrap; }
.copy-btn {
  padding: 5px 11px; border-radius: 7px; border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(255, 255, 255, 0.06); color: #e2e8f0; font-size: 0.78rem;
  font-weight: 600; cursor: pointer; flex-shrink: 0;
}
.copy-btn:hover { background: rgba(56, 189, 248, 0.22); border-color: var(--accent); }

/* Sections */
section { padding: 48px 0; }
.section-head { margin-bottom: 28px; }
.section-head h2 { margin: 0 0 8px; font-size: 1.75rem; letter-spacing: -0.02em; }
.section-head p { margin: 0; color: var(--text-muted); max-width: 66ch; }

/* Tool Grid */
.tool-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 20px; }
.tool-card {
  display: flex; flex-direction: column; gap: 14px;
  padding: 22px; border-radius: var(--radius);
  background: var(--bg-card); border: 1px solid var(--border);
  box-shadow: var(--shadow);
}
.tool-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tool-card h3 { margin: 0; font-size: 1.25rem; }
.badge {
  font-size: 0.74rem; font-weight: 600; padding: 3px 9px; border-radius: 999px;
  background: var(--accent-soft); color: var(--accent);
}
.tool-tagline { margin: 0; font-weight: 600; font-size: 0.98rem; }
.tool-summary { margin: 0; font-size: 0.92rem; color: var(--text-muted); }
.tool-bins { display: flex; flex-wrap: wrap; gap: 6px; }
.tool-bins code {
  font-size: 0.78rem; padding: 2px 8px; border-radius: 6px;
  background: var(--accent-soft); color: var(--text);
}
.tool-highlights { margin: 0; padding-left: 18px; font-size: 0.88rem; color: var(--text-muted); }
.tool-highlights li { margin-bottom: 4px; }
.tool-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: auto; padding-top: 8px; }

/* Video Showcase */
.showcase {
  background: var(--bg-card); border: 1px solid var(--border);
  border-radius: var(--radius); padding: 22px; box-shadow: var(--shadow);
}
.tool-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px; }
.tab-btn {
  padding: 8px 14px; border-radius: 9px; border: 1px solid var(--border);
  background: var(--bg-elev); color: var(--text-muted); font-weight: 600;
  font-size: 0.9rem; cursor: pointer;
}
.tab-btn[aria-selected="true"] {
  background: var(--accent-soft); color: var(--accent); border-color: var(--border-strong);
}
.showcase-grid { display: grid; grid-template-columns: minmax(0, 1.75fr) minmax(260px, 1fr); gap: 20px; align-items: start; }
@media (max-width: 900px) { .showcase-grid { grid-template-columns: 1fr; } }
.player-frame video {
  width: 100%; aspect-ratio: 16 / 9; border-radius: 10px;
  background: #020617; border: 1px solid var(--border); display: block;
}
.player-meta {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  flex-wrap: wrap; margin-top: 12px;
}
.player-meta h3 { margin: 0; font-size: 1.05rem; }
.ep-list { display: flex; flex-direction: column; gap: 10px; }
.ep-item {
  text-align: left; padding: 12px 14px; border-radius: 10px;
  border: 1px solid var(--border); background: var(--bg-elev); color: var(--text);
  cursor: pointer; transition: border-color 0.15s;
}
.ep-item:hover, .ep-item.active { border-color: var(--border-strong); background: var(--accent-soft); }
.ep-item-title { font-weight: 600; font-size: 0.92rem; display: block; }
.ep-item-meta { font-size: 0.8rem; color: var(--text-muted); }

/* Docs Layout */
.docs-grid { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 32px; padding: 36px 0 64px; }
@media (max-width: 860px) { .docs-grid { grid-template-columns: 1fr; } }
.docs-nav {
  position: sticky; top: 84px; align-self: start;
  display: flex; flex-direction: column; gap: 6px;
  padding: 16px; border-radius: var(--radius);
  background: var(--bg-card); border: 1px solid var(--border);
}
.docs-nav-title { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-muted); margin: 4px 8px 6px; font-weight: 700; }
.docs-nav a {
  padding: 8px 10px; border-radius: 8px; color: var(--text-muted); font-size: 0.92rem; font-weight: 500;
}
.docs-nav a:hover, .docs-nav a.active { background: var(--accent-soft); color: var(--accent); text-decoration: none; }
.doc-article {
  min-width: 0; padding: 28px 32px; border-radius: var(--radius);
  background: var(--bg-card); border: 1px solid var(--border);
}
.doc-article h1 { margin-top: 0; font-size: 2rem; }
.doc-article h2 { margin-top: 2rem; border-bottom: 1px solid var(--border); padding-bottom: 6px; }
.doc-article code {
  font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 0.86em;
  background: var(--accent-soft); padding: 2px 6px; border-radius: 5px;
}
.doc-article pre code { background: transparent; padding: 0; color: #e2e8f0; }
.code-block { margin: 16px 0; border-radius: 10px; overflow: hidden; border: 1px solid var(--border); background: var(--bg-code); }
.code-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 6px 12px; font-size: 0.76rem; color: #94a3b8;
  border-bottom: 1px solid rgba(148, 163, 184, 0.16);
}
.code-block pre { margin: 0; padding: 14px; overflow-x: auto; font-size: 0.86rem; }
.table-wrap { overflow-x: auto; margin: 16px 0; }
table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
th, td { text-align: left; padding: 9px 12px; border-bottom: 1px solid var(--border); }
th { color: var(--text-muted); font-weight: 600; }
blockquote {
  margin: 16px 0; padding: 10px 16px; border-left: 3px solid var(--accent);
  background: var(--accent-soft); border-radius: 0 8px 8px 0;
}
.md-badge { height: 20px; vertical-align: middle; margin-right: 4px; }

footer {
  border-top: 1px solid var(--border); padding: 28px 0 44px;
  color: var(--text-muted); font-size: 0.88rem;
}
.footer-inner { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 16px; }
`;

const SHARED_JS = `
(function () {
  const root = document.documentElement;
  const saved = localStorage.getItem("git-tools-theme");
  if (saved === "light" || saved === "dark") root.dataset.theme = saved;
  const btn = document.getElementById("theme-toggle");
  if (btn) {
    const syncLabel = () => {
      const isLight = root.dataset.theme === "light";
      btn.textContent = isLight ? "Dark" : "Light";
    };
    syncLabel();
    btn.addEventListener("click", () => {
      const next = root.dataset.theme === "light" ? "dark" : "light";
      root.dataset.theme = next;
      localStorage.setItem("git-tools-theme", next);
      syncLabel();
    });
  }
  document.addEventListener("click", async (e) => {
    const copyBtn = e.target.closest(".copy-btn");
    if (!copyBtn) return;
    const text = copyBtn.getAttribute("data-copy") || "";
    try {
      await navigator.clipboard.writeText(text);
      const prev = copyBtn.textContent;
      copyBtn.textContent = "Copied";
      setTimeout(() => { copyBtn.textContent = prev; }, 1400);
    } catch { /* ignore */ }
  });
})();
`;

function renderTopbar(activeSection) {
  return `<header class="topbar">
  <div class="wrap topbar-inner">
    <a class="brand" href="/">
      <img src="/logo.svg" alt="Cognotik Git Tools">
      <span>git.cognotik.com</span>
    </a>
    <nav class="nav-links" aria-label="Primary">
      <a href="/#tools"${activeSection === "home" ? ' class="active"' : ""}>Tools</a>
      <a href="/#demos">Demo Videos</a>
      <a href="/overview/"${activeSection === "docs" ? ' class="active"' : ""}>Docs</a>
      <a href="/#install">Install</a>
      <a href="https://tools.cognotik.com/" target="_blank" rel="noopener">All Cognotik Tools ↗</a>
    </nav>
    <div class="nav-actions">
      <button id="theme-toggle" class="btn btn-sm" type="button" aria-label="Toggle color theme">Light</button>
      <a class="btn btn-primary btn-sm" href="/scope/">Launch GitScope PWA →</a>
    </div>
  </div>
</header>`;
}

function renderFooter() {
  return `<footer>
  <div class="wrap footer-inner">
    <div>Cognotik Git Tools · Local-first open-source suite (<a href="https://github.com/SimiaCryptus/git-tools" target="_blank" rel="noopener">SimiaCryptus/git-tools</a>)</div>
    <div>
      <a href="/scope/">GitScope PWA</a> ·
      <a href="/overview/">Docs</a> ·
      <a href="/git-untangle/demos/">Demos</a>
    </div>
  </div>
</footer>`;
}

function renderHomePage(seriesByTool) {
  const suiteInstall =
    "curl -fsSL https://raw.githubusercontent.com/SimiaCryptus/git-tools/main/install.sh | sh";

  const toolCardsHtml = TOOLS.map((t) => {
    const eps = seriesByTool[t.id]?.episodes || [];
    const primaryBtn = t.launchHref
      ? `<a class="btn btn-primary btn-sm" href="${t.launchHref}">Launch PWA →</a>`
      : "";
    return `<article class="tool-card">
      <div class="tool-card-head">
        <h3>${escapeHtml(t.name)}</h3>
        <span class="badge">${escapeHtml(t.badge)}</span>
      </div>
      <p class="tool-tagline">${escapeHtml(t.tagline)}</p>
      <p class="tool-summary">${escapeHtml(t.summary)}</p>
      <div class="tool-bins">${t.binaries.map((b) => `<code>${escapeHtml(b)}</code>`).join("")}</div>
      <ul class="tool-highlights">${t.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>
      <div class="tool-actions">
        ${primaryBtn}
        <a class="btn btn-sm" href="/${t.id}/">Docs</a>
        <a class="btn btn-sm" href="/${t.id}/demos/">Demos (${eps.length})</a>
        <a class="btn btn-sm" href="${t.repoUrl}" target="_blank" rel="noopener">GitHub ↗</a>
      </div>
    </article>`;
  }).join("\n");

  const showcaseData = TOOLS.map((t) => ({
    id: t.id,
    name: t.name,
    tagline: t.tagline,
    seriesUrl: `/${t.id}/demos/`,
    docUrl: `/${t.id}/`,
    launchHref: t.launchHref || null,
    episodes: seriesByTool[t.id]?.episodes || [],
  }));

  const firstTool = showcaseData[0];
  const firstEp = firstTool?.episodes[0];

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Cognotik Git Tools — Untangle, Scope, Cache &amp; Watch</title>
  <meta name="description" content="Local-first Git tools suite: git-untangle, GitScope PWA, pgit hardlink cache, and git-fs-watcher.">
  <link rel="canonical" href="https://git.cognotik.com/">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Cognotik Git Tools">
  <meta property="og:title" content="Cognotik Git Tools — Untangle, Scope, Cache &amp; Watch">
  <meta property="og:description" content="Local-first Git tools suite: git-untangle, GitScope PWA, pgit hardlink cache, and git-fs-watcher.">
  <meta property="og:url" content="https://git.cognotik.com/">
  <meta property="og:image" content="https://tools.cognotik.com/companion/git-tools/og-image.png">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Cognotik Git Tools — Untangle, Scope, Cache &amp; Watch">
  <meta name="twitter:description" content="Local-first Git tools suite: git-untangle, GitScope PWA, pgit hardlink cache, and git-fs-watcher.">
  <meta name="twitter:image" content="https://tools.cognotik.com/companion/git-tools/og-image.png">
  <link rel="icon" href="/logo.svg" type="image/svg+xml">
  <style>${SHARED_CSS}</style>
</head>
<body>
  ${renderTopbar("home")}
  <main class="wrap">
    <section class="hero">
      <div class="eyebrow">Cognotik Git Tools Suite · Local-First &amp; Open Source</div>
      <h1>See the history. Untangle the change. Own the workflow.</h1>
      <p class="hero-lead">
        Four focused, composable Git tools—<strong>git-untangle</strong>, <strong>GitScope</strong>,
        <strong>pgit</strong>, and <strong>git-fs-watcher</strong>—paired with an installable browser workspace
        and narrated interactive demos.
      </p>
      <div class="hero-cta">
        <a class="btn btn-primary" href="/scope/">Launch GitScope PWA →</a>
        <a class="btn" href="#demos">Watch Narrated Demos (12 Episodes)</a>
        <a class="btn" href="/overview/">Read Suite Docs</a>
      </div>
      <div class="install-bar" id="install">
        <code>${escapeHtml(suiteInstall)}</code>
        <button type="button" class="copy-btn" data-copy="${escapeHtml(suiteInstall)}">Copy</button>
      </div>
    </section>

    <section id="tools">
      <div class="section-head">
        <h2>Suite Components</h2>
        <p>Install the entire suite with one command, or use each tool independently via its own repository and CLI.</p>
      </div>
      <div class="tool-grid">
        ${toolCardsHtml}
      </div>
    </section>

    <section id="demos">
      <div class="section-head">
        <h2>Narrated Video Demos</h2>
        <p>Every submodule includes a 3-episode Playwright + <code>ttyd</code> narrated walkthrough with subtitles, screenshots, and copyable commands.</p>
      </div>
      <div class="showcase">
        <div class="tool-tabs" role="tablist" aria-label="Select tool demo series">
          ${showcaseData
            .map(
              (t, idx) =>
                `<button type="button" class="tab-btn" role="tab" data-tool="${t.id}" aria-selected="${idx === 0 ? "true" : "false"}">${escapeHtml(t.name)}</button>`,
            )
            .join("")}
        </div>
        <div class="showcase-grid">
          <div class="player-frame">
            <video id="demo-video" controls preload="metadata" playsinline>
              ${firstEp?.videoUrl ? `<source src="${firstEp.videoUrl}" type="video/mp4">` : ""}
              ${firstEp?.vttUrl ? `<track kind="subtitles" srclang="en" label="English" src="${firstEp.vttUrl}" default>` : ""}
            </video>
            <div class="player-meta">
              <h3 id="demo-title">${escapeHtml(firstEp?.title || "")}</h3>
              <div class="nav-actions">
                <a id="demo-report-link" class="btn btn-sm" href="${firstEp?.reportUrl || "#"}">Episode Walkthrough</a>
                <a id="demo-series-link" class="btn btn-sm" href="${firstTool?.seriesUrl || "#"}">Full Series Hub →</a>
              </div>
            </div>
          </div>
          <div id="demo-ep-list" class="ep-list"></div>
        </div>
      </div>
    </section>

    <section id="docs">
      <div class="section-head">
        <h2>Integrated Documentation</h2>
        <p>Browse conceptual overviews, CLI references, configuration options, and architecture notes right here on <code>git.cognotik.com</code>.</p>
      </div>
      <div class="tool-grid">
        ${DOC_PAGES.map(
          (d) => `<article class="tool-card">
            <h3>${escapeHtml(d.title)}</h3>
            <p class="tool-summary">${escapeHtml(d.subtitle)}</p>
            <div class="tool-actions">
              <a class="btn btn-sm" href="/${d.slug}/">Read Docs →</a>
              ${d.demoHref ? `<a class="btn btn-sm" href="${d.demoHref}">Demo Series</a>` : ""}
              ${d.launchHref ? `<a class="btn btn-primary btn-sm" href="${d.launchHref}">Open PWA</a>` : ""}
            </div>
          </article>`,
        ).join("\n")}
      </div>
    </section>
  </main>
  ${renderFooter()}
  <script>${SHARED_JS}</script>
  <script>
  (function () {
    const DATA = ${JSON.stringify(showcaseData)};
    const video = document.getElementById("demo-video");
    const titleEl = document.getElementById("demo-title");
    const reportLink = document.getElementById("demo-report-link");
    const seriesLink = document.getElementById("demo-series-link");
    const listEl = document.getElementById("demo-ep-list");
    const tabs = Array.from(document.querySelectorAll(".tab-btn"));

    function loadEpisode(tool, ep, autoplay) {
      titleEl.textContent = ep.title;
      reportLink.href = ep.reportUrl;
      seriesLink.href = tool.seriesUrl;
      video.innerHTML = "";
      if (ep.videoUrl) {
        const src = document.createElement("source");
        src.src = ep.videoUrl;
        src.type = "video/mp4";
        video.appendChild(src);
      }
      if (ep.vttUrl) {
        const track = document.createElement("track");
        track.kind = "subtitles";
        track.srclang = "en";
        track.label = "English";
        track.src = ep.vttUrl;
        track.default = true;
        video.appendChild(track);
      }
      video.load();
      if (autoplay) video.play().catch(() => {});
      Array.from(listEl.querySelectorAll(".ep-item")).forEach((b) => {
        b.classList.toggle("active", b.dataset.slug === ep.slug);
      });
    }

    function selectTool(toolId, autoplay) {
      const tool = DATA.find((t) => t.id === toolId) || DATA[0];
      tabs.forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tool === tool.id)));
      listEl.innerHTML = "";
      tool.episodes.forEach((ep, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ep-item" + (idx === 0 ? " active" : "");
        btn.dataset.slug = ep.slug;
        const dur = ep.durationSec ? Math.round(ep.durationSec) + "s" : "";
        btn.innerHTML = '<span class="ep-item-title"></span><span class="ep-item-meta"></span>';
        btn.querySelector(".ep-item-title").textContent = ep.title;
        btn.querySelector(".ep-item-meta").textContent = [dur, ep.screenshots + " screenshots"].filter(Boolean).join(" · ");
        btn.addEventListener("click", () => loadEpisode(tool, ep, true));
        listEl.appendChild(btn);
      });
      if (tool.episodes[0]) loadEpisode(tool, tool.episodes[0], autoplay);
    }

    tabs.forEach((t) => t.addEventListener("click", () => selectTool(t.dataset.tool, false)));
    selectTool(DATA[0].id, false);
  })();
  </script>
</body>
</html>`;
}

function renderDocPage(doc) {
  const md = readFileSync(doc.sourcePath, "utf8");
  const bodyHtml = renderMarkdown(md, doc.repoUrl || "https://github.com/SimiaCryptus/git-tools");
  const navHtml = DOC_PAGES.map(
    (d) =>
      `<a href="/${d.slug}/"${d.slug === doc.slug ? ' class="active"' : ""}>${escapeHtml(d.title)}</a>`,
  ).join("\n");

  const quickActions = [
    doc.launchHref ? `<a class="btn btn-primary btn-sm" href="${doc.launchHref}">Launch GitScope PWA →</a>` : "",
    doc.demoHref ? `<a class="btn btn-sm" href="${doc.demoHref}">Watch Demo Series</a>` : "",
    doc.repoUrl ? `<a class="btn btn-sm" href="${doc.repoUrl}" target="_blank" rel="noopener">GitHub ↗</a>` : "",
  ]
    .filter(Boolean)
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(doc.title)} — Docs · git.cognotik.com</title>
  <meta name="description" content="${escapeHtml(doc.title)} documentation for the Cognotik Git Tools suite (git-untangle, GitScope, pgit, and git-fs-watcher).">
  <link rel="canonical" href="https://git.cognotik.com/${doc.slug}/">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Cognotik Git Tools">
  <meta property="og:title" content="${escapeHtml(doc.title)} — Docs · git.cognotik.com">
  <meta property="og:description" content="${escapeHtml(doc.title)} documentation for the Cognotik Git Tools suite (git-untangle, GitScope, pgit, and git-fs-watcher).">
  <meta property="og:url" content="https://git.cognotik.com/${doc.slug}/">
  <meta property="og:image" content="https://tools.cognotik.com/companion/git-tools/og-image.png">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(doc.title)} — Docs · git.cognotik.com">
  <meta name="twitter:description" content="${escapeHtml(doc.title)} documentation for the Cognotik Git Tools suite (git-untangle, GitScope, pgit, and git-fs-watcher).">
  <meta name="twitter:image" content="https://tools.cognotik.com/companion/git-tools/og-image.png">
  <link rel="icon" href="/logo.svg" type="image/svg+xml">
  <style>${SHARED_CSS}</style>
</head>
<body>
  ${renderTopbar("docs")}
  <main class="wrap docs-grid">
    <aside class="docs-nav" aria-label="Documentation">
      <div class="docs-nav-title">Documentation</div>
      ${navHtml}
      <div class="docs-nav-title" style="margin-top:14px;">Demo Series</div>
      ${TOOLS.map((t) => `<a href="/${t.id}/demos/">${escapeHtml(t.name)} Demos</a>`).join("\n")}
    </aside>
    <article class="doc-article">
      ${quickActions ? `<div class="nav-actions" style="margin-bottom:18px;flex-wrap:wrap;">${quickActions}</div>` : ""}
      ${bodyHtml}
    </article>
  </main>
  ${renderFooter()}
  <script>${SHARED_JS}</script>
</body>
</html>`;
}

function main() {
  console.log("[site] Building unified git.cognotik.com into", OUT_DIR);
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });

  // 1. Copy shared logo
  copyFileSync(path.join(ROOT_DIR, "logo.svg"), path.join(OUT_DIR, "logo.svg"));
  const faviconIco = path.join(ROOT_DIR, "gitscope", "public", "favicon.ico");
  if (existsSync(faviconIco)) {
    copyFileSync(faviconIco, path.join(OUT_DIR, "favicon.ico"));
  }

  // 2. Copy all 4 submodule demo series into /<tool>/demos/ (with shared demo assets under /<tool>/)
  const seriesByTool = {};
  for (const tool of TOOLS) {
    seriesByTool[tool.id] = loadSeriesData(tool);
    if (existsSync(tool.demoDir)) {
      const toolOutDir = path.join(OUT_DIR, tool.id);
      const demosOutDir = path.join(toolOutDir, "demos");
      mkdirSync(toolOutDir, { recursive: true });
      // Copy top-level demo assets (demo.css, themes.css, theme.js, demo.mp4, etc.) to /<tool>/
      for (const entry of readdirSync(tool.demoDir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name !== "index.html") {
          copyFileSync(path.join(tool.demoDir, entry.name), path.join(toolOutDir, entry.name));
        }
      }
      const srcSeriesDir = path.join(tool.demoDir, "series");
      if (existsSync(srcSeriesDir)) {
        cpSync(srcSeriesDir, demosOutDir, { recursive: true });
        const normalizeDemoSeo = (rawHtml, pageUrl) => {
          // Strip any stale parent-repo manifest:seo block so git.cognotik.com owns canonical/OG tags
          let out = rawHtml.replace(
            /[ \t]*<!--\s*manifest:seo:start[\s\S]*?<!--\s*manifest:seo:end\s*-->\r?\n?/gi,
            "",
          );
          // Replace relative canonical with absolute git.cognotik.com URL
          if (/<link\b[^>]*\brel=["']canonical["'][^>]*>/i.test(out)) {
            out = out.replace(
              /<link\b[^>]*\brel=["']canonical["'][^>]*>/i,
              `<link rel="canonical" href="${pageUrl}" />`,
            );
          } else {
            out = out.replace(/<\/head>/i, `  <link rel="canonical" href="${pageUrl}" />\n</head>`);
          }
          // Ensure og:url matches canonical
          if (/<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/i.test(out)) {
            out = out.replace(
              /<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/i,
              `<meta property="og:url" content="${pageUrl}" />`,
            );
          } else {
            out = out.replace(
              /(<link\b[^>]*\brel=["']canonical["'][^>]*>)/i,
              `$1\n  <meta property="og:url" content="${pageUrl}" />`,
            );
          }
          // Resolve relative og:image / twitter:image to absolute https://git.cognotik.com/... URLs
          out = out.replace(
            /(<meta\b[^>]*\b(?:property=["']og:image["']|name=["']twitter:image["'])[^>]*\bcontent=["'])([^"']+)(["'][^>]*>)/gi,
            (m, pre, val, post) => {
              if (/^https?:\/\//i.test(val)) return m;
              const abs = new URL(val, pageUrl).href;
              return `${pre}${abs}${post}`;
            },
          );
          return out;
        };
        // Clean /index.html hrefs and point Suite Overview breadcrumb to /<tool>/
        const seriesIndex = path.join(demosOutDir, "index.html");
        if (existsSync(seriesIndex)) {
          const raw = readFileSync(seriesIndex, "utf8");
          const pageUrl = `https://git.cognotik.com/${tool.id}/demos/`;
          const fixed = normalizeDemoSeo(
            raw
              .replace(/href="([^":#?]*?\/)index\.html"/g, 'href="$1"')
              .replaceAll('href="../index.html"', `href="/${tool.id}/"`),
            pageUrl,
          );
          if (fixed !== raw) writeFileSync(seriesIndex, fixed, "utf8");
        }
        for (const ep of seriesByTool[tool.id].episodes) {
          const epHtml = path.join(demosOutDir, ep.slug, "index.html");
          if (existsSync(epHtml)) {
            const raw = readFileSync(epHtml, "utf8");
            const pageUrl = `https://git.cognotik.com/${tool.id}/demos/${ep.slug}/`;
            const fixed = normalizeDemoSeo(
              raw
                .replace(/href="([^":#?]*?\/)index\.html"/g, 'href="$1"')
                .replaceAll('href="../../index.html"', `href="/${tool.id}/"`),
              pageUrl,
            );
            if (fixed !== raw) writeFileSync(epHtml, fixed, "utf8");
          }
        }
      }
      console.log(`[site] Copied demos for ${tool.id} (${seriesByTool[tool.id].episodes.length} episodes)`);
    }
  }

  // 3. Render gateway index.html, robots.txt, and llms.txt
  writeFileSync(path.join(OUT_DIR, "index.html"), renderHomePage(seriesByTool), "utf8");
  writeFileSync(
    path.join(OUT_DIR, "robots.txt"),
    "# robots.txt for Git Tools (https://git.cognotik.com)\nUser-agent: *\nAllow: /\n",
    "utf8",
  );
  const llmsLines = [
    "# Cognotik Git Tools",
    "",
    "> Suite of local-first Git tools: decompose tangled commits into verified atomic DAGs (git-untangle), derive Minimum Change Scripts, cache repos with pgit, watch repositories with git-fs-watcher, and explore history visually in GitScope.",
    "",
    "## Main Pages",
    "",
    "- [Git Tools Gateway](https://git.cognotik.com/): Overview of all four Git tools, install commands, demos, and documentation.",
    "- [GitScope Web PWA](https://git.cognotik.com/scope/): Interactive visual Git workspace running real Git objects in the browser.",
    "- [Suite Overview](https://git.cognotik.com/overview/): Conceptual guide to the Cognotik Git Tools suite.",
    "- [Tool Overview on Cognotik Tools](https://tools.cognotik.com/git-tools/): Standalone hub overview and showcase video.",
    "",
    "## Tools & Documentation",
    "",
    ...TOOLS.map(
      (t) =>
        `- [${t.name}](https://git.cognotik.com/${t.id}/): ${t.tagline} ${t.summary} (Source: ${t.repoUrl})`,
    ),
    "",
    "## Related",
    "",
    "- [Cognotik Tools Hub](https://tools.cognotik.com/): Directory of all Cognotik open-source browser tools.",
    "- [Suite Repository](https://github.com/SimiaCryptus/git-tools): Unified repository for Cognotik Git Tools.",
    "",
  ];
  writeFileSync(path.join(OUT_DIR, "llms.txt"), llmsLines.join("\n"), "utf8");
  const agentsLines = [
    "# Cognotik Git Tools — Agent Guide",
    "",
    "> Suite of local-first Git tools for AI coding agents and developers: decompose tangled commits into verified atomic DAGs (git-untangle + git-mcp), derive Minimum Change Scripts (git-mcs), store span-anchored reviews in Git notes (git-review), cache repos via hardlinks (pgit), snapshot filesystems into Git (git-fs-watcher), and explore history visually in GitScope.",
    "",
    "## Agent Onboarding & Documentation",
    "",
    "- [Suite Overview](https://git.cognotik.com/overview/): Conceptual guide to the Cognotik Git Tools suite.",
    ...TOOLS.map(
      (t) =>
        `- [${t.name} Documentation](https://git.cognotik.com/${t.id}/): ${t.tagline} Install: \`${t.installCmd}\``,
    ),
    "",
    "## Agent Entry Points",
    "",
    "- [Git Tools Gateway](https://git.cognotik.com/): Overview of all four Git tools, install commands, demos, and documentation.",
    "- [GitScope Web PWA](https://git.cognotik.com/scope/): Interactive visual Git workspace running real Git objects in the browser.",
    "- `git-mcp` (from `git-untangle`): MCP server for structured Git history analysis and commit decomposition.",
    "",
    "## Related",
    "",
    "- [llms.txt](https://git.cognotik.com/llms.txt): Site discovery index for LLMs.",
    "- [Tool Overview on Cognotik Tools](https://tools.cognotik.com/git-tools/): Standalone hub overview and showcase video.",
    "- [Suite Repository](https://github.com/SimiaCryptus/git-tools): Unified repository for Cognotik Git Tools.",
    "",
  ];
  writeFileSync(path.join(OUT_DIR, "agents.txt"), agentsLines.join("\n"), "utf8");

  // 4. Render integrated docs pages under /<slug>/index.html
  for (const doc of DOC_PAGES) {
    const dir = path.join(OUT_DIR, doc.slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "index.html"), renderDocPage(doc), "utf8");
  }
  console.log(`[site] Rendered ${DOC_PAGES.length} documentation pages`);

  // 5. Build GitScope PWA into /scope/
  if (!SKIP_PWA) {
    const gitscopeDir = path.join(ROOT_DIR, "gitscope");
    console.log("[site] Building GitScope PWA with VITE_BASE_PATH=/scope/ ...");
    execFileSync("npm", ["run", "build"], {
      cwd: gitscopeDir,
      stdio: "inherit",
      env: {
        ...process.env,
        VITE_BASE_PATH: "/scope/",
        VITE_OUT_DIR: path.join(OUT_DIR, "scope"),
      },
    });
  }

  console.log("[site] Unified site build complete:", OUT_DIR);
}

main();
