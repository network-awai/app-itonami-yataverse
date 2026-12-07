// Read-only cookie audit: plain HTTPS HEAD and GET with no cookies. Records only whether
// Set-Cookie is present, the attribute names, and whether the name has a __Host-/__Secure- prefix.
// No cookie name or value, and no attribute value, is recorded.
const CID = 'bafkreihycktywyg2l4wh3gydzih44fgt5k6jobd2jni5edhu7sw72toiqm';
const targets: [string, string][] = [];
for (const h of ['yataverse.com', 'www.yataverse.com', 'api.yataverse.com', 'datoms.yataverse.com', 'wiki.yataverse.com',
  'search.yataverse.com', 'auth.yataverse.com', 'ipfs.yataverse.com', 'ipns.yataverse.com', `${CID}.ipfs.yataverse.com`])
  for (const p of ['/', '/health', '/.well-known/did.json']) targets.push([h, p]);
targets.push(['yataverse.com', `/ipfs/${CID}`], ['yataverse.com', '/run/x/'], ['yataverse.com', '/no-such-route']);
const rows: unknown[] = [];
for (const [host, path] of targets) for (const method of ['HEAD', 'GET']) {
  let row: Record<string, unknown> = { host, path, method };
  try {
    const r = await fetch(`https://${host}${path}`, { method, redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(8000) });
    const sc = r.headers.getSetCookie();
    row = { ...row, status: r.status, setCookie: sc.length, cookies: sc.map((c) => {
      const [first, ...attrs] = c.split(';');
      const name = first.split('=')[0].trim();
      return { prefix: name.startsWith('__Host-') ? '__Host-' : name.startsWith('__Secure-') ? '__Secure-' : 'none',
        attributes: attrs.map((a) => a.split('=')[0].trim()).filter(Boolean).sort() };
    }) };
    await r.body?.cancel();
  } catch (e: any) { row = { ...row, error: e?.name === 'TimeoutError' ? 'timeout' : (e?.cause?.code ?? e?.name ?? 'error') }; }
  rows.push(row);
}
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), rows }, null, 1));
