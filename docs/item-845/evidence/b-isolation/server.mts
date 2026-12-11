// Local-only per-CID origin server for the item 845 B isolation test.
// Serves a synthetic site per CID at http://<cid>.localhost:<port>/ chosen by the Host header.
// No network exposure beyond 127.0.0.1, no DNS, no TLS.
import { createServer } from "node:http";

export const CIDS = [
  "bafkreia2synthaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "bafkreib2synthbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
];

const page = (cid: string) => `<!doctype html><meta charset="utf-8"><title>${cid.slice(0, 16)}</title>
<style>body{font:14px system-ui;margin:16px}pre{white-space:pre-wrap;background:#f4f4f4;padding:8px}</style>
<h1>CID site ${cid.slice(0, 16)}…</h1><p>origin: <code id="o"></code></p>
<a id="rel" href="./sub/page.html">relative link</a> · <img id="img" src="img/dot.svg" width="12" height="12" alt="">
<pre id="out">running…</pre>
<script src="./app.js"></script>`;

const app = (cid: string) => `document.getElementById('o').textContent = location.origin;
window.__CID = ${JSON.stringify(cid)};`;

const sw = (cid: string) => `self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => { if (new URL(e.request.url).pathname === '/sw-echo') e.respondWith(new Response(${JSON.stringify(cid)})); });`;

export const whoamiLog: { cid: string; cookie: string | null; secFetchSite: string | null; origin: string | null }[] = [];
export function start(port: number) {
  const srv = createServer((req, res) => {
    const host = (req.headers.host ?? "").split(":")[0];
    const cid = host.endsWith(".localhost") ? host.slice(0, -".localhost".length) : "";
    if (!CIDS.includes(cid)) { res.writeHead(404); res.end("unknown origin"); return; }
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const send = (type: string, body: string, extra: Record<string, string> = {}) => {
      res.writeHead(200, { "content-type": type, "x-served-cid": cid, ...extra }); res.end(body);
    };
    if (path === "/" || path === "/index.html") return send("text/html; charset=utf-8", page(cid));
    if (path === "/app.js") return send("text/javascript", app(cid));
    if (path === "/sw.js") return send("text/javascript", sw(cid));
    if (path === "/sub/page.html") return send("text/html; charset=utf-8", `<!doctype html><p id="who">${cid}</p><a href="../index.html">up</a>`);
    if (path === "/img/dot.svg") return send("image/svg+xml", `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle cx="6" cy="6" r="6"/></svg>`);
    if (path === "/whoami") { whoamiLog.push({ cid, cookie: req.headers.cookie ?? null, secFetchSite: (req.headers["sec-fetch-site"] as string) ?? null, origin: (req.headers.origin as string) ?? null }); return send("application/json", JSON.stringify({ cid, cookie: req.headers.cookie ?? null })); }
    res.writeHead(404); res.end("not found");
  });
  return new Promise<typeof srv>(r => srv.listen(port, "127.0.0.1", () => r(srv)));
}
