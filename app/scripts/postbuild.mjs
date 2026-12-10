// Runs after `npx vite build`, on .wasp/out/web-app/build.
// 1. Wasp's layout always renders the app-wide <title>, and each page renders its own.
//    Keep only the page's title in prerendered HTML, so crawlers read the right one.
// 2. Prerendered pages carry small inline hydration scripts. Write their SHA-256 hashes
//    as an nginx `set` line, so the CSP can stay `script-src 'self'` plus those hashes.
// 3. Write llms-full.txt: llms.txt followed by every indexable page's FAQ, read from the
//    FAQPage JSON-LD the pages already carry, so it never drifts from the site.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? ".wasp/out/web-app/build";
const out = process.argv[3] ?? join(root, "csp-script-hashes.conf");

const files = [];
(function walk(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (n.endsWith(".html")) files.push(p);
  }
})(root);

const hashes = new Set();
let fixedTitles = 0;
const faqs = [];
for (const f of files) {
  let html = readFileSync(f, "utf8");
  const titles = html.match(/<title>[\s\S]*?<\/title>/g) ?? [];
  if (titles.length > 1) {
    html = html.replace(titles[0], "");
    fixedTitles++;
  }
  for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
    const attrs = m[1] ?? "";
    if (/\bsrc=/.test(attrs) || /application\/ld\+json/.test(attrs)) continue;
    if (!m[2]) continue;
    hashes.add("'sha256-" + createHash("sha256").update(m[2], "utf8").digest("base64") + "'");
  }
  writeFileSync(f, html);
  if (/<meta name="robots" content="noindex"/.test(html)) continue;
  const canon = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  const title = html.match(/<title>([\s\S]*?)<\/title>/)?.[1];
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let ld;
    try { ld = JSON.parse(m[1]); } catch { continue; }
    if (ld["@type"] !== "FAQPage" || !canon) continue;
    faqs.push({ canon, title: decode(title ?? canon), items: ld.mainEntity.map((q) => [q.name, q.acceptedAnswer.text]) });
  }
}
function decode(s) {
  return s.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}
// llms.txt is upsideboard.com's only (the public repository ships none).
const hasLlms = existsSync(join(root, "llms.txt"));
const llms = hasLlms ? readFileSync(join(root, "llms.txt"), "utf8").trimEnd() : "";
faqs.sort((a, b) => (a.canon === "https://upsideboard.com/" ? -1 : b.canon === "https://upsideboard.com/" ? 1 : a.canon.localeCompare(b.canon)));
const full = [llms, "", "# Questions and answers, page by page", "",
  ...faqs.flatMap((p) => [`## ${p.title}`, "", `Source: ${p.canon}`, "", ...p.items.flatMap(([q, a]) => [`### ${q}`, "", a, ""])]),
].join("\n");
if (hasLlms) writeFileSync(join(root, "llms-full.txt"), full + "\n");
writeFileSync(out, `set $csp_script_hashes "${[...hashes].join(" ")}";\n`);
console.log(`postbuild: ${files.length} html files, ${fixedTitles} duplicate titles removed, ${hashes.size} inline script hashes -> ${out}, llms-full.txt with ${faqs.length} FAQ pages`);
