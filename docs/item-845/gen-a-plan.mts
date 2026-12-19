// Item 845 design A: per-CID move plan from sources.csv (+ sources-history.tsv). Read-only, writes a-plan.csv.
// usage: node gen-a-plan.mts <sources.csv> <sources-history.tsv> <out.csv>
import { readFileSync, writeFileSync } from "node:fs";

const [srcCsv, histTsv, outCsv] = process.argv.slice(2);
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const [hdr, ...data] = parseCsv(readFileSync(srcCsv, "utf8"));
const ix = (n: string) => hdr.indexOf(n);
type B = { cid: string; repo: string; kind: string; size: string; head?: string; hist?: string };
const by = new Map<string, B>();
for (const r of data) {
  const key = `${r[ix("cid")]}|${r[ix("repo")]}`;
  const b = by.get(key) ?? { cid: r[ix("cid")], repo: r[ix("repo")], kind: r[ix("kind")], size: r[ix("size")] };
  if (r[ix("store")] === "GitHub repo build output" && r[ix("found")].startsWith("found")) b.head = r[ix("locator")];
  if (r[ix("store")].startsWith("GitHub repo history") && r[ix("found")].startsWith("found")) b.hist = r[ix("locator")];
  by.set(key, b);
}
for (const l of readFileSync(histTsv, "utf8").split("\n").filter(Boolean)) {
  const [repo, cid, loc] = l.split("\t");
  const b = by.get(`${cid}|${repo}`);
  if (b && !b.hist && loc !== "not-in-history" && !b.head) b.hist = `${repo}@${loc.split("@")[1]}:${loc.split("@")[0]}`;
}
const all = [...by.values()];
const wave = (b: B) => (b.head ? 1 : b.hist ? 2 : 3);
all.sort((a, b) => wave(a) - wave(b) || Number(a.size) - Number(b.size) || a.repo.localeCompare(b.repo));
const q = (s: string) => `"${String(s ?? "").replace(/"/g, '""')}"`;
const out = ["order,wave,cid,repo,kind,size,source,verify,rollback"];
all.forEach((b, i) => {
  const w = wave(b);
  const source = b.head ?? b.hist ?? "UNSECURED (see 6 unsecured bundles)";
  const verify = w === 3 ? "blocked: no verified bytes" :
    `fetch ${source} -> sha256 -> raw CIDv1 == cid; after upload: GET https://yataverse.com/ipfs/${b.cid} 200, length ${b.size}, sha256 -> cid; record receipt`;
  const rollback = "remove cid from the moved set (resolution falls back to the unchanged :archive); bytes stay (immutable)";
  out.push([String(i + 1), String(w), b.cid, b.repo, b.kind, b.size, source, verify, rollback].map(q).join(","));
});
writeFileSync(outCsv, out.join("\n") + "\n");
const counts = [1, 2, 3].map(w => all.filter(b => wave(b) === w).length);
console.log(`bundles=${all.length} wave1=${counts[0]} wave2=${counts[1]} wave3=${counts[2]}`);
