// Drive server.mts with Playwright in Chromium, Firefox and WebKit (docs/item-845/f-opaque-sandbox.md §F4).
//   PLAYWRIGHT_BROWSERS_PATH=<dir> node docs/item-845/evidence/f-sandbox/run.mts <playwright-core dir> <tls-dir> <out-dir>
// Per client: seed four cookies on the host, open the host page (two brokered CID frames and one
// frame with no sandbox attribute), then open a CID page top-level. The server records which
// cookie names each request carried.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const [pwDir, tlsDir, outDir] = process.argv.slice(2);
const pw = createRequire(path.join(pwDir, 'package.json'))('playwright-core');
const PORT = 8443;
const base = `https://localhost:${PORT}`;
fs.mkdirSync(outDir, { recursive: true });

const server = spawn(process.execPath, [path.join(import.meta.dirname, 'server.mts'), tlsDir, String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((res) => server.stdout!.once('data', res));
const getJson = async (p: string) => {
  // The harness's own TLS certificate is self-signed: trust it for this local fetch only.
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  return (await fetch(base + p)).json();
};
const sites = await getJson('/__sites');

const results: Record<string, unknown> = { date: new Date().toISOString(), playwrightCore: pw.chromium ? '1.49.1' : 'unknown', sites, clients: {} };
for (const [name, type] of [['chromium', pw.chromium], ['firefox', pw.firefox], ['webkit', pw.webkit]] as const) {
  const before = (await getJson('/__requests')).length;
  const browser = await type.launch();
  const version = browser.version();
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const client: Record<string, unknown> = { version };
  try {
    await page.goto(`${base}/seed`);
    client.seededCookies = (await context.cookies()).map((c: any) => `${c.name}:${c.sameSite}`).sort();
    await page.goto(`${base}/host.html`);
    const frames: Record<string, unknown> = {};
    for (const [key, sel] of [['A', `iframe[src$="/run/${sites.A}/"]:not(#bare)`], ['B', `iframe[src$="/run/${sites.B}/"]`], ['bare', '#bare']]) {
      const fl = page.frameLocator(sel).locator('#out');
      await fl.filter({ hasNotText: 'running' }).waitFor({ timeout: 15000 }).catch(() => {});
      const text = await fl.textContent({ timeout: 2000 }).catch(() => null);
      try { frames[key] = JSON.parse(text ?? ''); } catch { frames[key] = { unreadable: text }; }
    }
    client.frames = frames;
    client.brokerRejects = await page.evaluate(() => (window as any).__rejects);
    client.brokerInvoked = await page.evaluate(() => (window as any).__invoked);
    client.frameAttributes = await page.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => ({ src: f.getAttribute('src'), sandbox: f.getAttribute('sandbox'), credentialless: (f as any).credentialless ?? null })));
    await page.screenshot({ path: path.join(outDir, `${name}-host.png`) });
    await page.goto(`${base}/run/${sites.B}/`);
    await page.locator('#out').filter({ hasNotText: 'running' }).waitFor({ timeout: 15000 }).catch(() => {});
    try { client.topLevel = JSON.parse((await page.locator('#out').textContent()) ?? ''); } catch { client.topLevel = 'unreadable'; }
    client.topLevelCsp = (await (await context.request.get(`${base}/run/${sites.B}/`)).headers())['content-security-policy'];
    client.cookiesAfter = (await context.cookies()).map((c: any) => c.name).sort();
  } catch (e: any) { client.error = String(e?.message ?? e).slice(0, 500); }
  await browser.close();
  const reqs = (await getJson('/__requests')).slice(before);
  // Requests the browser made for /run. The harness's own header read (Playwright's API client)
  // carries no Sec-Fetch-Dest and is left out.
  const run = reqs.filter((r: any) => r.path.startsWith('/run/') && r.dest !== null)
    .map((r: any) => ({ ...r, path: r.path.replace(sites.A, '<A>').replace(sites.B, '<B>') }));
  client.requests = run;
  client.runRequests = run.length;
  client.runRequestsWithCookies = run.filter((r: any) => r.cookieNames.length).length;
  client.runRequestsWithAuthorization = run.filter((r: any) => r.authorization).length;
  const byKind: Record<string, string[]> = {};
  for (const r of run) {
    const kind = r.mode === 'navigate' ? `navigate:${r.dest}` : `${r.dest}:${r.mode}`;
    byKind[kind] = [...new Set([...(byKind[kind] ?? []), ...r.cookieNames])].sort();
  }
  client.cookieNamesByRequestKind = byKind;
  (results.clients as any)[name] = client;
}
server.kill();
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 1) + '\n');
console.log(JSON.stringify(Object.fromEntries(Object.entries(results.clients as any).map(([k, v]: any) => [k, { version: v.version, error: v.error, run: v.runRequests, withCookies: v.runRequestsWithCookies }]))));
