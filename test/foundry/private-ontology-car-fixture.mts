import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createClient, createPlatformClient } from '@osdk/client';
import { SqlQueries } from '@osdk/foundry.sqlqueries';
import { encodeCarV1 } from '../../src/car.mts';
import { decodeArrowIpcStream } from '../../src/ontology-flight-sql.mts';
import { sealPrivateOntologyCar } from '../../src/osdk/private-ontology-car.mts';
import { stagedSnapshot, child } from './worker-staged-fixture.mts';

const origin = 'https://yataverse.com';
export const carReader = { subject: 'car-reader', clientId: 'reader-app' };

export async function privateCarFixture(ontologyRid: string, snapshot = stagedSnapshot(),
  key = randomBytes(32).toString('base64url'),
  limits?: Parameters<typeof sealPrivateOntologyCar>[3],
) {
  const car = encodeCarV1([snapshot.basisCid], [...snapshot.blocks].map(([cid, bytes]) => ({ cid, bytes })));
  const { basisCid, envelope } = await sealPrivateOntologyCar(car, ontologyRid, key, limits);
  assert.equal(basisCid, snapshot.basisCid);
  return {
    snapshot, car, key, ontologyRid,
    storeKey: `foundry-private-ontology-cars/${basisCid}`,
    encrypted: new TextEncoder().encode(envelope),
    configuration: {
      FOUNDRY_ONTOLOGY_RID: ontologyRid, FOUNDRY_SNAPSHOT_CID: basisCid,
      FOUNDRY_PRIVATE_SNAPSHOTS: JSON.stringify({ [basisCid]: [carReader] }),
      FOUNDRY_PRIVATE_SNAPSHOT_KEY: key,
    },
  };
}

export async function assertPrivateCarRoutes(fetcher: typeof fetch, fixture: Awaited<ReturnType<typeof privateCarFixture>>,
  readerToken: string, otherToken: string,
) {
  const { basisCid, blockCids } = fixture.snapshot;
  for (const path of [
    `/ipfs/${basisCid}`, `/ipfs/${basisCid}?format=car`, `/ipfs/${blockCids.facts}`,
    `/ontology/graph?cid=${basisCid}`,
  ]) {
    const reply = await fetcher(origin + path);
    assert.equal(reply.status, 404, path);
    await reply.body?.cancel();
  }
  for (const path of ['sql', 'sparql']) {
    const reply = await fetcher(`${origin}/ontology/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cid: basisCid, query: path === 'sql' ? 'SELECT label FROM Child' : 'SELECT * WHERE { ?s ?p ?o }' }),
    });
    assert.equal(reply.status, 404, path);
    await reply.body?.cancel();
  }

  const url = `${origin}/api/v2/ontologies/${fixture.ontologyRid}/objects/Child/old`;
  const anonymous = await fetcher(url);
  assert.equal(anonymous.status, 401);
  await anonymous.body?.cancel();
  const client = createClient(origin, fixture.ontologyRid, async () => readerToken, undefined, fetcher);
  const other = createClient(origin, fixture.ontologyRid, async () => otherToken, undefined, fetcher);
  assert.equal((await client(child).fetchOne('old')).label, 'before');
  await assert.rejects(other(child).fetchOne('old'), { statusCode: 403, errorName: 'SnapshotPermissionDenied' });
  const platform = createPlatformClient(origin, async () => readerToken, undefined, fetcher);
  const otherPlatform = createPlatformClient(origin, async () => otherToken, undefined, fetcher);
  const query = { ontologyIdentifier: fixture.ontologyRid, query: "SELECT label FROM Child WHERE id = 'old'" };
  const sql = await SqlQueries.executeOntology(platform, query, { preview: true });
  assert.deepEqual(decodeArrowIpcStream(new Uint8Array(await sql.arrayBuffer())).rows, [{ label: 'before' }]);
  await assert.rejects(SqlQueries.executeOntology(otherPlatform, query, { preview: true }),
    { statusCode: 403, errorName: 'SnapshotPermissionDenied' });
}
