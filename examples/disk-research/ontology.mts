import { defineLink, defineObject } from '@osdk/maker';

const string = { type: 'string' } as const;
const double = { type: 'double' } as const;

const evidence = defineObject({
  apiName: 'DiskResearchEvidence', displayName: 'Disk research evidence',
  pluralDisplayName: 'Disk research evidence', primaryKeyPropertyApiName: 'evidenceId',
  titlePropertyApiName: 'label',
  properties: { evidenceId: string, label: string, url: string, revision: string },
});

const record = defineObject({
  apiName: 'DiskResearchRecord', displayName: 'Disk research record',
  pluralDisplayName: 'Disk research records', primaryKeyPropertyApiName: 'recordId',
  titlePropertyApiName: 'label',
  properties: {
    recordId: string, label: string, status: string, scope: string,
    valueMs: double, statistic: string, evidenceId: string, url: string, sha256: string,
  },
});

defineLink({
  apiName: 'disk-research-evidence-records',
  one: { object: evidence, metadata: { apiName: 'records' } },
  toMany: { object: record, metadata: { apiName: 'evidence' } },
  manyForeignKeyProperty: 'evidenceId',
});
