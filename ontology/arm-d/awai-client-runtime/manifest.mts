// Arm D draft manifest (AWAI-4320, item 839). Confirmation tooling, not an Arm D input.
// Lists every package file with sha256 and CIDv1 (raw codec 0x55, sha2-256, base32), grouped into
// Arm D inputs, review documents, review-only comparison, independent evaluation and confirmation-only tools. MANIFEST.json does not list itself.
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
  reviewDocuments: ['README.md', 'rules.md', 'ledger.md', 'diff.md', 'fixtures/awaispec-r-index-v0.1.txt'],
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
  schema: 'awai.arm-d.package-manifest.v1-draft',
  status: 'draft before rule-ledger fixing (AwaiSpec semantic approval pending)',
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
    coordinatorInstruction: 'msg_f1bca2945460',
    derivedLists: { file: 'derived/lists.json', generator: 'derive-lists.mts', source: 'lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js', sourceSha256: '8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755', rule: 'each list is identical to the named constant at the pinned source line; none is written by hand' },
    syntheticCases: { file: 'review/synthetic-cases.json', generator: 'review/synthetic.mts', role: 'review-only confirmation (Arm D vs pinned reference); not Arm D inputs, not hidden tests' },
    entryCases: { file: 'review/entry-cases.json', generator: 'review/entry.mts', role: 'independent evaluation of the adopted common entry; expected values from the adopted order and the pinned JS' },
    boundaryCases: { file: 'review/boundary-cases.json', generator: 'review/boundary.mts', role: 'independent evaluation of Python 3 boundaries; the pinned JS is the expected value' },
    pythonNaive: { file: 'review/python-naive.json', generator: 'review/python_naive.py', role: 'where naive Python 3 differs from the pinned JS on the boundary primitives' },
  },
  commonContract,
  cid: { version: 1, codec: 'raw', multihash: 'sha2-256', multibase: 'base32' },
  dInputs: GROUPS.dInputs.map(entry),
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
