// Arm D manifest, rule ledger v1 (AWAI-4320, item 839). Confirmation tooling, not an Arm D input.
// Lists every package file with sha256 and CIDv1 (raw codec 0x55, sha2-256, base32), grouped into
// Arm D inputs, the fixed specification (addendum v1 and rule ledger v1), review documents, review-only
// comparison, independent evaluation and confirmation-only tools. MANIFEST.json does not list itself.
// --check also fails when the D inputs differ from the approved head, hold a product ruling of the
// addendum, or reference review-only material.
//
//   pnpm run armd:client-runtime:manifest            # write MANIFEST.json
//   pnpm run armd:client-runtime:manifest -- --check # exit 1 when MANIFEST.json is stale
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const check = process.argv.includes('--check');
const manifestPath = path.join(here, 'MANIFEST.json');

const GROUPS: Record<string, string[]> = {
  dInputs: ['ontology.mts', 'derived/lists.json', 'osdk-ir.json', 'eval-ir.v1.mts', 'eval-ir.v1.json', 'fixtures/public-vectors.json', 'fixtures/index.json'],
  // Fixed by AwaiSpec msg_e3b24532fd62. Not Arm D inputs: the addendum also carries product rulings.
  fixedSpecification: ['addendum.v1.md', 'rules.md', 'ledger.md'],
  reviewDocuments: ['README.md', 'diff.md', 'fixtures/awaispec-r-index-v0.1.txt'],
  // Review-only synthetic confirmation inputs: not Arm D inputs, not hidden tests, no expected values.
  reviewOnlyComparison: ['review/synthetic-cases.json'],
  // Independent evaluation (AwaiSpec msg_7f4b55e4ce29 item 3): common-entry vectors and Python 3 boundary vectors.
  // Expected values come from the adopted entry order and the pinned JS. Not Arm D inputs, not hidden tests.
  independentEvaluation: ['review/entry-cases.json', 'review/boundary-cases.json', 'review/python-naive.json'],
  confirmationOnly: ['derive-lists.mts', 'export.mts', 'verify.mts', 'manifest.mts', 'review/synthetic.mts', 'review/ledger.mts', 'review/entry.mts', 'review/boundary.mts', 'review/python_naive.py'],
};

function base32(bytes: Uint8Array) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0; let value = 0; let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}
// CIDv1 = <0x01><raw 0x55><sha2-256 0x12><length 0x20><digest>, multibase 'b' (base32 lower).
const cidRaw = (digest: Buffer) => `b${base32(Uint8Array.from([0x01, 0x55, 0x12, 0x20, ...digest]))}`;
function list(dir: string, prefix = ''): string[] {
  return readdirSync(dir).sort().flatMap((name) => {
    const rel = prefix ? `${prefix}/${name}` : name;
    return statSync(path.join(dir, name)).isDirectory() ? list(path.join(dir, name), rel) : [rel];
  }).filter((rel) => rel !== 'MANIFEST.json');
}
const present = list(here);
const grouped = Object.values(GROUPS).flat();
const unclassified = present.filter((f) => !grouped.includes(f));
const missing = grouped.filter((f) => !present.includes(f));
if (unclassified.length || missing.length) {
  console.error(`manifest: unclassified ${unclassified.join(', ') || '-'}; missing ${missing.join(', ') || '-'}`);
  process.exit(1);
}
// ---------------------------------------------------------------- separation checks
// Semantics are approved only for the declared contract at head d9b2610c (AwaiSpec msg_e3b24532fd62):
// the D inputs must stay byte-identical to that head.
const APPROVED = {
  head: 'd9b2610c0d553a12b82743f6c7e7410a141f8074',
  ruling: 'AwaiSpec msg_e3b24532fd62',
  dInputs: {
    'ontology.mts': '3889a0eb3852f149304835fba47fe896d7b1f20763d8ed9e211966195b4e8bdd',
    'derived/lists.json': 'f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052',
    'osdk-ir.json': '5240def505026df5317273de4d2f0fe375dc7abb66e7a8bfae6529eb0d716da6',
    'eval-ir.v1.mts': 'd9e295efa91a9a13186b557bb8964eefaf5ff7db25ea9b13f982678848a2012d',
    'eval-ir.v1.json': '48d481a8630ff63fcb203f124cb6fa4d39f29d632b8996ba7184abe1b8a2797f',
    'fixtures/public-vectors.json': 'bb27bddc5790abe2d1daff2448cbff1379387317052452e4ef2375d263e44a8c',
    'fixtures/index.json': '58497890d49100b2702fa4c9c3a51c78f91c0dbb9c20a67f1a30cf990457cdbb',
  } as Record<string, string>,
};
const sha = (rel: string) => createHash('sha256').update(readFileSync(path.join(here, rel))).digest('hex');
const failures: string[] = [];
// 1. D inputs are exactly the approved files, byte for byte.
if (GROUPS.dInputs.join() !== Object.keys(APPROVED.dInputs).join()) failures.push('dInputs differ from the approved file list');
for (const f of GROUPS.dInputs) if (sha(f) !== APPROVED.dInputs[f]) failures.push(`${f}: sha256 differs from approved head ${APPROVED.head.slice(0, 8)}`);
// 2. No product ruling of the addendum reaches a D input. Each item has one adopted pinned-JS rule and one
//    product ruling; the ruling sentences, the addendum and its ruling message must not appear in D inputs.
const addendum = readFileSync(path.join(here, 'addendum.v1.md'), 'utf8');
const items = addendum.split(/^### /m).slice(1);
const RULE = '- 固定 JS 互換規則（採用）：';
const PRODUCT = '- 製品裁定（D 入力・採点の対象外）：';
const productRulings = items.map((item) => {
  const id = item.slice(0, item.indexOf(' '));
  const rules = item.split('\n').filter((l) => l.startsWith(RULE));
  const products = item.split('\n').filter((l) => l.startsWith(PRODUCT));
  if (rules.length !== 1 || products.length !== 1) failures.push(`addendum ${id}: needs one adopted rule and one product ruling`);
  return { id, text: (products[0] ?? '').slice(PRODUCT.length).replace(/。$/, '') };
});
const ITEM_IDS = ['D-01', 'D-09', 'D-10', 'D-11', 'D-12', 'D-13', 'D-14', 'D-15'];
if (productRulings.map((r) => r.id).join() !== ITEM_IDS.join()) failures.push(`addendum items ${productRulings.map((r) => r.id).join()} != ${ITEM_IDS.join()}`);
// Clauses of at least 8 characters, so a shared path alone (D-01 names the canonical file) is not mistaken for a ruling.
const clauses = productRulings.flatMap((r) => r.text.split(/[、。]/).map((c) => ({ id: r.id, c: c.trim() })))
  .filter(({ c }) => c.length >= 8 && !/^lib\/kotoba\.wasmWebcomponent\/docs\/client-runtime\.md$/.test(c.replace(/^正本は /, '').replace(/ とする$/, '')));
const forbidden = ['製品裁定', '製品要件', 'addendum', 'msg_e3b24532fd62'];
// 3. D inputs reference no review-only material (review/, the independent evaluation, the addendum, the
//    generated ledger). Citing the adopted common contract (diff.md §5, msg_7f4b55e4ce29) is allowed.
const isolated = ['review/', ...GROUPS.reviewOnlyComparison, ...GROUPS.independentEvaluation, 'addendum.v1.md', 'ledger.md'];
for (const f of GROUPS.dInputs) {
  const text = readFileSync(path.join(here, f), 'utf8');
  for (const { id, c } of clauses) if (text.includes(c)) failures.push(`${f}: holds product ruling ${id} ("${c}")`);
  for (const w of forbidden) if (text.includes(w)) failures.push(`${f}: mentions "${w}"`);
  for (const w of isolated) if (text.includes(w)) failures.push(`${f}: references review-only material "${w}"`);
  if (f.startsWith('review/')) failures.push(`${f}: a D input under review/`);
}
// 4. Groups are disjoint.
const seen = new Map<string, string>();
for (const [g, files] of Object.entries(GROUPS)) for (const f of files) { if (seen.has(f)) failures.push(`${f} in ${seen.get(f)} and ${g}`); seen.set(f, g); }
if (failures.length) { console.error(`manifest: separation check failed\n  ${failures.join('\n  ')}`); process.exit(1); }
const separation = {
  approvedHead: APPROVED.head,
  ruling: APPROVED.ruling,
  dInputsIdenticalToApprovedHead: true,
  productRulingsChecked: productRulings.length,
  productRulingClausesAbsentFromDInputs: clauses.length,
  forbiddenInDInputs: forbidden,
  reviewOnlyMaterialUnreferencedByDInputs: isolated,
};

const entry = (rel: string) => {
  const bytes = readFileSync(path.join(here, rel));
  const digest = createHash('sha256').update(bytes).digest();
  return { path: rel, bytes: bytes.length, sha256: digest.toString('hex'), cid: cidRaw(digest) };
};

// Common-contract digest: sha256 of the canonical JSON (keys sorted, no whitespace) of eval-ir.v1.json `input`
// (diff.md §5.1-5.2) and `exception` (§5.3), the parts every arm shares.
const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`
  : JSON.stringify(v);
const evalIr = JSON.parse(readFileSync(path.join(here, 'eval-ir.v1.json'), 'utf8'));
const commonContractText = canonical({ input: evalIr.input, exception: evalIr.exception });
const commonContract = {
  adopted: 'AwaiSpec msg_7f4b55e4ce29 (2026-12-07): diff.md §5.1-5.2 as the all-arm common entry, §5.3 as an experimental fail-closed exception',
  pending: ['semantic approval', 'Registration Gate'],
  digestOf: 'canonical JSON (sorted keys, no whitespace) of {input, exception} from eval-ir.v1.json',
  sha256: createHash('sha256').update(commonContractText).digest('hex'),
};

const manifest = {
  schema: 'awai.arm-d.package-manifest.v1',
  status: 'rule ledger v1 (final) and all-arm addendum v1, fixed by AwaiSpec msg_e3b24532fd62; semantics approved only for the declared contract at head d9b2610c and the observed range',
  item: 'item 839 / AWAI-4320',
  scope: 'Every ledger leaf is mapped (no unrepresented step). Agreement is shown on the 13 public vectors and on the review-only synthetic cases; equivalence over all inputs is not claimed.',
  evidence: 'Results computed with eval-ir.v1 are not executions of Foundry-native conditions and are not evidence of one. No OSDK write action is applied.',
  submission: {
    language: 'Python 3 (arms C and D)',
    dInputs: 'declarative only: OSDK ontology source and its maker IR, the contract lists derived from the pinned source by constant name, the evaluation IR and its JSON, the shared public vectors',
    excludedFromDInputs: ['executable evaluators (verify.mts and any other)', 'the pinned reference JavaScript', 'hidden scoring'],
  },
  contract: {
    repository: 'kotoba-lang/kotoba',
    commit: '3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16',
    canonical: { path: 'lib/kotoba.wasmWebcomponent/docs/client-runtime.md', sha256: '028d3d12221a06dd011d0d1ec01dad9fbbb964118050b7db054cc5cb17b0774e' },
    referenceBase: 'lib/kotoba.wasmWebcomponent/docs/',
    implementation: { path: 'lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js', export: 'clientRuntimeProblems', sha256: '8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755', role: 'confirmation reference only; not an Arm D input' },
    schema: 'kotoba.app.client-runtime.v1',
  },
  inputs: {
    publicVectors: { comment: 'AWAI-4320#comment-c1c9afbf-59c4-4c2f-a5be-fdb1a5a20d25', file: 'fixtures/public-vectors.json', sha256: 'bb27bddc5790abe2d1daff2448cbff1379387317052452e4ef2375d263e44a8c', cases: 13, allow: 3, refuse: 10 },
    ruleIndex: { comment: 'AWAI-4320#comment-0352761f-ffd6-474a-bc17-3aca36f13916', file: 'fixtures/awaispec-r-index-v0.1.txt', sha256: 'eb1ab24a6e729b00666ed07437d85c52f780566dbc53afd9fa6a4c2f83afd91b', final: false },
    awaiSpecDecisions: ['msg_31b7b6fa6ce9', 'msg_a449d3c66e4d'],
    awaiSpecReview: 'msg_1d402d2ce85d',
    awaiSpecCommonContract: 'msg_7f4b55e4ce29',
    awaiSpecRuling: 'msg_e3b24532fd62',
    coordinatorInstruction: 'msg_f1bca2945460',
    derivedLists: { file: 'derived/lists.json', generator: 'derive-lists.mts', source: 'lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js', sourceSha256: '8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755', rule: 'each list is identical to the named constant at the pinned source line; none is written by hand' },
    syntheticCases: { file: 'review/synthetic-cases.json', generator: 'review/synthetic.mts', role: 'review-only confirmation (Arm D vs pinned reference); not Arm D inputs, not hidden tests' },
    entryCases: { file: 'review/entry-cases.json', generator: 'review/entry.mts', role: 'independent evaluation of the adopted common entry; expected values from the adopted order and the pinned JS' },
    boundaryCases: { file: 'review/boundary-cases.json', generator: 'review/boundary.mts', role: 'independent evaluation of Python 3 boundaries; the pinned JS is the expected value' },
    pythonNaive: { file: 'review/python-naive.json', generator: 'review/python_naive.py', role: 'where naive Python 3 differs from the pinned JS on the boundary primitives' },
  },
  commonContract,
  fixedSpecificationVersions: {
    'addendum.v1.md': 'addendum v1: adopted pinned-JS compatibility rules (scored, all arms) and product rulings (not D inputs, not scored)',
    'rules.md': 'rule ledger v1 (final)',
    'ledger.md': 'rule ledger v1 (final), generated by review/ledger.mts from the D inputs only',
  },
  separation,
  cid: { version: 1, codec: 'raw', multihash: 'sha2-256', multibase: 'base32' },
  dInputs: GROUPS.dInputs.map(entry),
  fixedSpecification: GROUPS.fixedSpecification.map(entry),
  reviewDocuments: GROUPS.reviewDocuments.map(entry),
  reviewOnlyComparison: GROUPS.reviewOnlyComparison.map(entry),
  independentEvaluation: GROUPS.independentEvaluation.map(entry),
  confirmationOnly: GROUPS.confirmationOnly.map(entry),
};
const text = `${JSON.stringify(manifest, null, 2)}\n`;
if (check) {
  let current = '';
  try { current = readFileSync(manifestPath, 'utf8'); } catch { /* missing */ }
  if (current !== text) { console.error('MANIFEST.json is stale; run pnpm run armd:client-runtime:manifest'); process.exit(1); }
  console.log(`MANIFEST.json matches ${present.length} files`);
} else {
  writeFileSync(manifestPath, text);
  for (const [group, files] of Object.entries(GROUPS)) for (const f of files) { const e = entry(f); console.log(`${group.padEnd(20)} ${e.sha256}  ${e.cid}  ${f}`); }
}
