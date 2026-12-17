// Copies the shared footer (and, for pages in subfolders, the shared header)
// into every page so all pages stay identical.
//   Edit:  _partials/footer.html  (or _partials/footer-compact.html for globe.html)
//          _partials/header-sub.html  (header for blog/ and unsubscribe/ pages)
//   Run:   node _tools/sync-footer.mjs
// It also makes sure each page loads footer.css and site.js.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const full = readFileSync(join(root, "_partials/footer.html"), "utf8").trimEnd();
const compact = readFileSync(join(root, "_partials/footer-compact.html"), "utf8").trimEnd();
const headerSub = readFileSync(join(root, "_partials/header-sub.html"), "utf8").trimEnd();
const COMPACT_PAGES = new Set(["globe.html"]);
const SKIP = new Set(["index-old.html"]);
// Pages in subfolders: links in the shared parts are made root-absolute ("/about.html").
const SUB_PAGES = ["blog/index.html", "blog/post.php", "unsubscribe/index.html", "get/index.php"];

const START = "<!-- FOOTER:START -->";
const END = "<!-- FOOTER:END -->";
const H_START = "<!-- HEADER:START -->";
const H_END = "<!-- HEADER:END -->";

// href="about.html" → href="/about.html" (leaves http:, mailto:, #, / and data: alone)
const rootAbsolute = (html) =>
  html.replace(/\b(href|src)="(?!https?:|mailto:|tel:|#|\/|data:)([^"]+)"/g, '$1="/$2"');

const pages = [
  ...readdirSync(root).filter(f => f.endsWith(".html") && !SKIP.has(f)),
  ...SUB_PAGES,
];

for (const file of pages) {
  const path = join(root, file);
  let html;
  try { html = readFileSync(path, "utf8"); } catch { console.warn(`! ${file}: not found, skipped`); continue; }
  const before = html;
  const isSub = file.includes("/");
  let footer = COMPACT_PAGES.has(file) ? compact : full;
  if (isSub) footer = rootAbsolute(footer);
  const block = `${START}\n${footer}\n  ${END}`;

  if (html.includes(START) && html.includes(END)) {
    html = html.replace(new RegExp(`${START}[\\s\\S]*?${END}`), () => block);
  } else {
    // First run: swap the page's old <footer> (and the comment just above it).
    const re = /([ \t]*<!--\s*(?:FOOTER|Footer)\s*-->\s*)?[ \t]*<footer\b[\s\S]*?<\/footer>/;
    if (!re.test(html)) { console.warn(`! ${file}: no <footer> found, skipped`); continue; }
    html = html.replace(re, () => "  " + block);
  }

  if (isSub && html.includes(H_START) && html.includes(H_END)) {
    const active = file.startsWith("blog/") ? ' class="nav-active" aria-current="page"' : "";
    const header = headerSub.replace("{{BLOG_ACTIVE}}", active);
    html = html.replace(new RegExp(`${H_START}[\\s\\S]*?${H_END}`), () => `${H_START}\n${header}\n    ${H_END}`);
  }

  // Leftover placeholder comments from before the iOS launch.
  html = html.replace(/<!--\s*ADD APP STORE LINK WHEN iOS IS LIVE\s*-->\s*/g, "");

  const css = isSub ? "/footer.css" : "footer.css";
  if (!/href="\/?footer\.css"/.test(html)) {
    const links = [...html.matchAll(/^[ \t]*<link rel="stylesheet"[^>]*>[ \t]*$/gm)];
    const last = links[links.length - 1];
    if (last) {
      const at = last.index + last[0].length;
      const indent = last[0].match(/^[ \t]*/)[0];
      html = html.slice(0, at) + `\n${indent}<link rel="stylesheet" href="${css}">` + html.slice(at);
    } else {
      html = html.replace("</head>", `  <link rel="stylesheet" href="${css}">\n</head>`);
    }
  }

  if (!/<script src="\/?site\.js"/.test(html)) {
    const js = isSub ? "/site.js" : "site.js";
    html = html.replace(/(\s*)<\/body>/, `\n  <script src="${js}" defer></script>$1</body>`);
  }

  if (html !== before) {
    writeFileSync(path, html);
    console.log(`✓ ${file}`);
  } else {
    console.log(`  ${file} (unchanged)`);
  }
}
