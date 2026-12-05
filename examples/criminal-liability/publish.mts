// examples/criminal-liability/publish.mts -- JUN-1550
//
// Builds the criminal-liability ontology snapshot from spec.json (copied
// unchanged from cloud-itonami/app-itonami-global-legislation-datoms
// @ f808d404ae34ece27bcd661bb13032380cd69b3a, ontology/criminal-liability.yataverse-spec.json),
// verifies it, and with --publish imports it to the configured Yataverse with
// the same client path `yataverse car-put` uses (signed storage receipt checked,
// every block read back and compared).
//
//   node examples/criminal-liability/publish.mts               build + verify + sample queries (offline)
//   node examples/criminal-liability/publish.mts --car out.car  also write the CARv1
//   node examples/criminal-liability/publish.mts --publish      import to Yataverse and write publish-receipt.json
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../../src/ontology.mjs';
import { executeSql } from '../../src/ontology-sql.mjs';

const here = new URL('./', import.meta.url);
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

const specBytes = readFileSync(new URL('spec.json', here));
const SPEC_SHA256 = '88033d42f872d1d0eb04a9ec0372c996677c8dfc3dcb4d01c163e34a7cf62079';
const specSha = createHash('sha256').update(specBytes).digest('hex');
if (specSha !== SPEC_SHA256) throw new Error(`spec.json sha256 ${specSha} != pinned ${SPEC_SHA256}`);

export function build() {
  const snapshot = buildOntologySnapshot(JSON.parse(specBytes.toString('utf8')));
  const car: Uint8Array = snapshot.carBytes;
  const verified = verifyOntologySnapshot(car, { expectedBasisCid: snapshot.basisCid });
  return { snapshot, car, verified };
}

const { snapshot, car, verified } = build();
const again = build();
if (again.snapshot.basisCid !== snapshot.basisCid) throw new Error('build is not deterministic');

const sql = (q: string) => executeSql(snapshot, q, { basisCid: snapshot.basisCid }).rows;
const summary = {
  specSha256: specSha,
  rootCid: snapshot.rootCid,
  blockCids: snapshot.blockCids,
  stats: snapshot.stats,
  carBytes: car.length,
  verified: Boolean(verified),
  sample: {
    supersessions: sql("SELECT code, name, supersedes FROM cl_doctrine WHERE supersedes != 'none' ORDER BY code"),
    provisions: sql('SELECT code, article, embodies, law_key FROM cl_provision ORDER BY code'),
  },
};

const carOut = value('--car');
if (carOut) writeFileSync(carOut, car);

if (flag('--publish')) {
  const { loadConfig } = await import('../../src/config.mjs');
  const { makeAuthorizer } = await import('../../src/auth.mjs');
  const { makeClient } = await import('../../src/client.mjs');
  const { loadKey } = await import('../../src/admin.mjs');
  const cfg = loadConfig();
  const authorize = makeAuthorizer(cfg, cfg.authMode === 'cacao' ? { cacaoKey: loadKey() } : {});
  const client = makeClient(cfg, { authorize });
  const put = await client.putCar(car);
  const remote = await client.verifyRemote(snapshot.rootCid);
  const out = { ...put, remoteVerify: { verified: remote.verified } };
  writeFileSync(new URL('publish-receipt.json', here), JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify({ rootCid: snapshot.rootCid, published: put.verified, remoteVerified: remote.verified, blocks: put.blocks }, null, 2));
} else {
  console.log(JSON.stringify(summary, null, 2));
}
