// Arm D declarative input 1/2 (AWAI-4320, item 839): type constraints as @osdk/maker objects and
// action-level validation predicates. Draft before the rule ledger is fixed.
//
// Contract: kotoba-lang/kotoba@3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16, canonical text
// lib/kotoba.wasmWebcomponent/docs/client-runtime.md. Source references are relative to that
// docs directory: `../src/kotoba-client-runtime.js:N`, written `js:N` below.
//
// This file holds predicates only. Each validation rule is one predicate named by a rule ID (or by
// `reach.<leaf>` for a ledger leaf this draft does not map yet). A predicate is an OSDK OntologyIr
// condition (true, and, or, not, comparison, regex) over action parameters; regexes are ECMAScript
// without flags, as in the source. Which diagnostic a failing predicate emits, in what order, with
// what short-circuit, iteration, delegation and accumulation, and how parameters are bound to the
// JSON input, is not here: it is the versioned evaluation IR in eval-ir.v1.mts.
//
// No OSDK action is applied. Evaluating these predicates with the Arm D evaluation IR is not an
// execution of Foundry-native conditions and is not evidence of one.
import { defineAction, defineObject } from '@osdk/maker';

// ---------------------------------------------------------------- condition builders
type ParamType = 'string' | 'double' | 'boolean' | 'stringList';
const ALLOWED = { string: { type: 'text' }, double: { type: 'range' }, boolean: { type: 'boolean' }, stringList: { type: 'text' } } as const;
const param = (id: string, type: ParamType = 'string') => ({ id, displayName: id, type, validation: { required: false, allowedValues: ALLOWED[type] } });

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
const oneOf = (id: string, values: string[]) => cmp(id, 'INTERSECTS', sv(values));
const inParam = (id: string, listId: string) => cmp(id, 'INTERSECTS', pv(listId));
const re = (id: string, regex: string): Cond => ({ type: 'regex', regex: { regex, value: pv(id) } });
const and = (...conditions: Cond[]): Cond => ({ type: 'and', and: { conditions } });
const or = (...conditions: Cond[]): Cond => ({ type: 'or', or: { conditions } });
const not = (condition: Cond): Cond => ({ type: 'not', not: { condition } });
const has = (keysId: string, key: string) => re(keysId, `(?:^|;)${JSON.stringify(key)};`);
const iff = (a: Cond, b: Cond) => or(and(a, b), and(not(a), not(b)));

// One predicate = one OSDK action-level validation rule. failureMessage names the predicate only.
const predicate = (id: string, condition: Cond, text: string) => ({
  condition,
  displayMetadata: { failureMessage: `${id}: ${text}`, typeClasses: [{ kind: 'armd.predicate', name: id }] },
});

// ---------------------------------------------------------------- contract regexes
// NAME (js:1), ENTRY (js:2), ORIGIN (js:3), ENDPOINT_SEGMENT / ENDPOINT_PARAMETER (js:243-244).
const NAME = String.raw`[A-Za-z0-9][A-Za-z0-9._/-]{0,127}`;
const NAME_JSON = `^"${NAME}"$`;
const ORIGIN = String.raw`^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$`;
const OCTET = String.raw`(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])`;
const QUAD = `${OCTET}\\.${OCTET}\\.${OCTET}\\.${OCTET}`;
const PORT = String.raw`(?::[0-9]+)?`;
// validOrigin (js:236-239): ORIGIN and new URL(value).origin === value. For an ORIGIN match the
// equality fails only for the default port, a numeric last label (WHATWG IPv4 parsing) unless the
// host is a canonical dotted quad, and punycode labels (leaf R07.endpoint.origin.idna, unrepresented).
const validOrigin = (id: string) => and(re(id, ORIGIN), not(re(id, ':443$')),
  or(not(re(id, String.raw`^https://(?:[a-z0-9.-]*\.)?(?:[0-9]+|0x[0-9a-f]*)${PORT}$`)), re(id, `^https://${QUAD}${PORT}$`)));
// clientAddressScope (js:111-125) on a valid origin host.
const RESERVED_ORIGIN = String.raw`^https://(?:22[4-9]|2[3-4][0-9]|25[0-5])\.${OCTET}\.${OCTET}\.${OCTET}${PORT}$`;
const INTERNAL_V4 = [
  `0\\.${OCTET}\\.${OCTET}\\.${OCTET}`, `127\\.${OCTET}\\.${OCTET}\\.${OCTET}`, `10\\.${OCTET}\\.${OCTET}\\.${OCTET}`,
  `172\\.(?:1[6-9]|2[0-9]|3[01])\\.${OCTET}\\.${OCTET}`, `192\\.168\\.${OCTET}\\.${OCTET}`, `169\\.254\\.${OCTET}\\.${OCTET}`,
  `100\\.(?:6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\\.${OCTET}\\.${OCTET}`,
].join('|');
const INTERNAL_ORIGIN = `^https://(?:${INTERNAL_V4}|(?:[a-z0-9.-]*\\.)?(?:localhost|local|home\\.arpa|internal))${PORT}$`;
// validEntry (js:225-234).
const validEntry = (id: string) => and(
  re(id, String.raw`^[A-Za-z0-9._~!$&'()+,;=@/-]{1,512}$`), not(re(id, '^/')), not(re(id, '/$')), not(re(id, '//')),
  not(re(id, String.raw`(?:^|/)\.{1,2}(?:/|$)`)),
);
// validEndpointPath (js:314-323).
const SEGMENT = String.raw`(?!\.{1,2}(?:/|$))(?::[A-Za-z][A-Za-z0-9_]*|[A-Za-z0-9._~!$&'()*+,;=:@_-]+)`;
const ENDPOINT_PATH = `^(?=[^]{1,2048}$)/(?:${SEGMENT}(?:/${SEGMENT})*)?$`;
// plainWords / plainList (js:155-162) over the JSON encoding of the value: one unit per UTF-16 code
// unit; control characters and lone surrogates arrive as JSON escapes, which are refused.
const BANNED = String.raw`\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff`;
const unit = (noSpace: boolean) => String.raw`(?:[^"\\${BANNED}\ud800-\udfff${noSpace ? String.raw`\s` : ''}]|\\["\\]|[\ud800-\udbff](?=[\udc00-\udfff])|(?<=[\ud800-\udbff])[\udc00-\udfff])`;
const plainItem = (max: number) => `"(?:${unit(true)}|${unit(true)}${unit(false)}{0,${max - 2}}${unit(true)})"`;
const plainWords = (jsonId: string, max: number) => re(jsonId, `^${plainItem(max)}$`);
const DUPLICATE_ITEM = String.raw`(?:^|\n)("(?:[^"\\\n]|\\.)*"\n)(?:[^]*\n)?\1`;
const plainList = (itemsId: string, max: number) => and(re(itemsId, `^(?:${plainItem(max)}\\n){1,32}$`), not(re(itemsId, DUPLICATE_ITEM)));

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

// Actions are containers for predicates. Maker requires a logic rule; it is never applied.
function action(apiName: string, description: string, objectType: { apiName: string }, keyProperty: string,
  parameters: ReturnType<typeof param>[], validation: ReturnType<typeof predicate>[]) {
  return defineAction({
    apiName, displayName: apiName, description: `${description} Predicates only; never applied.`, status: 'experimental',
    parameters, validation,
    entities: { affectedObjectTypes: [objectType.apiName], affectedInterfaceTypes: [], affectedLinkTypes: [], typeGroups: [] },
    rules: [{ type: 'addObjectRule', addObjectRule: { objectTypeId: objectType.apiName, propertyValues: { [keyProperty]: { type: 'parameterId', parameterId: parameters[0].id } }, structFieldValues: {} } }],
  } as never);
}

// ---------------------------------------------------------------- disclosure predicates (js:168-202)
const DISCLOSURE_KEYS = String.raw`^("confirmCondition";)?"country";("country-name";)?("countryStatus";)?"data";("foreign-info-url";)?"frequency";("note";)?"purpose";"recipient";"special-care";("special-care-kinds";)?("withdrawal";)?$`;
const pending = eq('countryStatus', 'pending');
const foreign = and(not(pending), not(eq('country', 'JP')));
const special = eq('specialCare', true);
const withdrawalRequired = or(not(eq('frequency', 'one-time')), has('keys', 'withdrawal'));
export const admitDisclosure = action('admit-client-runtime-disclosure', 'clientDisclosureProblems (js:168-202).',
  clientRuntimeDisclosure, 'disclosureKey', [
    param('disclosureKey'), param('subjectType'), param('keys'), param('countryStatus'), param('country'), param('countryType'),
    param('specialCare', 'boolean'), param('specialCareType'), param('frequency'), param('noteJson'), param('recipientJson'),
    param('confirmConditionJson'), param('dataItems'), param('specialCareKindsItems'), param('purposeJson'), param('withdrawalJson'),
    param('countryNameJson'),
  ], [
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
    predicate('reach.R08.disclosure.foreign-info-url', not(foreign), 'unrepresented leaf not reached'),
  ]);

// ---------------------------------------------------------------- operation predicates (js:784-882)
const OPERATION_KEYS = String.raw`^("artifact";)?"capability";"consent";("content-type";)?"data-categories";("disclosure";)?"endpoint";("max-request-bytes";)?("max-response-bytes";)?"operation";("redirect-origins";)?("request-body";)?("response-body";)?("scope";)?"service";("timeout-ms";)?$`;
const opObj = and(eq('subjectType', 'object'), eq('endpointType', 'object'));
const transport = (value: string) => not(and(opObj, eq('transport', value)));
export const admitOperation = action('admit-client-runtime-operation', 'One `operations` entry (js:784-882).',
  clientRuntimeOperation, 'operationKey', [
    param('operationKey'), param('subjectType'), param('keys'), param('endpointType'), param('endpointKeys'), param('transport'),
    param('origin'), param('path'), param('method'), param('browserActionJson'), param('browserAction'), param('recipient'),
    param('scope'), param('capability'), param('capabilityJson'), param('serviceJson'), param('operationJson'),
    param('dataCategoriesItems'), param('consent'), param('selector'), param('requested', 'stringList'),
    param('appOrigins', 'stringList'), param('priorSelectors', 'stringList'),
  ], [
    predicate('R06.generic-origin', not(and(opObj, re('origin', String.raw`[*?{}<>\s]`))), 'origin is not a pattern'),
    predicate('reach.R07.endpoint.path-params', not(and(opObj, has('endpointKeys', 'path-params'))), 'unrepresented leaf not reached'),
    predicate('reach.R07.endpoint.routes', not(and(opObj, has('endpointKeys', 'routes'))), 'unrepresented leaf not reached'),
    predicate('R06.generic-path', not(and(opObj, re('path', '^(?:/:[A-Za-z][A-Za-z0-9_]*)+$'))), 'path is not parameters only'),
    predicate('reach.R06.transport.ssh', transport('ssh'), 'unrepresented leaf not reached'),
    predicate('reach.R06.transport.https-update', transport('https'), 'unrepresented leaf not reached'),
    predicate('reach.R06.transport.native-process', transport('native-process'), 'unrepresented leaf not reached'),
    predicate('R07.scope', not(and(eq('subjectType', 'object'), has('keys', 'scope'), not(eq('scope', 'lan')))), 'scope is absent or lan'),
    predicate('reach.R07.scope-lan', not(and(eq('subjectType', 'object'), eq('scope', 'lan'))), 'unrepresented leaf not reached'),
    predicate('R07.operation.keys', re('keys', OPERATION_KEYS), 'closed operation keys'),
    predicate('R07.operation.capability', re('capabilityJson', NAME_JSON), 'capability is a name'),
    predicate('R07.operation.service', re('serviceJson', NAME_JSON), 'service is a name'),
    predicate('R07.operation.operation', re('operationJson', NAME_JSON), 'operation is a name'),
    predicate('R07.operation.data-categories', and(re('dataCategoriesItems', `^(?:"${NAME}"\\n){0,32}$`), not(re('dataCategoriesItems', DUPLICATE_ITEM))), 'data-categories'),
    predicate('R07.operation.consent', eq('consent', 'each-operation'), 'consent is each-operation'),
    predicate('reach.R09.artifact', not(has('keys', 'artifact')), 'unrepresented leaf not reached'),
    predicate('reach.R09.redirect', not(has('keys', 'redirect-origins')), 'unrepresented leaf not reached'),
    predicate('reach.R07.endpoint.libp2p', transport('libp2p'), 'unrepresented leaf not reached'),
    predicate('reach.R07.endpoint.nearby', transport('nearby'), 'unrepresented leaf not reached'),
    predicate('reach.R07.endpoint.origin.idna', not(re('origin', String.raw`^https://(?:[a-z0-9.-]*\.)?xn--`)), 'unrepresented leaf not reached'),
    predicate('R07.operation.endpoint', and(
      or(
        and(re('endpointKeys', '^"browser-action";"origin";$'), validOrigin('origin'), re('browserActionJson', NAME_JSON)),
        and(re('endpointKeys', '^"browser-action";"recipient";$'), eq('recipient', 'user-selected-app'), re('browserActionJson', NAME_JSON)),
        and(re('endpointKeys', '^"browser-action";"recipient";$'), eq('recipient', 'browser-selected-push-provider'),
          oneOf('browserAction', ['request-notification-permission', 'create-push-subscription', 'remove-push-subscription'])),
        and(re('endpointKeys', '^"method";"origin";"path";$'), validOrigin('origin'), oneOf('method', ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']), re('path', ENDPOINT_PATH)),
      ),
      not(re('origin', RESERVED_ORIGIN)),
    ), 'endpoint shape (mapped alternatives)'),
    predicate('R07.internal-address', not(re('origin', INTERNAL_ORIGIN)), 'origin host is public'),
    predicate('R08.duplicate-operation', not(inParam('selector', 'priorSelectors')), 'selector not seen before'),
    predicate('R08.capability-not-requested', inParam('capability', 'requested'), 'capability requested'),
    predicate('R08.service-origin-is-app-origin', not(inParam('origin', 'appOrigins')), 'origin is not an app origin'),
    predicate('reach.R09.body', not(re('keys', '(?:^|;)"(?:request-body|max-request-bytes|content-type|response-body|max-response-bytes|timeout-ms)";')), 'unrepresented leaf not reached'),
    predicate('R09.generic-network-capability', not(eq('capability', 'net/http-post')), 'capability is not net/http-post'),
  ]);

// ---------------------------------------------------------------- worker predicates (js:750-761)
export const admitWorker = action('admit-client-runtime-worker', 'One `workers` entry (js:750-761).',
  clientRuntimeWorker, 'workerKey', [
    param('workerKey'), param('keys'), param('idJson'), param('id'), param('entry'), param('protocolJson'), param('priorIds', 'stringList'),
  ], [
    predicate('R03.worker', and(re('keys', '^"entry";"id";"protocol";$'), re('idJson', NAME_JSON), validEntry('entry'), re('protocolJson', NAME_JSON)), 'worker shape'),
    predicate('R03.duplicate-worker-id', not(inParam('id', 'priorIds')), 'worker id not seen before'),
  ]);

// ---------------------------------------------------------------- descriptor predicates (js:726-886)
const RUNTIME_KEYS = '^"entry";("host-local";)?"local-state";"operations";"profile";"schema";"target";("workers";)?$';
export const admitClientRuntime = action('admit-client-runtime', 'clientRuntimeProblems (js:726-886).',
  clientRuntimeDescriptor, 'descriptorId', [
    param('descriptorId'), param('subjectType'), param('keys'), param('schema'), param('target'), param('profile'), param('entry'),
    param('workersType'), param('localStateKeys'), param('localStateAdapter'), param('localStateSchemaJson'),
    param('localStateVersionType'), param('localStateVersion', 'double'), param('operationsType'),
  ], [
    predicate('R01.shape', eq('subjectType', 'object'), 'descriptor is a record'),
    predicate('R02.keys', re('keys', RUNTIME_KEYS), 'closed descriptor keys'),
    predicate('R02.schema', eq('schema', 'kotoba.app.client-runtime.v1'), 'schema'),
    predicate('R02.target', oneOf('target', ['browser', 'desktop-tauri']), 'target'),
    predicate('R02.profile', oneOf('profile', ['trusted-page-v1', 'restricted-wasm-v1']), 'profile'),
    predicate('R02.entry', validEntry('entry'), 'entry'),
    predicate('R03.workers', or(eq('workersType', 'absent'), eq('workersType', 'array')), 'workers absent or array'),
    predicate('R03.workers-is-array', eq('workersType', 'array'), 'workers is an array (iteration guard)'),
    predicate('reach.R04.host-local', not(has('keys', 'host-local')), 'unrepresented leaf not reached'),
    predicate('R05.local-state', and(
      re('localStateKeys', '^"adapter";"schema";"version";$'),
      oneOf('localStateAdapter', ['memory', 'indexeddb', 'opfs', 'localstorage']),
      re('localStateSchemaJson', NAME_JSON),
      eq('localStateVersionType', 'integer'),
      cmp('localStateVersion', 'GREATER_THAN_EQUALS', sv(1)),
      cmp('localStateVersion', 'LESS_THAN_EQUALS', sv(9007199254740991)),
    ), 'local-state'),
    predicate('R06.operations', eq('operationsType', 'array'), 'operations is an array (also the iteration guard)'),
  ]);
