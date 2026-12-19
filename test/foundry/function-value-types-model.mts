import type { FunctionValueType } from '../../src/osdk/function-value-types.mts';

export const valueTypeRid = 'ri.ontology.main.value-type.17a75080-e79c-4ae6-85ec-706a0adbda9c';
export const foreignValueTypeRid = 'ri.ontology.main.value-type.66cb4963-bc58-4869-97a9-1b99598badf4';
const foreignOntology = 'ri.ontology.main.ontology.e37b9b8d-8dec-406a-9b91-36f5723e84d8';
export const previousValueType = {
  rid: valueTypeRid,
  version: '1.0.0',
  versionId: 'legacy/release+1%record',
  apiName: 'TicketCode',
  displayName: 'Ticket Code',
  baseType: { type: 'string' },
  constraints: [{ type: 'regex', pattern: '^T-[0-9]{4}$', partialMatch: false }],
};
export const currentValueType = {
  ...previousValueType,
  version: '2.0.0',
  versionId: 'current-published-id',
  description: 'Ticket identifier with at least four digits',
  constraints: [{ type: 'regex', pattern: '^T-[0-9]{4,}$', partialMatch: false }],
};

export function valueTypeCatalog(ontologyRid: string): FunctionValueType[] {
  const foreign = { ...previousValueType, rid: foreignValueTypeRid };
  return [
    { ontologyRid, latestVersionId: currentValueType.versionId, versions: [currentValueType, previousValueType] },
    { ontologyRid: foreignOntology, latestVersionId: foreign.versionId, versions: [foreign] },
  ];
}
