// Leak-event monitoring for the Yataverse torrent peer pipeline.
//
// Sources (public metadata only, no per-address enumeration without a key):
//   HIBP breach corpus      https://haveibeenpwned.com/api/v3/breaches
//   XposedOrNot breaches    https://api.xposedornot.com/v1/breaches
//   ransomware.live recent  https://api.ransomware.live/v2/recentvictims
//   darkfield feed          https://darkfield.orizon.one/feed.json
//
// Every foreign source is normalized into ONE event shape (the same shape
// the Hermes collectors already publish) so Ontology SQL can query a single
// table. Counts from criminal claims are recorded as claims and never
// upgraded to verified facts. Per-address probing stays fail-closed: without
// a HIBP subscription key the probe reports `unknown`, never a fabricated
// clean or leaked result.
//
// Handling boundary (owner directive 2026-12-20): actor attribution and
// other breach-metadata identifiers are stored exactly as published, with
// no masking, so ontology analysis can link real actors and addresses.
// Watchlist probe results stay keyed by sha256(email)[:16] only; the raw
// watchlist itself is read locally and never written to a record here.
import crypto from 'node:crypto';

export type LeakSurface =
  | 'stealer-log'
  | 'darkweb-forum'
  | 'darkweb-market'
  | 'onion'
  | 'paste'
  | 'malware'
  | 'combo-list'
  | 'ransomware-leak-site'
  | 'web-scrape'
  | 'clearweb'
  | 'unknown';

export interface LeakEventRecord {
  id: string;
  source: string;
  name: string;
  actorId: string | null;
  domainId: string | null;
  when: { breachDate: string | null; addedDate: string | null; discovered: string | null; firstSeenAt: string };
  where: {
    domain: string | null;
    surface: LeakSurface;
    evidence: string | null;
    attribution: string | null;
    url: string | null;
  };
  what: { dataClasses: string[]; emailLeaked: boolean; passwordLeaked: boolean; claimedCount: number | null };
  flags: { verified: boolean; sensitive: boolean; stealerLog: boolean; malware: boolean; isClaim: boolean };
}

export interface WatchProbeResult {
  sha16: string;
  status: 'leaked' | 'clean' | 'unknown';
  leakCount: number;
  breaches: string[];
  probedAt: string;
}

export interface LeakAlertRecord {
  alertId: string;
  sha16: string;
  eventId: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  actionKind: string;
  reason: string;
  createdAt: string;
}

const SURFACE_PATTERNS: Array<[LeakSurface, RegExp]> = [
  ['stealer-log', /stealer/i],
  ['darkweb-forum', /breach forum|breachforums|leak forum|dark ?web forum|underground forum/i],
  ['darkweb-market', /dark ?web ?market|onion market|darknet market|black market/i],
  ['combo-list', /combo ?list/i],
  ['onion', /\.onion|dark ?web|darknet|tor network/i],
  ['paste', /pastebin|paste site|ghostbin/i],
  ['malware', /malware|infostealer|botnet/i],
];

const sha256hex = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const sha16OfEmail = (email: string) => sha256hex(email.trim().toLowerCase()).slice(0, 16);

// Full actor display name as published. Only whitespace/control cleanup and
// a length cap are applied. Email-like handles and real addresses are kept
// intact for ontology linking (owner directive 2026-12-20).
export function actorDisplayName(name: string): string {
  return name
    .replace(/[<>]/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .split(/\s+/)
    .join(' ')
    .trim()
    .slice(0, 200);
}

// Deprecated alias kept for existing callers. Despite the historical name,
// this no longer masks anything.
export function maskActorDisplay(name: string): string {
  return actorDisplayName(name);
}

export function actorIdOf(attribution: string | null, source: string): string | null {
  if (!attribution || !attribution.trim()) return null;
  const normalized = actorDisplayName(attribution).toLowerCase();
  if (!normalized || normalized === 'unknown') return null;
  void source;
  return `actor:${sha256hex(normalized).slice(0, 16)}`;
}

export function actorKindOf(attribution: string | null, source: string): 'ransomware-group' | 'attributed-actor' | 'unknown' {
  if (!attribution || !attribution.trim()) return 'unknown';
  if (source === 'ransomware.live') return 'ransomware-group';
  return 'attributed-actor';
}

export function domainIdOf(domain: string | null): string | null {
  if (!domain) return null;
  const d = domain.trim().toLowerCase().replace(/\.$/, '');
  return d || null;
}


export function classifyLeakSurface(input: { description?: string | null; title?: string | null; isStealerLog?: boolean; isMalware?: boolean }): { surface: LeakSurface; evidence: string | null } {
  if (input.isStealerLog) return { surface: 'stealer-log', evidence: 'flag:IsStealerLog' };
  const blob = `${input.description ?? ''} ${input.title ?? ''}`;
  for (const [surface, rx] of SURFACE_PATTERNS) {
    const m = rx.exec(blob);
    if (m) {
      const start = Math.max(0, m.index - 60);
      const snippet = blob.slice(start, m.index + m[0].length + 90).replace(/<[^>]+>/g, ' ');
      return { surface, evidence: snippet.split(/\s+/).join(' ').slice(0, 220) };
    }
  }
  if (input.isMalware) return { surface: 'malware', evidence: 'flag:IsMalware' };
  return { surface: 'clearweb', evidence: null };
}

function validDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const head = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(head) ? head : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function normalizeHibpBreach(b: Record<string, unknown>, firstSeenAt: string): LeakEventRecord {
  const { surface, evidence } = classifyLeakSurface({
    description: String(b.Description ?? ''),
    title: String(b.Title ?? ''),
    isStealerLog: Boolean(b.IsStealerLog),
    isMalware: Boolean(b.IsMalware),
  });
  const dataClasses = Array.isArray(b.DataClasses) ? b.DataClasses.map(String) : [];
  return {
    id: `hibp:${String(b.Name ?? 'unknown')}`,
    source: 'hibp',
    name: String(b.Title ?? b.Name ?? 'unknown'),
    actorId: actorIdOf(typeof b.Attribution === 'string' ? b.Attribution : null, 'hibp'),
    domainId: domainIdOf(String(b.Domain ?? '').toLowerCase() || null),
    when: { breachDate: validDate(b.BreachDate), addedDate: String(b.AddedDate ?? '').slice(0, 19) || null, discovered: null, firstSeenAt },
    where: { domain: String(b.Domain ?? '').toLowerCase() || null, surface, evidence, attribution: typeof b.Attribution === 'string' ? b.Attribution : null, url: typeof b.DisclosureUrl === 'string' ? b.DisclosureUrl : null },
    what: { dataClasses, emailLeaked: dataClasses.includes('Email addresses'), passwordLeaked: dataClasses.includes('Passwords'), claimedCount: num(b.PwnCount) },
    flags: { verified: Boolean(b.IsVerified), sensitive: Boolean(b.IsSensitive), stealerLog: Boolean(b.IsStealerLog), malware: Boolean(b.IsMalware), isClaim: false },
  };
}

const XRON_SURFACE: Record<string, LeakSurface> = {
  StealerLogs: 'stealer-log',
  ComboList: 'combo-list',
  Scrape: 'web-scrape',
};

export function normalizeXronBreach(b: Record<string, unknown>, firstSeenAt: string): LeakEventRecord {
  const breachType = String(b.breachType ?? '');
  const mapped = XRON_SURFACE[breachType];
  const surface: LeakSurface = mapped ?? classifyLeakSurface({ description: String(b.exposureDescription ?? ''), title: String(b.breachID ?? '') }).surface;
  const dataClasses = Array.isArray(b.exposedData) ? b.exposedData.map(String) : [];
  return {
    id: `xposedornot:${String(b.breachID ?? 'unknown')}`,
    source: 'xposedornot',
    name: String(b.breachID ?? 'unknown'),
    actorId: null,
    domainId: domainIdOf(typeof b.domain === 'string' ? b.domain : null),
    when: { breachDate: validDate(b.breachedDate), addedDate: String(b.addedDate ?? '').slice(0, 19) || null, discovered: null, firstSeenAt },
    where: { domain: typeof b.domain === 'string' ? b.domain.toLowerCase() : null, surface, evidence: breachType ? `breachType:${breachType}` : null, attribution: null, url: null },
    what: { dataClasses, emailLeaked: dataClasses.includes('Email addresses'), passwordLeaked: dataClasses.includes('Passwords'), claimedCount: num(b.exposedRecords) },
    flags: { verified: Boolean(b.verified), sensitive: Boolean(b.sensitive), stealerLog: breachType === 'StealerLogs', malware: false, isClaim: false },
  };
}

export function normalizeRansomwareVictim(v: Record<string, unknown>, firstSeenAt: string): LeakEventRecord {
  const victim = String(v.victim ?? v.domain ?? 'unknown');
  // Bare domain values that are onion addresses or contain credentials are
  // kept as-is for linking (2026-12-20 unmasked directive); only trim/case
  // normalization is applied. Empty strings become null.
  const rawDomain = typeof v.domain === 'string' ? v.domain.trim().toLowerCase() : '';
  const domain = rawDomain || null;
  return {
    id: `ransomware.live:${String(v.group ?? 'unknown')}|${domain ?? victim}`,
    source: 'ransomware.live',
    name: victim,
    actorId: actorIdOf(typeof v.group === 'string' ? v.group : null, 'ransomware.live'),
    domainId: domainIdOf(domain),
    when: { breachDate: validDate(v.attackdate), addedDate: null, discovered: typeof v.discovered === 'string' ? v.discovered.slice(0, 19) : null, firstSeenAt },
    where: { domain, surface: 'ransomware-leak-site', evidence: typeof v.description === 'string' ? v.description.slice(0, 220) : null, attribution: typeof v.group === 'string' ? v.group : null, url: typeof v.claim_url === 'string' && v.claim_url ? v.claim_url : typeof v.url === 'string' ? v.url : null },
    // data_size is a human string like "14 GB"; record it in dataClasses for
    // analysis without inventing a numeric claimed count.
    what: { dataClasses: typeof v.data_size === 'string' && v.data_size.trim() ? [`data_size:${v.data_size.trim()}`] : [], emailLeaked: false, passwordLeaked: false, claimedCount: null },
    flags: { verified: false, sensitive: false, stealerLog: false, malware: false, isClaim: true },
  };
}

export function normalizeDarkfieldVictim(v: Record<string, unknown>, firstSeenAt: string): LeakEventRecord {
  const victim = String(v.victim ?? 'unknown');
  const domain = victim.includes('@') || !victim.includes('.') ? null : victim.toLowerCase();
  return {
    id: `darkfield:${String(v.id ?? victim)}`,
    source: 'darkfield',
    name: victim,
    actorId: null,
    domainId: domainIdOf(domain),
    when: { breachDate: validDate(v.published), addedDate: null, discovered: typeof v.discovered === 'string' ? v.discovered.slice(0, 19) : null, firstSeenAt },
    where: { domain, surface: 'ransomware-leak-site', evidence: typeof v.status === 'string' ? v.status.slice(0, 220) : null, attribution: null, url: typeof v.url === 'string' ? v.url : null },
    what: { dataClasses: [], emailLeaked: false, passwordLeaked: false, claimedCount: null },
    flags: { verified: false, sensitive: false, stealerLog: false, malware: false, isClaim: true },
  };
}

export interface LeakCoverage {
  total: number;
  bySource: Record<string, number>;
  bySurface: Record<string, number>;
  darkSurfacing: number;
  emailBearing: number;
  passwordBearing: number;
  verified: number;
  withDomain: number;
  uniqueDomains: number;
  withAttribution: number;
  uniqueActors: number;
  sourceOverlapDomains: number;
  sourceStatus: Record<string, 'ok' | 'empty' | 'failed' | 'skipped'>;
}

export interface LeakActorRecord {
  actorId: string;
  displayName: string;
  kind: 'ransomware-group' | 'attributed-actor' | 'unknown';
  primarySource: string;
  eventCount: number;
  darkEventCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface LeakDomainRecord {
  domainId: string;
  domain: string;
  eventCount: number;
  sources: string;
  surfaces: string;
  firstBreachDate: string | null;
  latestAddedDate: string | null;
}

export interface LeakCatalogResult {
  events: LeakEventRecord[];
  actors: LeakActorRecord[];
  domains: LeakDomainRecord[];
  counts: LeakCoverage;
  generatedAt: string;
}

const DARK_SURFACES = new Set<string>(['stealer-log', 'darkweb-forum', 'darkweb-market', 'onion', 'combo-list', 'ransomware-leak-site']);

export function buildLeakCatalog(input: { hibp?: unknown[]; xron?: unknown[]; ransomware?: unknown[]; darkfield?: unknown[]; sourceStatus?: Record<string, 'ok' | 'empty' | 'failed' | 'skipped'> }, nowIso = new Date().toISOString()): LeakCatalogResult {
  const events: LeakEventRecord[] = [];
  for (const b of input.hibp ?? []) events.push(normalizeHibpBreach(b as Record<string, unknown>, nowIso));
  for (const b of input.xron ?? []) events.push(normalizeXronBreach(b as Record<string, unknown>, nowIso));
  for (const v of input.ransomware ?? []) events.push(normalizeRansomwareVictim(v as Record<string, unknown>, nowIso));
  const df = input.darkfield;
  const dfItems = Array.isArray(df) ? df : (df as Record<string, unknown> | undefined)?.victims;
  if (Array.isArray(dfItems)) for (const v of dfItems) events.push(normalizeDarkfieldVictim(v as Record<string, unknown>, nowIso));
  const bySurface: Record<string, number> = {};
  const bySource: Record<string, number> = {};
  let emailBearing = 0;
  let darkSurfacing = 0;
  let passwordBearing = 0;
  let verified = 0;
  let withDomain = 0;
  let withAttribution = 0;
  const domainSet = new Set<string>();
  const actorSet = new Set<string>();
  const actorAgg = new Map<string, { displayName: string; kind: LeakActorRecord['kind']; sources: Map<string, number>; count: number; dark: number; first: string; last: string }>();
  const domainAgg = new Map<string, { count: number; sources: Set<string>; surfaces: Set<string>; firstBreach: string | null; latestAdded: string | null }>();
  const domainsBySource = new Map<string, Set<string>>();
  for (const e of events) {
    bySurface[e.where.surface] = (bySurface[e.where.surface] ?? 0) + 1;
    bySource[e.source] = (bySource[e.source] ?? 0) + 1;
    if (e.what.emailLeaked) emailBearing++;
    if (DARK_SURFACES.has(e.where.surface)) darkSurfacing++;
    if (e.what.passwordLeaked) passwordBearing++;
    if (e.flags.verified) verified++;
    if (e.domainId) { withDomain++; domainSet.add(e.domainId); }
    if (e.where.attribution) withAttribution++;
    if (e.actorId) actorSet.add(e.actorId);
    const stamp = e.when.addedDate ?? e.when.breachDate ?? e.when.firstSeenAt;
    if (e.actorId) {
      const display = actorDisplayName(e.where.attribution ?? e.actorId);
      const cur = actorAgg.get(e.actorId) ?? { displayName: display, kind: actorKindOf(e.where.attribution, e.source), sources: new Map<string, number>(), count: 0, dark: 0, first: stamp, last: stamp };
      cur.count++;
      if (DARK_SURFACES.has(e.where.surface)) cur.dark++;
      cur.sources.set(e.source, (cur.sources.get(e.source) ?? 0) + 1);
      if (stamp < cur.first) cur.first = stamp;
      if (stamp > cur.last) cur.last = stamp;
      actorAgg.set(e.actorId, cur);
    }
    if (e.domainId) {
      if (!domainsBySource.has(e.source)) domainsBySource.set(e.source, new Set<string>());
      domainsBySource.get(e.source)!.add(e.domainId);
      const cur = domainAgg.get(e.domainId) ?? { count: 0, sources: new Set<string>(), surfaces: new Set<string>(), firstBreach: null as string | null, latestAdded: null as string | null };
      cur.count++;
      cur.sources.add(e.source);
      cur.surfaces.add(e.where.surface);
      const bd = e.when.breachDate;
      if (bd && (!cur.firstBreach || bd < cur.firstBreach)) cur.firstBreach = bd;
      const ad = e.when.addedDate;
      if (ad && (!cur.latestAdded || ad > cur.latestAdded)) cur.latestAdded = ad;
      domainAgg.set(e.domainId, cur);
    }
  }
  // domains seen in more than one source
  const domainSourceCount = new Map<string, number>();
  for (const set of domainsBySource.values()) for (const d of set) domainSourceCount.set(d, (domainSourceCount.get(d) ?? 0) + 1);
  let sourceOverlapDomains = 0;
  for (const n of domainSourceCount.values()) if (n > 1) sourceOverlapDomains++;
  const actors: LeakActorRecord[] = [...actorAgg.entries()].map(([actorId, a]) => ({
    actorId,
    displayName: a.displayName,
    kind: a.kind,
    primarySource: [...a.sources.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'unknown',
    eventCount: a.count,
    darkEventCount: a.dark,
    firstSeenAt: a.first,
    lastSeenAt: a.last,
  })).sort((a, b) => b.eventCount - a.eventCount || a.actorId.localeCompare(b.actorId));
  const domains: LeakDomainRecord[] = [...domainAgg.entries()].map(([domainId, d]) => ({
    domainId,
    domain: domainId,
    eventCount: d.count,
    sources: [...d.sources].sort().join(','),
    surfaces: [...d.surfaces].sort().join(','),
    firstBreachDate: d.firstBreach,
    latestAddedDate: d.latestAdded,
  })).sort((a, b) => b.eventCount - a.eventCount || a.domainId.localeCompare(b.domainId));
  const sourceStatus: Record<string, 'ok' | 'empty' | 'failed' | 'skipped'> = {
    hibp: input.hibp ? (input.hibp.length ? 'ok' : 'empty') : 'skipped',
    xposedornot: input.xron ? (input.xron.length ? 'ok' : 'empty') : 'skipped',
    'ransomware.live': input.ransomware ? (input.ransomware.length ? 'ok' : 'empty') : 'skipped',
    darkfield: input.darkfield ? (dfItems && dfItems.length ? 'ok' : 'empty') : 'skipped',
    ...(input.sourceStatus ?? {}),
  };
  return {
    events,
    actors,
    domains,
    counts: { total: events.length, bySource, bySurface, darkSurfacing, emailBearing, passwordBearing, verified, withDomain, uniqueDomains: domainSet.size, withAttribution, uniqueActors: actorSet.size, sourceOverlapDomains, sourceStatus },
    generatedAt: nowIso,
  };
}

export function probeWatchlist(list: string[], probe: (email: string) => Promise<{ status: number; breaches: Array<{ Name?: string }> } | null>, nowIso = new Date().toISOString()): Promise<WatchProbeResult[]> {
  return (async () => {
    const out: WatchProbeResult[] = [];
    for (const email of list) {
      const sha16 = sha16OfEmail(email);
      const r = await probe(email.trim().toLowerCase()).catch(() => null);
      if (!r) { out.push({ sha16, status: 'unknown', leakCount: 0, breaches: [], probedAt: nowIso }); continue; }
      if (r.status === 404) { out.push({ sha16, status: 'clean', leakCount: 0, breaches: [], probedAt: nowIso }); continue; }
      if (r.status === 200) {
        const names = (r.breaches ?? []).map((b) => String(b.Name ?? 'unknown')).filter(Boolean);
        out.push({ sha16, status: 'leaked', leakCount: names.length, breaches: names, probedAt: nowIso });
        continue;
      }
      out.push({ sha16, status: 'unknown', leakCount: 0, breaches: [], probedAt: nowIso });
    }
    return out;
  })();
}

export function evaluateLeakAlerts(input: { events: LeakEventRecord[]; probes: WatchProbeResult[] }, nowIso = new Date().toISOString()): LeakAlertRecord[] {
  const byName = new Map<string, LeakEventRecord>();
  for (const e of input.events) byName.set(e.name.toLowerCase(), e);
  const alerts: LeakAlertRecord[] = [];
  for (const probe of input.probes) {
    if (probe.status !== 'leaked') continue;
    for (const breachName of probe.breaches) {
      const ev = byName.get(breachName.toLowerCase());
      const isDark = ev ? DARK_SURFACES.has(ev.where.surface) : false;
      const hasPassword = ev?.what.passwordLeaked ?? false;
      const severity: LeakAlertRecord['severity'] = isDark && hasPassword ? 'critical' : isDark || hasPassword ? 'high' : 'medium';
      const actionKind = severity === 'critical' ? 'rotate-credentials-and-change-password' : severity === 'high' ? 'change-password-and-enable-mfa' : 'enable-mfa-and-monitor';
      alerts.push({
        alertId: `alert:${probe.sha16}:${breachName.toLowerCase()}`,
        sha16: probe.sha16,
        eventId: ev?.id ?? `hibp:${breachName}`,
        severity,
        actionKind,
        reason: isDark ? 'dark-surface-leak-with-watchlist-hit' : hasPassword ? 'password-bearing-leak-with-watchlist-hit' : 'watchlist-hit',
        createdAt: nowIso,
      });
    }
  }
  return alerts.sort((a, b) => a.alertId.localeCompare(b.alertId));
}

export interface LeakSnapshotInput {
  id: string;
  objectTypes: Array<{ id: string; key: string[]; attributes: Record<string, string> }>;
  connectors: Array<{ id: string; objectType: string }>;
  facts: Array<Record<string, unknown>>;
}

export function leakCatalogToSnapshotInput(catalog: LeakCatalogResult, opts: { probes?: WatchProbeResult[]; alerts?: LeakAlertRecord[]; analyses?: Array<Record<string, unknown>>; id?: string; danmenId?: string } = {}): LeakSnapshotInput {
  const eventAttrs: Record<string, string> = {
    eventId: 'string', source: 'string', name: 'string',
    breachDate: 'string', addedDate: 'string', discovered: 'string', firstSeenAt: 'string',
    domain: 'string', surface: 'string', evidence: 'string', attribution: 'string', url: 'string',
    dataClasses: 'string', emailLeaked: 'boolean', passwordLeaked: 'boolean', claimedCount: 'number',
    verified: 'boolean', sensitive: 'boolean', stealerLog: 'boolean', malware: 'boolean', isClaim: 'boolean', danmenId: 'string', actorId: 'string', domainId: 'string',
  };
  const probeAttrs: Record<string, string> = { sha16: 'string', status: 'string', leakCount: 'number', breaches: 'string', probedAt: 'string' };
  const alertAttrs: Record<string, string> = { alertId: 'string', sha16: 'string', eventId: 'string', severity: 'string', actionKind: 'string', reason: 'string', createdAt: 'string' };
  const actorAttrs: Record<string, string> = { actorId: 'string', displayName: 'string', kind: 'string', primarySource: 'string', eventCount: 'number', darkEventCount: 'number', firstSeenAt: 'string', lastSeenAt: 'string' };
  const domainAttrs: Record<string, string> = { domainId: 'string', domain: 'string', eventCount: 'number', sources: 'string', surfaces: 'string', firstBreachDate: 'string', latestAddedDate: 'string' };
  const analysisAttrs: Record<string, string> = { analysisId: 'string', path: 'string', kind: 'string', summary: 'string', actorHints: 'string', domains: 'string', hasEmails: 'boolean', hasPasswords: 'boolean', severity: 'string', model: 'string', promptSha256: 'string' };
  const facts: Array<Record<string, unknown>> = [];
  for (const e of catalog.events) facts.push({
    id: e.id, connectorId: 'leak.event',
    eventId: e.id, source: e.source, name: e.name,
    breachDate: e.when.breachDate, addedDate: e.when.addedDate, discovered: e.when.discovered, firstSeenAt: e.when.firstSeenAt,
    domain: e.where.domain, surface: e.where.surface, evidence: e.where.evidence, attribution: e.where.attribution, url: e.where.url,
    dataClasses: e.what.dataClasses.join(','), emailLeaked: e.what.emailLeaked, passwordLeaked: e.what.passwordLeaked, claimedCount: e.what.claimedCount,
    verified: e.flags.verified, sensitive: e.flags.sensitive, stealerLog: e.flags.stealerLog, malware: e.flags.malware, isClaim: e.flags.isClaim,
    danmenId: opts.danmenId ?? null, actorId: e.actorId, domainId: e.domainId,
  });
  for (const pr of opts.probes ?? []) facts.push({ id: `probe-${pr.sha16}`, connectorId: 'leak.probe', sha16: pr.sha16, status: pr.status, leakCount: pr.leakCount, breaches: pr.breaches.join(','), probedAt: pr.probedAt });
  for (const a of opts.alerts ?? []) facts.push({ id: a.alertId, connectorId: 'leak.alert', alertId: a.alertId, sha16: a.sha16, eventId: a.eventId, severity: a.severity, actionKind: a.actionKind, reason: a.reason, createdAt: a.createdAt });
  for (const a of catalog.actors ?? []) facts.push({ id: a.actorId, connectorId: 'leak.actor', actorId: a.actorId, displayName: a.displayName, kind: a.kind, primarySource: a.primarySource, eventCount: a.eventCount, darkEventCount: a.darkEventCount, firstSeenAt: a.firstSeenAt, lastSeenAt: a.lastSeenAt });
  for (const d of catalog.domains ?? []) facts.push({ id: `domain-${d.domainId}`, connectorId: 'leak.domain', domainId: d.domainId, domain: d.domain, eventCount: d.eventCount, sources: d.sources, surfaces: d.surfaces, firstBreachDate: d.firstBreachDate, latestAddedDate: d.latestAddedDate });
  for (const a of opts.analyses ?? []) facts.push({ ...a });
  return {
    id: opts.id ?? 'yataverse-leak-monitor',
    objectTypes: [
      { id: 'LeakEvent', key: ['eventId'], attributes: eventAttrs },
      { id: 'WatchProbe', key: ['sha16'], attributes: probeAttrs },
      { id: 'LeakAlert', key: ['alertId'], attributes: alertAttrs },
      { id: 'LeakActor', key: ['actorId'], attributes: actorAttrs },
      { id: 'LeakDomain', key: ['domainId'], attributes: domainAttrs },
      { id: 'LeakAnalysis', key: ['analysisId'], attributes: analysisAttrs },
    ],
    connectors: [
      { id: 'leak.event', objectType: 'LeakEvent' },
      { id: 'leak.probe', objectType: 'WatchProbe' },
      { id: 'leak.alert', objectType: 'LeakAlert' },
      { id: 'leak.actor', objectType: 'LeakActor' },
      { id: 'leak.domain', objectType: 'LeakDomain' },
      { id: 'leak.analysis', objectType: 'LeakAnalysis' },
    ],
    facts,
  };
}

export const LEAK_MONITOR_QUERIES = {
  darkSurfaceEvents: "SELECT eventId, source, name, domain, surface, breachDate, addedDate FROM LeakEvent WHERE surface IN ('stealer-log','darkweb-forum','darkweb-market','onion','combo-list','ransomware-leak-site') ORDER BY addedDate DESC LIMIT 100",
  watchlistHits: "SELECT sha16, status, leakCount, breaches, probedAt FROM WatchProbe WHERE status = 'leaked' ORDER BY probedAt DESC",
  criticalAlerts: "SELECT alertId, sha16, eventId, severity, actionKind, reason FROM LeakAlert WHERE severity = 'critical' ORDER BY createdAt DESC",
  surfaceTimeline: "SELECT surface, COUNT(*) AS events FROM LeakEvent GROUP BY surface ORDER BY events DESC",
  topActors: "SELECT actorId, displayName, kind, eventCount, darkEventCount, primarySource FROM LeakActor ORDER BY eventCount DESC LIMIT 25",
  actorEvents: "SELECT eventId, name, domain, surface, breachDate FROM LeakEvent WHERE actorId = @actorId ORDER BY breachDate DESC LIMIT 100",
  topDomains: "SELECT domainId, domain, eventCount, sources, surfaces FROM LeakDomain ORDER BY eventCount DESC LIMIT 25",
  domainEvents: "SELECT eventId, source, name, surface, breachDate, addedDate FROM LeakEvent WHERE domainId = @domainId ORDER BY addedDate DESC LIMIT 100",
  overlapDomains: "SELECT domainId, domain, eventCount, sources FROM LeakDomain WHERE sources LIKE '%,%' ORDER BY eventCount DESC LIMIT 100",
} as const;
