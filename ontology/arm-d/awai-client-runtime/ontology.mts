// Arm D draft (AWAI-4320, item 839): clientRuntimeProblems as @osdk/maker objects and actions.
//
// Draft written before the rule ledger is fixed. Each validation rule below has one rule ID from
// rules.md and maps one paragraph or source branch of the contract:
// kotoba-lang/kotoba@3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16,
// lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js (sha256 8401a32a…2755) and
// lib/kotoba.wasmWebcomponent/docs/client-runtime.md.
//
// Conditions use only OSDK OntologyIr conditions (true, and, or, not, comparison, regex) over
// parameters. Regexes are ECMAScript without flags, as in the source. Parameters are generic
// projections of the JSON subject, declared in an `armd.projection` type class. Order, short-circuit,
// iteration, delegation and accumulators have no OSDK meaning, so they are type classes on each rule
// (`armd.kind`, `armd.on-fail`, `armd.each`, `armd.delegate`, `armd.accumulate`) and verify.mts
// interprets them as rules.md describes. Branches this draft does not map are `gap` rules: when a subject reaches one, the
// evaluator reports the case as unrepresented and never as allow or refuse. diff.md lists them.
import { defineAction, defineObject } from '@osdk/maker';

// ---------------------------------------------------------------- projections and conditions
type Source = 'subject' | 'config' | 'acc' | 'computed';
type As = 'type' | 'string' | 'number' | 'boolean' | 'json' | 'keys' | 'items' | 'list' | 'selector';
type ParamType = 'string' | 'double' | 'boolean' | 'stringList';
const PARAM_TYPE: Record<As, ParamType> = {
  type: 'string', string: 'string', number: 'double', boolean: 'boolean', json: 'string',
  keys: 'string', items: 'string', list: 'stringList', selector: 'string',
};
const ALLOWED = { string: { type: 'text' }, double: { type: 'range' }, boolean: { type: 'boolean' }, stringList: { type: 'text' } } as const;

function param(id: string, source: Source, as: As, path: string[] = []) {
  const type = PARAM_TYPE[as];
  return {
    id, displayName: id, type,
    description: `${source}:${JSON.stringify(path)} as ${as}`,
    typeClasses: [{ kind: 'armd.projection', name: JSON.stringify({ source, path, as }) }],
    validation: { required: false, allowedValues: ALLOWED[type] },
  };
}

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
const TRUE: Cond = { type: 'true', true: {} };
const has = (keysId: string, key: string) => re(keysId, `(?:^|;)${JSON.stringify(key)};`);

type Kind = 'check' | 'detail' | 'gap' | 'each' | 'delegate';
type OnFail = 'continue' | 'stop-subject' | 'stop-all';
interface RuleMeta {
  kind?: Kind; onFail?: OnFail; emit?: Record<string, unknown> | string;
  each?: { action: string; path: string[] }; delegate?: { action: string; path: string[] };
  accumulate?: { acc: string; param: string }; source?: string;
}
// One OSDK action-level validation rule per rule ID. For check/detail/gap rules the condition is
// the passing condition (OSDK reading). For each/delegate rules it is the applicability guard.
function rule(id: string, condition: Cond, meta: RuleMeta) {
  const kind = meta.kind ?? 'check';
  const typeClasses = [
    { kind: 'armd.rule', name: id },
    { kind: 'armd.kind', name: kind },
    { kind: 'armd.on-fail', name: meta.onFail ?? 'continue' },
  ];
  if (meta.each) typeClasses.push({ kind: 'armd.each', name: JSON.stringify(meta.each) });
  if (meta.delegate) typeClasses.push({ kind: 'armd.delegate', name: JSON.stringify(meta.delegate) });
  if (meta.accumulate) typeClasses.push({ kind: 'armd.accumulate', name: JSON.stringify(meta.accumulate) });
  if (meta.source) typeClasses.push({ kind: 'armd.source', name: meta.source });
  const failureMessage = typeof meta.emit === 'string' ? meta.emit : JSON.stringify(meta.emit ?? { gap: id });
  return { condition, displayMetadata: { failureMessage, typeClasses } };
}

// ---------------------------------------------------------------- contract regexes (source lines)
// NAME (src:1), ENTRY (src:2), ORIGIN (src:3), ENDPOINT_SEGMENT / ENDPOINT_PARAMETER (src:243-244).
const NAME = String.raw`[A-Za-z0-9][A-Za-z0-9._/-]{0,127}`;
const NAME_JSON = `^"${NAME}"$`;
const ORIGIN = String.raw`^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$`;
const OCTET = String.raw`(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])`;
const QUAD = `${OCTET}\\.${OCTET}\\.${OCTET}\\.${OCTET}`;
const PORT = String.raw`(?::[0-9]+)?`;
// validOrigin (src:236-239) also requires new URL(value).origin === value. For strings that match
// ORIGIN this differs only for the default port, a host whose last label is a number (WHATWG
// IPv4 parsing) unless it is a canonical dotted quad, and punycode labels (a gap rule).
const DEFAULT_PORT = String.raw`:443$`;
const NUMERIC_LAST_LABEL = String.raw`^https://(?:[a-z0-9.-]*\.)?(?:[0-9]+|0x[0-9a-f]*)${PORT}$`;
const CANONICAL_QUAD = `^https://${QUAD}${PORT}$`;
const validOrigin = (id: string) => and(re(id, ORIGIN), not(re(id, DEFAULT_PORT)), or(not(re(id, NUMERIC_LAST_LABEL)), re(id, CANONICAL_QUAD)));
// clientAddressScope (src:114-125) on a valid origin host: reserved = IPv4 first octet >= 224.
const RESERVED_ORIGIN = String.raw`^https://(?:22[4-9]|2[3-4][0-9]|25[0-5])\.${OCTET}\.${OCTET}\.${OCTET}${PORT}$`;
// Internal (non-public) scopes: unspecified, loopback, private, link-local, cgnat, lan-name.
const INTERNAL_V4 = [
  `0\\.${OCTET}\\.${OCTET}\\.${OCTET}`, `127\\.${OCTET}\\.${OCTET}\\.${OCTET}`, `10\\.${OCTET}\\.${OCTET}\\.${OCTET}`,
  `172\\.(?:1[6-9]|2[0-9]|3[01])\\.${OCTET}\\.${OCTET}`, `192\\.168\\.${OCTET}\\.${OCTET}`, `169\\.254\\.${OCTET}\\.${OCTET}`,
  `100\\.(?:6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\\.${OCTET}\\.${OCTET}`,
].join('|');
const INTERNAL_ORIGIN = `^https://(?:${INTERNAL_V4}|(?:[a-z0-9.-]*\\.)?(?:localhost|local|home\\.arpa|internal))${PORT}$`;
// validEntry (src:225-234).
const validEntry = (id: string) => and(
  re(id, String.raw`^[A-Za-z0-9._~!$&'()+,;=@/-]{1,512}$`), not(re(id, '^/')), not(re(id, '/$')), not(re(id, '//')),
  not(re(id, String.raw`(?:^|/)\.{1,2}(?:/|$)`)),
);
// validEndpointPath (src:314-323).
const SEGMENT = String.raw`(?!\.{1,2}(?:/|$))(?::[A-Za-z][A-Za-z0-9_]*|[A-Za-z0-9._~!$&'()*+,;=:@_-]+)`;
const ENDPOINT_PATH = `^(?=[^]{1,2048}$)/(?:${SEGMENT}(?:/${SEGMENT})*)?$`;
// plainWords / plainList (src:155-162) over the JSON encoding of the value: one unit per UTF-16 code
// unit; control characters and lone surrogates arrive as JSON escapes, which are refused.
const BANNED = String.raw`\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff`;
const unit = (noSpace: boolean) => String.raw`(?:[^"\\${BANNED}\ud800-\udfff${noSpace ? String.raw`\s` : ''}]|\\["\\]|[\ud800-\udbff](?=[\udc00-\udfff])|(?<=[\ud800-\udbff])[\udc00-\udfff])`;
const plainItem = (max: number) => `"(?:${unit(true)}|${unit(true)}${unit(false)}{0,${max - 2}}${unit(true)})"`;
const plainWords = (jsonId: string, max: number) => re(jsonId, `^${plainItem(max)}$`);
const DUPLICATE_ITEM = String.raw`(?:^|\n)("(?:[^"\\\n]|\\.)*"\n)(?:[^]*\n)?\1`;
const plainList = (itemsId: string, max: number) => and(re(itemsId, `^(?:${plainItem(max)}\\n){1,32}$`), not(re(itemsId, DUPLICATE_ITEM)));

// ---------------------------------------------------------------- objects (shape of each subject)
export const clientRuntimeDescriptor = defineObject({
  apiName: 'ClientRuntimeDescriptor', displayName: 'Client runtime descriptor', pluralDisplayName: 'Client runtime descriptors',
  description: 'kotoba.app.client-runtime.v1 descriptor as one admission subject (draft before ledger fixing).',
  primaryKeyPropertyApiName: 'descriptorId', titlePropertyApiName: 'descriptorId',
  properties: {
    descriptorId: { type: 'string' }, schema: { type: 'string' }, target: { type: 'string' }, profile: { type: 'string' },
    entry: { type: 'string' }, localStateAdapter: { type: 'string' }, localStateSchema: { type: 'string' },
    localStateVersion: { type: 'double' }, verdict: { type: 'string' },
  },
});
export const clientRuntimeWorker = defineObject({
  apiName: 'ClientRuntimeWorker', displayName: 'Client runtime worker', pluralDisplayName: 'Client runtime workers',
  description: 'One entry of `workers`, in input order.',
  primaryKeyPropertyApiName: 'workerKey', titlePropertyApiName: 'workerKey',
  properties: { workerKey: { type: 'string' }, id: { type: 'string' }, entry: { type: 'string' }, protocol: { type: 'string' } },
});
export const clientRuntimeOperation = defineObject({
  apiName: 'ClientRuntimeOperation', displayName: 'Client runtime operation', pluralDisplayName: 'Client runtime operations',
  description: 'One entry of `operations`, in input order; selector = JSON [capability, service, operation].',
  primaryKeyPropertyApiName: 'operationKey', titlePropertyApiName: 'selector',
  properties: {
    operationKey: { type: 'string' }, selector: { type: 'string' }, capability: { type: 'string' }, service: { type: 'string' },
    operation: { type: 'string' }, consent: { type: 'string' }, endpointOrigin: { type: 'string' },
  },
});
export const clientRuntimeDisclosure = defineObject({
  apiName: 'ClientRuntimeDisclosure', displayName: 'Client runtime disclosure', pluralDisplayName: 'Client runtime disclosures',
  description: 'An operation `disclosure` (KOTOBA-159 finding 9).',
  primaryKeyPropertyApiName: 'disclosureKey', titlePropertyApiName: 'recipient',
  properties: {
    disclosureKey: { type: 'string' }, recipient: { type: 'string' }, country: { type: 'string' }, purpose: { type: 'string' },
    frequency: { type: 'string' },
  },
});

function action(apiName: string, displayName: string, description: string, objectType: { apiName: string }, keyProperty: string,
  parameters: ReturnType<typeof param>[], validation: ReturnType<typeof rule>[]) {
  return defineAction({
    apiName, displayName, description, status: 'experimental',
    parameters,
    validation,
    entities: { affectedObjectTypes: [objectType.apiName], affectedInterfaceTypes: [], affectedLinkTypes: [], typeGroups: [] },
    rules: [{ type: 'addObjectRule', addObjectRule: { objectTypeId: objectType.apiName, propertyValues: { [keyProperty]: { type: 'parameterId', parameterId: parameters[0].id } }, structFieldValues: {} } }],
  } as never);
}

const OPS = { field: 'operations' };

// ---------------------------------------------------------------- disclosure (R08.disclosure.*)
const DISCLOSURE_KEYS = String.raw`^("confirmCondition";)?"country";("country-name";)?("countryStatus";)?"data";("foreign-info-url";)?"frequency";("note";)?"purpose";"recipient";"special-care";("special-care-kinds";)?("withdrawal";)?$`;
const pending = eq('countryStatus', 'pending');
const foreign = and(not(pending), not(eq('country', 'JP')));
const special = eq('specialCare', true);
const withdrawalRequired = or(not(eq('frequency', 'one-time')), has('keys', 'withdrawal'));
const iff = (a: Cond, b: Cond) => or(and(a, b), and(not(a), not(b)));
export const admitDisclosure = action('admit-client-runtime-disclosure', 'Admit disclosure',
  'clientDisclosureProblems (src:168-202). Each failing rule adds its code to `details`, in rule order.',
  clientRuntimeDisclosure, 'disclosureKey', [
    param('disclosureKey', 'subject', 'json'),
    param('subjectType', 'subject', 'type'),
    param('keys', 'subject', 'keys'),
    param('countryStatus', 'subject', 'string', ['countryStatus']),
    param('country', 'subject', 'string', ['country']),
    param('countryType', 'subject', 'type', ['country']),
    param('specialCare', 'subject', 'boolean', ['special-care']),
    param('specialCareType', 'subject', 'type', ['special-care']),
    param('frequency', 'subject', 'string', ['frequency']),
    param('noteJson', 'subject', 'json', ['note']),
    param('recipientJson', 'subject', 'json', ['recipient']),
    param('confirmConditionJson', 'subject', 'json', ['confirmCondition']),
    param('dataItems', 'subject', 'items', ['data']),
    param('specialCareKindsItems', 'subject', 'items', ['special-care-kinds']),
    param('purposeJson', 'subject', 'json', ['purpose']),
    param('withdrawalJson', 'subject', 'json', ['withdrawal']),
    param('countryNameJson', 'subject', 'json', ['country-name']),
  ], [
    rule('R08.disclosure.missing', eq('subjectType', 'object'), { kind: 'detail', emit: 'missing-disclosure', onFail: 'stop-subject', source: 'src:169' }),
    rule('R08.disclosure.keys', and(
      re('keys', DISCLOSURE_KEYS),
      or(has('keys', 'withdrawal'), not(withdrawalRequired)),
      iff(special, has('keys', 'special-care-kinds')),
      iff(foreign, has('keys', 'country-name')),
      iff(foreign, has('keys', 'foreign-info-url')),
      or(not(has('keys', 'confirmCondition')), pending),
    ), { kind: 'detail', emit: 'invalid-disclosure-keys', source: 'src:170-179' }),
    rule('R08.disclosure.note', or(not(has('keys', 'note')), plainWords('noteJson', 200)), { kind: 'detail', emit: 'invalid-note', source: 'src:182' }),
    rule('R08.disclosure.note-pending', or(not(pending), plainWords('noteJson', 200)), { kind: 'detail', emit: 'invalid-note', source: 'src:183' }),
    rule('R08.disclosure.recipient', plainWords('recipientJson', 120), { kind: 'detail', emit: 'invalid-recipient', source: 'src:184' }),
    rule('R08.disclosure.country-status', or(not(has('keys', 'countryStatus')), oneOf('countryStatus', ['pending', 'confirmed'])), { kind: 'detail', emit: 'invalid-country-status', source: 'src:185' }),
    rule('R08.disclosure.country-pending', or(not(pending), eq('countryType', 'null')), { kind: 'detail', emit: 'invalid-country', source: 'src:188' }),
    rule('R08.disclosure.confirm-condition', or(not(pending), plainWords('confirmConditionJson', 200)), { kind: 'detail', emit: 'invalid-confirm-condition', source: 'src:189' }),
    rule('R08.disclosure.country', or(pending, re('country', '^[A-Z]{2}$')), { kind: 'detail', emit: 'invalid-country', source: 'src:190' }),
    rule('R08.disclosure.data', plainList('dataItems', 80), { kind: 'detail', emit: 'invalid-data', source: 'src:191' }),
    rule('R08.disclosure.special-care', eq('specialCareType', 'boolean'), { kind: 'detail', emit: 'invalid-special-care', source: 'src:192' }),
    rule('R08.disclosure.special-care-kinds', or(not(special), plainList('specialCareKindsItems', 60)), { kind: 'detail', emit: 'invalid-special-care-kinds', source: 'src:193' }),
    rule('R08.disclosure.purpose', plainWords('purposeJson', 120), { kind: 'detail', emit: 'invalid-purpose', source: 'src:194' }),
    rule('R08.disclosure.frequency', oneOf('frequency', ['one-time', 'continuous']), { kind: 'detail', emit: 'invalid-frequency', source: 'src:195' }),
    rule('R08.disclosure.withdrawal', or(not(withdrawalRequired), plainWords('withdrawalJson', 120)), { kind: 'detail', emit: 'invalid-withdrawal', source: 'src:196' }),
    rule('R08.disclosure.country-name', or(not(foreign), plainWords('countryNameJson', 60)), { kind: 'detail', emit: 'invalid-country-name', source: 'src:198' }),
    rule('GAP.disclosure.foreign-info-url', not(foreign), { kind: 'gap', onFail: 'stop-subject', source: 'src:199, 163-166 validHttpsUrl (URL href canonicalization)' }),
  ]);

// ---------------------------------------------------------------- operation (R06–R09 per element)
const OPERATION_KEYS = String.raw`^("artifact";)?"capability";"consent";("content-type";)?"data-categories";("disclosure";)?"endpoint";("max-request-bytes";)?("max-response-bytes";)?"operation";("redirect-origins";)?("request-body";)?("response-body";)?("scope";)?"service";("timeout-ms";)?$`;
const opObj = and(eq('subjectType', 'object'), eq('endpointType', 'object'));
const selector = { ...OPS, selector: '$selector' };
export const admitOperation = action('admit-client-runtime-operation', 'Admit operation',
  'One `operations` entry (src:784-882), in input order.',
  clientRuntimeOperation, 'operationKey', [
    param('operationKey', 'subject', 'json'),
    param('subjectType', 'subject', 'type'),
    param('keys', 'subject', 'keys'),
    param('endpointType', 'subject', 'type', ['endpoint']),
    param('endpointKeys', 'subject', 'keys', ['endpoint']),
    param('origin', 'subject', 'string', ['endpoint', 'origin']),
    param('path', 'subject', 'string', ['endpoint', 'path']),
    param('method', 'subject', 'string', ['endpoint', 'method']),
    param('browserActionJson', 'subject', 'json', ['endpoint', 'browser-action']),
    param('browserAction', 'subject', 'string', ['endpoint', 'browser-action']),
    param('recipient', 'subject', 'string', ['endpoint', 'recipient']),
    param('scope', 'subject', 'string', ['scope']),
    param('capability', 'subject', 'string', ['capability']),
    param('capabilityJson', 'subject', 'json', ['capability']),
    param('serviceJson', 'subject', 'json', ['service']),
    param('operationJson', 'subject', 'json', ['operation']),
    param('dataCategoriesItems', 'subject', 'items', ['data-categories']),
    param('consent', 'subject', 'string', ['consent']),
    param('selector', 'computed', 'selector'),
    param('requested', 'config', 'list', ['requested']),
    param('appOrigins', 'config', 'list', ['origins']),
    param('priorSelectors', 'acc', 'list', ['selectors']),
  ], [
    rule('R06.generic-origin', not(and(opObj, re('origin', String.raw`[*?{}<>\s]`))), { emit: { ...OPS, error: 'generic-network-endpoint' }, onFail: 'stop-subject', source: 'src:785-788, 445' }),
    rule('GAP.endpoint.path-params-or-routes', not(and(opObj, re('endpointKeys', '(?:^|;)"(?:path-params|routes)";'))), { kind: 'gap', onFail: 'stop-subject', source: 'src:443-452, 785 path-params / routes' }),
    rule('R06.generic-path', not(and(opObj, re('path', '^(?:/:[A-Za-z][A-Za-z0-9_]*)+$'))), { emit: { ...OPS, error: 'generic-network-endpoint' }, onFail: 'stop-subject', source: 'src:785-788, 446-450' }),
    rule('GAP.transport', not(and(opObj, has('endpointKeys', 'transport'))), { kind: 'gap', onFail: 'stop-subject', source: 'src:789-800 ssh / https / native-process; src:409-416 libp2p / nearby' }),
    rule('R07.scope', not(and(eq('subjectType', 'object'), has('keys', 'scope'), not(eq('scope', 'lan')))), { emit: { ...OPS, error: 'invalid-scope' }, onFail: 'stop-subject', source: 'src:801-805' }),
    rule('GAP.scope-lan', not(and(eq('subjectType', 'object'), eq('scope', 'lan'))), { kind: 'gap', onFail: 'stop-subject', source: 'src:801, 818, 830, 837-843 scope "lan"' }),
    rule('R07.operation.keys', re('keys', OPERATION_KEYS), { emit: { ...OPS, error: 'invalid-operation' }, onFail: 'stop-subject', source: 'src:806-809' }),
    rule('R07.operation.capability', re('capabilityJson', NAME_JSON), { emit: { ...OPS, error: 'invalid-operation' }, onFail: 'stop-subject', source: 'src:810' }),
    rule('R07.operation.service', re('serviceJson', NAME_JSON), { emit: { ...OPS, error: 'invalid-operation' }, onFail: 'stop-subject', source: 'src:811' }),
    rule('R07.operation.operation', re('operationJson', NAME_JSON), { emit: { ...OPS, error: 'invalid-operation' }, onFail: 'stop-subject', source: 'src:812' }),
    rule('R07.operation.data-categories', and(re('dataCategoriesItems', `^(?:"${NAME}"\\n){0,32}$`), not(re('dataCategoriesItems', DUPLICATE_ITEM))), { emit: { ...OPS, error: 'invalid-operation' }, onFail: 'stop-subject', source: 'src:813-816' }),
    rule('R07.operation.consent', eq('consent', 'each-operation'), { emit: { ...OPS, error: 'invalid-operation' }, onFail: 'stop-subject', source: 'src:825' }),
    rule('GAP.operation.artifact-or-redirects', not(re('keys', '(?:^|;)"(?:artifact|redirect-origins)";')), { kind: 'gap', onFail: 'stop-subject', source: 'src:819-824 artifact / redirect-origins shape' }),
    rule('GAP.origin.punycode', not(re('origin', String.raw`^https://(?:[a-z0-9.-]*\.)?xn--`)), { kind: 'gap', onFail: 'stop-subject', source: 'src:236-239 URL host IDNA' }),
    rule('R07.operation.endpoint', and(
      or(
        and(re('endpointKeys', '^"browser-action";"origin";$'), validOrigin('origin'), re('browserActionJson', NAME_JSON)),
        and(re('endpointKeys', '^"browser-action";"recipient";$'), eq('recipient', 'user-selected-app'), re('browserActionJson', NAME_JSON)),
        and(re('endpointKeys', '^"browser-action";"recipient";$'), eq('recipient', 'browser-selected-push-provider'),
          oneOf('browserAction', ['request-notification-permission', 'create-push-subscription', 'remove-push-subscription'])),
        and(re('endpointKeys', '^"method";"origin";"path";$'), validOrigin('origin'), oneOf('method', ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']), re('path', ENDPOINT_PATH)),
      ),
      not(re('origin', RESERVED_ORIGIN)),
    ), { emit: { ...OPS, error: 'invalid-operation' }, onFail: 'stop-subject', source: 'src:818, 407-441' }),
    rule('R07.internal-address', not(re('origin', INTERNAL_ORIGIN)), { emit: { ...selector, error: 'internal-address-requires-lan-scope' }, onFail: 'stop-subject', source: 'src:829-833, 111-134' }),
    rule('R08.disclosure', TRUE, { kind: 'delegate', delegate: { action: 'admit-client-runtime-disclosure', path: ['disclosure'] },
      emit: { ...OPS, error: 'invalid-disclosure', selector: '$selector', details: '$details' }, source: 'src:834-837' }),
    rule('R08.duplicate-operation', not(inParam('selector', 'priorSelectors')), { emit: { ...OPS, error: 'duplicate-operation' },
      accumulate: { acc: 'selectors', param: 'selector' }, source: 'src:845-846' }),
    rule('R08.capability-not-requested', inParam('capability', 'requested'), { emit: { ...selector, error: 'capability-not-requested' }, source: 'src:847-849' }),
    rule('R08.service-origin-is-app-origin', not(inParam('origin', 'appOrigins')), { emit: { ...selector, error: 'service-origin-is-app-origin' }, source: 'src:850-854' }),
    rule('GAP.operation.body', not(re('keys', '(?:^|;)"(?:request-body|max-request-bytes|content-type|response-body|max-response-bytes|timeout-ms)";')), { kind: 'gap', onFail: 'stop-subject', source: 'src:868-875, 962-978 body declaration' }),
    rule('R09.generic-network-capability', not(eq('capability', 'net/http-post')), { emit: { ...selector, error: 'generic-network-capability' }, source: 'src:880-882' }),
  ]);

// ---------------------------------------------------------------- worker (R03 per element)
export const admitWorker = action('admit-client-runtime-worker', 'Admit worker', 'One `workers` entry (src:750-761), in input order.',
  clientRuntimeWorker, 'workerKey', [
    param('workerKey', 'subject', 'json'),
    param('keys', 'subject', 'keys'),
    param('idJson', 'subject', 'json', ['id']),
    param('id', 'subject', 'string', ['id']),
    param('entry', 'subject', 'string', ['entry']),
    param('protocolJson', 'subject', 'json', ['protocol']),
    param('priorIds', 'acc', 'list', ['workerIds']),
  ], [
    rule('R03.worker', and(re('keys', '^"entry";"id";"protocol";$'), re('idJson', NAME_JSON), validEntry('entry'), re('protocolJson', NAME_JSON)),
      { emit: { field: 'workers', error: 'invalid-worker' }, onFail: 'stop-subject', source: 'src:752-756' }),
    rule('R03.duplicate-worker-id', not(inParam('id', 'priorIds')), { emit: { field: 'workers', error: 'duplicate-worker-id' },
      accumulate: { acc: 'workerIds', param: 'id' }, source: 'src:758-759' }),
  ]);

// ---------------------------------------------------------------- descriptor (R01–R06 root)
const RUNTIME_KEYS = '^"entry";("host-local";)?"local-state";"operations";"profile";"schema";"target";("workers";)?$';
export const admitClientRuntime = action('admit-client-runtime', 'Admit client runtime',
  'clientRuntimeProblems(runtime, requestedCapabilities, appOrigins) (src:726-886). Empty diagnostics = allow.',
  clientRuntimeDescriptor, 'descriptorId', [
    param('descriptorId', 'subject', 'json'),
    param('subjectType', 'subject', 'type'),
    param('keys', 'subject', 'keys'),
    param('schema', 'subject', 'string', ['schema']),
    param('target', 'subject', 'string', ['target']),
    param('profile', 'subject', 'string', ['profile']),
    param('entry', 'subject', 'string', ['entry']),
    param('workersType', 'subject', 'type', ['workers']),
    param('localStateKeys', 'subject', 'keys', ['local-state']),
    param('localStateAdapter', 'subject', 'string', ['local-state', 'adapter']),
    param('localStateSchemaJson', 'subject', 'json', ['local-state', 'schema']),
    param('localStateVersionType', 'subject', 'type', ['local-state', 'version']),
    param('localStateVersion', 'subject', 'number', ['local-state', 'version']),
    param('operationsType', 'subject', 'type', ['operations']),
  ], [
    rule('R01.shape', eq('subjectType', 'object'), { emit: { field: 'client-runtime', error: 'invalid-shape' }, onFail: 'stop-all', source: 'src:730' }),
    rule('R02.keys', re('keys', RUNTIME_KEYS), { emit: { field: 'client-runtime', error: 'invalid-keys' }, source: 'src:731-735' }),
    rule('R02.schema', eq('schema', 'kotoba.app.client-runtime.v1'), { emit: { field: 'schema', error: 'invalid-schema' }, source: 'src:736-738' }),
    rule('R02.target', oneOf('target', ['browser', 'desktop-tauri']), { emit: { field: 'target', error: 'invalid-target' }, source: 'src:741, 1874' }),
    rule('R02.profile', oneOf('profile', ['trusted-page-v1', 'restricted-wasm-v1']), { emit: { field: 'profile', error: 'invalid-profile' }, source: 'src:742-744' }),
    rule('R02.entry', validEntry('entry'), { emit: { field: 'entry', error: 'invalid-entry' }, source: 'src:745, 225-234' }),
    rule('R03.workers', or(eq('workersType', 'absent'), eq('workersType', 'array')), { emit: { field: 'workers', error: 'invalid-workers' }, source: 'src:747-749' }),
    rule('R03.each-worker', eq('workersType', 'array'), { kind: 'each', each: { action: 'admit-client-runtime-worker', path: ['workers'] }, source: 'src:750-761' }),
    rule('GAP.host-local', not(has('keys', 'host-local')), { kind: 'gap', onFail: 'stop-subject', source: 'src:766-768, 907-958 clientHostLocalProblems' }),
    rule('R05.local-state', and(
      re('localStateKeys', '^"adapter";"schema";"version";$'),
      oneOf('localStateAdapter', ['memory', 'indexeddb', 'opfs', 'localstorage']),
      re('localStateSchemaJson', NAME_JSON),
      eq('localStateVersionType', 'integer'),
      cmp('localStateVersion', 'GREATER_THAN_EQUALS', sv(1)),
      cmp('localStateVersion', 'LESS_THAN_EQUALS', sv(9007199254740991)),
    ), { emit: { field: 'local-state', error: 'invalid-local-state' }, source: 'src:770-777' }),
    rule('R06.operations', eq('operationsType', 'array'), { emit: { field: 'operations', error: 'invalid-operations' }, source: 'src:779-780' }),
    rule('R06.each-operation', eq('operationsType', 'array'), { kind: 'each', each: { action: 'admit-client-runtime-operation', path: ['operations'] }, source: 'src:784-882' }),
  ]);

export const ROOT_ACTION = 'admit-client-runtime';
