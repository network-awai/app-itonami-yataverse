// Arm D draft manifest (AWAI-4320, item 839): sha256 and CIDv1 (raw codec 0x55, sha2-256) of every
// package file, plus the pinned inputs. MANIFEST.json does not list itself.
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
function cidRaw(digest: Buffer) {
  // CIDv1 = <version 0x01><codec raw 0x55><multihash sha2-256 0x12, length 0x20, digest>; multibase 'b' base32.
  return `b${base32(Uint8Array.from([0x01, 0x55, 0x12, 0x20, ...digest]))}`;
}
function list(dir: string, prefix = ''): string[] {
  return readdirSync(dir).sort().flatMap((name) => {
    const rel = prefix ? `${prefix}/${name}` : name;
    return statSync(path.join(dir, name)).isDirectory() ? list(path.join(dir, name), rel) : [rel];
  }).filter((rel) => rel !== 'MANIFEST.json');
}

const files = list(here).map((rel) => {
  const bytes = readFileSync(path.join(here, rel));
  const digest = createHash('sha256').update(bytes).digest();
  return { path: rel, bytes: bytes.length, sha256: digest.toString('hex'), cid: cidRaw(digest) };
});
const manifest = {
  schema: 'awai.arm-d.package-manifest.v0-draft',
  status: 'draft before rule-ledger fixing (AwaiSpec semantic approval pending)',
  item: 'item 839 / AWAI-4320',
  target: {
    repository: 'kotoba-lang/kotoba',
    commit: '3ce4e9f80c232ff0b6e97d4a60916eb8d8ef5d16',
    source: { path: 'lib/kotoba.wasmWebcomponent/src/kotoba-client-runtime.js', export: 'clientRuntimeProblems', sha256: '8401a32a1d44de79e4751a9ee292e55446067b518d45d071888112ed81872755' },
    spec: { path: 'lib/kotoba.wasmWebcomponent/docs/client-runtime.md', sha256: '028d3d12221a06dd011d0d1ec01dad9fbbb964118050b7db054cc5cb17b0774e' },
    schema: 'kotoba.app.client-runtime.v1',
  },
  inputs: {
    publicVectors: { comment: 'AWAI-4320#comment-c1c9afbf-59c4-4c2f-a5be-fdb1a5a20d25', file: 'fixtures/public-vectors.json', sha256: 'bb27bddc5790abe2d1daff2448cbff1379387317052452e4ef2375d263e44a8c', cases: 13, allow: 3, refuse: 10 },
    ruleIndex: { comment: 'AWAI-4320#comment-0352761f-ffd6-474a-bc17-3aca36f13916', file: 'fixtures/awaispec-r-index-v0.1.txt', sha256: 'eb1ab24a6e729b00666ed07437d85c52f780566dbc53afd9fa6a4c2f83afd91b', final: false },
  },
  cid: { version: 1, codec: 'raw', multihash: 'sha2-256', multibase: 'base32' },
  files,
};
const text = `${JSON.stringify(manifest, null, 2)}\n`;
if (check) {
  let current = '';
  try { current = readFileSync(manifestPath, 'utf8'); } catch { /* missing */ }
  if (current !== text) { console.error('MANIFEST.json is stale; run pnpm run armd:client-runtime:manifest'); process.exit(1); }
  console.log(`MANIFEST.json matches ${files.length} files`);
} else {
  writeFileSync(manifestPath, text);
  for (const f of files) console.log(`${f.sha256}  ${f.cid}  ${f.path}`);
}
