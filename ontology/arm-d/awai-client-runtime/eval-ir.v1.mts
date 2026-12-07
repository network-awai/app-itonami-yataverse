// Arm D declarative input 2/2 (AWAI-4320, item 839): versioned declarative evaluation IR.
// Draft before the rule ledger is fixed (AwaiSpec decisions msg_31b7b6fa6ce9 / msg_a449d3c66e4d).
//
// ontology.mts holds the type constraints and predicates (OSDK conditions). This IR is separate from
// them and says how predicates are evaluated against one JSON input:
//   - order:          `steps` array order (never a sort of numeric keys); `each` iterates input order;
//   - short-circuit:  per step, 'none' | 'current-element' | 'whole-evaluation';
//   - delegation:     the delegated subject's details, their order and the diagnostic they project into;
//   - accumulation:   membership check against the set, then the update ('after-check');
//   - selector:       computed as a JSON array of declared fields.
// The IR is data: no evaluator ships with Arm D. The Node verifier in this directory is an independent
// confirmation tool. Results computed with this IR are not executions of Foundry-native conditions.
//
// References are relative to lib/kotoba.wasmWebcomponent/docs/ at kotoba@3ce4e9f8:
// `client-runtime.md:N` (canonical text) and `../src/kotoba-client-runtime.js:N` (`js:N`).

export type ShortCircuit = 'none' | 'current-element' | 'whole-evaluation';
export type Projection =
  | { from: 'subject' | 'config' | 'accumulator'; path: string[]; as: 'type' | 'string' | 'number' | 'boolean' | 'json' | 'keys' | 'items' | 'list' | 'nonempty-string-list' }
  | { from: 'selector' };
export type Diagnostic = { field: string; error: string; selector?: 'current-selector'; details?: 'delegated' };
export type Step =
  | { kind: 'check'; rule: string; predicate: string; onFalse: { emit: Diagnostic; shortCircuit: ShortCircuit };
      accumulator?: { name: string; value: string; update: 'after-check' } }
  | { kind: 'detail'; rule: string; predicate: string; onFalse: { detail: string; shortCircuit: ShortCircuit } }
  | { kind: 'each'; rule: string; predicate: string; path: string[]; subject: string; order: 'input-order' }
  | { kind: 'delegate'; rule: string; path: string[]; subject: string;
      projection: { emit: Diagnostic; into: 'details'; order: 'delegated-detail-order'; emitWhen: 'non-empty' }; shortCircuit: 'none' }
  | { kind: 'unrepresented'; leaves: string[]; predicate: string; onFalse: { shortCircuit: 'current-element' } };
export type Subject = { action: string; bindings: Record<string, Projection>; steps: Step[] };
export type EvalIr = {
  schema: 'awai.arm-d.eval-ir.v1';
  status: string;
  contract: { repository: string; commit: string; canonical: string; referenceBase: string };
  ontology: { file: string; namespace: string; predicateTypeClass: string; applied: false };
  input: {
    bytes: { encoding: 'UTF-8'; bom: 'reject'; duplicateKeys: 'reject'; numbers: 'ECMAScript JSON.parse double'; diagnostic: null; status: string };
    config: { required: ['requested', 'origins']; requested: 'array'; origins: 'array'; nonArray: 'reject-at-common-entry'; diagnostic: null; status: string };
  };
  selector: { encoding: 'json-array'; fields: string[][] };
  accumulators: Record<string, { scope: 'evaluation'; initial: []; element: 'string' }>;
  verdict: { allow: string; refuse: string; unrepresented: string };
  sideEffects: { observedBy: 'external-evaluator'; osdkWriteActions: 'never-applied' };
  evidence: string;
  entry: string;
  subjects: Record<string, Subject>;
  shadowedLeaves: { leaf: string; shadowedBy: string; reason: string }[];
};

const s = (path: string[], as: Exclude<Projection, { from: 'selector' }>['as']): Projection => ({ from: 'subject', path, as });
const OPS = 'operations';
const check = (rule: string, emit: Diagnostic, shortCircuit: ShortCircuit = 'none', predicate = rule): Step =>
  ({ kind: 'check', rule, predicate, onFalse: { emit, shortCircuit } });
const detail = (rule: string, code: string, shortCircuit: ShortCircuit = 'none'): Step =>
  ({ kind: 'detail', rule, predicate: rule, onFalse: { detail: code, shortCircuit } });
const unrepresented = (predicate: string, ...leaves: string[]): Step =>
  ({ kind: 'unrepresented', leaves, predicate, onFalse: { shortCircuit: 'current-element' } });
const invalidOperation = (rule: string) => check(rule, { field: OPS, error: 'invalid-operation' }, 'current-element');

export const evalIr: EvalIr = {
  schema: 'awai.arm-d.eval-ir.v1',
  status: 'draft before rule-ledger fixing; AwaiSpec semantic approval pending',
  contract: {
    repository: 'kotoba-lang/kotoba',
    commit: '3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16',
    canonical: 'lib/kotoba.wasmWebcomponent/docs/client-runtime.md',
    referenceBase: 'lib/kotoba.wasmWebcomponent/docs/',
  },
  ontology: { file: 'ontology.mts', namespace: 'com.awai.armd.', predicateTypeClass: 'armd.predicate', applied: false },
  input: {
    bytes: { encoding: 'UTF-8', bom: 'reject', duplicateKeys: 'reject', numbers: 'ECMAScript JSON.parse double', diagnostic: null,
      status: 'common entry; the rejection diagnostic is pending the all-arm common specification' },
    config: { required: ['requested', 'origins'], requested: 'array', origins: 'array', nonArray: 'reject-at-common-entry', diagnostic: null,
      status: 'AwaiSpec proposal: both keys explicit, origins an array, a string is rejected (not coerced); the rejection diagnostic is pending the all-arm common specification' },
  },
  selector: { encoding: 'json-array', fields: [['capability'], ['service'], ['operation']] },
  accumulators: {
    workerIds: { scope: 'evaluation', initial: [], element: 'string' },
    selectors: { scope: 'evaluation', initial: [], element: 'string' },
  },
  verdict: {
    allow: 'no unrepresented step reached and the diagnostic array is empty',
    refuse: 'no unrepresented step reached and the diagnostic array is not empty',
    unrepresented: 'an unrepresented step was reached; neither allow nor refuse',
  },
  sideEffects: { observedBy: 'external-evaluator', osdkWriteActions: 'never-applied' },
  evidence: 'Results computed with this IR are not executions of Foundry-native conditions and must not be cited as such.',
  entry: 'descriptor',
  subjects: {
    descriptor: {
      action: 'admit-client-runtime',
      bindings: {
        descriptorId: s([], 'json'), subjectType: s([], 'type'), keys: s([], 'keys'), schema: s(['schema'], 'string'),
        target: s(['target'], 'string'), profile: s(['profile'], 'string'), entry: s(['entry'], 'string'), workersType: s(['workers'], 'type'),
        localStateKeys: s(['local-state'], 'keys'), localStateAdapter: s(['local-state', 'adapter'], 'string'),
        localStateSchemaJson: s(['local-state', 'schema'], 'json'), localStateVersionType: s(['local-state', 'version'], 'type'),
        localStateVersion: s(['local-state', 'version'], 'number'), operationsType: s(['operations'], 'type'),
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
        unrepresented('reach.R04.host-local', 'R04.host-local.*'),
        check('R05.local-state', { field: 'local-state', error: 'invalid-local-state' }),
        check('R06.operations', { field: OPS, error: 'invalid-operations' }),
        { kind: 'each', rule: 'R06.each-operation', predicate: 'R06.operations', path: ['operations'], subject: 'operation', order: 'input-order' },
      ],
    },
    worker: {
      action: 'admit-client-runtime-worker',
      bindings: {
        workerKey: s([], 'json'), keys: s([], 'keys'), idJson: s(['id'], 'json'), id: s(['id'], 'string'), entry: s(['entry'], 'string'),
        protocolJson: s(['protocol'], 'json'), priorIds: { from: 'accumulator', path: ['workerIds'], as: 'list' },
      },
      steps: [
        check('R03.worker', { field: 'workers', error: 'invalid-worker' }, 'current-element'),
        { kind: 'check', rule: 'R03.duplicate-worker-id', predicate: 'R03.duplicate-worker-id',
          onFalse: { emit: { field: 'workers', error: 'duplicate-worker-id' }, shortCircuit: 'none' },
          accumulator: { name: 'workerIds', value: 'id', update: 'after-check' } },
      ],
    },
    operation: {
      action: 'admit-client-runtime-operation',
      bindings: {
        operationKey: s([], 'json'), subjectType: s([], 'type'), keys: s([], 'keys'), endpointType: s(['endpoint'], 'type'),
        endpointKeys: s(['endpoint'], 'keys'), transport: s(['endpoint', 'transport'], 'string'), origin: s(['endpoint', 'origin'], 'string'),
        path: s(['endpoint', 'path'], 'string'), method: s(['endpoint', 'method'], 'string'),
        browserActionJson: s(['endpoint', 'browser-action'], 'json'), browserAction: s(['endpoint', 'browser-action'], 'string'),
        recipient: s(['endpoint', 'recipient'], 'string'), scope: s(['scope'], 'string'), capability: s(['capability'], 'string'),
        capabilityJson: s(['capability'], 'json'), serviceJson: s(['service'], 'json'), operationJson: s(['operation'], 'json'),
        dataCategoriesItems: s(['data-categories'], 'items'), consent: s(['consent'], 'string'), selector: { from: 'selector' },
        requested: { from: 'config', path: ['requested'], as: 'list' },
        appOrigins: { from: 'config', path: ['origins'], as: 'nonempty-string-list' },
        priorSelectors: { from: 'accumulator', path: ['selectors'], as: 'list' },
      },
      steps: [
        check('R06.generic-origin', { field: OPS, error: 'generic-network-endpoint' }, 'current-element'),
        unrepresented('reach.R07.endpoint.path-params', 'R07.endpoint.path-params'),
        unrepresented('reach.R07.endpoint.routes', 'R07.endpoint.routes'),
        check('R06.generic-path', { field: OPS, error: 'generic-network-endpoint' }, 'current-element'),
        unrepresented('reach.R06.transport.ssh', 'R06.transport.ssh'),
        unrepresented('reach.R06.transport.https-update', 'R06.transport.https-update'),
        unrepresented('reach.R06.transport.native-process', 'R06.transport.native-process'),
        check('R07.scope', { field: OPS, error: 'invalid-scope' }, 'current-element'),
        unrepresented('reach.R07.scope-lan', 'R07.scope-lan', 'R08.lan-addresses'),
        invalidOperation('R07.operation.keys'),
        invalidOperation('R07.operation.capability'),
        invalidOperation('R07.operation.service'),
        invalidOperation('R07.operation.operation'),
        invalidOperation('R07.operation.data-categories'),
        invalidOperation('R07.operation.consent'),
        unrepresented('reach.R09.artifact', 'R09.artifact'),
        unrepresented('reach.R09.redirect', 'R09.redirect'),
        unrepresented('reach.R07.endpoint.libp2p', 'R07.endpoint.libp2p'),
        unrepresented('reach.R07.endpoint.nearby', 'R07.endpoint.nearby'),
        unrepresented('reach.R07.endpoint.origin.idna', 'R07.endpoint.origin.idna'),
        invalidOperation('R07.operation.endpoint'),
        check('R07.internal-address', { field: OPS, error: 'internal-address-requires-lan-scope', selector: 'current-selector' }, 'current-element'),
        { kind: 'delegate', rule: 'R08.disclosure', path: ['disclosure'], subject: 'disclosure', shortCircuit: 'none',
          projection: { emit: { field: OPS, error: 'invalid-disclosure', selector: 'current-selector', details: 'delegated' }, into: 'details', order: 'delegated-detail-order', emitWhen: 'non-empty' } },
        { kind: 'check', rule: 'R08.duplicate-operation', predicate: 'R08.duplicate-operation',
          onFalse: { emit: { field: OPS, error: 'duplicate-operation' }, shortCircuit: 'none' },
          accumulator: { name: 'selectors', value: 'selector', update: 'after-check' } },
        check('R08.capability-not-requested', { field: OPS, error: 'capability-not-requested', selector: 'current-selector' }),
        check('R08.service-origin-is-app-origin', { field: OPS, error: 'service-origin-is-app-origin', selector: 'current-selector' }),
        unrepresented('reach.R09.body', 'R09.body'),
        check('R09.generic-network-capability', { field: OPS, error: 'generic-network-capability', selector: 'current-selector' }),
      ],
    },
    disclosure: {
      action: 'admit-client-runtime-disclosure',
      bindings: {
        disclosureKey: s([], 'json'), subjectType: s([], 'type'), keys: s([], 'keys'), countryStatus: s(['countryStatus'], 'string'),
        country: s(['country'], 'string'), countryType: s(['country'], 'type'), specialCare: s(['special-care'], 'boolean'),
        specialCareType: s(['special-care'], 'type'), frequency: s(['frequency'], 'string'), noteJson: s(['note'], 'json'),
        recipientJson: s(['recipient'], 'json'), confirmConditionJson: s(['confirmCondition'], 'json'), dataItems: s(['data'], 'items'),
        specialCareKindsItems: s(['special-care-kinds'], 'items'), purposeJson: s(['purpose'], 'json'), withdrawalJson: s(['withdrawal'], 'json'),
        countryNameJson: s(['country-name'], 'json'),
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
        unrepresented('reach.R08.disclosure.foreign-info-url', 'R08.disclosure.foreign-info-url'),
      ],
    },
  },
  shadowedLeaves: [
    { leaf: 'R09.update-set', shadowedBy: 'R06.transport.https-update',
      reason: 'update-operations-disagree needs two or more https operations; each one already reaches the unrepresented https-update leaf' },
  ],
};
