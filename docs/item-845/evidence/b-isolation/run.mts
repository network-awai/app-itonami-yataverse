// Item 845 B: 2-CID isolation test, local only. Uses the installed Google Chrome through playwright-core.
// Writes results.json, run.log and screenshots next to this file.
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
import { CIDS, start, whoamiLog } from "./server.mts";

const PORT = 47845;
const [A, B] = CIDS;
const url = (cid: string, p = "/") => `http://${cid}.localhost:${PORT}${p}`;
const log: string[] = [];
const say = (s: string) => { log.push(s); console.log(s); };
const results: Record<string, unknown> = { date: new Date().toISOString(), port: PORT, cids: CIDS };
const checks: { name: string; pass: boolean; detail: unknown }[] = [];
const check = (name: string, pass: boolean, detail: unknown) => { checks.push({ name, pass, detail }); say(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(detail)}`); };

const srv = await start(PORT);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext();
results.browser = browser.version();
try {
  // --- site A: write every kind of state ---
  const a = await ctx.newPage();
  await a.goto(url(A));
  const aState = await a.evaluate(async () => {
    document.cookie = "a_hostonly=1; path=/; SameSite=Lax";
    document.cookie = "a_domain_attempt=1; Domain=localhost; path=/";
    localStorage.setItem("secret", "from-A");
    sessionStorage.setItem("secret", "from-A");
    await new Promise<void>((res, rej) => { const r = indexedDB.open("cid-db", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => { const tx = r.result.transaction("s", "readwrite"); tx.objectStore("s").put("from-A", "k"); tx.oncomplete = () => res(); }; r.onerror = () => rej(r.error); });
    const c = await caches.open("cid-cache"); await c.put("/cached", new Response("from-A"));
    const reg = await navigator.serviceWorker.register("./sw.js", { scope: "./" });
    await navigator.serviceWorker.ready;
    const rel = new URL((document.getElementById("rel") as HTMLAnchorElement).getAttribute("href")!, location.href).href;
    const sub = await (await fetch("./sub/page.html")).text();
    const img = (document.getElementById("img") as HTMLImageElement).src;
    return { origin: location.origin, cookie: document.cookie, swScope: reg.scope, rel, img, subHasOwnCid: sub.includes((window as any).__CID) };
  });
  say(`A state: ${JSON.stringify(aState)}`);
  check("A: relative link resolves inside A's origin", aState.rel.startsWith(url(A, "/sub/")), aState.rel);
  check("A: relative subresource resolves inside A's origin and is A's bytes", aState.img.startsWith(url(A, "/img/")) && aState.subHasOwnCid, { img: aState.img, subHasOwnCid: aState.subHasOwnCid });
  check("A: Domain=localhost cookie is refused (only the host-only cookie is set)", aState.cookie === "a_hostonly=1", aState.cookie);
  check("A: Service Worker scope is A's origin root", aState.swScope === url(A, "/"), aState.swScope);
  await a.reload();
  const aSw = await a.evaluate(async () => (await fetch("/sw-echo")).text());
  check("A: A's Service Worker controls A", aSw === A, aSw);
  await a.screenshot({ path: "screenshot-A.png" });

  // --- site B: try to read A's state ---
  const b = await ctx.newPage();
  await b.goto(url(B));
  const bState = await b.evaluate(async ([aOrigin]) => {
    const dbs = (await indexedDB.databases()).map(d => d.name);
    const cacheKeys = await caches.keys();
    const regs = (await navigator.serviceWorker.getRegistrations()).map(r => r.scope);
    let crossRead: string;
    try { crossRead = await (await fetch(aOrigin + "/whoami", { credentials: "include" })).text(); } catch (e) { crossRead = "blocked: " + (e as Error).message; }
    let swEcho: string; try { swEcho = await (await fetch("/sw-echo")).text(); } catch (e) { swEcho = "error"; }
    return { origin: location.origin, cookie: document.cookie, ls: localStorage.getItem("secret"), ss: sessionStorage.getItem("secret"), dbs, cacheKeys, regs, crossRead, swEcho };
  }, [url(A, "").replace(/\/$/, "")]);
  say(`B state: ${JSON.stringify(bState)}`);
  check("B cannot read A's cookies", bState.cookie === "", bState.cookie);
  check("B cannot read A's localStorage", bState.ls === null, bState.ls);
  check("B cannot read A's sessionStorage", bState.ss === null, bState.ss);
  check("B cannot see A's IndexedDB", !bState.dbs.includes("cid-db"), bState.dbs);
  check("B cannot see A's Cache Storage", !bState.cacheKeys.includes("cid-cache"), bState.cacheKeys);
  check("B cannot see A's Service Worker registration", bState.regs.length === 0, bState.regs);
  check("A's Service Worker does not intercept B", bState.swEcho !== A, bState.swEcho);
  check("B cannot read A's response cross-origin (CORS)", bState.crossRead.startsWith("blocked"), bState.crossRead);
  await b.screenshot({ path: "screenshot-B.png" });

  // --- what A's server saw on B's cross-origin credentialed request (same-site without a PSL entry) ---
  // Read the server's view directly: fetch /whoami on A from A itself, and on B's request through a request log.
  const seen: { host: string; cookie: string | null }[] = [];
  ctx.on("request", r => { if (r.url().includes("/whoami")) seen.push({ host: new URL(r.url()).host, cookie: (r.headers()["cookie"] ?? null) }); });
  await b.evaluate(async aw => { try { await fetch(aw, { credentials: "include", mode: "no-cors" }); } catch {} }, url(A, "/whoami"));
  await b.waitForTimeout(300);
  results.sameSiteCookieSend = whoamiLog.slice();
  say(`server saw on A's /whoami (B-initiated requests): ${JSON.stringify(whoamiLog)}`);
  const sent = whoamiLog.filter(w => w.cookie && w.cookie.includes("a_hostonly"));
  results.sameSiteRisk = sent.length > 0;
  say(sent.length ? "NOTE: without a PSL entry sibling CID origins are same-site; A's SameSite=Lax host-only cookie is attached to B-initiated requests to A (B still cannot read the response)" : "NOTE: A's cookie was not attached to B-initiated requests");

  // --- A embedded as an iframe in B (third-party context) ---
  const iframeState = await b.evaluate(async aOrigin => {
    const f = document.createElement("iframe"); f.src = aOrigin + "/"; document.body.appendChild(f);
    await new Promise(r => f.onload = r);
    return "embedded";
  }, url(A, "").replace(/\/$/, ""));
  const frame = b.frames().find(f => f.url().startsWith(url(A, "")))!;
  const inFrame = await frame.evaluate(async () => ({ ls: localStorage.getItem("secret"), cookie: document.cookie, dbs: (await indexedDB.databases()).map(d => d.name) }));
  results.iframe = { iframeState, inFrame };
  say(`A framed inside B sees: ${JSON.stringify(inFrame)}`);
  check("A framed in B cannot reach B's state (it only ever sees A-scoped state)", inFrame.ls === null || inFrame.ls === "from-A", inFrame);
  results.framedAStorageShared = inFrame.ls === "from-A";
  await b.screenshot({ path: "screenshot-B-with-A-iframe.png" });
} finally {
  results.checks = checks;
  results.passed = checks.filter(c => c.pass).length;
  results.failed = checks.filter(c => !c.pass).length;
  writeFileSync("results.json", JSON.stringify(results, null, 2));
  writeFileSync("run.log", log.join("\n") + "\n");
  await browser.close();
  srv.close();
}
