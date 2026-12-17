// Gap-closure probes for the world ontology (codex:oac-ontology-sql-canonical).
//
// Live external egress under the standing rule: HTTPS only, a declared host list, an SSRF guard (DNS answers in
// private, loopback, link-local or metadata ranges are refused), robots.txt honoured for this user agent and `*`,
// redirects recorded and not followed, a 4 MiB byte cap, and nothing but the status, content type, sha256 and the
// parsed public figures kept. A source that refuses (HTTP 403, robots disallow, HTTP only, unreachable) is recorded
// with that outcome and is not routed around. No credentials, no personal data beyond a public office record.
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

export const USER_AGENT = 'awai-network-sekai-hokan/1.0 (+https://awai.network)';
export const ROBOTS_TOKEN = 'awai-network-sekai-hokan';
export const BYTE_CAP = 4 * 1024 * 1024;

/** One probe target: why it is probed (mokuteki), the gap key it serves and the exact URL. */
export interface HokanTarget { mokuteki: string; kagi: string; url: string }

/**
 * The declared targets. Each is the public official source that would close the gap if it published the value.
 * Hosts outside this list are refused by `guardedFetch`.
 */
export const HOKAN_TARGETS: HokanTarget[] = [
  // Reserves: Cuba after 2016 (the IMF IL and World Bank series stop), the central bank and the statistics office.
  { mokuteki: 'reserves', kagi: 'CU', url: 'https://www.bc.gob.cu/' },
  { mokuteki: 'reserves', kagi: 'CU', url: 'https://www.onei.gob.cu/' },
  // Reserves of the WAEMU states: BCEAO holds them pooled; its statistics site is the only official source.
  { mokuteki: 'reserves', kagi: 'chiiki:bceao', url: 'https://www.bceao.int/' },
  { mokuteki: 'reserves', kagi: 'chiiki:bceao', url: 'https://edenpub.bceao.int/' },
  // Reserves of states outside the IMF IL and World Bank tables: the IMF itself.
  { mokuteki: 'reserves', kagi: 'imf', url: 'https://www.imf.org/en/Data' },
  // Office holders: the IMF Board of Governors list names a governor per member (finance minister or central bank head).
  { mokuteki: 'office-holders', kagi: 'imf-governors', url: 'https://www.imf.org/en/About/executive-board/members-quotas' },
  // Office holders: the BIS list of central banks (links, no names).
  { mokuteki: 'office-holders', kagi: 'bis-central-banks', url: 'https://www.bis.org/cbanks.htm' },
  // FX: official reference-rate tables that publish many currencies the five live groups do not.
  { mokuteki: 'fx-rates', kagi: 'nbu', url: 'https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json' },
  { mokuteki: 'fx-rates', kagi: 'cbu', url: 'https://cbu.uz/en/arkhiv-kursov-valyut/json/' },
];

export const DECLARED_HOSTS = new Set(HOKAN_TARGETS.map((t) => new URL(t.url).hostname));

/** True for an address the collector must never reach (private, loopback, link-local, CGNAT, metadata, ULA). */
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const x = ip.toLowerCase();
  if (x.startsWith('::ffff:')) return isPrivateAddress(x.slice(7));
  return x === '::1' || x === '::' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe8') || x.startsWith('fe9') || x.startsWith('fea') || x.startsWith('feb');
}

/** robots.txt for our token, falling back to `*`: longest matching Allow / Disallow prefix wins. */
export function robotsAllows(robots: string, pathAndQuery: string, token = ROBOTS_TOKEN): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; p: string }[] }[] = [];
  let cur: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(v.toLowerCase()); lastWasAgent = true;
    } else if ((k === 'allow' || k === 'disallow') && cur) { lastWasAgent = false; if (v || k === 'allow') cur.rules.push({ allow: k === 'allow', p: v }); }
    else lastWasAgent = false;
  }
  const pick = groups.filter((g) => g.agents.some((a) => a !== '*' && token.toLowerCase().includes(a))).flatMap((g) => g.rules);
  const rules = pick.length ? pick : groups.filter((g) => g.agents.includes('*')).flatMap((g) => g.rules);
  const re = (p: string) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) if (r.p === '' ? false : re(r.p).test(pathAndQuery)) if (!best || r.p.length > best.len || (r.p.length === best.len && r.allow)) best = { allow: r.allow, len: r.p.length };
  return best ? best.allow : true;
}

export interface ProbeResult { url: string; host: string; robots: 'allowed' | 'disallowed' | 'absent' | 'unreachable'; status: number | null; contentType: string | null; outcome: string; sha256: string | null; body: string | null; kansokuAt: string }

async function capped(res: Response): Promise<Uint8Array | null> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > BYTE_CAP) { await reader.cancel(); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export interface FetchDeps { fetchImpl?: typeof fetch; lookup?: (host: string) => Promise<string[]>; now?: () => Date }

/** One guarded GET. Never throws: every refusal is an outcome. */
export async function guardedFetch(url: string, deps: FetchDeps = {}): Promise<ProbeResult> {
  const f = deps.fetchImpl ?? fetch;
  const kansokuAt = (deps.now ?? (() => new Date()))().toISOString();
  const u = new URL(url);
  const base = { url, host: u.hostname, status: null, contentType: null, sha256: null, body: null, kansokuAt };
  if (u.protocol !== 'https:') return { ...base, robots: 'unreachable', outcome: 'http-only-refused' };
  if (!DECLARED_HOSTS.has(u.hostname)) return { ...base, robots: 'unreachable', outcome: 'guard-refused:undeclared-host' };
  try {
    const addrs = deps.lookup ? await deps.lookup(u.hostname) : (await dns.lookup(u.hostname, { all: true })).map((a) => a.address);
    if (!addrs.length || addrs.some(isPrivateAddress)) return { ...base, robots: 'unreachable', outcome: 'guard-refused:private-address' };
  } catch { return { ...base, robots: 'unreachable', outcome: 'unreachable:dns' }; }
  const get = (target: string) => f(target, { redirect: 'manual', headers: { 'user-agent': USER_AGENT, accept: '*/*' }, signal: AbortSignal.timeout(30_000) });
  let robots: ProbeResult['robots'];
  try {
    const r = await get(`${u.origin}/robots.txt`);
    if (r.status >= 200 && r.status < 300) {
      const body = await capped(r);
      robots = body && robotsAllows(new TextDecoder().decode(body), u.pathname + u.search) ? 'allowed' : 'disallowed';
    } else if (r.status === 404 || r.status === 410) { await r.body?.cancel(); robots = 'absent'; }
    else { await r.body?.cancel(); return { ...base, robots: 'unreachable', status: r.status, outcome: r.status === 403 ? 'blocked-by-host:robots' : `robots-unreachable:http-${r.status}` }; }
  } catch (e: any) { return { ...base, robots: 'unreachable', outcome: `unreachable:${e?.name === 'TimeoutError' ? 'timeout' : 'network'}` }; }
  if (robots === 'disallowed') return { ...base, robots, outcome: 'robots-disallowed' };
  try {
    const r = await get(url);
    const contentType = r.headers.get('content-type');
    if (r.status >= 300 && r.status < 400) { await r.body?.cancel(); const loc = r.headers.get('location'); return { ...base, robots, status: r.status, contentType, outcome: loc && new URL(loc, url).protocol === 'http:' ? 'redirect-to-http-refused' : 'redirect-not-followed' }; }
    if (r.status === 403 || r.status === 401) { await r.body?.cancel(); return { ...base, robots, status: r.status, contentType, outcome: 'blocked-by-host' }; }
    if (r.status < 200 || r.status >= 300) { await r.body?.cancel(); return { ...base, robots, status: r.status, contentType, outcome: `http-${r.status}` }; }
    const bytes = await capped(r);
    if (!bytes) return { ...base, robots, status: r.status, contentType, outcome: 'over-byte-cap' };
    return { ...base, robots, status: r.status, contentType, outcome: 'reachable', sha256: crypto.createHash('sha256').update(bytes).digest('hex'), body: new TextDecoder().decode(bytes) };
  } catch (e: any) { return { ...base, robots, outcome: `unreachable:${e?.name === 'TimeoutError' ? 'timeout' : 'network'}` }; }
}

// ── Parsers for the reference-rate tables (only the currency codes and the publication date are kept) ──

/** NBU statdirectory/exchange JSON: [{cc, rate, exchangedate 'DD.MM.YYYY'}], rate = UAH per 1 unit. */
export function nbuCurrencies(body: string): { day: string | null; codes: string[] } {
  const j = JSON.parse(body) as { cc?: string; rate?: number; exchangedate?: string }[];
  const codes = j.filter((r) => /^[A-Z]{3}$/.test(String(r.cc)) && typeof r.rate === 'number' && r.rate > 0).map((r) => String(r.cc));
  const d = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(j[0]?.exchangedate ?? ''));
  return { day: d ? `${d[3]}-${d[2]}-${d[1]}` : null, codes: [...new Set(codes)].sort() };
}

/** CBU arkhiv-kursov-valyut JSON: [{Ccy, Rate, Date 'DD.MM.YYYY'}], Rate = UZS per 1 unit. */
export function cbuCurrencies(body: string): { day: string | null; codes: string[] } {
  const j = JSON.parse(body) as { Ccy?: string; Rate?: string; Date?: string }[];
  const codes = j.filter((r) => /^[A-Z]{3}$/.test(String(r.Ccy)) && Number(r.Rate) > 0).map((r) => String(r.Ccy));
  const d = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(j[0]?.Date ?? ''));
  return { day: d ? `${d[3]}-${d[2]}-${d[1]}` : null, codes: [...new Set(codes)].sort() };
}
