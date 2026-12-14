import assert from 'node:assert/strict';
import test from 'node:test';
import { OntologyStore } from '../../src/osdk/store.mts';
import {
  BRIDGE_WIRE_PROTOCOL_VERSION,
  KOTOBA_984_GOLDEN_VECTOR,
  SnapshotV2Error,
  createTsOtehonBridge,
  decodeBridgeWireFrame,
  encodeBridgeWireFrame,
  parseOacModule,
  projectOacToYataverse,
  verifyBridgeConformance,
  type BridgeWireRequest,
  type BridgeWireResponse,
  type KotobaseSnapshotBridge,
} from '../../src/snapshot-v2/index.mts';

const SAMPLE_OAC_MODULE = `
; Sample kotoba/oac/v1 module covering multi-inheritance, typed columns, n-ary incidence relation, and kinetic action
(ontology yataverse.demo.snapshotv2
  (:version 1)
  (:schema-version "kotoba/oac/v1")
  (:status :proposed)
  (:iri-base "https://kotoba-lang.org/ns/kotoba#")

  (class :kotoba/Resource
    (:extends [])
    (:implements [])
    (:identity-kind :kotoba/I64)
    (:required [])
    (:optional [:kotoba/name])
    (:meaning "Base resource class"))

  (class :kotoba/Trackable
    (:extends [])
    (:implements [])
    (:identity-kind :kotoba/I64)
    (:required [])
    (:optional [])
    (:meaning "Trackable mixin"))

  (class :kotoba/ModuleArtifact
    (:extends [:kotoba/Resource :kotoba/Trackable])
    (:implements [])
    (:identity-kind :kotoba/I64)
    (:required [:kotoba/name :kotoba/byte-size :kotoba/comment-ratio :kotoba/is-pure-form :kotoba/source-cid])
    (:optional [:kotoba/amount :kotoba/embedding])
    (:meaning "Content-addressed module entity"))

  (property :kotoba/name
    (:domain :kotoba/ModuleArtifact)
    (:range :kotoba/String)
    (:cardinality :one)
    (:identity-role :metadata)
    (:index true)
    (:meaning "Logical module name"))

  (property :kotoba/byte-size
    (:domain :kotoba/ModuleArtifact)
    (:range :kotoba/I64)
    (:cardinality :one)
    (:identity-role :metadata)
    (:index true)
    (:meaning "Exact signed 64-bit size in bytes"))

  (property :kotoba/comment-ratio
    (:domain :kotoba/ModuleArtifact)
    (:range :kotoba/F64)
    (:cardinality :one)
    (:identity-role :metadata)
    (:meaning "Exact IEEE-754 binary64 comment ratio"))

  (property :kotoba/is-pure-form
    (:domain :kotoba/ModuleArtifact)
    (:range :kotoba/Bool)
    (:cardinality :one)
    (:identity-role :metadata)
    (:meaning "Whether module is L0 pure Kotoba S-form"))

  (property :kotoba/source-cid
    (:domain :kotoba/ModuleArtifact)
    (:range :cid/source-form)
    (:cardinality :one)
    (:identity-role :evidence)
    (:meaning "Immutable source-form block CIDv1"))

  (property :kotoba/amount
    (:domain :kotoba/ModuleArtifact)
    (:range :kotoba/Decimal128)
    (:precision 18)
    (:scale 4)
    (:cardinality :zero-or-one)
    (:identity-role :metadata)
    (:meaning "Exact scaled Decimal128 measurement"))

  (property :kotoba/embedding
    (:domain :kotoba/ModuleArtifact)
    (:range :kotoba/Vector)
    (:dimension 4)
    (:metric "COSINE_SIMILARITY")
    (:cardinality :zero-or-one)
    (:identity-role :metadata)
    (:meaning "Fixed-size Float32 embedding vector"))

  (relation :kotoba/depends-on
    (:domain :kotoba/ModuleArtifact)
    (:range :kotoba/ModuleArtifact)
    (:cardinality :many-to-many)
    (:direction :directed)
    (:roles {:caller :kotoba/ModuleArtifact :callee :kotoba/ModuleArtifact :justification :kotoba/Resource})
    (:meaning "N-ary dependency incidence with caller, callee, and justification roles"))

  (action :action/admit-module
    (:params [[:module-eid :kotoba/I64]
              [:reason :kotoba/String]])
    (:effect-row #{:graph/assert :ledger/append})
    (:capabilities #{:host/graph-assert :host/ledger-append})
    (:modes #{:validate-only :validate-and-execute})
    (:receipt-required true)
    (:authority-source :host-grant-intersection)
    (:meaning "Admits a module revision under host grant intersection"))
)
`;

test('kotoba/oac/v1 projection -> OntologyModel round-trips cleanly through Yataverse OntologyStore', () => {
  const projectedA = projectOacToYataverse(SAMPLE_OAC_MODULE);
  const projectedB = projectOacToYataverse(SAMPLE_OAC_MODULE);
  // Deterministic projection & canonical :cid/ontology identity
  assert.equal(projectedA.module.ontologyCid, projectedB.module.ontologyCid);
  assert.deepEqual(projectedA.ontologyModel, projectedB.ontologyModel);
  assert.deepEqual(projectedA.lossDeclarations, projectedB.lossDeclarations);

  // Explicit loss declarations for collapsed distinctions
  const lossCodes = new Set(projectedA.lossDeclarations.map((l) => l.code));
  assert.ok(lossCodes.has(':n-ary-roles-projected-to-binary'), 'must declare n-ary relation loss');
  assert.ok(lossCodes.has(':multi-inheritance-flattened'), 'must declare multi-inheritance flattening');
  assert.ok(lossCodes.has(':cid-kind-brand-in-metadata'), 'must declare CID-kind metadata erasure');
  assert.ok(lossCodes.has(':runtime-authority-outside-snapshot'), 'must declare Data != Authority');

  // Selective index policy: EAVT baseline + declared AVET + ref/CID VAET, AEVT omitted
  assert.equal(projectedA.indexPolicy.eavt, true);
  assert.equal(projectedA.indexPolicy.aevt, false);
  assert.deepEqual(projectedA.indexPolicy.avetAttrs, [':kotoba/byte-size', ':kotoba/name']);
  assert.deepEqual(projectedA.indexPolicy.vaetAttrs, [':kotoba/depends-on', ':kotoba/source-cid']);

  // Arrow column schema covers int64, float64, bool, cid36, decimal128, fixed_size_list_float32
  const colKinds = new Map(projectedA.columnSchema.map((c) => [c.columnName, c.arrowType.kind]));
  assert.equal(colKinds.get('eid'), 'int64');
  assert.equal(colKinds.get('byteSize'), 'int64');
  assert.equal(colKinds.get('commentRatio'), 'float64');
  assert.equal(colKinds.get('isPureForm'), 'bool');
  assert.equal(colKinds.get('sourceCid'), 'cid36');
  assert.equal(colKinds.get('amount'), 'decimal128');
  assert.equal(colKinds.get('embedding'), 'fixed_size_list_float32');

  // Round-trip directly into live Yataverse OntologyStore (src/osdk/store.mts)!
  const store = new OntologyStore(projectedA.ontologyModel);
  const changes = store.commit([
    {
      type: 'addObject',
      objectType: 'ModuleArtifact',
      row: {
        eid: 1,
        name: 'kotoba.core',
        byteSize: String(KOTOBA_984_GOLDEN_VECTOR.exactI64Pos), // exact 64-bit integer beyond 2^53!
        commentRatio: 0.14285714285714285,
        isPureForm: true,
        sourceCid: 'bafyreicl6ujc6ncfktctxxroxognfn7d2fqavvrryoc2lv6m4i6hpbkfti',
        amount: '12345.6789',
        embedding: [0.25, -0.5, 0.75, 1.0],
        dependsOnTargetEid: 2,
      },
    },
  ]);
  assert.equal(changes.length, 1);
  const stored = store.get('ModuleArtifact', 1);
  assert.ok(stored);
  assert.equal(stored.byteSize, '9007199255975559'); // never rounded through IEEE-754 double!
  assert.equal(stored.amount, '12345.6789');
  assert.deepEqual(stored.embedding, [0.25, -0.5, 0.75, 1.0]);
  assert.equal(projectedA.ontologyModel.links.length, 1);
  assert.equal(projectedA.ontologyModel.links[0].apiName, 'dependsOn');
  assert.ok(projectedA.ontologyModel.actionTypes.admitModule);
});

test('kotoba/oac/v1 L0 & L1 fail-closed negative controls', () => {
  const expectErr = (src: string, code: string) => {
    assert.throws(
      () => parseOacModule(src),
      (err: unknown) => err instanceof SnapshotV2Error && err.code === code,
    );
  };

  expectErr(`(ontology a (:version 1) (:schema-version "kotoba/oac/v1") (:iri-base "x") #?(:clj 1))`, ':oac/non-pure-form-syntax');
  expectErr(`(ontology a (:version 1) (:schema-version "kotoba/oac/v1") (:iri-base "x") #inst "2026-12-14")`, ':oac/non-pure-form-syntax');
  expectErr(`(ontology a (:version 1) (:schema-version "kotoba/oac/v1") (:iri-base "x") (defmacro evil [x] x))`, ':oac/unknown-declaration-head');
  expectErr(
    `(ontology a (:version 1) (:schema-version "kotoba/oac/v1") (:iri-base "x")
      (action :a/bad (:params []) (:effect-row #{:fs/read}) (:capabilities #{:host/fs-read})
        (:modes #{:validate-only}) (:receipt-required true) (:authority-source :cid-possession) (:meaning "bad")))`,
    ':oac/authority-mint-from-cid',
  );
  expectErr(
    `(ontology a (:version 1) (:schema-version "kotoba/oac/v1") (:iri-base "x")
      (action :a/nocap (:params []) (:effect-row #{:fs/read}) (:capabilities #{})
        (:modes #{:validate-only}) (:receipt-required true) (:authority-source :host-grant-intersection) (:meaning "bad")))`,
    ':oac/action-missing-capability',
  );
});

test('Target-neutral KotobaseSnapshotBridge contract & framed DAG-CBOR RPC envelope', () => {
  const tsBridge = createTsOtehonBridge();
  const report = verifyBridgeConformance(tsBridge);
  assert.equal(report.passed, true);
  assert.equal(report.target, 'ts-otehon');
  assert.equal(tsBridge.descriptor.wasmRequired, false);

  // Verify an external Amu native aarch64 adapter sharing the same wire contract passes identically
  const simulatedAmuNativeBridge: KotobaseSnapshotBridge = {
    ...tsBridge,
    descriptor: {
      ...tsBridge.descriptor,
      providerId: 'kotobase-amu-native-aarch64-contract-test',
      role: 'kotobase-direct-binding',
      target: 'amu-native-aarch64',
      transport: 'framed-ipc-dag-cbor',
    },
  };
  const nativeReport = verifyBridgeConformance(simulatedAmuNativeBridge);
  assert.equal(nativeReport.passed, true);
  assert.equal(nativeReport.target, 'amu-native-aarch64');

  // Target-neutral length-prefixed DAG-CBOR wire framing preserves exact BigInt I64
  const req: BridgeWireRequest = {
    op: 'range_scan_i64',
    protocol: BRIDGE_WIRE_PROTOCOL_VERSION,
    requestId: 7n,
    manifestCid: 'bafyreidrpy6o7uqpss7x37nehaoncsuh7tktrb3lgra3jgou2ezbr7po4m',
    attribute: ':kotoba/byte-size',
    lo: KOTOBA_984_GOLDEN_VECTOR.exactI64Neg,
    hi: KOTOBA_984_GOLDEN_VECTOR.exactI64Pos,
  };
  const reqFrame = encodeBridgeWireFrame(req);
  const decodedReq = decodeBridgeWireFrame<BridgeWireRequest>(reqFrame);
  assert.deepEqual(decodedReq, req);

  const res: BridgeWireResponse = {
    ok: true,
    protocol: BRIDGE_WIRE_PROTOCOL_VERSION,
    requestId: 7n,
    result: [[KOTOBA_984_GOLDEN_VECTOR.exactI64Neg, 2n]],
  };
  const resFrame = encodeBridgeWireFrame(res);
  const decodedRes = decodeBridgeWireFrame<BridgeWireResponse>(resFrame);
  assert.deepEqual(decodedRes, res);

  // Truncated frame fails closed
  assert.throws(
    () => decodeBridgeWireFrame(reqFrame.subarray(0, reqFrame.length - 1)),
    (err: unknown) => err instanceof SnapshotV2Error && err.code === ':bridge/frame-length-mismatch',
  );
});
