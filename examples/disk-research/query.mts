import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createClient } from '@osdk/client';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';

const statuses = ['measured', 'published', 'unmeasured'];
const [status, recordId] = process.argv.slice(2);
if (process.argv.length > 4 || (status && !statuses.includes(status))) {
  throw new Error('Usage: node examples/disk-research/query.mts [measured|published|unmeasured] [record-id]');
}

const read = async (name: string) => JSON.parse(await readFile(new URL(name, import.meta.url), 'utf8'));
const model: OntologyModel = await read('./model.json');
const rows = await read('./records.json');
const token = randomBytes(32).toString('hex');
const server = await startOsdkServer({ models: [model], token, seed: false });
const definition = (apiName: string) => ({ type: 'object' as const, apiName });
try {
  const store = server.stores.get(model.id)!;
  store.replaceAll(rows);
  if (store.count() !== Object.values(rows).flat().length) throw new Error('Duplicate record IDs');
  for (const row of rows.DiskResearchRecord) {
    if (!store.get('DiskResearchEvidence', row.evidenceId)) throw new Error('Missing evidence: ' + row.recordId);
  }
  const client = createClient(server.url, model.rid, async () => token);
  const records = client(definition('DiskResearchRecord'));
  const where = { ...(status ? { status } : {}), ...(recordId ? { recordId } : {}) };
  const { data, nextPageToken } = await records.where(where).fetchPage({ $pageSize: 500 });
  if (nextPageToken) throw new Error('Snapshot exceeded the query page size');
  const result = await Promise.all(data.map(async row => {
    const evidence = await row.$link.evidence.fetchOne();
    return {
      recordId: row.recordId, label: row.label, status: row.status, scope: row.scope,
      ...(row.status === 'measured' ? { valueMs: row.valueMs, statistic: row.statistic } : {}),
      ...(row.url ? { url: row.url } : {}),
      ...(row.sha256 ? { sha256: row.sha256 } : {}),
      evidence: { label: evidence.label, url: evidence.url, revision: evidence.revision },
    };
  }));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await server.close();
}
