// Fetch wikitext + revid via the MediaWiki parse API: one request every 4 s, a 30 s back-off on HTTP 429, public pages only.
// Runs on the Awai network worker (gad, Node 18): node --input-type=module - wiki-titles.tsv wiki < wiki-fetch.mts
import fs from 'node:fs';
const [, , listFile, outDir] = process.argv;
fs.mkdirSync(outDir, { recursive: true });
const UA = 'yataverse-ontology-collector/1.0 (public-data research; contact via github network-awai)';
for (const line of fs.readFileSync(listFile, 'utf8').split('\n').filter(Boolean)) {
  const [lang, title] = line.split('\t');
  const file = `${outDir}/${lang}--${title.replace(/[\/ ]/g, '_')}.json`;
  if (fs.existsSync(file)) continue;
  const u = `https://${lang}.wikipedia.org/w/api.php?action=parse&format=json&prop=wikitext|revid&redirects=1&page=${encodeURIComponent(title)}`;
  try {
    const r = await fetch(u, { headers: { 'user-agent': UA } });
    const txt = await r.text(); if (!txt.startsWith('{')) { console.log('RATE', lang, title, r.status); await new Promise((r) => setTimeout(r, 30000)); continue; } const j = JSON.parse(txt);
    if (j.error) {} if (j.error) { console.log('ERR', lang, title, j.error.code); fs.writeFileSync(file, JSON.stringify({ lang, title, error: j.error.code })); }
    else { fs.writeFileSync(file, JSON.stringify({ lang, title, resolved: j.parse.title, revid: j.parse.revid, wikitext: j.parse.wikitext['*'] })); console.log('ok', lang, j.parse.title, j.parse.revid, j.parse.wikitext['*'].length); }
  } catch (e) { console.log('FAIL', lang, title, String(e)); }
  await new Promise((r) => setTimeout(r, 4000));
}
