#!/usr/bin/env node
// Sync the Releases tab (src/data/releases.json) from the Notion "Release Notes" page.
//
// Usage:
//   node scripts/sync-releases.mjs <notion-page-file> [--dry-run]
//
// <notion-page-file> holds the page content as returned by the Notion connector's
// fetch tool: either the raw text, or the JSON answer (its `text` field is used).
//
// Rules:
// - Each "Versión X.Y.Z - date" toggle on the page is one release.
// - Versions are matched by their number (a trailing * is ignored), so running the
//   script twice never adds a version twice. A version found in Notion replaces the
//   tab's entry for that version; versions only on the tab are kept.
// - "(Live)" and "(Review)" in a toggle title become the tab's Live and Review tags.
//   Toggles with no notes (like an empty "(QA)" one) are skipped.
// - Items under "Solución de bugs" are stored as fixes.
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("Usage: node scripts/sync-releases.mjs <notion-page-file> [--dry-run]");
  process.exit(1);
}
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "src", "data", "releases.json");

let raw = fs.readFileSync(file, "utf8");
try {
  const j = JSON.parse(raw);
  if (j && typeof j.text === "string") raw = j.text;
} catch {}

const MONTHS = {
  ene: "Ene", enero: "Ene", feb: "Feb", febrero: "Feb", mar: "Mar", marzo: "Mar",
  abr: "Abr", abril: "Abr", may: "May", mayo: "May", jun: "Jun", junio: "Jun",
  jul: "Jul", julio: "Jul", ago: "Ago", agosto: "Ago", sep: "Sep", sept: "Sep",
  septiembre: "Sep", oct: "Oct", octubre: "Oct", nov: "Nov", noviembre: "Nov",
  dic: "Dic", diciembre: "Dic",
};

function normDate(s) {
  if (!s) return null;
  const t = s.toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
  let m = t.match(/^(\d{1,2}) (?:de )?([a-zñ]+)(?: (?:de )?(\d{4}))?$/); // 3 Dic 2026
  if (m && MONTHS[m[2]]) return `${MONTHS[m[2]]} ${+m[1]}, ${m[3] ?? ""}`.trim();
  m = t.match(/^([a-zñ]+) (\d{1,2})(?: (\d{4}))?$/); // Agosto 24 2026
  if (m && MONTHS[m[1]]) return `${MONTHS[m[1]]} ${+m[2]}, ${m[3] ?? ""}`.trim();
  return null;
}

function clean(s) {
  return s
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\\([_$*\-[\]()#`~>|])/g, "$1")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
    .replace(/\(TODO:[^)]*\)/gi, "")
    .replace(/^\(Revisar\)\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

const isFixesHeader = (s) => /^soluci[oó]n de bugs:?$/i.test(s);

// Turn a toggle body into [{text, depth}] lines.
function bodyLines(body) {
  const out = [];
  if (/<ul>|<li>/i.test(body)) {
    let depth = -1;
    const tokens = body.split(/(<\/?ul>|<\/?li>)/i);
    let buf = "";
    const flush = () => {
      const t = buf.trim();
      if (t) out.push({ text: t, depth: Math.max(depth, 0) });
      buf = "";
    };
    for (const tok of tokens) {
      const low = tok.toLowerCase();
      if (low === "<ul>") { flush(); depth++; }
      else if (low === "</ul>") { flush(); depth--; }
      else if (low === "<li>" || low === "</li>") flush();
      else buf += tok;
    }
    flush();
  } else {
    for (const line of body.split("\n")) {
      const m = line.match(/^(\s*)-\s+(.*)$/);
      if (!m) continue;
      const depth = Math.floor(m[1].replace(/\t/g, "  ").length / 2);
      // "a<br />- b<br />- c" packs several bullets on one line
      const parts = m[2].split(/<br\s*\/?>\s*-\s*/i);
      parts.forEach((p, i) => out.push({ text: p, depth: i === 0 ? depth : depth + 1 }));
    }
  }
  return out;
}

function parseToggle(title, body) {
  const t = clean(title).replace(/[^\p{L}\p{N}\s().,*:\\-]/gu, "").trim();
  const m = t.match(/^(?:\((QA|Review|Live)\)\s*)?Versi[oó]n\s+(\d+(?:\.\d+)+)\*?(?:\s*-\s*(.+))?$/i);
  if (!m) return null;
  const stage = m[1] ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : null;
  const version = m[2];
  const date = normDate(m[3]);
  const items = [];
  const fixes = [];
  let inFixes = false;
  let fixDepth = 0;
  let lastWasFix = false;
  for (const { text, depth } of bodyLines(body)) {
    // "- \\- text" right after a fix is a fix that lost its indent in Notion
    const strayDash = /^\\-\s+/.test(text.trim());
    const c = clean(text.trim().replace(/^\\?-\s+/, ""));
    if (!c) continue;
    if (isFixesHeader(c)) { inFixes = true; fixDepth = depth; lastWasFix = false; continue; }
    if ((inFixes && depth > fixDepth) || (strayDash && lastWasFix)) { fixes.push(c); lastWasFix = true; continue; }
    inFixes = false;
    lastWasFix = false;
    items.push(c);
  }
  const uniq = (xs) => [...new Set(xs)];
  return { version, stage, date, items: uniq(items), fixes: uniq(fixes) };
}

const notion = [];
const re = /<toggle>\s*\n?([^\n]*)\n([\s\S]*?)<\/toggle>/g;
let mt;
while ((mt = re.exec(raw))) {
  const r = parseToggle(mt[1], mt[2]);
  if (r && (r.items.length || r.fixes.length)) notion.push(r);
}
if (!notion.length) {
  console.error("No releases found in the Notion text. Nothing changed.");
  process.exit(1);
}

// One entry per version: Live beats Review beats QA beats untagged.
const rank = { Live: 3, Review: 2, QA: 1 };
const byVersion = new Map();
for (const r of notion) {
  const prev = byVersion.get(r.version);
  if (!prev || (rank[r.stage] ?? 0) > (rank[prev.stage] ?? 0)) byVersion.set(r.version, r);
}

const cmp = (a, b) => {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d) return d;
  }
  return 0;
};

const current = JSON.parse(fs.readFileSync(OUT, "utf8"));
const currentBy = new Map(current.map((r) => [r.version.replace(/\*$/, ""), r]));
const newestNotion = [...byVersion.keys()].sort(cmp)[0];

const added = [], updated = [];
const result = [];
for (const [version, r] of byVersion) {
  const old = currentBy.get(version);
  const entry = { version };
  if (r.stage === "Live" || r.stage === "Review" || r.stage === "QA") entry.tag = r.stage;
  entry.date = r.date ?? old?.date ?? "";
  entry.items = r.items;
  if (r.fixes.length) entry.fixes = r.fixes;
  if (!old) added.push(version);
  else if (JSON.stringify(old) !== JSON.stringify(entry)) updated.push(version);
  result.push(entry);
}
const keptOnlyOnTab = [];
for (const [version, old] of currentBy) {
  if (byVersion.has(version)) continue;
  const entry = { ...old };
  // A stage left on an old tab-only version is out of date once Notion has newer ones.
  if (entry.tag && cmp(version, newestNotion) > 0) delete entry.tag;
  keptOnlyOnTab.push(version);
  result.push(entry);
}
result.sort((a, b) => cmp(a.version, b.version));

const out = JSON.stringify(result, null, 2) + "\n";
const changed = out !== fs.readFileSync(OUT, "utf8");
console.log(`Notion releases: ${byVersion.size}`);
console.log(`Added (${added.length}): ${added.join(", ") || "none"}`);
console.log(`Updated (${updated.length}): ${updated.join(", ") || "none"}`);
console.log(`Kept, not in Notion (${keptOnlyOnTab.length}): ${keptOnlyOnTab.join(", ") || "none"}`);
if (!changed) console.log("No changes.");
else if (dryRun) console.log("Dry run: releases.json not written.");
else { fs.writeFileSync(OUT, out); console.log("Wrote src/data/releases.json"); }
