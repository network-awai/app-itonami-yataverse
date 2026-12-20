import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStandardVocabularySnapshots,
  executeStandardVocabularySql,
  standardVocabularyFacts,
  type StandardVocabularyInput,
} from '../src/standard-vocab-sql.mts';
import { verifyOntologySnapshot } from '../src/ontology.mts';
import { WORKER_SNAPSHOT_LIMITS } from '../src/osdk/snapshot-limits.mts';

function input(): StandardVocabularyInput {
  const row = {
    familyId: 'w3c-tr', publisher: 'W3C', officialUrl: 'https://www.w3.org/TR/', accessClass: 'public-codebook', license: 'W3C Document License',
    requiresOwner: false, metadataOnly: true, denominator: 1, collected: 1, missing: 0, coverageRatio: 1, denominatorState: 'measured',
    countSourceUrl: 'https://www.w3.org/TR/', countMethod: 'html-reported-total', unknownReason: null,
    ontologyFile: 'ontology/domains/standard-vocabulary/rows.kotoba', schemeId: 'w3c-tr', staleState: 'fresh', sqlVisible: 'pending',
    observedAt: '2026-12-20T00:00:00.000Z', fullTextBytesHeld: 0 as const, piiExcluded: true as const,
  };
  const paid = { ...row, familyId: 'ieee-standards', publisher: 'IEEE', accessClass: 'metadata-only-paid', requiresOwner: true, metadataOnly: true, denominator: null, collected: 0, missing: null, coverageRatio: null, denominatorState: 'unknown', countSourceUrl: null, unknownReason: 'no public total', schemeId: 'ieee-standards' };
  const scheme = { schemeId: 'w3c-tr', familyId: 'w3c-tr', standardCode: 'w3c-tr', denominator: 1, collected: 1, missing: 0, coverageRatio: 1, denominatorState: 'measured', officialUrl: 'https://www.w3.org/TR/', countSourceUrl: 'https://www.w3.org/TR/', countMethod: 'html-reported-total', license: 'W3C Document License', ontologyFile: 'ontology/domains/standard-vocabulary/rows.kotoba', wave: 'w3c-tr', staleState: 'fresh', sqlVisible: 'pending', requiresOwner: false, metadataOnly: true, duplicateOf: null, fullTextBytesHeld: 0 as const, piiExcluded: true as const };
  const codebook = { rowId: 'w3c-tr:https://www.w3.org/TR/x/', schemeId: 'w3c-tr', familyId: 'w3c-tr', code: 'https://www.w3.org/TR/x/', codeKind: 'Standard', parentCode: 'Web', sourceUrl: 'https://www.w3.org/TR/x/', observedAt: '2026-12-19', license: 'W3C Document License', requiresOwner: false, metadataOnly: true, fullTextBytesHeld: 0 as const, piiExcluded: true as const };
  return { rows: [row, paid], reports: [{ reportId: 'https://www.w3.org/TR/x/', familyId: 'w3c-tr', title: 'X', url: 'https://www.w3.org/TR/x/', maturity: 'Standard', date: '2026-12-19', family: 'Web', fullTextBytesHeld: 0, piiExcluded: true }], schemes: [scheme], codebookRows: [codebook], sourceSha256: 'test' };
}

test('standard vocabulary facts carry zero full text, PII exclusion, and paid owner gates', () => {
  const f = standardVocabularyFacts(input());
  assert.equal(f.families.length, 2);
  const ieee = f.families.find((x) => x.familyId === 'ieee-standards')!;
  assert.equal(ieee.metadataOnly, true);
  assert.equal(ieee.requiresOwner, true);
  assert.equal(ieee.denominator, null);
  assert.equal(ieee.fullTextBytesHeld, 0);
  assert.equal(ieee.piiExcluded, true);
  assert.equal(f.reports.length, 1);
  assert.equal(f.schemes.length, 1);
  assert.equal(f.codebook.length, 1);
});

test('standard vocabulary snapshots verify under Worker limits and return SQL rows', () => {
  const snaps = buildStandardVocabularySnapshots(input());
  assert.ok(snaps['standard-families-00']);
  assert.ok(snaps['standard-reports-00']);
  const familySnap = verifyOntologySnapshot(snaps['standard-families-00'].carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snaps['standard-families-00'].basisCid });
  const rows = executeStandardVocabularySql(familySnap, 'SELECT COUNT(*) AS n FROM StandardFamily');
  assert.equal(rows[0].n, 2);
  const reportSnap = verifyOntologySnapshot(snaps['standard-reports-00'].carBytes, { limits: WORKER_SNAPSHOT_LIMITS, expectedBasisCid: snaps['standard-reports-00'].basisCid });
  assert.equal(executeStandardVocabularySql(reportSnap, 'SELECT COUNT(*) AS n FROM StandardReport')[0].n, 1);
});
