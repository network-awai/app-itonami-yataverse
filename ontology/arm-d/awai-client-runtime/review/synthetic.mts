// Synthetic confirmation inputs for Arm D review (AWAI-4320, item 839). Review only: not Arm D inputs,
// not hidden tests, not scoring. Confirmation tooling.
//
//   node review/synthetic.mts candidates <out.json>             # every mutant (large; kept out of the package)
//   node verify.mts --cases <out.json> --json <result.json>     # run Arm D and the pinned reference on them
//   node review/synthetic.mts select <result.json> <out.json>   # write review/synthetic-cases.json
//
// Bases are valid descriptors: the public vector "declared" case and descriptors exported by the test
// modules of kotoba-lang/kotoba@3ce4e9f8 (desktop-host-*-vectors.mts), plus small descriptors built
// here for host-local, bodies, routes, path parameters, redirects, artifacts, libp2p and nearby. Each
// base is split into one-operation descriptors, then every JSON path is mutated (deleted, retyped,
// moved across a boundary, replaced by another value of the derived list that holds it, or replaced by
// a value whose ECMAScript ToString throws). List values come from derived/lists.json, never by hand.
// `select` keeps one case per distinct (Arm D failed steps, reference outcome) pair, every disagreement,
// every valid base and every targeted, reach, conflict and update-set case, so each reached rule branch
// and each reference diagnostic appears at least once.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, '..');
const root = path.resolve(pkg, '../../..');
const kotoba = path.resolve(root, process.env.ARMD_KOTOBA_DIR ?? '.agent-output/839/kotoba', 'lib/kotoba.wasmWebcomponent/test');
const derived = JSON.parse(readFileSync(path.join(pkg, 'derived/lists.json'), 'utf8')).constants as Record<string, { values: unknown }>;
const listValues = Object.values(derived).flatMap((c) => (Array.isArray(c.values) ? [c.values as unknown[]] : Object.values(c.values as Record<string, unknown[]>)));
const [mode, a1, a2] = process.argv.slice(2);
type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Case = { id: string; purpose: string; config: { requested: string[]; origins: string[] }; input: Json };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

async function bases() {
  const load = async (file: string) => import(pathToFileURL(path.join(kotoba, file)).href);
  const consent = await load('desktop-host-consent-vectors.mts');
  const agent = await load('desktop-host-agent-vectors.mts');
  const update = await load('desktop-host-update-vectors.mts');
  const publicVectors = JSON.parse(readFileSync(path.join(pkg, 'fixtures/public-vectors.json'), 'utf8'));
  const declared = publicVectors.cases.find((c: { id: string }) => c.id === 'declared').input;
  const disclosure = declared.operations[0].disclosure;
  const origins = ['https://app.example'];
  const browser = (operations: Json[], extra: Record<string, Json> = {}) => ({ ...clone(declared), operations, ...extra });
  const http = (capability: string, endpoint: Json, extra: Record<string, Json> = {}) => ({ capability, service: 'svc', operation: 'op', consent: 'each-operation', disclosure, 'data-categories': ['x'], endpoint, ...extra });
  const peerId = '12D3KooWJxXy9juQKbQW8wSCuW7oGiNTJWmfg3ZkCqfaRoiLBM4P';
  const peer = { transport: 'libp2p', 'peer-id': peerId, addresses: [`/ip4/203.0.113.7/udp/12345/quic-v1/p2p/${peerId}`], protocol: '/ipfs/bitswap/1.2.0', action: 'get-block', 'max-request-bytes': 1024, 'max-response-bytes': 2048, 'timeout-ms': 1000 };
  const nearby = (action: string, bearers: string[]) => ({ transport: 'nearby', action, bearers, 'max-request-bytes': 4096, 'max-response-bytes': 4096, 'timeout-ms': 1000 });
  const MiB = 1024 * 1024;
  const hostLocal = {
    schema: 'kotoba.host-local.v1', 'app-id': 'org.example.notes',
    storage: { class: 'device-only', backup: 'excluded', 'at-rest': 'encrypted', erasable: true, 'quota-bytes': 4 * MiB, 'max-entries': 100, 'max-value-bytes': MiB },
    stores: ['files', 'vault'], keys: [{ id: 'vault-key', type: 'secret-32', use: ['hkdf'] }],
    calls: ['storage.get', 'storage.put', 'device.save', 'device.openLink'],
    save: { 'max-bytes': 256 * 1024, 'mime-types': ['application/json', 'text/plain', 'application/octet-stream'], 'octet-stream-extensions': ['bs1', 'bs2'] },
    links: { 'max-url-length': 512, targets: [
      { origin: 'https://www.wikidata.org', path: '/wiki/:item', 'path-params': { item: { charset: 'alnum', 'min-length': 2, 'max-length': 16 } }, 'query-params': { uselang: { enum: ['ja', 'en'] } } },
      { origin: 'https://etherscan.io', path: '/' },
    ] },
  };
  const routes = { origin: 'https://svc.example', routes: [{ method: 'PUT', 'path-prefix': '/packs/', 'query-params': [] }] };
  type Base = { name: string; descriptor: Json; requested: string[]; origins?: string[] };
  const list: Base[] = [
    { name: 'declared', descriptor: declared, requested: ['catalog/read'] },
    { name: 'ssh', descriptor: consent.DESCRIPTOR, requested: [...consent.CAPABILITIES] },
    { name: 'agent', descriptor: agent.DESCRIPTOR, requested: [...agent.CAPABILITIES] },
    { name: 'agent-file', descriptor: agent.PROMPT_FILE_DESCRIPTOR, requested: [...agent.PROMPT_FILE_CAPABILITIES] },
    { name: 'agent-host-id', descriptor: agent.HOST_ID_DESCRIPTOR, requested: [...agent.HOST_ID_CAPABILITIES] },
    { name: 'update', descriptor: update.DESCRIPTOR, requested: [...update.CAPABILITIES] },
    { name: 'host-local', descriptor: browser([http('net/fetch', routes, { 'request-body': 'bytes', 'max-request-bytes': 2 * MiB, 'content-type': 'application/octet-stream', 'response-body': 'text', 'max-response-bytes': 4096 })], { 'host-local': hostLocal }), requested: ['net/fetch'] },
    { name: 'body', descriptor: browser([http('net/http-get', { origin: 'https://svc.example', method: 'GET', path: '/items/:id', 'path-params': { id: { charset: 'digits', 'min-length': 1, 'max-length': 8 } } }, { 'response-body': 'bytes', 'max-response-bytes': 4096, 'timeout-ms': 1000 })]), requested: ['net/http-get'] },
    { name: 'routes', descriptor: browser([http('net/fetch', { origin: 'https://svc.example', routes: [{ method: 'GET', path: '/a/:id', 'path-params': { id: { enum: ['1', '2'] } }, 'query-params': ['q'], 'query-values': { q: 'x' } }, { method: 'GET', 'path-prefix': '/b/', 'query-params': [] }] })]), requested: ['net/fetch'] },
    { name: 'artifact', descriptor: browser([http('net/http-get', { origin: 'https://svc.example', method: 'GET', path: '/blob' }, { artifact: { revision: '0'.repeat(40), sha256: '0'.repeat(64), 'max-bytes': 1024 } })]), requested: ['net/http-get'] },
    { name: 'redirect', descriptor: browser([http('net/http-get', { origin: 'https://svc.example', method: 'GET', path: '/r' }, { 'redirect-origins': ['https://cdn.example', 'https://*.files.example'] })]), requested: ['net/http-get'] },
    { name: 'lan', descriptor: browser([http('net/http-get', { origin: 'https://192.168.1.10:8443', method: 'GET', path: '/lan' }, { scope: 'lan' })]), requested: ['net/http-get'] },
    { name: 'peer', descriptor: browser([http('peer/public-read', peer)], { profile: 'trusted-page-v1' }), requested: ['peer/public-read'] },
    { name: 'nearby', descriptor: browser([http('nearby/pair', nearby('advertise', ['nsd', 'ble'])), http('nearby/pair', nearby('send', ['nsd']), { operation: 'send' })], { profile: 'trusted-page-v1' }), requested: ['nearby/pair'] },
    { name: 'workers', descriptor: browser([], { workers: [{ id: 'w1', entry: 'worker.js', protocol: 'kotoba.worker.v1' }] }), requested: [] },
  ];
  return list.map((b) => ({ ...b, origins: b.origins ?? origins }));
}

// Paths of every value inside v (containers included), as arrays of keys.
function paths(v: Json, prefix: (string | number)[] = []): (string | number)[][] {
  const out = [prefix];
  if (Array.isArray(v)) v.forEach((x, i) => out.push(...paths(x, [...prefix, i])));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) out.push(...paths(x, [...prefix, k]));
  return out;
}
const DELETE = Symbol('delete');
function setAt(v: Json, p: (string | number)[], value: Json | typeof DELETE): Json {
  if (p.length === 0) return value === DELETE ? null : value;
  const copy = clone(v) as any; let o = copy;
  for (const k of p.slice(0, -1)) o = o[k];
  const last = p[p.length - 1];
  if (value === DELETE) { if (Array.isArray(o)) o.splice(last as number, 1); else delete o[last]; } else o[last] = value;
  return copy;
}
const THROWS = { toString: 1 } as unknown as Json; // ToString of this record throws a TypeError
function variants(value: Json): (Json | typeof DELETE)[] {
  const out: (Json | typeof DELETE)[] = [DELETE, null, true, 0, -1, 1.5, 2 ** 53, '', 'x', [], {}, THROWS, [THROWS], { extra: 1 }];
  if (typeof value === 'string') {
    out.push(`${value}/..`, value.toUpperCase(), `-${value}`, `${value}/`, `:${value}`, `${value} `, `${value}9`, value.slice(1), `${value}\u0000`);
    for (const l of listValues) if (l.includes(value)) out.push(...(l as Json[]).filter((x) => x !== value));
  }
  if (typeof value === 'number') out.push(value + 1, value - 1, value * 1000, -value, value + 0.5, String(value));
  if (Array.isArray(value)) {
    out.push([...value, value[0]], value.slice(1), value.slice(0, 1), [...value].reverse(), Array(70).fill(value[0]));
    if (value.every((x) => typeof x === 'string')) out.push([...value, 'zz-unknown']);
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) { out.push({ ...value, extra: 1 }); }
  return out;
}

function candidates(): Promise<Case[]> {
  return bases().then((list) => {
    const cases: Case[] = [];
    const seen = new Set<string>();
    const add = (id: string, purpose: string, config: Case['config'], input: Json) => {
      const key = JSON.stringify([config, input]);
      if (seen.has(key)) return; seen.add(key);
      cases.push({ id, purpose, config, input });
    };
    for (const b of list) {
      const d = clone(b.descriptor) as any;
      const config = { requested: b.requested, origins: b.origins! };
      const ops = Array.isArray(d.operations) && d.operations.length ? d.operations : [null];
      ops.forEach((op: Json, i: number) => {
        const single = op === null ? d : { ...d, operations: [op] };
        add(`${b.name}.${i}`, `valid base ${b.name} operation ${i}`, config, single);
        for (const p of paths(single)) {
          const current = p.reduce((o: any, k) => o?.[k], single) as Json;
          for (const [j, v] of variants(current).entries()) add(`${b.name}.${i}:${p.join('.')}#${j}`, `mutate ${p.join('.') || '(root)'}`, config, setAt(single, p, v));
        }
        // Target and profile across the transports' boundaries.
        for (const target of [...(derived.CLIENT_RUNTIME_TARGETS.values as string[])]) add(`${b.name}.${i}:target=${target}`, 'target boundary', config, { ...single, target });
      });
      // Whole-descriptor cases: duplicate operations and the update set (R09.update-set).
      if (Array.isArray(d.operations) && d.operations.length > 1) add(`${b.name}:all`, `all operations of ${b.name}`, config, d);
      if (Array.isArray(d.operations) && d.operations.length) add(`${b.name}:duplicate`, 'duplicate operation', config, { ...d, operations: [d.operations[0], d.operations[0]] });
    }
    const upd = list.find((b) => b.name === 'update')!;
    const u = clone(upd.descriptor) as any;
    const config = { requested: upd.requested, origins: upd.origins! };
    const pair = (field: string, value: Json, purpose: string) => {
      const second = clone(u.operations[1]); second.endpoint[field] = value;
      add(`update-set:${field}:${purpose}`, `R09.update-set: ${purpose}`, config, { ...u, operations: [u.operations[0], second] });
    };
    pair('package-id', `${u.operations[0].endpoint['package-id']}-other`, 'package-id differs');
    pair('package-id', { id: 1 }, 'package-id a record (Set identity)');
    pair('package-id', [1], 'package-id an array (Set identity)');
    pair('platforms', [...u.operations[0].endpoint.platforms].reverse(), 'platforms reordered');
    pair('platforms', u.operations[0].endpoint.platforms.slice(0, 1), 'platforms subset');
    pair('publisher-key', { ...u.operations[0].endpoint['publisher-key'], status: 'retired' }, 'publisher-key differs');
    const both = clone(u); for (const o of both.operations) o.endpoint['package-id'] = { id: 1 };
    add('update-set:package-id:equal-records', 'R09.update-set: two equal-looking records are distinct Set members', config, both);
    const invalid = clone(u); invalid.operations[1].endpoint['package-id'] = 'Other Package';
    add('update-set:invalid-second', 'R09.update-set reached although an update operation is invalid', config, invalid);
    // Targeted cases: the js:937 `includes?.()` quirks and ToString throws (common-entry proposal, diff.md §5).
    const hl = list.find((b) => b.name === 'host-local')!;
    const hlConfig = { requested: hl.requested, origins: hl.origins! };
    for (const [label, mime] of [['record-with-includes-number', { includes: 1 }], ['record-with-includes-null', { includes: null }], ['string-substring', 'x/application/octet-stream'],
      ['string-exact', 'application/octet-stream'], ['number', 5], ['boolean', false], ['null', null], ['array-without-octet', ['text/plain']]] as [string, Json][]) {
      const d = clone(hl.descriptor) as any; d['host-local'].save['mime-types'] = mime;
      add(`targeted:mime-types:${label}`, `js:937 includes?.() on mime-types ${label}`, hlConfig, d);
      const e = clone(d); delete e['host-local'].save['octet-stream-extensions'];
      add(`targeted:mime-types:${label}:no-extensions`, `js:937 includes?.() on mime-types ${label}, no octet-stream-extensions`, hlConfig, e);
    }
    const hlRule = clone(hl.descriptor) as any; hlRule['host-local'].links.targets[0]['path-params'].item.charset = THROWS;
    add('targeted:link-charset-throws', 'js:275 ToPropertyKey of a link path-param charset', hlConfig, hlRule);
    const sshBase = list.find((b) => b.name === 'ssh')!;
    const s1 = clone(sshBase.descriptor) as any; const exec = s1.operations[1];
    exec.endpoint.commands[0].id = [THROWS];
    add('targeted:ssh-command-id-array-throws', 'js:1934 ToString of an array holding a throwing record', { requested: sshBase.requested, origins: sshBase.origins! }, { ...s1, operations: [exec] });
    const s2 = clone(sshBase.descriptor) as any; const exec2 = s2.operations[1];
    exec2.endpoint.commands[0].argv[0] = (derived.SSH_INDIRECT_PROGRAMS.values as string[])[0];
    exec2.endpoint.commands[1].id = THROWS;
    add('targeted:ssh-first-problem-before-throw', 'first command problem stops the loop before a later throwing id', { requested: sshBase.requested, origins: sshBase.origins! }, { ...s2, operations: [exec2] });
    // Diagnostic conflicts: several rules fail on one operation; order and short-circuit decide what is reported.
    const decl = list.find((b) => b.name === 'declared')!;
    const dc = { requested: decl.requested, origins: decl.origins! };
    const op0 = (clone(decl.descriptor) as any).operations[0];
    const conflict = (label: string, patch: Record<string, Json>, endpoint: Record<string, Json> = {}) => add(`conflict:${label}`, `diagnostic conflict: ${label}`, dc,
      { ...(clone(decl.descriptor) as any), operations: [{ ...op0, ...patch, endpoint: { ...op0.endpoint, ...endpoint } }] });
    conflict('unrequested+same-origin+bad-disclosure', { capability: 'other', disclosure: { ...op0.disclosure, frequency: 'often', note: 1 } }, { origin: 'https://app.example' });
    conflict('internal+lan-mismatch', { scope: 'lan' }, { origin: 'https://10.0.0.1' });
    conflict('internal-without-lan', {}, { origin: 'https://10.0.0.1' });
    conflict('reserved-address', {}, { origin: 'https://224.0.0.1' });
    conflict('generic-capability+unrequested', { capability: 'net/http-post' });
    conflict('bad-consent+bad-disclosure', { consent: 'always', disclosure: null });
    conflict('ssh-transport-on-browser', { service: 'not a name' }, { transport: 'ssh', host: 'user-selected', action: 'session', origin: undefined as unknown as Json });
    // Branches a single-path mutation does not reach (added keys or two coordinated changes).
    const reach = (label: string, baseName: string, edit: (d: any) => void, opIndex: number | null = 0, configEdit?: (c: Case['config']) => void) => {
      const b = list.find((x) => x.name === baseName)!;
      const d = clone(b.descriptor) as any;
      if (opIndex !== null) d.operations = [d.operations[opIndex]];
      edit(d);
      const c = { requested: [...b.requested], origins: [...b.origins!] }; configEdit?.(c);
      add(`reach:${label}`, `reach ${label}`, c, d);
    };
    reach('host-local.links.public', 'host-local', (d) => { d['host-local'].links.targets[1].origin = 'https://192.168.0.1'; });
    reach('generic-path', 'declared', (d) => { d.operations[0].endpoint.path = '/:id'; });
    reach('generic-routes', 'routes', (d) => { delete d.operations[0].endpoint.routes[0]['path-params']; d.operations[0].endpoint.routes[0].path = '/:id'; });
    reach('lan-public-host', 'declared', (d) => { d.operations[0].scope = 'lan'; });
    reach('lan-no-hosts', 'nearby', (d) => { d.operations[0].scope = 'lan'; });
    reach('browser-http-options.peer-redirect', 'peer', (d) => { d.operations[0]['redirect-origins'] = []; });
    reach('browser-http-options.nearby-artifact', 'nearby', (d) => { d.operations[0].artifact = { revision: '0'.repeat(40), sha256: '0'.repeat(64), 'max-bytes': 1 }; });
    reach('body.host-local-storage', 'body', (d) => { d.operations[0]['response-body'] = 'host-local'; });
    reach('body.host-local-storage.declared', 'host-local', (d) => { d.operations[0]['response-body'] = 'host-local'; });
    reach('body.http-endpoint.artifact', 'artifact', (d) => { d.operations[0]['response-body'] = 'bytes'; d.operations[0]['max-response-bytes'] = 1; });
    reach('body.http-endpoint.peer', 'peer', (d) => { d.operations[0]['response-body'] = 'bytes'; d.operations[0]['max-response-bytes'] = 1; });
    reach('body.response-cap', 'body', (d) => { d.operations[0]['max-response-bytes'] = 2 ** 40; });
    reach('body.request-cap', 'host-local', (d) => { d.operations[0]['max-request-bytes'] = 2 ** 40; });
    reach('redirect.route-read-only', 'routes', (d) => { d.operations[0]['redirect-origins'] = ['https://cdn.example']; });
    reach('redirect.route-read-only.put', 'host-local', (d) => { d.operations[0]['redirect-origins'] = ['https://cdn.example']; });
    reach('redirect.app-origin', 'redirect', (d) => { d.operations[0]['redirect-origins'].push('https://app.example'); });
    reach('redirect.app-origin.wildcard', 'redirect', (d) => { d.operations[0]['redirect-origins'] = ['https://*.example']; }, 0, (c) => { c.origins = ['https://app.example', 'https://www.app.example']; });
    reach('artifact.read-only', 'routes', (d) => { d.operations[0].artifact = { revision: '0'.repeat(40), sha256: '0'.repeat(64), 'max-bytes': 1 }; });
    const pendingDisclosure = (d: any, from: any) => { d.operations[0].disclosure = { ...d.operations[0].disclosure, country: null, countryStatus: 'pending',
      note: from.note, confirmCondition: from.confirmCondition }; delete d.operations[0].disclosure['country-name']; delete d.operations[0].disclosure['foreign-info-url']; };
    const sshD = clone(list.find((x) => x.name === 'ssh')!.descriptor) as any;
    const own = sshD.operations[0].disclosure;
    reach('ssh.scope', 'ssh', (d) => { d.operations[0].scope = 'lan'; });
    reach('ssh.http-options', 'ssh', (d) => { d.operations[0]['redirect-origins'] = []; });
    reach('ssh.agent-recipient', 'ssh', (d) => pendingDisclosure(d, own), 7);
    reach('ssh.command.unique-placeholders', 'ssh', (d) => { d.operations[0].endpoint.commands[0].argv.push(':repo'); }, 1);
    reach('ssh.agent.indirect', 'ssh', (d) => { d.operations[0].endpoint.agents[1].argv[0] = (derived.SSH_INDIRECT_PROGRAMS.values as string[])[0]; }, 7);
    reach('ssh.agent.unique-placeholders', 'ssh', (d) => { d.operations[0].endpoint.agents[0].argv.push(':repo'); }, 7);
    reach('ssh.agent.cwd-placeholder-and-argv', 'ssh', (d) => { d.operations[0].endpoint.agents[0].argv.push(':other'); }, 7);
    reach('update.scope', 'update', (d) => { d.operations[0].scope = 'lan'; });
    reach('update.page-options', 'update', (d) => { d.operations[0]['response-body'] = 'bytes'; });
    reach('update.app-origin.manifest', 'update', () => {}, 0, (c) => { c.origins = ['https://github.com']; });
    reach('update.app-origin.artifact', 'update', () => {}, 1, (c) => { c.origins = ['https://github.com']; });
    reach('agent.scope', 'agent', (d) => { d.operations[0].scope = 'lan'; });
    reach('agent.page-options', 'agent', (d) => { d.operations[0].artifact = {}; });
    reach('agent.recipient', 'agent', (d) => pendingDisclosure(d, own));
    reach('agent.conversation-twice', 'agent', (d) => { d.operations[0].endpoint.agents[0].argv.push(':conversation'); }, 3);
    reach('agent.terminal-placeholder', 'agent', (d) => { d.operations[0].endpoint.agents[0].argv.push(':x'); }, 4);
    return cases;
  });
}

if (mode === 'candidates') {
  const cases = await candidates();
  writeFileSync(path.resolve(a1), `${JSON.stringify({ config: cases[0].config, cases })}\n`);
  console.log(`wrote ${cases.length} candidates to ${a1}`);
} else if (mode === 'select') {
  const result = JSON.parse(readFileSync(path.resolve(a1), 'utf8'));
  const source = JSON.parse(readFileSync(path.resolve(result.inputs.cases.startsWith('/') ? result.inputs.cases : path.join(pkg, result.inputs.cases)), 'utf8'));
  const byId = new Map<string, Case>(source.cases.map((c: Case) => [c.id, c]));
  const kept: Case[] = []; const signatures = new Set<string>();
  for (const r of result.results) {
    const ref = r.reference === 'exception' ? `exception ${JSON.stringify(r.referenceException)}` : JSON.stringify(r.referenceDiagnostics.map((d: any) => [d.error, d.details ?? null, d.selector !== undefined]));
    const sig = `${r.armDFailedSteps.join(',')}|${ref}`;
    const always = !r.id.includes(':') || /^(?:targeted|reach|conflict|update-set):/.test(r.id) || r.id.endsWith(':all') || r.id.endsWith(':duplicate');
    if (signatures.has(sig) && r.armDMatchesReference && !always) continue;
    signatures.add(sig);
    kept.push(byId.get(r.id)!);
  }
  const out = { schema: 'awai.arm-d.synthetic-cases.v1', status: 'review-only synthetic confirmation inputs: not Arm D inputs, not hidden tests, no expected values (compared Arm D vs the pinned reference)',
    generator: 'review/synthetic.mts', candidates: result.results.length, config: kept[0].config, cases: kept };
  writeFileSync(path.resolve(a2), `{${Object.entries(out).filter(([k]) => k !== 'cases').map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)},\n`).join('')}"cases":[\n${kept.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`);
  console.log(`selected ${kept.length} of ${result.results.length} candidates (${signatures.size} signatures) into ${a2}`);
} else {
  console.error('usage: synthetic.mts candidates <out.json> | select <result.json> <out.json>'); process.exit(2);
}
