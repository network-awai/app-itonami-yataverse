// Arm D declarative input 1/2 (AWAI-4320, item 839): type constraints as @osdk/maker objects and
// action-level validation predicates. Draft before the rule ledger is fixed.
//
// Contract: kotoba-lang/kotoba@3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16, canonical text
// lib/kotoba.wasmWebcomponent/docs/client-runtime.md. Source references are relative to that
// docs directory: `../src/kotoba-client-runtime.js:N`, written `js:N` below.
//
// This file holds predicates only. Each validation rule is one predicate named by a rule or leaf ID.
// A predicate is an OSDK OntologyIr condition (true, and, or, not, comparison, regex) over action
// parameters; regexes are ECMAScript without flags, written with `[\s\S]` (never `[^]`). Which
// diagnostic a failing predicate emits, in what order, with what short-circuit, iteration, delegation
// and accumulation, and how parameters are bound to the JSON input (projections, nested subjects), is
// the versioned evaluation IR in eval-ir.v1.mts. One action = one subject of that IR.
//
// Constant lists of the contract (calls, file types, actions, endpoint key sets, program and extension
// lists, …) are not written here: they are read from derived/lists.json, which derive-lists.mts reads
// from the pinned source by constant name. A rule that uses one is "identical to constant NAME at js:N".
//
// Parameter types follow the parameter name: `…Int`/`…Num` double, `…Valid`/`…Bool` boolean, `…List`
// stringList, anything else string. The verifier checks this against the IR bindings.
//
// No OSDK action is applied. Evaluating these predicates with the Arm D evaluation IR is not an
// execution of Foundry-native conditions and is not evidence of one.
import { defineAction, defineObject } from '@osdk/maker';
import derived from './derived/lists.json' with { type: 'json' };

// ---------------------------------------------------------------- derived contract lists
type Derived = { constants: Record<string, { lines: string; values: string[] | Record<string, string[]> }> };
const constants = (derived as Derived).constants;
const values = (name: string) => constants[name].values as string[];
const map = (name: string) => constants[name].values as Record<string, string[]>;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const alt = (list: string[]) => list.map(esc).join('|');
// exactKeys(value, keys) (js:215-219) as a regex over a `keys` binding (sorted JSON keys, each `;`-terminated).
const exactKeysRegex = (keys: string[]) => `^${[...keys].sort().map((k) => `${JSON.stringify(k)};`).join('')}$`;

// ---------------------------------------------------------------- condition builders
type ParamType = 'string' | 'double' | 'boolean' | 'stringList';
const ALLOWED = { string: { type: 'text' }, double: { type: 'range' }, boolean: { type: 'boolean' }, stringList: { type: 'text' } } as const;
const paramType = (id: string): ParamType => (/(?:Int|Num)$/.test(id) ? 'double' : /(?:Valid|Bool)$/.test(id) ? 'boolean' : /List$/.test(id) ? 'stringList' : 'string');
const param = (id: string) => ({ id, displayName: id, type: paramType(id), validation: { required: false, allowedValues: ALLOWED[paramType(id)] } });

const pv = (parameterId: string) => ({ type: 'parameterId', parameterId });
function sv(value: string | number | boolean | string[]) {
  if (Array.isArray(value)) return { type: 'staticValue', staticValue: { type: 'stringList', stringList: value } };
  if (typeof value === 'string') return { type: 'staticValue', staticValue: { type: 'string', string: value } };
  if (typeof value === 'number') return { type: 'staticValue', staticValue: { type: 'double', double: value } };
  return { type: 'staticValue', staticValue: { type: 'boolean', boolean: value } };
}
type Cond = Record<string, unknown>;
const cmp = (left: string, operator: string, right: Cond): Cond => ({ type: 'comparison', comparison: { left: pv(left), operator, right } });
const eq = (id: string, value: string | number | boolean) => cmp(id, 'EQUALS', sv(value));
const same = (id: string, other: string) => cmp(id, 'EQUALS', pv(other));
const oneOf = (id: string, list: string[]) => cmp(id, 'INTERSECTS', sv(list));
const inParam = (id: string, listId: string) => cmp(id, 'INTERSECTS', pv(listId));
const gt = (id: string, n: number) => cmp(id, 'GREATER_THAN', sv(n));
const gte = (id: string, n: number) => cmp(id, 'GREATER_THAN_EQUALS', sv(n));
const lte = (id: string, n: number | string) => cmp(id, 'LESS_THAN_EQUALS', typeof n === 'number' ? sv(n) : pv(n));
const re = (id: string, regex: string): Cond => ({ type: 'regex', regex: { regex, value: pv(id) } });
const and = (...conditions: Cond[]): Cond => ({ type: 'and', and: { conditions } });
const or = (...conditions: Cond[]): Cond => ({ type: 'or', or: { conditions } });
const not = (condition: Cond): Cond => ({ type: 'not', not: { condition } });
const has = (keysId: string, key: string) => re(keysId, `(?:^|;)${JSON.stringify(key)};`);
const iff = (a: Cond, b: Cond) => or(and(a, b), and(not(a), not(b)));
const implies = (a: Cond, b: Cond) => or(not(a), b);
// limit(value, min, max) (js:902) over an `…Int` binding (a safe integer or null); overCap (js:903) is gt.
const limit = (id: string, min: number, max: number | string) => and(gte(id, min), lte(id, max));
const valid = (id: string) => eq(id, true);
// An else-if chain (js:918-925 and others): a branch applies only when every earlier test passed.
const elseIf = (earlier: Cond[], test: Cond) => or(...earlier.map(not), test);

// `ACTIONS.includes(action) && exactKeys(value, KEYS[action])` (js:1968, 2518, 2788): the action list, then the
// key set of that action.
const endpointKeys = (actions: string, keys: Record<string, string[]>) => and(oneOf('action', values(actions)),
  or(...values(actions).map((a) => and(eq('action', a), re('keys', exactKeysRegex(keys[a]))))));

// One predicate = one OSDK action-level validation rule. failureMessage names the predicate only.
const predicate = (id: string, condition: Cond, text: string) => ({
  condition,
  displayMetadata: { failureMessage: `${id}: ${text}`, typeClasses: [{ kind: 'armd.predicate', name: id }] },
});
type Predicate = ReturnType<typeof predicate>;

// ---------------------------------------------------------------- contract regexes
// NAME (js:1), ENTRY (js:2), ORIGIN (js:3), ENDPOINT_SEGMENT / ENDPOINT_PARAMETER (js:243-244).
const NAME = String.raw`[A-Za-z0-9][A-Za-z0-9._/-]{0,127}`;
const NAME_JSON = `^"${NAME}"$`;
const ORIGIN = String.raw`^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$`;
const OCTET = String.raw`(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])`;
const PORT = String.raw`(?::[0-9]+)?`;
// Item lists: an `items` binding holds one JSON value per line, each line ending in \n.
const LINES = (min: number, max: number | '' = '') => String.raw`^(?:[^\n]*\n){${min},${max}}$`;
const DUP_LINE = String.raw`(?:^|\n)([^\n]*\n)(?:[^\n]*\n)*?\1`;
const IN_LATER_LINES = String.raw`^("[^\n]*")\n(?:[^\n]+\n)*?\1\n`; // the first line equals a later line
const jsonLines = (list: string[]) => `(?:${list.map((v) => esc(JSON.stringify(v))).join('|')})`;
const allIn = (list: string[], min = 1, max: number | '' = '') => String.raw`^(?:${jsonLines(list)}\n){${min},${max}}$`;
const contains = (value: string) => String.raw`(?:^|\n)${esc(JSON.stringify(value))}\n`;
// validOrigin (js:236-239): ORIGIN, and the WHATWG URL origin of the value equals the value (IDNA included).
const validOrigin = (id: string, urlOriginId: string) => and(re(id, ORIGIN), same(id, urlOriginId));
// clientAddressScope (js:114-125, 68-110) on hosts that already match ORIGIN or a wildcard suffix.
const RESERVED_V4 = String.raw`(?:22[4-9]|2[3-4][0-9]|25[0-5])\.${OCTET}\.${OCTET}\.${OCTET}`;
const INTERNAL_V4 = [
  `0\\.${OCTET}\\.${OCTET}\\.${OCTET}`, `127\\.${OCTET}\\.${OCTET}\\.${OCTET}`, `10\\.${OCTET}\\.${OCTET}\\.${OCTET}`,
  `172\\.(?:1[6-9]|2[0-9]|3[01])\\.${OCTET}\\.${OCTET}`, `192\\.168\\.${OCTET}\\.${OCTET}`, `169\\.254\\.${OCTET}\\.${OCTET}`,
  `100\\.(?:6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\\.${OCTET}\\.${OCTET}`,
].join('|');
const LAN_NAME = String.raw`(?:[a-z0-9.-]*\.)?(?:localhost|local|home\.arpa|internal)`; // js:111, 122-123
const INTERNAL_HOST = `(?:${INTERNAL_V4}|${LAN_NAME})`;
const RESERVED_ORIGIN = `^https://${RESERVED_V4}${PORT}$`;
const INTERNAL_ORIGIN = `^https://${INTERNAL_HOST}${PORT}$`;
const NONPUBLIC_ORIGIN_LINE = String.raw`"https://(?:\*\.)?(?:${INTERNAL_HOST}|${RESERVED_V4})${PORT}"\n`;
// A WHATWG URL hostname whose clientAddressScope is 'reserved' (js:118-124, 92-103): IPv4 224/4 and up,
// IPv6 ff00::/8 and the IPv4-embedded forms naming 224/4 and up, as the URL parser serializes them.
const RESERVED_HOSTNAME = String.raw`^(?:${RESERVED_V4}|\[ff[0-9a-f]{2}:[\s\S]*\]|\[::(?:ffff:)?[e-f][0-9a-f]{3}:[0-9a-f]{1,4}\]|\[64:ff9b::[e-f][0-9a-f]{3}:[0-9a-f]{1,4}\])$`;
const WILDCARD = String.raw`^https:\/\/\*\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`; // js:47
// validEntry (js:225-234).
const validEntry = (id: string) => and(
  re(id, String.raw`^[A-Za-z0-9._~!$&'()+,;=@/-]{1,512}$`), not(re(id, '^/')), not(re(id, '/$')), not(re(id, '//')),
  not(re(id, String.raw`(?:^|/)\.{1,2}(?:/|$)`)),
);
// validEndpointPath (js:314-323), validEndpointPathPrefix (js:480-487).
const PARAM = String.raw`:[A-Za-z][A-Za-z0-9_]*`;
const SEGMENT = String.raw`(?!\.{1,2}(?:/|$))(?:${PARAM}|[A-Za-z0-9._~!$&'()*+,;=:@_-]+)`;
const ENDPOINT_PATH = String.raw`^(?=[\s\S]{1,2048}$)/(?:${SEGMENT}(?:/${SEGMENT})*)?$`;
const PATH_PREFIX = String.raw`^(?=[\s\S]{1,2048}$)/(?:(?!\.{1,2}/)[A-Za-z0-9._~!$&'()*+,;=:@_-]+/)+$`;
const METHODS = values('ENDPOINT_METHODS');
// pathParamNames (js:271); a path made only of parameters (js:446-450).
const HAS_PARAM_SEGMENT = String.raw`(?:^|/)${PARAM}(?:/|$)`;
const PARAM_ONLY = `^(?:/${PARAM})+$`;
// Over `<path>\n<keys of path-params>`: every `:name` segment of the path is a key (js:449, 293).
const NAMES_IN_KEYS = String.raw`^(?:/(?:(?=:([A-Za-z][A-Za-z0-9_]*)(?:/|\n))(?=[^\n]*\n(?:[^\n]*;)?"\1";)${PARAM}|(?!${PARAM}(?:/|\n))[^/\n]*))*\n`;
// Over `<JSON key>\n<path>`: the key names a `:name` segment of the path (js:282).
const NAME_IN_PATH = String.raw`^"([A-Za-z][A-Za-z0-9_]*)"\n(?:[\s\S]*/)?:\1(?:/[\s\S]*)?$`;
// plainWords / plainList (js:155-162) over the JSON encoding of the value: one unit per UTF-16 code
// unit; control characters and lone surrogates arrive as JSON escapes, which are refused.
const BANNED = String.raw`\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff`;
const unit = (noSpace: boolean) => String.raw`(?:[^"\\${BANNED}\ud800-\udfff${noSpace ? String.raw`\s` : ''}]|\\["\\]|[\ud800-\udbff](?=[\udc00-\udfff])|(?<=[\ud800-\udbff])[\udc00-\udfff])`;
const plainItem = (max: number) => `"(?:${unit(true)}|${unit(true)}${unit(false)}{0,${max - 2}}${unit(true)})"`;
const plainWords = (jsonId: string, max: number) => re(jsonId, `^${plainItem(max)}$`);
const plainList = (itemsId: string, max: number) => and(re(itemsId, `^(?:${plainItem(max)}\\n){1,32}$`), not(re(itemsId, DUP_LINE)));
// BODY_KEYS (js:14); a page option on a host-executed operation (js:2002, 2547, 2807).
const BODY_KEYS = values('BODY_KEYS');
const BODY_KEY = `(?:^|;)"(?:${alt(BODY_KEYS)})";`;
const PAGE_OPTION_KEY = `(?:^|;)"(?:${alt(['artifact', 'redirect-origins', ...BODY_KEYS])})";`;

// ---------------------------------------------------------------- objects (type constraints)
export const clientRuntimeDescriptor = defineObject({
  apiName: 'ClientRuntimeDescriptor', displayName: 'Client runtime descriptor', pluralDisplayName: 'Client runtime descriptors',
  description: 'kotoba.app.client-runtime.v1 descriptor (draft before ledger fixing).',
  primaryKeyPropertyApiName: 'descriptorId', titlePropertyApiName: 'descriptorId',
  properties: {
    descriptorId: { type: 'string' }, schema: { type: 'string' }, target: { type: 'string' }, profile: { type: 'string' },
    entry: { type: 'string' }, localStateAdapter: { type: 'string' }, localStateSchema: { type: 'string' }, localStateVersion: { type: 'double' },
  },
});
export const clientRuntimeWorker = defineObject({
  apiName: 'ClientRuntimeWorker', displayName: 'Client runtime worker', pluralDisplayName: 'Client runtime workers',
  description: 'One `workers` entry.', primaryKeyPropertyApiName: 'workerKey', titlePropertyApiName: 'workerKey',
  properties: { workerKey: { type: 'string' }, id: { type: 'string' }, entry: { type: 'string' }, protocol: { type: 'string' } },
});
export const clientRuntimeOperation = defineObject({
  apiName: 'ClientRuntimeOperation', displayName: 'Client runtime operation', pluralDisplayName: 'Client runtime operations',
  description: 'One `operations` entry; selector = JSON [capability, service, operation].',
  primaryKeyPropertyApiName: 'operationKey', titlePropertyApiName: 'selector',
  properties: {
    operationKey: { type: 'string' }, selector: { type: 'string' }, capability: { type: 'string' }, service: { type: 'string' },
    operation: { type: 'string' }, consent: { type: 'string' }, endpointOrigin: { type: 'string' },
  },
});
export const clientRuntimeDisclosure = defineObject({
  apiName: 'ClientRuntimeDisclosure', displayName: 'Client runtime disclosure', pluralDisplayName: 'Client runtime disclosures',
  description: 'An operation `disclosure` (client-runtime.md:52-68).', primaryKeyPropertyApiName: 'disclosureKey', titlePropertyApiName: 'recipient',
  properties: { disclosureKey: { type: 'string' }, recipient: { type: 'string' }, country: { type: 'string' }, purpose: { type: 'string' }, frequency: { type: 'string' } },
});
export const clientRuntimeNode = defineObject({
  apiName: 'ClientRuntimeNode', displayName: 'Client runtime node', pluralDisplayName: 'Client runtime nodes',
  description: 'A nested part of a descriptor that a ledger leaf checks (host-local, endpoint forms, templates, rules).',
  primaryKeyPropertyApiName: 'nodeKey', titlePropertyApiName: 'nodeKey',
  properties: { nodeKey: { type: 'string' } },
});

// Actions are containers for predicates. Maker requires a logic rule; it is never applied.
// Parameters are exactly the key parameter plus every parameter the predicates read.
function collect(value: unknown, out: Set<string>) {
  if (Array.isArray(value)) value.forEach((v) => collect(v, out));
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (o.type === 'parameterId' && typeof o.parameterId === 'string') out.add(o.parameterId);
    Object.values(o).forEach((v) => collect(v, out));
  }
}
function action(apiName: string, description: string, objectType: { apiName: string }, keyProperty: string, validation: Predicate[]) {
  const ids = new Set<string>([keyProperty]);
  validation.forEach((v) => collect(v.condition, ids));
  return defineAction({
    apiName, displayName: apiName, description: `${description} Predicates only; never applied.`, status: 'experimental',
    parameters: [...ids].map(param), validation,
    entities: { affectedObjectTypes: [objectType.apiName], affectedInterfaceTypes: [], affectedLinkTypes: [], typeGroups: [] },
    rules: [{ type: 'addObjectRule', addObjectRule: { objectTypeId: objectType.apiName, propertyValues: { [keyProperty]: { type: 'parameterId', parameterId: keyProperty } }, structFieldValues: {} } }],
  } as never);
}
const node = (apiName: string, description: string, validation: Predicate[]) => action(apiName, description, clientRuntimeNode, 'nodeKey', validation);

// ================================================================ disclosure (js:168-202)
const DISCLOSURE_KEYS = String.raw`^("confirmCondition";)?"country";("country-name";)?("countryStatus";)?"data";("foreign-info-url";)?"frequency";("note";)?"purpose";"recipient";"special-care";("special-care-kinds";)?("withdrawal";)?$`;
const pending = eq('countryStatus', 'pending');
const foreign = and(not(pending), not(eq('country', 'JP')));
const special = eq('specialCareBool', true);
const withdrawalRequired = or(not(eq('frequency', 'one-time')), has('keys', 'withdrawal'));
export const admitDisclosure = action('admit-client-runtime-disclosure', 'clientDisclosureProblems (js:168-202).', clientRuntimeDisclosure, 'disclosureKey', [
  predicate('R08.disclosure.missing', eq('subjectType', 'object'), 'disclosure is a record'),
  predicate('R08.disclosure.keys', and(
    re('keys', DISCLOSURE_KEYS),
    or(has('keys', 'withdrawal'), not(withdrawalRequired)),
    iff(special, has('keys', 'special-care-kinds')),
    iff(foreign, has('keys', 'country-name')),
    iff(foreign, has('keys', 'foreign-info-url')),
    or(not(has('keys', 'confirmCondition')), pending),
  ), 'closed key set'),
  predicate('R08.disclosure.note', or(not(has('keys', 'note')), plainWords('noteJson', 200)), 'note is plain words (200)'),
  predicate('R08.disclosure.note-pending', or(not(pending), plainWords('noteJson', 200)), 'pending requires a note'),
  predicate('R08.disclosure.recipient', plainWords('recipientJson', 120), 'recipient is plain words (120)'),
  predicate('R08.disclosure.country-status', or(not(has('keys', 'countryStatus')), oneOf('countryStatus', ['pending', 'confirmed'])), 'countryStatus value'),
  predicate('R08.disclosure.country-pending', or(not(pending), eq('countryType', 'null')), 'pending country is null'),
  predicate('R08.disclosure.confirm-condition', or(not(pending), plainWords('confirmConditionJson', 200)), 'pending confirmCondition'),
  predicate('R08.disclosure.country', or(pending, re('country', '^[A-Z]{2}$')), 'country code'),
  predicate('R08.disclosure.data', plainList('dataItems', 80), 'data is a plain list (80)'),
  predicate('R08.disclosure.special-care', eq('specialCareType', 'boolean'), 'special-care is boolean'),
  predicate('R08.disclosure.special-care-kinds', or(not(special), plainList('specialCareKindsItems', 60)), 'special-care-kinds'),
  predicate('R08.disclosure.purpose', plainWords('purposeJson', 120), 'purpose is plain words (120)'),
  predicate('R08.disclosure.frequency', oneOf('frequency', ['one-time', 'continuous']), 'frequency value'),
  predicate('R08.disclosure.withdrawal', or(not(withdrawalRequired), plainWords('withdrawalJson', 120)), 'withdrawal when required'),
  predicate('R08.disclosure.country-name', or(not(foreign), plainWords('countryNameJson', 60)), 'country-name when foreign'),
  // validHttpsUrl (js:163-166): at most 512 units, WHATWG URL parses, https:, no credentials, href === value.
  predicate('R08.disclosure.foreign-info-url', or(not(foreign), and(
    re('foreignInfoUrl', String.raw`^[\s\S]{0,512}$`), eq('foreignInfoUrlProtocol', 'https:'), eq('foreignInfoUrlUsername', ''),
    eq('foreignInfoUrlPassword', ''), same('foreignInfoUrl', 'foreignInfoUrlHref'),
  )), 'foreign-info-url is an https URL in canonical form'),
]);

// ================================================================ operation (js:784-882)
const OPERATION_KEYS = String.raw`^("artifact";)?"capability";"consent";("content-type";)?"data-categories";("disclosure";)?"endpoint";("max-request-bytes";)?("max-response-bytes";)?"operation";("redirect-origins";)?("request-body";)?("response-body";)?("scope";)?"service";("timeout-ms";)?$`;
const opObj = and(eq('subjectType', 'object'), eq('endpointType', 'object'));
// endpointSupportsDeclaredRedirects (js:559-568).
const supportsRedirects = or(and(eq('routesType', 'array'), valid('routesRedirectValid')), and(not(eq('routesType', 'array')), oneOf('method', ['GET', 'HEAD'])));
const lan = eq('scope', 'lan');
export const admitOperation = action('admit-client-runtime-operation', 'One `operations` entry (js:784-882).', clientRuntimeOperation, 'operationKey', [
  // genericNetworkEndpoint (js:443-452): a pattern origin, a parameter-only path whose parameters are not all
  // constrained (R07.endpoint.path-params exemption), or such a route (R07.endpoint.routes).
  predicate('R06.generic-origin', not(and(opObj, re('origin', String.raw`[*?{}<>\s]`))), 'origin is not a pattern'),
  predicate('R06.generic-path', not(and(opObj, re('path', PARAM_ONLY), not(and(eq('pathParamsType', 'object'), re('pathAndParamKeys', NAMES_IN_KEYS))))),
    'path is not parameters only, unless path-params constrains every parameter'),
  predicate('R06.generic-routes', not(and(opObj, eq('routesGenericFreeValid', false))), 'no route is a parameter-only path without constraints'),
  // Host-executed transports (js:789-800): where the delegated first code applies, and when it carries a selector.
  predicate('R06.transport.ssh.applies', and(opObj, eq('transport', 'ssh')), 'endpoint transport is ssh'),
  predicate('R06.transport.https-update.applies', and(opObj, eq('transport', 'https')), 'endpoint transport is https'),
  predicate('R06.transport.native-process.applies', and(opObj, eq('transport', 'native-process')), 'endpoint transport is native-process'),
  predicate('R06.transport.selector', re('serviceJson', NAME_JSON), 'service is a name (selector attached)'),
  predicate('R07.scope', not(and(eq('subjectType', 'object'), has('keys', 'scope'), not(lan))), 'scope is absent or lan'),
  predicate('R07.operation.keys', re('keys', OPERATION_KEYS), 'closed operation keys'),
  predicate('R07.operation.capability', re('capabilityJson', NAME_JSON), 'capability is a name'),
  predicate('R07.operation.service', re('serviceJson', NAME_JSON), 'service is a name'),
  predicate('R07.operation.operation', re('operationJson', NAME_JSON), 'operation is a name'),
  predicate('R07.operation.data-categories', and(re('dataCategoriesItems', `^(?:"${NAME}"\\n){0,32}$`), not(re('dataCategoriesItems', DUP_LINE))), 'data-categories'),
  // validEndpoint(endpoint, true) (js:407-438). An `origin` whose WHATWG hostname is reserved, or that does not
  // parse, refuses before any form is tried (js:409, 126-134). Forms are tried in source order.
  predicate('R07.operation.endpoint', and(
    or(not(has('endpointKeys', 'origin')), and(re('originUrlHostname', String.raw`^[\s\S]`), not(re('originUrlHostname', RESERVED_HOSTNAME)))),
    or(
      and(eq('transport', 'libp2p'), valid('peerValid')),                       // R07.endpoint.libp2p (js:410)
      and(eq('transport', 'nearby'), valid('nearbyValid')),                     // R07.endpoint.nearby (js:411)
      and(eq('transport', 'ssh'), valid('sshEndpointValid')),                   // js:413
      and(eq('transport', 'https'), valid('updateEndpointValid')),              // js:415
      and(eq('transport', 'native-process'), valid('agentEndpointValid')),      // js:417
      and(re('endpointKeys', '^"browser-action";"origin";$'), validOrigin('origin', 'originUrlOrigin'), re('browserActionJson', NAME_JSON)),
      and(re('endpointKeys', '^"browser-action";"recipient";$'), eq('recipient', 'user-selected-app'), re('browserActionJson', NAME_JSON)),
      and(re('endpointKeys', '^"browser-action";"recipient";$'), eq('recipient', 'browser-selected-push-provider'), oneOf('browserAction', values('BROWSER_PUSH_ACTIONS'))),
      and(or(re('endpointKeys', '^"method";"origin";"path";$'),                 // R07.endpoint.path-params (js:426)
        and(re('endpointKeys', '^"method";"origin";"path";"path-params";$'), eq('pathParamsType', 'object'), re('pathParamsKeys', '^.'), valid('pathParamsValid'))),
      validOrigin('origin', 'originUrlOrigin'), oneOf('method', METHODS), re('path', ENDPOINT_PATH)),
      and(re('endpointKeys', '^"origin";"routes";$'), validOrigin('origin', 'originUrlOrigin'),  // R07.endpoint.routes (js:431-437)
        re('routesCanonicalItems', LINES(1, 128)), valid('routesValid'), not(re('routesCanonicalItems', DUP_LINE))),
    ),
  ), 'endpoint is one of the declared forms'),
  // validArtifactDeclaration (js:2966-2974).
  predicate('R09.artifact', or(not(has('keys', 'artifact')), and(
    re('artifactKeys', '^("delivery";)?"max-bytes";"revision";"sha256";$'), or(not(has('artifactKeys', 'delivery')), eq('artifactDelivery', 'host-stream')),
    re('artifactRevision', '^[0-9a-f]{40}$'), re('artifactSha256', '^[0-9a-f]{64}$'), gt('artifactMaxBytesInt', 0),
    or(and(has('artifactKeys', 'delivery'), lte('artifactMaxBytesInt', 68719476736)), and(not(has('artifactKeys', 'delivery')), lte('artifactMaxBytesInt', 536870912))),
  )), 'artifact declaration'),
  // redirect-origins shape (js:820-824, 248-250).
  predicate('R09.redirect', or(not(has('keys', 'redirect-origins')), and(
    re('redirectItems', LINES(0, 16)), valid('redirectShapeValid'), not(re('redirectItems', DUP_LINE)),
  )), 'redirect-origins'),
  predicate('R07.operation.consent', eq('consent', 'each-operation'), 'consent is each-operation'),
  // operationHosts (js:986-995) without lan (R07.scope-lan): every host is public (js:830-833).
  predicate('R07.internal-address', or(lan, and(
    not(re('origin', INTERNAL_ORIGIN)), not(re('redirectItems', `(?:^|\\n)${NONPUBLIC_ORIGIN_LINE}`)),
    not(re('addressesItems', String.raw`(?:^|\n)"/ip4/(?:${INTERNAL_V4})/`)), not(re('listenAddress', String.raw`^/ip4/(?:${INTERNAL_V4})/`)),
  )), 'every host is public unless scope is lan'),
  // R08.lan-addresses (js:838-844): with lan, at least one host and none public.
  predicate('R08.lan-addresses', or(not(lan), and(
    or(eq('originType', 'string'), re('redirectItems', '^"'), re('addressesItems', '^"'), re('listenAddress', '^/ip4/[^/]+/')),
    not(or(
      and(eq('originType', 'string'), not(re('origin', INTERNAL_ORIGIN)), not(re('origin', RESERVED_ORIGIN))),
      re('redirectItems', `(?:^|\\n)(?!${NONPUBLIC_ORIGIN_LINE})"`),
      re('addressesItems', String.raw`(?:^|\n)(?!"/ip4/(?:${INTERNAL_V4})/)"`),
      and(re('listenAddress', '^/ip4/'), not(re('listenAddress', String.raw`^/ip4/(?:${INTERNAL_V4})/`))),
    )),
  )), 'lan scope names internal hosts only'),
  predicate('R08.duplicate-operation', not(inParam('selector', 'priorSelectorsList')), 'selector not seen before'),
  predicate('R08.capability-not-requested', inParam('capability', 'requestedList'), 'capability requested'),
  predicate('R08.service-origin-is-app-origin', not(inParam('origin', 'appOriginsList')), 'origin is not an app origin'),
  predicate('R09.redirect.present', has('keys', 'redirect-origins'), 'redirect-origins declared (iteration guard)'),
  predicate('R09.redirect.read-only', or(not(re('redirectItems', '^"')), supportsRedirects), 'redirects need a read-only fixed-query endpoint'),
  predicate('R09.browser-http-options', not(and(
    or(has('endpointKeys', 'browser-action'), eq('transport', 'libp2p'), eq('transport', 'nearby')),
    or(has('keys', 'artifact'), has('keys', 'redirect-origins')),
  )), 'no artifact or redirect on a browser, peer or nearby endpoint'),
  predicate('R09.body.declared', re('keys', BODY_KEY), 'a body key is declared (delegation guard)'),
  predicate('R09.body.host-local-storage', or(not(re('keys', BODY_KEY)), not(or(eq('requestBody', 'host-local'), eq('responseBody', 'host-local'))),
    eq('rootHostLocalStorageType', 'object')), 'a host-local body needs host-local storage'),
  predicate('R09.artifact.read-only', or(not(has('keys', 'artifact')), supportsRedirects), 'artifact needs a read-only fixed-query endpoint'),
  predicate('R09.generic-network-capability', not(eq('capability', 'net/http-post')), 'capability is not net/http-post'),
]);

// ---------------------------------------------------------------- endpoint shape parts
// validEndpointRoute (js:454-478).
const ROUTE_EXACT = '^"method";"path";("path-params";)?"query-params";("query-values";)?$';
const ROUTE_PREFIX = '^"method";"path-prefix";"query-params";("query-values";)?$';
const QUERY_PARAMETER = '[A-Za-z0-9._~_-]{1,128}'; // ENDPOINT_QUERY_PARAMETER (js:245)
const validPathParams = and(eq('pathParamsType', 'object'), re('pathParamsKeys', '^.'), valid('pathParamsValid')); // js:279-283
export const admitRoute = node('admit-client-runtime-route', 'R07.endpoint.routes: one route (js:454-478).', [
  predicate('R07.endpoint.routes.route', and(
    or(not(and(eq('subjectType', 'object'), has('keys', 'path-params'))), and(has('keys', 'path'), validPathParams)),
    or(re('keys', ROUTE_EXACT), re('keys', ROUTE_PREFIX)),
    oneOf('method', METHODS),
    or(not(re('keys', ROUTE_EXACT)), re('path', ENDPOINT_PATH)),
    or(not(re('keys', ROUTE_PREFIX)), re('pathPrefix', PATH_PREFIX)),
    re('queryParamsItems', `^(?:"${QUERY_PARAMETER}"\\n){0,64}$`), not(re('queryParamsItems', DUP_LINE)),
    or(not(has('keys', 'query-values')), and(eq('queryValuesType', 'object'), valid('queryValuesValid'))),
  ), 'route shape'),
]);
export const admitRouteQueryValue = node('admit-client-runtime-route-query-value', 'R07.endpoint.routes: one query-values entry (js:472-477).', [
  predicate('R07.endpoint.routes.query-value', and(
    re('keyJson', `^"${QUERY_PARAMETER}"$`), re('keyInQueryParams', IN_LATER_LINES), re('value', String.raw`^[\s\S]{0,512}$`),
  ), 'declared parameter with a string value up to 512'),
]);
export const admitRouteGeneric = node('admit-client-runtime-route-generic', 'R07.endpoint.routes: genericNetworkEndpoint on one route (js:451).', [
  predicate('R07.endpoint.routes.generic', not(and(eq('subjectType', 'object'), re('path', PARAM_ONLY),
    not(and(eq('pathParamsType', 'object'), re('pathAndParamKeys', NAMES_IN_KEYS))))), 'route is not an unconstrained parameter-only path'),
]);
export const admitRouteRedirect = node('admit-client-runtime-route-redirect', 'R09.redirect / R09.artifact: endpointSupportsDeclaredRedirects on one route (js:563-566).', [
  predicate('R09.redirect.route-read-only', and(oneOf('method', ['GET', 'HEAD']),
    re('queryParamsAndValueKeys', String.raw`^(?:("(?:[^"\\\n]|\\.)*")(?=\n(?:[^\n]+\n)*\n(?:[^\n]*;)?\1;)\n)*\n`)), 'GET/HEAD and every query parameter fixed'),
]);
export const admitPathParam = node('admit-client-runtime-path-param', 'R07.endpoint.path-params: one path-params entry (js:282).', [
  predicate('R07.endpoint.path-params.entry', and(re('keyInPath', NAME_IN_PATH), valid('ruleValid')), 'names a path parameter with a valid rule'),
]);
// validParamRule (js:272-278). `charsetKey` is ToPropertyKey(charset): Object.hasOwn coerces (js:275).
const charsetRule = and(re('keys', '^"charset";"max-length";"min-length";$'), oneOf('charsetKey', values('PATH_PARAM_CHARSETS')),
  gte('minLengthInt', 1), lte('minLengthInt', 'maxLengthInt'), lte('maxLengthInt', 128));
export const admitParamRule = node('admit-client-runtime-param-rule', 'R07.endpoint.path-params: validParamRule (js:272-278).', [
  predicate('R07.endpoint.path-params.rule', or(
    and(re('keys', '^"enum";$'), re('enumItems', String.raw`^(?:"[A-Za-z0-9][A-Za-z0-9._~:@_-]{0,63}"\n){1,64}$`), not(re('enumItems', DUP_LINE))),
    charsetRule,
  ), 'enum or charset rule'),
]);
export const admitRedirectShape = node('admit-client-runtime-redirect-shape', 'R09.redirect: validRedirectOrigin on one redirect origin (js:248-250).', [
  predicate('R09.redirect.origin', or(validOrigin('origin', 'originUrlOrigin'), re('origin', WILDCARD)), 'origin or https wildcard'),
]);
// redirectOriginAllows (js:252-265) against every app origin.
export const admitRedirectOrigin = node('admit-client-runtime-redirect-origin', 'R09.redirect: redirect-origin-is-app-origin for one redirect (js:855-859).', [
  predicate('R09.redirect.app-origin', not(or(
    re('declaredAndAppOrigins', IN_LATER_LINES),
    re('declaredAndAppOriginUrls', String.raw`^"https://\*\.([a-z0-9.-]+)"\n(?:[^\n]+\n)*?\["https:","","(?:[^"\\\n]|\\.)*\.\1"\]\n`),
  )), 'no app origin is this redirect origin or under its wildcard'),
]);

// ---------------------------------------------------------------- libp2p (js:326-372) and nearby (js:383-396)
const PEER_ID = '[1-9A-HJ-NP-Za-km-z]{32,128}';
const FIRST_OCTET = String.raw`(?:22[0-3]|2[01][0-9]|1[0-9][0-9]|[1-9]?[0-9])`;
const PEER_IP = String.raw`(?!0\.0\.0\.0/)${FIRST_OCTET}\.${OCTET}\.${OCTET}\.${OCTET}`;
const PORT_NUMBER = String.raw`0*(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])`;
const peerPort = (end: string) => `(?=[0-9]{1,5}${end})${PORT_NUMBER}`;
// literalPeerAddress(address, peer, false, true) over `<address>\n<peer-id>` (js:326-340).
const PEER_ADDRESS = String.raw`^(?=[^\n]{0,512}\n)/ip4/${PEER_IP}/(?:udp/${peerPort('/')}/quic-v1|tcp/${peerPort('/')}|udp/${peerPort('/')}/webrtc-direct/certhash/u[A-Za-z0-9_-]{46}(?=/p2p/[^/\n]*\n))(?:/p2p/(${PEER_ID})/p2p-circuit(?!/p2p/\1\n))?/p2p/(${PEER_ID})\n\2$`;
// literalPeerAddress(address, null, true, true): a listener (js:336-338).
const PEER_LISTENER = String.raw`^(?=[\s\S]{0,512}$)/ip4/${PEER_IP}/(?:udp/${peerPort('(?:/|$)')}/quic-v1|tcp/${peerPort('(?:/|$)')})(?:/p2p/${PEER_ID}/p2p-circuit)?$`;
const receive = eq('action', 'receive-snapshot');
const scoped = has('keys', 'scope');
export const admitPeerEndpoint = node('admit-client-runtime-peer-endpoint', 'R07.endpoint.libp2p: clientPeerEndpointProblems with scope lan (js:350-372).', [
  predicate('R07.endpoint.libp2p', and(
    re('keys', '^"action";"addresses";"max-request-bytes";"max-response-bytes";"peer-id";"protocol";("scope";)?"timeout-ms";"transport";$'),
    eq('transport', 'libp2p'), re('peerId', `^${PEER_ID}$`),
    or(and(receive, re('addressesItems', LINES(0, 4))), re('addressesItems', LINES(1, 4))), not(re('addressesItems', DUP_LINE)),
    valid('addressesValid'), re('protocol', String.raw`^/[A-Za-z0-9._/-]{1,110}/\d+\.\d+\.\d+$`), re('actionJson', NAME_JSON),
    implies(scoped, and(oneOf('action', ['sync-push', 'sync-pull', 'pin-query', 'receive-snapshot']), eq('protocol', '/awai/yataverse/1.0.0'),
      or(and(receive, re('scopeKeys', '^"allow-read-back";"listen-address";"max-transfer-bytes";"receive-ms";"snapshot-cid";$')),
        and(not(receive), re('scopeKeys', '^"max-transfer-bytes";"snapshot-cid";$'))),
      re('snapshotCid', '^b[a-z2-7]{30,127}$'), limit('maxTransferBytesInt', 1, 268435456),
      implies(receive, and(eq('allowReadBackType', 'boolean'), re('listenAddress', PEER_LISTENER), limit('receiveMsInt', 1, 21600000))))),
    implies(receive, scoped),
    limit('maxRequestBytesInt', 1, 1048576), limit('maxResponseBytesInt', 1, 1048576), limit('timeoutMsInt', 1, 60000),
  ), 'peer endpoint'),
]);
export const admitPeerAddress = node('admit-client-runtime-peer-address', 'R07.endpoint.libp2p: literalPeerAddress (js:326-340).', [
  predicate('R07.endpoint.libp2p.address', re('addressAndPeer', PEER_ADDRESS), 'literal peer address naming the peer'),
]);
export const admitNearbyEndpoint = node('admit-client-runtime-nearby-endpoint', 'R07.endpoint.nearby: clientNearbyEndpointProblems (js:383-396).', [
  predicate('R07.endpoint.nearby', and(
    re('keys', '^"action";"bearers";"max-request-bytes";"max-response-bytes";"timeout-ms";"transport";$'), eq('transport', 'nearby'),
    oneOf('action', values('NEARBY_ACTIONS')), re('bearersItems', allIn(values('NEARBY_BEARERS'))), not(re('bearersItems', DUP_LINE)),
    limit('maxRequestBytesInt', 1, 1048576), limit('maxResponseBytesInt', 1, 1048576), limit('timeoutMsInt', 1, 120000),
  ), 'nearby endpoint'),
]);

// ---------------------------------------------------------------- command templates (js:1925-1962)
// sshCommandProblem over a command whose argv is the `argvItems` binding (line 0 = argv[0]). `code`
// names the code each step yields in its caller. The base-name list is constant SSH_INDIRECT_PROGRAMS.
const SSH_COMMAND_ID = '^[a-z][a-z0-9-]{0,63}$';                                                     // js:1902
const SSH_PROGRAM = String.raw`^(?:\/[A-Za-z0-9_][A-Za-z0-9._+-]*)+$|^[A-Za-z0-9_][A-Za-z0-9._+-]{0,127}$`; // js:1904
const DOT_PART = String.raw`(?:^|/)\.\.?(?:/|$)`;
const INDIRECT = `(?:^|/)(?:${alt(values('SSH_INDIRECT_PROGRAMS'))})[0-9.]*$`;                       // js:1946
const ARGS = String.raw`^[^\n]*\n(?:"(?:${PARAM}|[A-Za-z0-9._,:=@%+/-]{1,256})"\n)*$`;               // js:1939-1942, 1913
const PLACEHOLDER_LINE = String.raw`\n"${PARAM}"\n`;
const DUP_PLACEHOLDER = String.raw`\n("${PARAM}"\n)(?:[^\n]*\n)*?\1`;
type Code = (c: string) => string;
const commandSteps = (prefix: string, code: Code, shape: Cond, constrained: Cond, argParams: Cond) => [
  predicate(`${prefix}.shape`, shape, `${code('invalid-ssh-command')}: keys, id, argv 1..64`),
  predicate(`${prefix}.program`, and(re('argv0', SSH_PROGRAM), not(re('argv0', DOT_PART))), `${code('invalid-ssh-command')}: argv[0]`),
  predicate(`${prefix}.indirect`, not(re('argv0', INDIRECT)), `${code('indirect-ssh-program')}: argv[0] base name`),
  predicate(`${prefix}.args`, re('argvItems', ARGS), `${code('invalid-ssh-command')}: literal or placeholder arguments`),
  predicate(`${prefix}.unique-placeholders`, not(re('argvItems', DUP_PLACEHOLDER)), `${code('invalid-ssh-command')}: unique placeholders`),
  predicate(`${prefix}.constrained`, iff(re('argvItems', PLACEHOLDER_LINE), constrained), `${code('unbounded-ssh-command')}: rules iff placeholders`),
  predicate(`${prefix}.arg-params`, argParams, `${code('unbounded-ssh-command')}: one valid rule per placeholder`),
];
const idAndArgv = and(re('idString', SSH_COMMAND_ID), eq('argvType', 'array'), re('argvItems', LINES(1, 64)));
const declaredArgParams = implies(has('keys', 'arg-params'),
  and(eq('argParamsType', 'object'), same('argParamsCountNum', 'placeholderCountNum'), valid('placeholdersValid')));
const sshCode: Code = (c) => c;
export const admitSshCommand = node('admit-client-runtime-ssh-command', 'R06.transport.ssh: sshCommandProblem for one exec command (js:1932-1950).',
  commandSteps('R06.transport.ssh.command', sshCode, and(re('keys', '^("arg-params";)?"argv";"id";$'), idAndArgv), has('keys', 'arg-params'), declaredArgParams));
// sshAgentProblem (js:1954-1962): its argv is argv plus cwd; invalid-ssh-command reads invalid-ssh-agent.
const agentCode: Code = (c) => (c === 'invalid-ssh-command' ? 'invalid-ssh-agent' : c);
export const admitSshAgent = node('admit-client-runtime-ssh-agent', 'R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962).', [
  predicate('R06.transport.ssh.agent.record', eq('subjectType', 'object'), 'invalid-ssh-agent: record'),
  predicate('R06.transport.ssh.agent.keys', re('keys', '^("arg-params";)?"argv";("cwd";)?"id";$'), 'invalid-ssh-agent: keys'),
  predicate('R06.transport.ssh.agent.cwd', implies(has('keys', 'cwd'), and(re('cwd', '^(?!-)'), not(re('cwd', String.raw`(?:^|/)\.\.(?:/|$)`)))), 'invalid-ssh-agent: cwd'),
  ...commandSteps('R06.transport.ssh.agent', agentCode, idAndArgv, has('keys', 'arg-params'), declaredArgParams),
]);
// One placeholder argument of a command or agent (js:1939-1941, 1946-1948): its rule exists and is valid, in argv order.
export const admitSshPlaceholder = node('admit-client-runtime-ssh-placeholder', 'R06.transport.ssh: one placeholder and its rule (js:1939-1941, 1946-1948).', [
  predicate('R06.transport.ssh.placeholder', or(not(re('arg', `^${PARAM}$`)), and(not(eq('ruleType', 'absent')), valid('ruleValid'))), 'placeholder has a valid rule'),
]);
// validSshParamRule (js:1925-1931).
export const admitSshParamRule = node('admit-client-runtime-ssh-param-rule', 'R06.transport.ssh: validSshParamRule (js:1925-1931).', [
  predicate('R06.transport.ssh.param-rule', or(
    and(re('keys', '^"enum";$'), re('enumItems', String.raw`^(?:"(?!-)[A-Za-z0-9._,:=@%+/-]{1,256}"\n){1,64}$`), not(re('enumItems', DUP_LINE))),
    charsetRule,
  ), 'enum of literals or charset rule'),
]);

// ---------------------------------------------------------------- ssh (js:1999-2011, 1966-1996)
export const admitSshOperation = node('admit-client-runtime-ssh-operation', 'R06.transport.ssh: sshOperationProblem (js:1999-2011).', [
  predicate('R06.transport.ssh.target', eq('target', 'desktop-tauri'), 'ssh-requires-desktop-target'),
  predicate('R06.transport.ssh.scope', not(has('keys', 'scope')), 'ssh-scope-is-per-host'),
  predicate('R06.transport.ssh.http-options', not(re('keys', PAGE_OPTION_KEY)), 'ssh-operation-has-http-options'),
  predicate('R06.transport.ssh.frequency', implies(eq('disclosureType', 'object'), eq('frequency', 'one-time')), 'ssh-frequency-must-be-one-time'),
  predicate('R06.transport.ssh.agent-recipient', not(and(eq('endpointAction', 'agent-launch'), eq('disclosureType', 'object'), eq('countryStatus', 'pending'))), 'agent-launch-recipient-unconfirmed'),
]);
const SSH_KEYS = map('SSH_ENDPOINT_KEYS');
const exec = eq('action', 'exec');
const sftp = oneOf('action', values('SFTP_ACTIONS'));
const agentLaunch = eq('action', 'agent-launch');
const commandsOk = and(exec, re('commandsItems', LINES(1, 32)));
const agentsOk = and(agentLaunch, re('agentsItems', LINES(1, 8)));
const PORT_INT = '(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])';
export const admitSshEndpoint = node('admit-client-runtime-ssh-endpoint', 'R06.transport.ssh: clientSshEndpointProblems (js:1966-1996).', [
  predicate('R06.transport.ssh.endpoint.record', and(eq('subjectType', 'object'), eq('transport', 'ssh')), 'invalid-ssh-endpoint'),
  predicate('R06.transport.ssh.endpoint.keys', endpointKeys('CLIENT_SSH_ACTIONS', SSH_KEYS),
    'invalid-ssh-endpoint: CLIENT_SSH_ACTIONS and SSH_ENDPOINT_KEYS'),
  predicate('R06.transport.ssh.endpoint.host', eq('host', 'user-selected'), 'invalid-ssh-host'),
  predicate('R06.transport.ssh.endpoint.fetch-timeout', implies(eq('action', 'host-key-fetch'), limit('timeoutMsInt', 1, 30000)), 'invalid-ssh-timeout'),
  predicate('R06.transport.ssh.endpoint.exec-timeout', implies(exec, limit('timeoutMsInt', 1, 120000)), 'invalid-ssh-timeout'),
  predicate('R06.transport.ssh.endpoint.exec-response', implies(exec, limit('maxResponseBytesInt', 1, 4194304)), 'invalid-ssh-response-limit'),
  predicate('R06.transport.ssh.endpoint.commands', implies(exec, re('commandsItems', LINES(1, 32))), 'invalid-ssh-command'),
  predicate('R06.transport.ssh.endpoint.commands-ok', commandsOk, 'commands are checked one by one (delegation guard)'),
  predicate('R06.transport.ssh.endpoint.duplicate-command', implies(commandsOk, not(re('commandIdsItems', DUP_LINE))), 'duplicate-ssh-command'),
  predicate('R06.transport.ssh.endpoint.sftp-timeout', implies(sftp, limit('timeoutMsInt', 1, 3600000)), 'invalid-ssh-timeout'),
  predicate('R06.transport.ssh.endpoint.sftp-list', implies(eq('action', 'sftp-list'), limit('maxEntriesInt', 1, 1000)), 'invalid-sftp-limit'),
  predicate('R06.transport.ssh.endpoint.sftp-transfer', implies(and(sftp, not(eq('action', 'sftp-list'))),
    and(limit('maxFilesInt', 1, 256), limit('maxTotalBytesInt', 1, 4294967296))), 'invalid-sftp-limit'),
  predicate('R06.transport.ssh.endpoint.agents', implies(agentLaunch, re('agentsItems', LINES(1, 8))), 'invalid-ssh-agent'),
  predicate('R06.transport.ssh.endpoint.agents-ok', agentsOk, 'agents are checked one by one (delegation guard)'),
  predicate('R06.transport.ssh.endpoint.duplicate-agent', implies(agentsOk, not(re('agentIdsItems', DUP_LINE))), 'duplicate-ssh-agent'),
  predicate('R06.transport.ssh.endpoint.ports', implies(eq('action', 'forward-local'),
    and(re('portsItems', String.raw`^(?:${PORT_INT}\n){1,16}$`), not(re('portsItems', DUP_LINE)))), 'invalid-ssh-ports'),
]);

// ---------------------------------------------------------------- native-process (js:2804-2817, 2786-2800, 2756-2783)
export const admitAgentOperation = node('admit-client-runtime-agent-operation', 'R06.transport.native-process: agentOperationProblem (js:2804-2817).', [
  predicate('R06.transport.native-process.target', eq('target', 'desktop-tauri'), 'agent-requires-desktop-target'),
  predicate('R06.transport.native-process.scope', not(has('keys', 'scope')), 'agent-scope-not-allowed'),
  predicate('R06.transport.native-process.page-options', not(re('keys', PAGE_OPTION_KEY)), 'agent-operation-has-page-options'),
  predicate('R06.transport.native-process.frequency', implies(eq('disclosureType', 'object'), eq('frequency', 'one-time')), 'agent-frequency-must-be-one-time'),
  predicate('R06.transport.native-process.recipient', not(and(eq('disclosureType', 'object'), eq('countryStatus', 'pending'))), 'agent-recipient-unconfirmed'),
  predicate('R06.transport.native-process.data-categories', or(...Object.entries(map('CLIENT_AGENT_DATA_CATEGORIES')).map(([a, cats]) =>
    and(eq('endpointAction', a), ...cats.map((c) => re('dataCategoriesItems', contains(c)))))), 'agent-data-categories-incomplete: CLIENT_AGENT_DATA_CATEGORIES'),
]);
const agentsOkN = re('agentsItems', LINES(1, 8));
export const admitAgentEndpoint = node('admit-client-runtime-agent-endpoint', 'R06.transport.native-process: clientAgentEndpointProblems (js:2786-2800).', [
  predicate('R06.transport.native-process.endpoint.record', and(eq('subjectType', 'object'), eq('transport', 'native-process')), 'invalid-agent-endpoint'),
  predicate('R06.transport.native-process.endpoint.keys', endpointKeys('CLIENT_AGENT_ACTIONS', map('AGENT_ENDPOINT_KEYS')),
    'invalid-agent-endpoint: CLIENT_AGENT_ACTIONS and AGENT_ENDPOINT_KEYS'),
  predicate('R06.transport.native-process.endpoint.agents', agentsOkN, 'invalid-agent'),
  predicate('R06.transport.native-process.endpoint.agents-ok', agentsOkN, 'agents are checked one by one (delegation guard)'),
  predicate('R06.transport.native-process.endpoint.duplicate-agent', implies(agentsOkN, not(re('agentIdsItems', DUP_LINE))), 'duplicate-agent'),
  predicate('R06.transport.native-process.endpoint.cwd-kinds', and(re('cwdKindsItems', allIn(values('AGENT_CWD_KINDS'))), not(re('cwdKindsItems', DUP_LINE))), 'invalid-agent-cwd-kinds'),
  predicate('R06.transport.native-process.endpoint.limits', or(eq('action', 'agent-terminal'),
    and(limit('maxPromptBytesInt', 1, 262144), limit('maxOutputBytesInt', 1, 16777216), limit('timeoutMsInt', 1, 3600000))), 'invalid-agent-limit'),
]);
// agentStdinEnvelopeProblem (js:2722-2737) over the canonical JSON of the envelope (js:695-700): nested
// objects of depth 1..4 with 1..16 keys, values printable-ASCII literals (no `:prompt` inside), booleans or
// exactly `:prompt`; one `:prompt` in all; at most 1024 bytes (the canonical form is ASCII).
const ENV_KEY = String.raw`"[A-Za-z][A-Za-z0-9_-]{0,31}"`;
const ENV_LIT = String.raw`"(?:(?!:prompt)(?:[\x20\x21\x23-\x5b\x5d-\x7e]|\\["\\])){0,128}"`;
const envValue = (depth: number): string => {
  const scalar = `(?:${ENV_LIT}|":prompt"|true|false)`;
  return depth < 4 ? `(?:${scalar}|${envObject(depth + 1)})` : scalar;
};
const envObject = (depth: number): string => { const v = envValue(depth); return `\\{${ENV_KEY}:${v}(?:,${ENV_KEY}:${v}){0,15}\\}`; };
const ENVELOPE = `^${envObject(1)}$`;
const ONE_PROMPT = String.raw`^(?![\s\S]*":prompt"[\s\S]*":prompt")[\s\S]*":prompt"`;
// agentTemplateProblem (js:2756-2783). `action` is the endpoint's action.
const prompt = not(eq('action', 'agent-terminal'));
const hostId = and(eq('action', 'agent-conversation-new'), has('keys', 'new-conversation-id'));
const jsonLine = and(prompt, eq('promptInput', 'stdin-json-line'));
const fileInput = and(prompt, eq('promptInput', 'file'));
const conversation = or(eq('action', 'agent-conversation-continue'), hostId);
const FILE_LINE = String.raw`(?:^|\n)"[^\n]*:prompt-file`;
const TWO_FILE_LINES = String.raw`(?:^|\n)"[^\n]*:prompt-file[^\n]*\n(?:[^\n]*\n)*?"[^\n]*:prompt-file`;
const CONVERSATION_LINE = String.raw`\n":conversation"\n`;
const ONLY_CONVERSATION = String.raw`^[^\n]*\n(?:(?!"${PARAM}"\n)[^\n]*\n)*":conversation"\n(?:(?!"${PARAM}"\n)[^\n]*\n)*$`;
const templateCode: Code = (c) => (c === 'indirect-ssh-program' ? 'indirect-agent-program' : 'invalid-agent');
export const admitAgentTemplate = node('admit-client-runtime-agent-template', 'R06.transport.native-process: agentTemplateProblem (js:2756-2783).', [
  predicate('R06.transport.native-process.template.keys', or(and(not(prompt), re('keys', '^"argv";"id";$')),
    and(prompt, re('keys', '^"argv";"id";("new-conversation-id";)?"prompt-input";("stdin-envelope";)?$'),
      implies(has('keys', 'new-conversation-id'), eq('action', 'agent-conversation-new')), iff(has('keys', 'stdin-envelope'), eq('promptInput', 'stdin-json-line')))), 'invalid-agent: keys'),
  predicate('R06.transport.native-process.template.prompt-input', implies(prompt, oneOf('promptInput', values('AGENT_PROMPT_INPUTS'))), 'invalid-agent: AGENT_PROMPT_INPUTS'),
  predicate('R06.transport.native-process.template.conversation-id', implies(hostId, oneOf('newConversationId', values('AGENT_NEW_CONVERSATION_IDS'))), 'invalid-agent: new-conversation-id'),
  predicate('R06.transport.native-process.template.envelope', implies(jsonLine, and(eq('envelopeType', 'object'), re('envelopeCanonical', ENVELOPE),
    re('envelopeCanonical', ONE_PROMPT), re('envelopeCanonical', String.raw`^[\s\S]{0,1024}$`))), 'invalid-agent-stdin-envelope'),
  predicate('R06.transport.native-process.template.argv', eq('argvType', 'array'), 'invalid-agent: argv'),
  predicate('R06.transport.native-process.template.prompt-file', or(
    and(fileInput, not(re('argvItems', TWO_FILE_LINES)), re('argvItems', String.raw`(?:^|\n)":prompt-file"\n`), not(re('argvItems', String.raw`^":prompt-file"\n`))),
    and(not(fileInput), not(re('argvItems', FILE_LINE)))), 'invalid-agent-prompt-file'),
  predicate('R06.transport.native-process.template.placeholders', or(
    and(conversation, not(re('argvItems', String.raw`\n":(?!conversation")[A-Za-z][A-Za-z0-9_]*"\n`))),
    and(not(conversation), not(re('argvItems', PLACEHOLDER_LINE)))), 'unbounded-agent-argv'),
  predicate('R06.transport.native-process.template.conversation-once', implies(conversation,
    and(re('argvItems', CONVERSATION_LINE), not(re('argvItems', String.raw`\n":conversation"\n(?:[^\n]*\n)*?":conversation"\n`)))), 'invalid-agent: one :conversation'),
  // sshCommandProblem on { id, argv, arg-params: { conversation: { enum: ['x'] } } when conversation } (js:2780-2782).
  ...commandSteps('R06.transport.native-process.template.command', templateCode, and(re('idString', SSH_COMMAND_ID), re('argvItems', LINES(1, 64))),
    conversation, implies(conversation, re('argvItems', ONLY_CONVERSATION))),
]);

// ---------------------------------------------------------------- https app update (js:2544-2565, 2516-2541, 2462)
const UPDATE_HOST = String.raw`(?=[a-z0-9.-]{1,253}(?:[/"]|$))(?!${LAN_NAME}(?:[/"]|$))(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?=[/"]|$)`;
const UPDATE_SEG = String.raw`(?!\.\.?(?:/|$))[A-Za-z0-9._~-]+`;
const UPDATE_PATH = `/(?:${UPDATE_SEG}/)*(?:${UPDATE_SEG})?`;
const UPDATE_MANIFEST = String.raw`^(?=[\s\S]{0,1024}$)https://${UPDATE_HOST}(?=/[\s\S]*\.json$)${UPDATE_PATH}$`;
const UPDATE_ORIGIN = String.raw`^(?=[\s\S]{0,1023}$)https://${UPDATE_HOST}$`;
const UPDATE_URL = String.raw`^(?=[\s\S]{0,1024}$)https://${UPDATE_HOST}${UPDATE_PATH}$`;
const check = eq('action', 'app-update-check');
const install = eq('action', 'app-update-install');
export const admitUpdateOperation = node('admit-client-runtime-update-operation', 'R06.transport.https-update: appUpdateOperationProblem (js:2544-2556).', [
  predicate('R06.transport.https-update.target', eq('target', 'desktop-tauri'), 'update-requires-desktop-target'),
  predicate('R06.transport.https-update.scope', not(has('keys', 'scope')), 'update-scope-not-allowed'),
  predicate('R06.transport.https-update.page-options', not(re('keys', PAGE_OPTION_KEY)), 'update-operation-has-page-options'),
  predicate('R06.transport.https-update.app-origin', not(or(
    re('redirectsAndAppOrigins', String.raw`^(?:[^\n]+\n)*?("[^\n]*")\n(?:[^\n]+\n)*\n(?:[^\n]+\n)*?\1\n`),
    and(eq('endpointAction', 'app-update-check'), re('manifestAndAppOrigins', String.raw`^"(https://[^/"]+)/[^\n]*\n(?:[^\n]+\n)*?"\1"\n`)),
    and(eq('endpointAction', 'app-update-install'), re('artifactOriginAndAppOrigins', IN_LATER_LINES)),
  )), 'service-origin-is-app-origin'),
  predicate('R06.transport.https-update.frequency', implies(eq('disclosureType', 'object'), eq('frequency', 'one-time')), 'update-frequency-must-be-one-time'),
]);
export const admitUpdateEndpoint = node('admit-client-runtime-update-endpoint', 'R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541).', [
  predicate('R06.transport.https-update.endpoint.record', and(eq('subjectType', 'object'), eq('transport', 'https')), 'invalid-update-endpoint'),
  predicate('R06.transport.https-update.endpoint.keys', endpointKeys('CLIENT_APP_UPDATE_ACTIONS', map('APP_UPDATE_ENDPOINT_KEYS')),
    'invalid-update-endpoint: CLIENT_APP_UPDATE_ACTIONS and APP_UPDATE_ENDPOINT_KEYS'),
  predicate('R06.transport.https-update.endpoint.manifest', implies(check, re('manifest', UPDATE_MANIFEST)), 'invalid-update-manifest'),
  predicate('R06.transport.https-update.endpoint.artifact-origin', implies(install, and(re('artifactOrigin', UPDATE_ORIGIN),
    re('artifactPathPrefix', String.raw`^/[\s\S]*/$`), re('artifactUrl', UPDATE_URL))), 'invalid-update-artifact-origin'),
  predicate('R06.transport.https-update.endpoint.redirect-origins', and(re('redirectItems', String.raw`^(?:"(?=[^"]{0,1023}")https://${UPDATE_HOST}"\n){0,4}$`),
    not(re('redirectItems', DUP_LINE))), 'invalid-update-redirect-origins'),
  predicate('R06.transport.https-update.endpoint.response-limit', or(and(check, limit('maxResponseBytesInt', 1, 1048576)), and(install, limit('maxResponseBytesInt', 1, 2147483648))),
    'invalid-update-response-limit (APP_UPDATE_LIMITS js:2446-2449)'),
  predicate('R06.transport.https-update.endpoint.timeout', or(and(check, limit('timeoutMsInt', 1, 60000)), and(install, limit('timeoutMsInt', 1, 3600000))), 'invalid-update-timeout'),
  predicate('R06.transport.https-update.endpoint.package-id', re('packageId', String.raw`^(?=[\s\S]{0,255}$)[a-z][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*){1,15}$`), 'invalid-update-package-id'),
  predicate('R06.transport.https-update.endpoint.platforms', and(re('platformsItems', allIn(values('APP_UPDATE_PLATFORMS'), 1, 6)), not(re('platformsItems', DUP_LINE))), 'invalid-update-platforms'),
  // publisherKeyProblem (js:2509-2513): pending, or a minisign public key: 56 base64 characters of 42 bytes
  // that begin 0x45 0x64 (js:2485-2488) are exactly `RW[QRST]` followed by 53 base64 characters.
  predicate('R06.transport.https-update.endpoint.publisher-key', or(
    and(re('publisherKeyKeys', '^"format";"status";$'), eq('publisherKeyFormat', 'minisign'), eq('publisherKeyStatus', 'pending')),
    and(re('publisherKeyKeys', '^"format";"public-key";$'), eq('publisherKeyFormat', 'minisign'), re('publisherPublicKey', '^RW[QRST][A-Za-z0-9+/]{53}$')),
  ), 'invalid-update-publisher-key'),
]);

// ---------------------------------------------------------------- body (js:962-978)
const bodyCap = (kind: string, max: string, test: (cap: number) => Cond) =>
  or(and(eq(kind, 'host-local'), test(1073741824)), and(not(eq(kind, 'host-local')), test(16777216))); // js:24, js:18
const bodySteps = (side: 'request' | 'response', min: number) => {
  const kind = `${side}Body`; const max = `max${side === 'request' ? 'Request' : 'Response'}BytesInt`;
  const declared = has('keys', `${side}-body`);
  return [
    predicate(`R09.body.${side}-pair`, iff(declared, has('keys', `max-${side}-bytes`)), 'invalid-body-declaration'),
    predicate(`R09.body.${side}-kind`, implies(declared, oneOf(kind, ['bytes', 'text', 'host-local'])), 'invalid-body-declaration'),
    predicate(`R09.body.${side}-cap`, implies(declared, bodyCap(kind, max, (cap) => not(gt(max, cap)))), 'bytes-limit-over-global-cap'),
    predicate(`R09.body.${side}-limit`, implies(declared, bodyCap(kind, max, (cap) => limit(max, min, cap))), 'invalid-body-declaration'),
  ];
};
export const admitBody = node('admit-client-runtime-body', 'R09.body: bodyDeclarationProblem (js:962-978).', [
  predicate('R09.body.http-endpoint', and(eq('endpointType', 'object'), eq('endpointOriginType', 'string'), not(has('endpointKeys', 'browser-action')),
    not(has('endpointKeys', 'transport')), not(has('keys', 'artifact'))), 'body-declaration-requires-http-endpoint'),
  ...bodySteps('request', 0), ...bodySteps('response', 1),
  predicate('R09.body.content-type', implies(has('keys', 'content-type'), and(has('keys', 'request-body'),
    re('contentType', String.raw`^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$`))), 'invalid-content-type'),
  predicate('R09.body.timeout', implies(has('keys', 'timeout-ms'), limit('timeoutMsInt', 1, 120000)), 'invalid-timeout'),
]);

// ---------------------------------------------------------------- host-local (js:907-958)
const named = (prefix: string) => re('callsItems', `(?:^|\\n)"${esc(prefix)}`);
const STORAGE_KEYS = ['class', 'backup', 'at-rest', 'erasable', 'quota-bytes', 'max-entries', 'max-value-bytes'];
const hasStorage = has('keys', 'storage');
const storageExact = re('storageKeys', exactKeysRegex(STORAGE_KEYS));
const storageValues = and(eq('storageClass', 'device-only'), eq('storageBackup', 'excluded'), eq('storageAtRest', 'encrypted'), eq('storageErasableBool', true));
const storageOver = or(gt('quotaBytesInt', 4294967296), gt('maxValueBytesInt', 16777216), gt('maxEntriesInt', 1000000)); // js:21, 18, 30
const hasSave = has('keys', 'save');
const opaque = has('saveKeys', 'octet-stream-extensions');
const saveExact = re('saveKeys', '^"max-bytes";"mime-types";("octet-stream-extensions";)?$');
const octetOk = or(
  and(eq('mimeTypesType', 'array'), iff(re('mimeTypesItems', contains('application/octet-stream')), opaque)),
  and(eq('mimeTypesType', 'string'), iff(re('mimeTypesString', esc('application/octet-stream')), opaque)));
const extOk = implies(opaque, and(re('extensionsItems', String.raw`^(?:"(?!(?:${alt(values('UNSAFE_EXTENSIONS'))})")[a-z0-9]{1,8}"\n){1,16}$`), not(re('extensionsItems', DUP_LINE))));
const saveOver = gt('saveMaxBytesInt', 16777216);
const saveLimits = and(limit('saveMaxBytesInt', 1, 16777216), eq('mimeTypesType', 'array'), re('mimeTypesItems', LINES(1)), not(re('mimeTypesItems', DUP_LINE)));
const hasLinks = has('keys', 'links');
const linksExact = re('linksKeys', '^"max-url-length";"targets";$');
const linksOver = gt('maxUrlLengthInt', 2048); // js:29
const linksLimits = and(limit('maxUrlLengthInt', 16, 2048), re('targetsCanonicalItems', LINES(1, 64)), not(re('targetsCanonicalItems', DUP_LINE)), valid('targetsValid'));
export const admitHostLocal = node('admit-client-runtime-host-local', 'R04.host-local: clientHostLocalProblems (js:907-958).', [
  predicate('R04.host-local.keys', re('keys', '^"app-id";"calls";("keys";)?("links";)?("save";)?"schema";("storage";)?("stores";)?$'), 'invalid-host-local-keys'),
  predicate('R04.host-local.schema', eq('schema', 'kotoba.host-local.v1'), 'invalid-host-local-schema'),
  predicate('R04.host-local.app-id', re('appId', String.raw`^(?=[\s\S]{0,128}$)[a-z][a-z0-9-]{0,62}(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$`), 'invalid-app-id'),
  predicate('R04.host-local.calls', and(re('callsItems', allIn(values('CLIENT_HOST_LOCAL_CALLS'))), not(re('callsItems', DUP_LINE))), 'invalid-calls: CLIENT_HOST_LOCAL_CALLS'),
  predicate('R04.host-local.storage-calls', and(iff(named('storage.'), hasStorage), iff(hasStorage, has('keys', 'stores'))), 'storage-calls-need-storage-and-stores'),
  predicate('R04.host-local.storage.keys', implies(hasStorage, storageExact), 'invalid-storage'),
  predicate('R04.host-local.storage.class', implies(hasStorage, elseIf([storageExact], storageValues)), 'storage-must-be-device-only-excluded-encrypted-erasable'),
  predicate('R04.host-local.storage.cap', implies(hasStorage, elseIf([storageExact, storageValues], not(storageOver))), 'limit-over-global-cap'),
  predicate('R04.host-local.storage.limits', implies(hasStorage, elseIf([storageExact, storageValues, not(storageOver)],
    and(limit('quotaBytesInt', 1, 4294967296), limit('maxValueBytesInt', 1, 'quotaBytesInt'), limit('maxEntriesInt', 1, 1000000)))), 'invalid-storage'),
  predicate('R04.host-local.stores', implies(has('keys', 'stores'), and(re('storesItems', String.raw`^(?:"[a-z][a-z0-9-]{0,31}"\n){1,16}$`), not(re('storesItems', DUP_LINE)))), 'invalid-stores'),
  predicate('R04.host-local.key-declarations', implies(has('keys', 'keys'), and(re('keyDeclarationsItems', LINES(0, 16)), valid('keyDeclarationsValid'),
    not(re('keyIdsItems', DUP_LINE)))), 'invalid-keys'),
  predicate('R04.host-local.save-needs-save', iff(named('device.save'), hasSave), 'device-save-needs-save'),
  predicate('R04.host-local.save.keys', implies(hasSave, saveExact), 'invalid-save'),
  // js:937 calls save['mime-types'].includes?.(…): a null value, or an object with its own non-null `includes`,
  // throws a TypeError there.
  predicate('R04.host-local.save.mime-includes', implies(and(hasSave, saveExact), not(or(eq('mimeTypesType', 'null'),
    and(eq('mimeTypesType', 'object'), not(oneOf('mimeTypesIncludesType', ['absent', 'null'])))))), 'TypeError at js:937'),
  predicate('R04.host-local.save.octet', implies(hasSave, elseIf([saveExact], octetOk)), 'octet-stream-needs-extensions'),
  predicate('R04.host-local.save.extensions', implies(hasSave, elseIf([saveExact, octetOk], extOk)), 'save-extension-not-allowed: UNSAFE_EXTENSIONS'),
  predicate('R04.host-local.save.cap', implies(hasSave, elseIf([saveExact, octetOk, extOk], not(saveOver))), 'limit-over-global-cap'),
  predicate('R04.host-local.save.limits', implies(hasSave, elseIf([saveExact, octetOk, extOk, not(saveOver)], saveLimits)), 'invalid-save'),
  predicate('R04.host-local.save.types', implies(hasSave, elseIf([saveExact, octetOk, extOk, not(saveOver), saveLimits],
    re('mimeTypesItems', allIn(values('CLIENT_SAVE_TYPES'))))), 'save-type-not-allowed: CLIENT_SAVE_TYPES'),
  predicate('R04.host-local.links-needs-links', iff(named('device.openLink'), hasLinks), 'device-open-link-needs-links'),
  predicate('R04.host-local.links.keys', implies(hasLinks, linksExact), 'invalid-links'),
  predicate('R04.host-local.links.cap', implies(hasLinks, elseIf([linksExact], not(linksOver))), 'limit-over-global-cap'),
  predicate('R04.host-local.links.limits', implies(hasLinks, elseIf([linksExact, not(linksOver)], linksLimits)), 'invalid-links'),
  predicate('R04.host-local.links.public', implies(hasLinks, elseIf([linksExact, not(linksOver), linksLimits],
    not(re('targetOriginsItems', `(?:^|\\n)${NONPUBLIC_ORIGIN_LINE}`)))), 'internal-address-requires-lan-scope'),
]);
export const admitHostLocalKey = node('admit-client-runtime-host-local-key', 'R04.host-local: one key declaration (js:929-930).', [
  predicate('R04.host-local.key', and(re('keys', '^"id";"type";"use";$'), re('idJson', NAME_JSON), eq('type', 'secret-32'), re('useItems', String.raw`^(?:"hkdf"\n)+$`)), 'key declaration'),
]);
// validLinkTarget (js:287-299).
export const admitLinkTarget = node('admit-client-runtime-link-target', 'R04.host-local: validLinkTarget (js:287-299).', [
  predicate('R04.host-local.links.target', and(
    re('keys', '^"origin";"path";("path-params";)?("query-params";)?$'), validOrigin('origin', 'originUrlOrigin'), re('path', ENDPOINT_PATH),
    iff(re('path', HAS_PARAM_SEGMENT), has('keys', 'path-params')),
    implies(re('path', HAS_PARAM_SEGMENT), and(validPathParams, re('pathAndParamKeys', NAMES_IN_KEYS))),
    implies(has('keys', 'query-params'), and(eq('queryParamsType', 'object'), re('queryParamsKeys', String.raw`^(?:"(?:[^"\\]|\\.)*";){1,16}$`), valid('queryParamsValid'))),
  ), 'link target'),
]);
export const admitLinkQueryParam = node('admit-client-runtime-link-query-param', 'R04.host-local: one link query-params entry (js:296-297).', [
  predicate('R04.host-local.links.query-param', and(re('keyJson', `^"${QUERY_PARAMETER}"$`), valid('ruleValid')), 'parameter name and rule'),
]);

// ================================================================ worker (js:750-761)
export const admitWorker = action('admit-client-runtime-worker', 'One `workers` entry (js:750-761).', clientRuntimeWorker, 'workerKey', [
  predicate('R03.worker', and(re('keys', '^"entry";"id";"protocol";$'), re('idJson', NAME_JSON), validEntry('entry'), re('protocolJson', NAME_JSON)), 'worker shape'),
  predicate('R03.duplicate-worker-id', not(inParam('id', 'priorIdsList')), 'worker id not seen before'),
]);

// ================================================================ descriptor (js:726-888)
const RUNTIME_KEYS = '^"entry";("host-local";)?"local-state";"operations";"profile";"schema";"target";("workers";)?$';
const ALL_EQUAL = String.raw`^([^\n]*\n)\1*$`;
export const admitClientRuntime = action('admit-client-runtime', 'clientRuntimeProblems (js:726-888).', clientRuntimeDescriptor, 'descriptorId', [
  predicate('R01.shape', eq('subjectType', 'object'), 'descriptor is a record'),
  predicate('R02.keys', re('keys', RUNTIME_KEYS), 'closed descriptor keys'),
  predicate('R02.schema', eq('schema', 'kotoba.app.client-runtime.v1'), 'schema'),
  predicate('R02.target', oneOf('target', values('CLIENT_RUNTIME_TARGETS')), 'target: CLIENT_RUNTIME_TARGETS'),
  predicate('R02.profile', oneOf('profile', ['trusted-page-v1', 'restricted-wasm-v1']), 'profile'),
  predicate('R02.entry', validEntry('entry'), 'entry'),
  predicate('R03.workers', or(eq('workersType', 'absent'), eq('workersType', 'array')), 'workers absent or array'),
  predicate('R03.workers-is-array', eq('workersType', 'array'), 'workers is an array (iteration guard)'),
  predicate('R04.host-local.present', has('keys', 'host-local'), 'host-local declared (delegation guard)'),
  predicate('R05.local-state', and(
    re('localStateKeys', '^"adapter";"schema";"version";$'),
    oneOf('localStateAdapter', ['memory', 'indexeddb', 'opfs', 'localstorage']),
    re('localStateSchemaJson', NAME_JSON),
    eq('localStateVersionType', 'integer'),
    gte('localStateVersionNum', 1),
    lte('localStateVersionNum', 9007199254740991),
  ), 'local-state'),
  predicate('R06.operations', eq('operationsType', 'array'), 'operations is an array (also the iteration guard)'),
  // appUpdateDescriptorProblem (js:2558-2565, 884-885): over every operation whose endpoint transport is https,
  // valid or not, two or more must agree on package-id (Set identity), publisher-key and platforms (canonical).
  predicate('R09.update-set', or(not(eq('operationsType', 'array')), re('updatePackagesItems', LINES(0, 1)),
    and(re('updatePackagesItems', ALL_EQUAL), re('updateKeysItems', ALL_EQUAL), re('updatePlatformsItems', ALL_EQUAL))), 'update operations agree'),
]);
