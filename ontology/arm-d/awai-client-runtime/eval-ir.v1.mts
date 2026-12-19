// Arm D declarative input 2/2 (AWAI-4320, item 839): versioned declarative evaluation IR.
// Draft before the rule ledger is fixed (AwaiSpec decisions msg_31b7b6fa6ce9 / msg_a449d3c66e4d, review msg_1d402d2ce85d).
//
// ontology.mts holds the type constraints and predicates (OSDK conditions). This IR is separate from
// them and says how predicates are evaluated against one JSON input:
//   - subjects:       one per action; the entry subject is the descriptor, nested subjects are reached by
//                     `each`, `delegate` and `evaluate` projections;
//   - order:          `steps` array order (never a sort of numeric keys); elements in input order;
//   - conditions:     and/or evaluate left to right and stop at the first deciding operand; a binding is
//                     projected when a condition first reads it (so a nested evaluation runs only where the
//                     contract reaches it);
//   - short-circuit:  per step, 'none' | 'current-element' | 'whole-evaluation';
//   - delegation:     the delegated subject's details and how they become diagnostics or details;
//   - accumulation:   membership check against the set, then the update ('after-check');
//   - entry:          the common entry (`input`) runs first; its first failing check is the whole result;
//   - exceptions:     a `throw` step, or a projection with `throwsAt`, ends the whole evaluation with an
//                     exception outcome (the contract throws there); partial diagnostics are not returned;
//   - selector:       computed as a JSON array of declared fields.
// The IR is data: no evaluator ships with Arm D. The Node verifier in this directory is an independent
// confirmation tool. Results computed with this IR are not executions of Foundry-native conditions.
//
// References are relative to lib/kotoba.wasmWebcomponent/docs/ at kotoba@3ce4e9f8:
// `client-runtime.md:N` (canonical text) and `../src/kotoba-client-runtime.js:N` (`js:N`).

export type ShortCircuit = 'none' | 'current-element' | 'whole-evaluation';
export type Segment = string | { binding: string };
export type As =
  | 'type' | 'string' | 'number' | 'integer' | 'boolean' | 'json' | 'canonical' | 'to-string' | 'keys' | 'items'
  | 'canonical-items' | 'set-items' | 'count' | 'url' | 'url-items' | 'list' | 'nonempty-string-list';
export type UrlComponent = 'href' | 'origin' | 'protocol' | 'username' | 'password' | 'hostname' | 'port';
export type Projection =
  | { from: 'subject' | 'parent' | 'root' | 'config' | 'accumulator'; path: Segment[]; as: As;
      filter?: 'nonempty-string'; where?: { path: string[]; equals: string }; field?: string[]; append?: string[]; skip?: number;
      index?: number; matching?: string; capture?: string; component?: UrlComponent; components?: UrlComponent[]; throwsAt?: string }
  | { from: 'selector'; of?: 'parent' }
  | { from: 'evaluate'; subject: string; base?: 'subject' | 'parent'; path: Segment[]; over: 'value' | 'elements' | 'entries';
      skip?: number; append?: string[]; as: 'valid' }
  | { from: 'concat'; separator: string; parts: Projection[] };
export type Diagnostic = { field: string; error: string; selector?: 'current-selector'; details?: 'delegated' };
export type DelegateProjection =
  | { into: 'details'; emit: Diagnostic; order: 'delegated-detail-order'; emitWhen: 'non-empty' }
  | { into: 'error'; pick: 'first'; emit: { field: string; selector?: 'current-selector' | { when: string } }; emitWhen: 'non-empty' }
  | { into: 'errors'; emit: { field: string } }
  | { into: 'own-details'; pick: 'first' };
export type Step =
  | { kind: 'check'; rule: string; predicate: string; onFalse: { emit: Diagnostic; shortCircuit: ShortCircuit };
      accumulator?: { name: string; value: string; update: 'after-check' } }
  | { kind: 'detail'; rule: string; predicate: string; onFalse: { detail: string; shortCircuit: ShortCircuit } }
  | { kind: 'each'; rule: string; predicate: string; path: string[]; subject: string; order: 'input-order' }
  | { kind: 'delegate'; rule: string; when?: string; path: string[]; over: 'value' | 'elements'; subject: string;
      projection: DelegateProjection; shortCircuit: ShortCircuit }
  | { kind: 'throw'; rule: string; predicate: string; onFalse: { exception: 'TypeError'; at: string } };
export type Subject = { action: string; key: string; bindings: Record<string, Projection>; steps: Step[] };
export type EntryCheck = { order: number; check: string; field: 'input' | 'config'; error: string };
export type EvalIr = {
  schema: 'awai.arm-d.eval-ir.v1';
  status: string;
  contract: { repository: string; commit: string; canonical: string; referenceBase: string };
  ontology: { file: string; namespace: string; predicateTypeClass: string; applied: false; derivedLists: string };
  input: {
    source: string;
    checks: EntryCheck[];
    stop: 'first-failure';
    result: { verdict: 'reject-input'; diagnostics: 'exactly the one failing check'; validator: 'not-invoked' };
    duplicateKeys: { depth: 'every object at every depth'; compare: string };
    numbers: 'ECMAScript JSON.parse double';
    configElements: string;
  };
  exception: {
    source: string; verdict: 'exception'; compare: ['class', 'pinned-js-site']; notCompared: string[]; diagnostics: string;
    record: { field: 'client-runtime'; error: 'contract-exception' }; knownSites: { at: string; expression: string }[]; unknownSite: string;
  };
  projections: Record<string, string>;
  selector: { encoding: 'json-array'; fields: string[][] };
  accumulators: Record<string, { scope: 'evaluation'; initial: []; element: 'string' }>;
  verdict: { 'reject-input': string; allow: string; refuse: string; exception: string };
  sideEffects: { observedBy: 'external-evaluator'; osdkWriteActions: 'never-applied' };
  evidence: string;
  entry: string;
  subjects: Record<string, Subject>;
};

// ------------------------------------------------------------------ builders
type Opts = Omit<Extract<Projection, { from: 'subject' }>, 'from' | 'path' | 'as'>;
const s = (path: Segment[], as: As, o: Opts = {}): Projection => ({ from: 'subject', path, as, ...o });
const par = (path: Segment[], as: As, o: Opts = {}): Projection => ({ from: 'parent', path, as, ...o });
const root = (path: string[], as: As): Projection => ({ from: 'root', path, as });
const cfg = (path: string[], as: As, o: Opts = {}): Projection => ({ from: 'config', path, as, ...o });
const ev = (subject: string, path: Segment[], over: 'value' | 'elements' | 'entries', o: { skip?: number; append?: string[]; base?: 'subject' | 'parent' } = {}): Projection =>
  ({ from: 'evaluate', subject, path, over, ...o, as: 'valid' });
const cat = (separator: string, ...parts: Projection[]): Projection => ({ from: 'concat', separator, parts });
const url = (path: string[], component: UrlComponent) => s(path, 'url', { component });
const key = s([], 'json');
const appOrigins = cfg(['origins'], 'items', { filter: 'nonempty-string' });
const OPS = 'operations';
const PLACEHOLDER = '^":[A-Za-z][A-Za-z0-9_]*"$';

const check = (rule: string, emit: Diagnostic, shortCircuit: ShortCircuit = 'none', predicate = rule): Step =>
  ({ kind: 'check', rule, predicate, onFalse: { emit, shortCircuit } });
const invalidOperation = (rule: string) => check(rule, { field: OPS, error: 'invalid-operation' }, 'current-element');
const detail = (rule: string, code: string, shortCircuit: ShortCircuit = 'none'): Step =>
  ({ kind: 'detail', rule, predicate: rule, onFalse: { detail: code, shortCircuit } });
const first = (rule: string, code: string) => detail(rule, code, 'current-element'); // a step of a function that returns its first problem
const ownFirst = (rule: string, path: string[], subject: string, over: 'value' | 'elements' = 'value', when?: string, shortCircuit: ShortCircuit = 'current-element'): Step =>
  ({ kind: 'delegate', rule, ...(when ? { when } : {}), path, over, subject, projection: { into: 'own-details', pick: 'first' }, shortCircuit });
const transport = (leaf: string, subject: string): Step => ({
  kind: 'delegate', rule: leaf, when: `${leaf}.applies`, path: [], over: 'value', subject,
  projection: { into: 'error', pick: 'first', emit: { field: OPS, selector: { when: 'R06.transport.selector' } }, emitWhen: 'non-empty' }, shortCircuit: 'current-element',
});
// sshCommandProblem steps (js:1932-1950) and the code each yields in its caller.
const commandSteps = (prefix: string, code: (c: string) => string) => [
  first(`${prefix}.shape`, code('invalid-ssh-command')), first(`${prefix}.program`, code('invalid-ssh-command')),
  first(`${prefix}.indirect`, code('indirect-ssh-program')), first(`${prefix}.args`, code('invalid-ssh-command')),
  first(`${prefix}.unique-placeholders`, code('invalid-ssh-command')), first(`${prefix}.constrained`, code('unbounded-ssh-command')),
  first(`${prefix}.arg-params`, code('unbounded-ssh-command')),
];
const commandBindings = (append?: string[]) => ({
  idString: s(['id'], 'to-string', { throwsAt: 'js:1934' }), argvType: s(['argv'], 'type'),
  argvItems: s(['argv'], 'items', append ? { append } : {}), argv0: s(['argv'], 'string', { index: 0, ...(append ? { append } : {}) }),
});
const argParamBindings = (append?: string[]) => ({
  argParamsType: s(['arg-params'], 'type'), argParamsCountNum: s(['arg-params'], 'count'),
  placeholderCountNum: s(['argv'], 'count', { skip: 1, matching: PLACEHOLDER, ...(append ? { append } : {}) }),
  placeholdersValid: ev('ssh-placeholder', ['argv'], 'elements', { skip: 1, ...(append ? { append } : {}) }),
});
const ruleBindings = { keys: s([], 'keys'), enumItems: s(['enum'], 'items'), charsetKey: s(['charset'], 'to-string', { throwsAt: 'js:275' }),
  minLengthInt: s(['min-length'], 'integer'), maxLengthInt: s(['max-length'], 'integer') };
const node = (action: string, bindings: Record<string, Projection>, steps: Step[]): Subject => ({ action, key: 'nodeKey', bindings: { nodeKey: key, ...bindings }, steps });

export const evalIr: EvalIr = {
  schema: 'awai.arm-d.eval-ir.v1',
  status: 'draft before rule-ledger fixing; AwaiSpec semantic approval pending',
  contract: {
    repository: 'kotoba-lang/kotoba',
    commit: '3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16',
    canonical: 'lib/kotoba.wasmWebcomponent/docs/client-runtime.md',
    referenceBase: 'lib/kotoba.wasmWebcomponent/docs/',
  },
  ontology: { file: 'ontology.mts', namespace: 'com.awai.armd.', predicateTypeClass: 'armd.predicate', applied: false, derivedLists: 'derived/lists.json' },
  input: {
    source: 'AwaiSpec msg_7f4b55e4ce29: diff.md §5.1-5.2 adopted as the common entry of every arm (shared contract, not a D-only rule)',
    checks: [
      { order: 1, check: 'the bytes decode as UTF-8 (fatal; no replacement)', field: 'input', error: 'invalid-utf8' },
      { order: 2, check: 'the bytes do not begin with a byte order mark (EF BB BF)', field: 'input', error: 'byte-order-mark' },
      { order: 3, check: 'the text is one JSON value (the ECMAScript JSON.parse grammar)', field: 'input', error: 'invalid-json' },
      { order: 4, check: 'no object at any depth has two members with the same decoded key', field: 'input', error: 'duplicate-key' },
      { order: 5, check: 'config is an object with own keys requested and origins', field: 'config', error: 'missing-config-key' },
      { order: 6, check: 'config.requested is an array', field: 'config', error: 'invalid-requested' },
      { order: 7, check: 'config.origins is an array (a string is not read as one origin)', field: 'config', error: 'invalid-origins' },
    ],
    stop: 'first-failure',
    result: { verdict: 'reject-input', diagnostics: 'exactly the one failing check', validator: 'not-invoked' },
    duplicateKeys: { depth: 'every object at every depth', compare: 'the key string after JSON escape decoding, compared by UTF-16 code units (so "a" and "\\u0061" are the same key; no Unicode normalization)' },
    numbers: 'ECMAScript JSON.parse double',
    configElements: 'not coerced and not rejected at the entry: requested is used as Set members and origins keeps its non-empty strings (js:728-729, 782)',
  },
  exception: {
    source: 'AwaiSpec msg_7f4b55e4ce29: diff.md §5.3 adopted as an experimental fail-closed exception',
    verdict: 'exception',
    compare: ['class', 'pinned-js-site'],
    notCompared: ['line numbers of the arm implementation', 'exception message text'],
    diagnostics: 'none of the diagnostics collected before the exception is returned',
    record: { field: 'client-runtime', error: 'contract-exception' },
    knownSites: [
      { at: 'js:937', expression: "save['mime-types'].includes?.('application/octet-stream')" },
      { at: 'js:1934', expression: 'SSH_COMMAND_ID.test(command.id) (ToString)' },
      { at: 'js:275', expression: 'Object.hasOwn(PATH_PARAM_CHARSETS, rule.charset) (ToPropertyKey)' },
    ],
    unknownSite: 'an exception at any other site is also an exception verdict (rejected) and is reported separately as an implementation mismatch',
  },
  projections: {
    path: 'own data properties of records; a digit segment also indexes an array; {binding} is the string value of that binding of the current subject; anything else is absent',
    type: 'absent | null | boolean | integer | number | string | array | object',
    string: 'the string, else null', number: 'the number, else null', integer: 'the number when it is a safe integer, else null', boolean: 'the boolean, else null',
    json: 'JSON.stringify, null when absent', canonical: 'canonical JSON (js:695-700): keys sorted by code unit, no spaces; null when absent',
    'to-string': 'ECMAScript ToString / ToPropertyKey of the value (null when absent); an object with an own `toString` property throws a TypeError at `throwsAt`',
    keys: 'own keys of a record, sorted by code unit, each JSON-encoded and terminated with ";"; null when not a record',
    items: 'each element of an array (after `append`, `skip`, `filter`, `field`) JSON-encoded (absent: undefined) and terminated with "\\n"; null when not an array',
    'canonical-items': 'as items, with canonical JSON', 'set-items': 'as items, but a record or array element is a token unique to its position (ECMAScript Set identity); absent is undefined',
    count: 'number of own keys of a record, or of array elements whose JSON matches `matching`; null otherwise',
    url: 'the WHATWG URL Standard parse of a string; `component` of the result, or null when it is not a string or does not parse',
    'url-items': 'as items, each element replaced by the JSON array of its `components` (null when it does not parse)',
    list: 'the array (config and accumulators only)', 'nonempty-string-list': 'the non-empty string elements (js:728-729)',
    append: 'the array with the value at `append` (relative to the subject) added when the base is an array and that value is present',
    capture: 'group 1 of `capture` on a string, else null', where: 'keep elements whose value at `where.path` equals `where.equals` (records along the path)',
    evaluate: 'run `subject` on the value (value), on each element in order (elements), or on each own entry {key, value} in order (entries); true when no subject reports a detail, stopping at the first that does; null when the container is not an array (elements) or a record (entries). The parent of an element is the record that holds the container.',
    concat: 'the parts joined with `separator`; a null part is the empty string',
  },
  selector: { encoding: 'json-array', fields: [['capability'], ['service'], ['operation']] },
  accumulators: {
    workerIds: { scope: 'evaluation', initial: [], element: 'string' },
    selectors: { scope: 'evaluation', initial: [], element: 'string' },
  },
  verdict: {
    'reject-input': 'a common-entry check failed: one diagnostic {field, error} of input.checks; the validator is not invoked',
    allow: 'no exception and the diagnostic array is empty',
    refuse: 'no exception and the diagnostic array is not empty',
    exception: 'a throw step or a throwing projection was reached: the result is the exception class and pinned site, with the one record diagnostic of `exception.record` (see `exception`)',
  },
  sideEffects: { observedBy: 'external-evaluator', osdkWriteActions: 'never-applied' },
  evidence: 'Results computed with this IR are not executions of Foundry-native conditions and must not be cited as such.',
  entry: 'descriptor',
  subjects: {
    descriptor: {
      action: 'admit-client-runtime', key: 'descriptorId',
      bindings: {
        descriptorId: key, subjectType: s([], 'type'), keys: s([], 'keys'), schema: s(['schema'], 'string'),
        target: s(['target'], 'string'), profile: s(['profile'], 'string'), entry: s(['entry'], 'string'), workersType: s(['workers'], 'type'),
        localStateKeys: s(['local-state'], 'keys'), localStateAdapter: s(['local-state', 'adapter'], 'string'),
        localStateSchemaJson: s(['local-state', 'schema'], 'json'), localStateVersionType: s(['local-state', 'version'], 'type'),
        localStateVersionNum: s(['local-state', 'version'], 'number'), operationsType: s(['operations'], 'type'),
        updatePackagesItems: s(['operations'], 'set-items', { where: { path: ['endpoint', 'transport'], equals: 'https' }, field: ['endpoint', 'package-id'] }),
        updateKeysItems: s(['operations'], 'canonical-items', { where: { path: ['endpoint', 'transport'], equals: 'https' }, field: ['endpoint', 'publisher-key'] }),
        updatePlatformsItems: s(['operations'], 'canonical-items', { where: { path: ['endpoint', 'transport'], equals: 'https' }, field: ['endpoint', 'platforms'] }),
      },
      steps: [
        check('R01.shape', { field: 'client-runtime', error: 'invalid-shape' }, 'whole-evaluation'),
        check('R02.keys', { field: 'client-runtime', error: 'invalid-keys' }),
        check('R02.schema', { field: 'schema', error: 'invalid-schema' }),
        check('R02.target', { field: 'target', error: 'invalid-target' }),
        check('R02.profile', { field: 'profile', error: 'invalid-profile' }),
        check('R02.entry', { field: 'entry', error: 'invalid-entry' }),
        check('R03.workers', { field: 'workers', error: 'invalid-workers' }),
        { kind: 'each', rule: 'R03.each-worker', predicate: 'R03.workers-is-array', path: ['workers'], subject: 'worker', order: 'input-order' },
        { kind: 'delegate', rule: 'R04.host-local', when: 'R04.host-local.present', path: ['host-local'], over: 'value', subject: 'host-local',
          projection: { into: 'errors', emit: { field: 'host-local' } }, shortCircuit: 'none' },
        check('R05.local-state', { field: 'local-state', error: 'invalid-local-state' }),
        check('R06.operations', { field: OPS, error: 'invalid-operations' }),
        { kind: 'each', rule: 'R06.each-operation', predicate: 'R06.operations', path: ['operations'], subject: 'operation', order: 'input-order' },
        check('R09.update-set', { field: OPS, error: 'update-operations-disagree' }),
      ],
    },
    worker: {
      action: 'admit-client-runtime-worker', key: 'workerKey',
      bindings: {
        workerKey: key, keys: s([], 'keys'), idJson: s(['id'], 'json'), id: s(['id'], 'string'), entry: s(['entry'], 'string'),
        protocolJson: s(['protocol'], 'json'), priorIdsList: { from: 'accumulator', path: ['workerIds'], as: 'list' },
      },
      steps: [
        check('R03.worker', { field: 'workers', error: 'invalid-worker' }, 'current-element'),
        { kind: 'check', rule: 'R03.duplicate-worker-id', predicate: 'R03.duplicate-worker-id',
          onFalse: { emit: { field: 'workers', error: 'duplicate-worker-id' }, shortCircuit: 'none' },
          accumulator: { name: 'workerIds', value: 'id', update: 'after-check' } },
      ],
    },
    'host-local': node('admit-client-runtime-host-local', {
      keys: s([], 'keys'), schema: s(['schema'], 'string'), appId: s(['app-id'], 'string'), callsItems: s(['calls'], 'items'),
      storageKeys: s(['storage'], 'keys'), storageClass: s(['storage', 'class'], 'string'), storageBackup: s(['storage', 'backup'], 'string'),
      storageAtRest: s(['storage', 'at-rest'], 'string'), storageErasableBool: s(['storage', 'erasable'], 'boolean'),
      quotaBytesInt: s(['storage', 'quota-bytes'], 'integer'), maxValueBytesInt: s(['storage', 'max-value-bytes'], 'integer'),
      maxEntriesInt: s(['storage', 'max-entries'], 'integer'), storesItems: s(['stores'], 'items'),
      keyDeclarationsItems: s(['keys'], 'items'), keyDeclarationsValid: ev('host-local-key', ['keys'], 'elements'),
      keyIdsItems: s(['keys'], 'set-items', { field: ['id'] }),
      saveKeys: s(['save'], 'keys'), mimeTypesType: s(['save', 'mime-types'], 'type'), mimeTypesIncludesType: s(['save', 'mime-types', 'includes'], 'type'),
      mimeTypesItems: s(['save', 'mime-types'], 'items'), mimeTypesString: s(['save', 'mime-types'], 'string'),
      extensionsItems: s(['save', 'octet-stream-extensions'], 'items'), saveMaxBytesInt: s(['save', 'max-bytes'], 'integer'),
      linksKeys: s(['links'], 'keys'), maxUrlLengthInt: s(['links', 'max-url-length'], 'integer'),
      targetsCanonicalItems: s(['links', 'targets'], 'canonical-items'), targetsValid: ev('link-target', ['links', 'targets'], 'elements'),
      targetOriginsItems: s(['links', 'targets'], 'items', { field: ['origin'] }),
    }, [
      first('R04.host-local.keys', 'invalid-host-local-keys'),
      detail('R04.host-local.schema', 'invalid-host-local-schema'),
      detail('R04.host-local.app-id', 'invalid-app-id'),
      detail('R04.host-local.calls', 'invalid-calls'),
      detail('R04.host-local.storage-calls', 'storage-calls-need-storage-and-stores'),
      detail('R04.host-local.storage.keys', 'invalid-storage'),
      detail('R04.host-local.storage.class', 'storage-must-be-device-only-excluded-encrypted-erasable'),
      detail('R04.host-local.storage.cap', 'limit-over-global-cap'),
      detail('R04.host-local.storage.limits', 'invalid-storage'),
      detail('R04.host-local.stores', 'invalid-stores'),
      detail('R04.host-local.key-declarations', 'invalid-keys'),
      detail('R04.host-local.save-needs-save', 'device-save-needs-save'),
      detail('R04.host-local.save.keys', 'invalid-save'),
      { kind: 'throw', rule: 'R04.host-local.save.mime-includes', predicate: 'R04.host-local.save.mime-includes', onFalse: { exception: 'TypeError', at: 'js:937' } },
      detail('R04.host-local.save.octet', 'octet-stream-needs-extensions'),
      detail('R04.host-local.save.extensions', 'save-extension-not-allowed'),
      detail('R04.host-local.save.cap', 'limit-over-global-cap'),
      detail('R04.host-local.save.limits', 'invalid-save'),
      detail('R04.host-local.save.types', 'save-type-not-allowed'),
      detail('R04.host-local.links-needs-links', 'device-open-link-needs-links'),
      detail('R04.host-local.links.keys', 'invalid-links'),
      detail('R04.host-local.links.cap', 'limit-over-global-cap'),
      detail('R04.host-local.links.limits', 'invalid-links'),
      detail('R04.host-local.links.public', 'internal-address-requires-lan-scope'),
    ]),
    'host-local-key': node('admit-client-runtime-host-local-key', {
      keys: s([], 'keys'), idJson: s(['id'], 'json'), type: s(['type'], 'string'), useItems: s(['use'], 'items'),
    }, [detail('R04.host-local.key', 'invalid')]),
    'link-target': node('admit-client-runtime-link-target', {
      keys: s([], 'keys'), origin: s(['origin'], 'string'), originUrlOrigin: url(['origin'], 'origin'), path: s(['path'], 'string'),
      pathParamsType: s(['path-params'], 'type'), pathParamsKeys: s(['path-params'], 'keys'), pathParamsValid: ev('path-param', ['path-params'], 'entries'),
      pathAndParamKeys: cat('\n', s(['path'], 'string'), s(['path-params'], 'keys')),
      queryParamsType: s(['query-params'], 'type'), queryParamsKeys: s(['query-params'], 'keys'), queryParamsValid: ev('link-query-param', ['query-params'], 'entries'),
    }, [detail('R04.host-local.links.target', 'invalid')]),
    'link-query-param': node('admit-client-runtime-link-query-param', {
      keyJson: s(['key'], 'json'), ruleValid: ev('param-rule', ['value'], 'value'),
    }, [detail('R04.host-local.links.query-param', 'invalid')]),
    operation: {
      action: 'admit-client-runtime-operation', key: 'operationKey',
      bindings: {
        operationKey: key, subjectType: s([], 'type'), keys: s([], 'keys'), endpointType: s(['endpoint'], 'type'),
        endpointKeys: s(['endpoint'], 'keys'), transport: s(['endpoint', 'transport'], 'string'), origin: s(['endpoint', 'origin'], 'string'),
        originType: s(['endpoint', 'origin'], 'type'), originUrlOrigin: url(['endpoint', 'origin'], 'origin'), originUrlHostname: url(['endpoint', 'origin'], 'hostname'),
        path: s(['endpoint', 'path'], 'string'), method: s(['endpoint', 'method'], 'string'),
        pathParamsType: s(['endpoint', 'path-params'], 'type'), pathParamsKeys: s(['endpoint', 'path-params'], 'keys'),
        pathParamsValid: ev('path-param', ['endpoint', 'path-params'], 'entries'),
        pathAndParamKeys: cat('\n', s(['endpoint', 'path'], 'string'), s(['endpoint', 'path-params'], 'keys')),
        routesType: s(['endpoint', 'routes'], 'type'), routesCanonicalItems: s(['endpoint', 'routes'], 'canonical-items'),
        routesValid: ev('route', ['endpoint', 'routes'], 'elements'), routesGenericFreeValid: ev('route-generic', ['endpoint', 'routes'], 'elements'),
        routesRedirectValid: ev('route-redirect', ['endpoint', 'routes'], 'elements'),
        browserActionJson: s(['endpoint', 'browser-action'], 'json'), browserAction: s(['endpoint', 'browser-action'], 'string'),
        recipient: s(['endpoint', 'recipient'], 'string'), scope: s(['scope'], 'string'), capability: s(['capability'], 'string'),
        capabilityJson: s(['capability'], 'json'), serviceJson: s(['service'], 'json'), operationJson: s(['operation'], 'json'),
        dataCategoriesItems: s(['data-categories'], 'items'), consent: s(['consent'], 'string'), selector: { from: 'selector' },
        requestedList: cfg(['requested'], 'list'), appOriginsList: cfg(['origins'], 'nonempty-string-list'),
        priorSelectorsList: { from: 'accumulator', path: ['selectors'], as: 'list' },
        peerValid: ev('peer-endpoint', ['endpoint'], 'value'), nearbyValid: ev('nearby-endpoint', ['endpoint'], 'value'),
        sshEndpointValid: ev('ssh-endpoint', ['endpoint'], 'value'), updateEndpointValid: ev('update-endpoint', ['endpoint'], 'value'),
        agentEndpointValid: ev('agent-endpoint', ['endpoint'], 'value'),
        artifactKeys: s(['artifact'], 'keys'), artifactDelivery: s(['artifact', 'delivery'], 'string'), artifactRevision: s(['artifact', 'revision'], 'string'),
        artifactSha256: s(['artifact', 'sha256'], 'string'), artifactMaxBytesInt: s(['artifact', 'max-bytes'], 'integer'),
        redirectItems: s(['redirect-origins'], 'items'), redirectShapeValid: ev('redirect-shape', ['redirect-origins'], 'elements'),
        addressesItems: s(['endpoint', 'addresses'], 'items'), listenAddress: s(['endpoint', 'scope', 'listen-address'], 'string'),
        requestBody: s(['request-body'], 'string'), responseBody: s(['response-body'], 'string'),
        rootHostLocalStorageType: root(['host-local', 'storage'], 'type'),
      },
      steps: [
        check('R06.generic-origin', { field: OPS, error: 'generic-network-endpoint' }, 'current-element'),
        check('R06.generic-path', { field: OPS, error: 'generic-network-endpoint' }, 'current-element'),
        check('R06.generic-routes', { field: OPS, error: 'generic-network-endpoint' }, 'current-element'),
        transport('R06.transport.ssh', 'ssh-operation'),
        transport('R06.transport.https-update', 'update-operation'),
        transport('R06.transport.native-process', 'agent-operation'),
        check('R07.scope', { field: OPS, error: 'invalid-scope' }, 'current-element'),
        invalidOperation('R07.operation.keys'),
        invalidOperation('R07.operation.capability'),
        invalidOperation('R07.operation.service'),
        invalidOperation('R07.operation.operation'),
        invalidOperation('R07.operation.data-categories'),
        invalidOperation('R07.operation.endpoint'),
        invalidOperation('R09.artifact'),
        invalidOperation('R09.redirect'),
        invalidOperation('R07.operation.consent'),
        check('R07.internal-address', { field: OPS, error: 'internal-address-requires-lan-scope', selector: 'current-selector' }, 'current-element'),
        { kind: 'delegate', rule: 'R08.disclosure', path: ['disclosure'], over: 'value', subject: 'disclosure', shortCircuit: 'none',
          projection: { into: 'details', emit: { field: OPS, error: 'invalid-disclosure', selector: 'current-selector', details: 'delegated' }, order: 'delegated-detail-order', emitWhen: 'non-empty' } },
        check('R08.lan-addresses', { field: OPS, error: 'lan-scope-requires-internal-addresses', selector: 'current-selector' }),
        { kind: 'check', rule: 'R08.duplicate-operation', predicate: 'R08.duplicate-operation',
          onFalse: { emit: { field: OPS, error: 'duplicate-operation' }, shortCircuit: 'none' },
          accumulator: { name: 'selectors', value: 'selector', update: 'after-check' } },
        check('R08.capability-not-requested', { field: OPS, error: 'capability-not-requested', selector: 'current-selector' }),
        check('R08.service-origin-is-app-origin', { field: OPS, error: 'service-origin-is-app-origin', selector: 'current-selector' }),
        { kind: 'each', rule: 'R09.redirect.each', predicate: 'R09.redirect.present', path: ['redirect-origins'], subject: 'redirect-origin', order: 'input-order' },
        check('R09.redirect.read-only', { field: OPS, error: 'redirects-require-read-only-fixed-query', selector: 'current-selector' }),
        check('R09.browser-http-options', { field: OPS, error: 'browser-operation-has-http-options', selector: 'current-selector' }),
        { kind: 'delegate', rule: 'R09.body', when: 'R09.body.declared', path: [], over: 'value', subject: 'body',
          projection: { into: 'error', pick: 'first', emit: { field: OPS, selector: 'current-selector' }, emitWhen: 'non-empty' }, shortCircuit: 'none' },
        check('R09.body.host-local-storage', { field: OPS, error: 'host-local-body-requires-storage', selector: 'current-selector' }),
        check('R09.artifact.read-only', { field: OPS, error: 'artifact-requires-read-only-fixed-query', selector: 'current-selector' }),
        check('R09.generic-network-capability', { field: OPS, error: 'generic-network-capability', selector: 'current-selector' }),
      ],
    },
    route: node('admit-client-runtime-route', {
      subjectType: s([], 'type'), keys: s([], 'keys'), pathParamsType: s(['path-params'], 'type'), pathParamsKeys: s(['path-params'], 'keys'),
      pathParamsValid: ev('path-param', ['path-params'], 'entries'), method: s(['method'], 'string'), path: s(['path'], 'string'),
      pathPrefix: s(['path-prefix'], 'string'), queryParamsItems: s(['query-params'], 'items'), queryValuesType: s(['query-values'], 'type'),
      queryValuesValid: ev('route-query-value', ['query-values'], 'entries'),
    }, [detail('R07.endpoint.routes.route', 'invalid')]),
    'route-query-value': node('admit-client-runtime-route-query-value', {
      keyJson: s(['key'], 'json'), keyInQueryParams: cat('\n', s(['key'], 'json'), par(['query-params'], 'items')), value: s(['value'], 'string'),
    }, [detail('R07.endpoint.routes.query-value', 'invalid')]),
    'route-generic': node('admit-client-runtime-route-generic', {
      subjectType: s([], 'type'), path: s(['path'], 'string'), pathParamsType: s(['path-params'], 'type'),
      pathAndParamKeys: cat('\n', s(['path'], 'string'), s(['path-params'], 'keys')),
    }, [detail('R07.endpoint.routes.generic', 'generic')]),
    'route-redirect': node('admit-client-runtime-route-redirect', {
      method: s(['method'], 'string'), queryParamsAndValueKeys: cat('\n', s(['query-params'], 'items'), s(['query-values'], 'keys')),
    }, [detail('R09.redirect.route-read-only', 'not-read-only')]),
    'path-param': node('admit-client-runtime-path-param', {
      keyInPath: cat('\n', s(['key'], 'json'), par(['path'], 'string')), ruleValid: ev('param-rule', ['value'], 'value'),
    }, [detail('R07.endpoint.path-params.entry', 'invalid')]),
    'param-rule': node('admit-client-runtime-param-rule', ruleBindings, [detail('R07.endpoint.path-params.rule', 'invalid')]),
    'redirect-shape': node('admit-client-runtime-redirect-shape', {
      origin: s([], 'string'), originUrlOrigin: s([], 'url', { component: 'origin' }),
    }, [detail('R09.redirect.origin', 'invalid')]),
    'redirect-origin': node('admit-client-runtime-redirect-origin', {
      declaredAndAppOrigins: cat('\n', s([], 'json'), appOrigins),
      declaredAndAppOriginUrls: cat('\n', s([], 'json'), cfg(['origins'], 'url-items', { filter: 'nonempty-string', components: ['protocol', 'port', 'hostname'] })),
      selector: { from: 'selector', of: 'parent' },
    }, [check('R09.redirect.app-origin', { field: OPS, error: 'redirect-origin-is-app-origin', selector: 'current-selector' })]),
    'peer-endpoint': node('admit-client-runtime-peer-endpoint', {
      keys: s([], 'keys'), transport: s(['transport'], 'string'), peerId: s(['peer-id'], 'string'), addressesItems: s(['addresses'], 'items'),
      addressesValid: ev('peer-address', ['addresses'], 'elements'), protocol: s(['protocol'], 'string'), actionJson: s(['action'], 'json'),
      action: s(['action'], 'string'), scopeKeys: s(['scope'], 'keys'), snapshotCid: s(['scope', 'snapshot-cid'], 'string'),
      maxTransferBytesInt: s(['scope', 'max-transfer-bytes'], 'integer'), allowReadBackType: s(['scope', 'allow-read-back'], 'type'),
      listenAddress: s(['scope', 'listen-address'], 'string'), receiveMsInt: s(['scope', 'receive-ms'], 'integer'),
      maxRequestBytesInt: s(['max-request-bytes'], 'integer'), maxResponseBytesInt: s(['max-response-bytes'], 'integer'), timeoutMsInt: s(['timeout-ms'], 'integer'),
    }, [detail('R07.endpoint.libp2p', 'invalid-peer-endpoint')]),
    'peer-address': node('admit-client-runtime-peer-address', {
      addressAndPeer: cat('\n', s([], 'string'), par(['peer-id'], 'string')),
    }, [detail('R07.endpoint.libp2p.address', 'invalid')]),
    'nearby-endpoint': node('admit-client-runtime-nearby-endpoint', {
      keys: s([], 'keys'), transport: s(['transport'], 'string'), action: s(['action'], 'string'), bearersItems: s(['bearers'], 'items'),
      maxRequestBytesInt: s(['max-request-bytes'], 'integer'), maxResponseBytesInt: s(['max-response-bytes'], 'integer'), timeoutMsInt: s(['timeout-ms'], 'integer'),
    }, [detail('R07.endpoint.nearby', 'invalid-nearby-endpoint')]),
    'ssh-operation': node('admit-client-runtime-ssh-operation', {
      target: root(['target'], 'string'), keys: s([], 'keys'), disclosureType: s(['disclosure'], 'type'), frequency: s(['disclosure', 'frequency'], 'string'),
      endpointAction: s(['endpoint', 'action'], 'string'), countryStatus: s(['disclosure', 'countryStatus'], 'string'),
    }, [
      first('R06.transport.ssh.target', 'ssh-requires-desktop-target'),
      first('R06.transport.ssh.scope', 'ssh-scope-is-per-host'),
      first('R06.transport.ssh.http-options', 'ssh-operation-has-http-options'),
      ownFirst('R06.transport.ssh.endpoint', ['endpoint'], 'ssh-endpoint'),
      first('R06.transport.ssh.frequency', 'ssh-frequency-must-be-one-time'),
      first('R06.transport.ssh.agent-recipient', 'agent-launch-recipient-unconfirmed'),
    ]),
    'ssh-endpoint': node('admit-client-runtime-ssh-endpoint', {
      subjectType: s([], 'type'), transport: s(['transport'], 'string'), action: s(['action'], 'string'), keys: s([], 'keys'), host: s(['host'], 'string'),
      timeoutMsInt: s(['timeout-ms'], 'integer'), maxResponseBytesInt: s(['max-response-bytes'], 'integer'), commandsItems: s(['commands'], 'items'),
      commandIdsItems: s(['commands'], 'set-items', { field: ['id'] }), maxEntriesInt: s(['max-entries'], 'integer'), maxFilesInt: s(['max-files'], 'integer'),
      maxTotalBytesInt: s(['max-total-bytes'], 'integer'), agentsItems: s(['agents'], 'items'), agentIdsItems: s(['agents'], 'set-items', { field: ['id'] }),
      portsItems: s(['target-ports'], 'items'),
    }, [
      first('R06.transport.ssh.endpoint.record', 'invalid-ssh-endpoint'),
      first('R06.transport.ssh.endpoint.keys', 'invalid-ssh-endpoint'),
      first('R06.transport.ssh.endpoint.host', 'invalid-ssh-host'),
      detail('R06.transport.ssh.endpoint.fetch-timeout', 'invalid-ssh-timeout'),
      detail('R06.transport.ssh.endpoint.exec-timeout', 'invalid-ssh-timeout'),
      detail('R06.transport.ssh.endpoint.exec-response', 'invalid-ssh-response-limit'),
      detail('R06.transport.ssh.endpoint.commands', 'invalid-ssh-command'),
      ownFirst('R06.transport.ssh.command', ['commands'], 'ssh-command', 'elements', 'R06.transport.ssh.endpoint.commands-ok', 'none'),
      detail('R06.transport.ssh.endpoint.duplicate-command', 'duplicate-ssh-command'),
      detail('R06.transport.ssh.endpoint.sftp-timeout', 'invalid-ssh-timeout'),
      detail('R06.transport.ssh.endpoint.sftp-list', 'invalid-sftp-limit'),
      detail('R06.transport.ssh.endpoint.sftp-transfer', 'invalid-sftp-limit'),
      detail('R06.transport.ssh.endpoint.agents', 'invalid-ssh-agent'),
      ownFirst('R06.transport.ssh.agent', ['agents'], 'ssh-agent', 'elements', 'R06.transport.ssh.endpoint.agents-ok', 'none'),
      detail('R06.transport.ssh.endpoint.duplicate-agent', 'duplicate-ssh-agent'),
      detail('R06.transport.ssh.endpoint.ports', 'invalid-ssh-ports'),
    ]),
    'ssh-command': node('admit-client-runtime-ssh-command', { keys: s([], 'keys'), ...commandBindings(), ...argParamBindings() },
      commandSteps('R06.transport.ssh.command', (c) => c)),
    'ssh-agent': node('admit-client-runtime-ssh-agent', {
      subjectType: s([], 'type'), keys: s([], 'keys'), cwd: s(['cwd'], 'string'), ...commandBindings(['cwd']), ...argParamBindings(['cwd']),
    }, [
      first('R06.transport.ssh.agent.record', 'invalid-ssh-agent'),
      first('R06.transport.ssh.agent.keys', 'invalid-ssh-agent'),
      first('R06.transport.ssh.agent.cwd', 'invalid-ssh-agent'),
      ...commandSteps('R06.transport.ssh.agent', (c) => (c === 'invalid-ssh-command' ? 'invalid-ssh-agent' : c)),
    ]),
    'ssh-placeholder': node('admit-client-runtime-ssh-placeholder', {
      arg: s([], 'string'), name: s([], 'string', { capture: '^:([A-Za-z][A-Za-z0-9_]*)$' }),
      ruleType: par(['arg-params', { binding: 'name' }], 'type'), ruleValid: ev('ssh-param-rule', ['arg-params', { binding: 'name' }], 'value', { base: 'parent' }),
    }, [detail('R06.transport.ssh.placeholder', 'unbounded')]),
    'ssh-param-rule': node('admit-client-runtime-ssh-param-rule', ruleBindings, [detail('R06.transport.ssh.param-rule', 'invalid')]),
    'update-operation': node('admit-client-runtime-update-operation', {
      target: root(['target'], 'string'), keys: s([], 'keys'), disclosureType: s(['disclosure'], 'type'), frequency: s(['disclosure', 'frequency'], 'string'),
      endpointAction: s(['endpoint', 'action'], 'string'),
      redirectsAndAppOrigins: cat('\n', s(['endpoint', 'redirect-origins'], 'items'), appOrigins),
      manifestAndAppOrigins: cat('\n', s(['endpoint', 'manifest'], 'json'), appOrigins),
      artifactOriginAndAppOrigins: cat('\n', s(['endpoint', 'artifact-origin'], 'json'), appOrigins),
    }, [
      first('R06.transport.https-update.target', 'update-requires-desktop-target'),
      first('R06.transport.https-update.scope', 'update-scope-not-allowed'),
      first('R06.transport.https-update.page-options', 'update-operation-has-page-options'),
      ownFirst('R06.transport.https-update.endpoint', ['endpoint'], 'update-endpoint'),
      first('R06.transport.https-update.app-origin', 'service-origin-is-app-origin'),
      first('R06.transport.https-update.frequency', 'update-frequency-must-be-one-time'),
    ]),
    'update-endpoint': node('admit-client-runtime-update-endpoint', {
      subjectType: s([], 'type'), transport: s(['transport'], 'string'), action: s(['action'], 'string'), keys: s([], 'keys'),
      manifest: s(['manifest'], 'string'), artifactOrigin: s(['artifact-origin'], 'string'), artifactPathPrefix: s(['artifact-path-prefix'], 'string'),
      artifactUrl: cat('', s(['artifact-origin'], 'string'), s(['artifact-path-prefix'], 'string')), redirectItems: s(['redirect-origins'], 'items'),
      maxResponseBytesInt: s(['max-response-bytes'], 'integer'), timeoutMsInt: s(['timeout-ms'], 'integer'), packageId: s(['package-id'], 'string'),
      platformsItems: s(['platforms'], 'items'), publisherKeyKeys: s(['publisher-key'], 'keys'), publisherKeyFormat: s(['publisher-key', 'format'], 'string'),
      publisherKeyStatus: s(['publisher-key', 'status'], 'string'), publisherPublicKey: s(['publisher-key', 'public-key'], 'string'),
    }, [
      first('R06.transport.https-update.endpoint.record', 'invalid-update-endpoint'),
      first('R06.transport.https-update.endpoint.keys', 'invalid-update-endpoint'),
      detail('R06.transport.https-update.endpoint.manifest', 'invalid-update-manifest'),
      detail('R06.transport.https-update.endpoint.artifact-origin', 'invalid-update-artifact-origin'),
      detail('R06.transport.https-update.endpoint.redirect-origins', 'invalid-update-redirect-origins'),
      detail('R06.transport.https-update.endpoint.response-limit', 'invalid-update-response-limit'),
      detail('R06.transport.https-update.endpoint.timeout', 'invalid-update-timeout'),
      detail('R06.transport.https-update.endpoint.package-id', 'invalid-update-package-id'),
      detail('R06.transport.https-update.endpoint.platforms', 'invalid-update-platforms'),
      detail('R06.transport.https-update.endpoint.publisher-key', 'invalid-update-publisher-key'),
    ]),
    'agent-operation': node('admit-client-runtime-agent-operation', {
      target: root(['target'], 'string'), keys: s([], 'keys'), disclosureType: s(['disclosure'], 'type'), frequency: s(['disclosure', 'frequency'], 'string'),
      countryStatus: s(['disclosure', 'countryStatus'], 'string'), endpointAction: s(['endpoint', 'action'], 'string'),
      dataCategoriesItems: s(['data-categories'], 'items'),
    }, [
      first('R06.transport.native-process.target', 'agent-requires-desktop-target'),
      first('R06.transport.native-process.scope', 'agent-scope-not-allowed'),
      first('R06.transport.native-process.page-options', 'agent-operation-has-page-options'),
      ownFirst('R06.transport.native-process.endpoint', ['endpoint'], 'agent-endpoint'),
      first('R06.transport.native-process.frequency', 'agent-frequency-must-be-one-time'),
      first('R06.transport.native-process.recipient', 'agent-recipient-unconfirmed'),
      first('R06.transport.native-process.data-categories', 'agent-data-categories-incomplete'),
    ]),
    'agent-endpoint': node('admit-client-runtime-agent-endpoint', {
      subjectType: s([], 'type'), transport: s(['transport'], 'string'), action: s(['action'], 'string'), keys: s([], 'keys'),
      agentsItems: s(['agents'], 'items'), agentIdsItems: s(['agents'], 'set-items', { field: ['id'] }), cwdKindsItems: s(['cwd-kinds'], 'items'),
      maxPromptBytesInt: s(['max-prompt-bytes'], 'integer'), maxOutputBytesInt: s(['max-output-bytes'], 'integer'), timeoutMsInt: s(['timeout-ms'], 'integer'),
    }, [
      first('R06.transport.native-process.endpoint.record', 'invalid-agent-endpoint'),
      first('R06.transport.native-process.endpoint.keys', 'invalid-agent-endpoint'),
      detail('R06.transport.native-process.endpoint.agents', 'invalid-agent'),
      ownFirst('R06.transport.native-process.template', ['agents'], 'agent-template', 'elements', 'R06.transport.native-process.endpoint.agents-ok', 'none'),
      detail('R06.transport.native-process.endpoint.duplicate-agent', 'duplicate-agent'),
      detail('R06.transport.native-process.endpoint.cwd-kinds', 'invalid-agent-cwd-kinds'),
      detail('R06.transport.native-process.endpoint.limits', 'invalid-agent-limit'),
    ]),
    'agent-template': node('admit-client-runtime-agent-template', {
      action: par(['action'], 'string'), keys: s([], 'keys'), promptInput: s(['prompt-input'], 'string'),
      newConversationId: s(['new-conversation-id'], 'string'), envelopeType: s(['stdin-envelope'], 'type'),
      envelopeCanonical: s(['stdin-envelope'], 'canonical'), ...commandBindings(),
    }, [
      first('R06.transport.native-process.template.keys', 'invalid-agent'),
      first('R06.transport.native-process.template.prompt-input', 'invalid-agent'),
      first('R06.transport.native-process.template.conversation-id', 'invalid-agent'),
      first('R06.transport.native-process.template.envelope', 'invalid-agent-stdin-envelope'),
      first('R06.transport.native-process.template.argv', 'invalid-agent'),
      first('R06.transport.native-process.template.prompt-file', 'invalid-agent-prompt-file'),
      first('R06.transport.native-process.template.placeholders', 'unbounded-agent-argv'),
      first('R06.transport.native-process.template.conversation-once', 'invalid-agent'),
      ...commandSteps('R06.transport.native-process.template.command', (c) => (c === 'indirect-ssh-program' ? 'indirect-agent-program' : 'invalid-agent')),
    ]),
    body: node('admit-client-runtime-body', {
      endpointType: s(['endpoint'], 'type'), endpointOriginType: s(['endpoint', 'origin'], 'type'), endpointKeys: s(['endpoint'], 'keys'),
      keys: s([], 'keys'), requestBody: s(['request-body'], 'string'), responseBody: s(['response-body'], 'string'),
      maxRequestBytesInt: s(['max-request-bytes'], 'integer'), maxResponseBytesInt: s(['max-response-bytes'], 'integer'),
      contentType: s(['content-type'], 'string'), timeoutMsInt: s(['timeout-ms'], 'integer'),
    }, [
      first('R09.body.http-endpoint', 'body-declaration-requires-http-endpoint'),
      first('R09.body.request-pair', 'invalid-body-declaration'), first('R09.body.request-kind', 'invalid-body-declaration'),
      first('R09.body.request-cap', 'bytes-limit-over-global-cap'), first('R09.body.request-limit', 'invalid-body-declaration'),
      first('R09.body.response-pair', 'invalid-body-declaration'), first('R09.body.response-kind', 'invalid-body-declaration'),
      first('R09.body.response-cap', 'bytes-limit-over-global-cap'), first('R09.body.response-limit', 'invalid-body-declaration'),
      first('R09.body.content-type', 'invalid-content-type'), first('R09.body.timeout', 'invalid-timeout'),
    ]),
    disclosure: {
      action: 'admit-client-runtime-disclosure', key: 'disclosureKey',
      bindings: {
        disclosureKey: key, subjectType: s([], 'type'), keys: s([], 'keys'), countryStatus: s(['countryStatus'], 'string'),
        country: s(['country'], 'string'), countryType: s(['country'], 'type'), specialCareBool: s(['special-care'], 'boolean'),
        specialCareType: s(['special-care'], 'type'), frequency: s(['frequency'], 'string'), noteJson: s(['note'], 'json'),
        recipientJson: s(['recipient'], 'json'), confirmConditionJson: s(['confirmCondition'], 'json'), dataItems: s(['data'], 'items'),
        specialCareKindsItems: s(['special-care-kinds'], 'items'), purposeJson: s(['purpose'], 'json'), withdrawalJson: s(['withdrawal'], 'json'),
        countryNameJson: s(['country-name'], 'json'), foreignInfoUrl: s(['foreign-info-url'], 'string'),
        foreignInfoUrlHref: url(['foreign-info-url'], 'href'), foreignInfoUrlProtocol: url(['foreign-info-url'], 'protocol'),
        foreignInfoUrlUsername: url(['foreign-info-url'], 'username'), foreignInfoUrlPassword: url(['foreign-info-url'], 'password'),
      },
      steps: [
        detail('R08.disclosure.missing', 'missing-disclosure', 'current-element'),
        detail('R08.disclosure.keys', 'invalid-disclosure-keys'),
        detail('R08.disclosure.note', 'invalid-note'),
        detail('R08.disclosure.note-pending', 'invalid-note'),
        detail('R08.disclosure.recipient', 'invalid-recipient'),
        detail('R08.disclosure.country-status', 'invalid-country-status'),
        detail('R08.disclosure.country-pending', 'invalid-country'),
        detail('R08.disclosure.confirm-condition', 'invalid-confirm-condition'),
        detail('R08.disclosure.country', 'invalid-country'),
        detail('R08.disclosure.data', 'invalid-data'),
        detail('R08.disclosure.special-care', 'invalid-special-care'),
        detail('R08.disclosure.special-care-kinds', 'invalid-special-care-kinds'),
        detail('R08.disclosure.purpose', 'invalid-purpose'),
        detail('R08.disclosure.frequency', 'invalid-frequency'),
        detail('R08.disclosure.withdrawal', 'invalid-withdrawal'),
        detail('R08.disclosure.country-name', 'invalid-country-name'),
        detail('R08.disclosure.foreign-info-url', 'invalid-foreign-info-url'),
      ],
    },
  },
};
