import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actorDisplayName,
  actorIdOf,
  buildLeakCatalog,
  classifyLeakSurface,
  evaluateLeakAlerts,
  leakCatalogToSnapshotInput,
  normalizeDarkfieldVictim,
  normalizeHibpBreach,
  normalizeRansomwareVictim,
  normalizeXronBreach,
  probeWatchlist,
  LEAK_MONITOR_QUERIES,
} from '../src/leak-monitor.mts';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../src/ontology.mts';
import { executeSql } from '../src/ontology-sql.mts';

const NOW = '2026-12-19T00:00:00.000Z';

test('surface classification prefers flags and keeps snippet evidence', () => {
  assert.equal(classifyLeakSurface({ isStealerLog: true }).surface, 'stealer-log');
  const dark = classifyLeakSurface({ description: 'credentials traded on a dark web market forum' });
  assert.equal(dark.surface, 'darkweb-market');
  assert.ok(dark.evidence && dark.evidence.length > 0);
  assert.equal(classifyLeakSurface({ description: 'ordinary company incident' }).surface, 'clearweb');
});

test('normalizers produce one leak event shape per source', () => {
  const hibp = normalizeHibpBreach({ Name: '000webhost', Title: '000webhost', Domain: '000webhost.com', BreachDate: '2015-03-01', AddedDate: '2015-10-26T23:35:45Z', PwnCount: 14936670, DataClasses: ['Email addresses', 'Passwords'], IsVerified: true, IsStealerLog: false }, NOW);
  assert.equal(hibp.id, 'hibp:000webhost');
  assert.equal(hibp.what.emailLeaked, true);
  const xron = normalizeXronBreach({ breachID: 'EpicGames', breachedDate: '2016-08-01T00:00:00+00:00', domain: 'epicgames.com', breachType: 'StealerLogs', exposedData: ['Email addresses'], exposedRecords: 251725, verified: true }, NOW);
  assert.equal(xron.where.surface, 'stealer-log');
  assert.equal(xron.what.claimedCount, 251725);
  const rw = normalizeRansomwareVictim({ group: 'lockbit', domain: 'victim.example', victim: 'Victim Inc', attackdate: '2026-01-01', discovered: '2026-01-02T00:00:00Z', description: 'leak site claim' }, NOW);
  assert.equal(rw.flags.isClaim, true);
  assert.equal(rw.where.surface, 'ransomware-leak-site');
  const rw2 = normalizeRansomwareVictim({ group: 'qilin', domain: '', victim: 'NoDomain Ltd', attackdate: '2026-12-19T21:18:58Z', data_size: '14 GB', claim_url: 'http://leak.example/post-1', url: 'https://www.ransomware.live/victim/nodomain', country: 'CH', activity: 'Transportation' }, NOW);
  assert.equal(rw2.where.domain, null, 'empty domain normalizes to null');
  assert.equal(rw2.domainId, null);
  assert.deepEqual(rw2.what.dataClasses, ['data_size:14 GB']);
  assert.equal(rw2.where.attribution, 'qilin');
  assert.equal(rw2.where.url, 'http://leak.example/post-1', 'claim_url wins over url');
  assert.ok(rw2.actorId && rw2.actorId.startsWith('actor:'));
  const rw3 = normalizeRansomwareVictim({ group: 'ven0m', domain: 'LeakSite.ONION', victim: 'Onion victim', data_size: '' }, NOW);
  assert.equal(rw3.where.domain, 'leaksite.onion', 'onion domains kept lowercased, unmasked');
  const df = normalizeDarkfieldVictim({ id: 42, victim: 'acme.example', published: '2026-02-01', status: 'claimed' }, NOW);
  assert.equal(df.id, 'darkfield:42');
  assert.equal(df.where.domain, 'acme.example');
});

test('watchlist probe never fabricates and keys by sha16 only', async () => {
  const noKey = await probeWatchlist(['Owner@Example.com'], async () => null, NOW);
  assert.equal(noKey[0].status, 'unknown');
  assert.match(noKey[0].sha16, /^[0-9a-f]{16}$/);
  const clean = await probeWatchlist(['owner@example.com'], async () => ({ status: 404, breaches: [] }), NOW);
  assert.equal(clean[0].status, 'clean');
  const leaked = await probeWatchlist(['owner@example.com'], async () => ({ status: 200, breaches: [{ Name: '000webhost' }] }), NOW);
  assert.equal(leaked[0].status, 'leaked');
  assert.equal(leaked[0].leakCount, 1);
});

test('actor attribution is kept unmasked for ontology analysis', () => {
  // Owner directive 2026-12-20: real addresses and email-like handles in
  // published attribution stay intact; only whitespace is normalized.
  assert.equal(actorDisplayName('  JimScott.Sec@Example.org '), 'JimScott.Sec@Example.org');
  assert.equal(actorDisplayName('Threat   Actor\t888'), 'Threat Actor 888');
  const a = actorIdOf('DeviantOllam@example.net', 'hibp');
  const b = actorIdOf('deviantollam@example.net', 'hibp');
  assert.ok(a && a === b, 'actor id hashes the full normalized attribution, case-insensitively');
  const ev = normalizeHibpBreach({ Name: 'X1', Title: 'X1', Domain: 'x1.example', Attribution: 'crew@evil.example', DataClasses: ['Email addresses'] }, NOW);
  assert.equal(ev.where.attribution, 'crew@evil.example');
  assert.ok(ev.actorId && ev.actorId.startsWith('actor:'));
  const catalog = buildLeakCatalog({ hibp: [{ Name: 'X1', Title: 'X1', Domain: 'x1.example', Attribution: 'crew@evil.example', DataClasses: ['Email addresses'] }] }, NOW);
  assert.equal(catalog.actors[0].displayName, 'crew@evil.example');
});

test('alerts escalate dark password leaks to critical with rotation action', () => {
  const catalog = buildLeakCatalog({ hibp: [{ Name: '000webhost', Title: '000webhost', Domain: '000webhost.com', BreachDate: '2015-03-01', AddedDate: '2015-10-26T23:35:45Z', PwnCount: 1, DataClasses: ['Email addresses', 'Passwords'], Description: 'exposed on a dark web market' }] }, NOW);
  const probes = [{ sha16: '0123456789abcdef', status: 'leaked' as const, leakCount: 1, breaches: ['000webhost'], probedAt: NOW }];
  const alerts = evaluateLeakAlerts({ events: catalog.events, probes }, NOW);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].severity, 'critical');
  assert.equal(alerts[0].actionKind, 'rotate-credentials-and-change-password');
});

test('leak catalog lands in an Ontology SQL snapshot and answers monitoring queries', () => {
  const catalog = buildLeakCatalog({
    hibp: [
      { Name: '000webhost', Title: '000webhost', Domain: '000webhost.com', BreachDate: '2015-03-01', AddedDate: '2015-10-26T23:35:45Z', PwnCount: 10, DataClasses: ['Email addresses', 'Passwords'], Description: 'traded on a dark web market' },
      { Name: 'acme', Title: 'Acme', Domain: 'acme.example', BreachDate: '2024-01-01', AddedDate: '2024-02-01T00:00:00Z', PwnCount: 5, DataClasses: ['Email addresses'], Description: 'company incident' },
    ],
    xron: [{ breachID: 'EpicGames', breachedDate: '2016-08-01', domain: 'epicgames.com', breachType: 'ComboList', exposedData: ['Email addresses'], exposedRecords: 7 }],
  }, NOW);
  const probes = [{ sha16: '0123456789abcdef', status: 'leaked' as const, leakCount: 1, breaches: ['000webhost'], probedAt: NOW }];
  const alerts = evaluateLeakAlerts({ events: catalog.events, probes }, NOW);
  const input = leakCatalogToSnapshotInput(catalog, { probes, alerts });
  const built = buildOntologySnapshot(input);
  const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
  const dark = executeSql(snap, LEAK_MONITOR_QUERIES.darkSurfaceEvents);
  assert.ok(dark.rows.length >= 2, `dark rows=${dark.rows.length}`);
  assert.ok(dark.rows.every((r: any) => ['stealer-log','darkweb-forum','darkweb-market','onion','combo-list','ransomware-leak-site'].includes(String(r.surface))));
  const hits = executeSql(snap, LEAK_MONITOR_QUERIES.watchlistHits);
  assert.equal(hits.rows.length, 1);
  assert.equal(hits.rows[0].sha16, '0123456789abcdef');
  const crit = executeSql(snap, LEAK_MONITOR_QUERIES.criticalAlerts);
  assert.equal(crit.rows.length, 1);
  assert.equal(crit.rows[0].actionKind, 'rotate-credentials-and-change-password');
  assert.ok(!JSON.stringify(dark.rows).includes('owner@example'), 'raw address must not appear in SQL rows');
});
