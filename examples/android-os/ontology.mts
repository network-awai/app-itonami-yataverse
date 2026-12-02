import { defineLink, defineObject } from '@osdk/maker';

const string = { type: 'string' } as const;

export const androidSource = defineObject({
  apiName: 'AndroidSource', displayName: 'Android source', pluralDisplayName: 'Android sources',
  primaryKeyPropertyApiName: 'sourceId', titlePropertyApiName: 'label',
  properties: { sourceId: string, label: string, publisher: string, url: string, revision: string, reviewedOn: { type: 'date' } },
});

export const androidDomain = defineObject({
  apiName: 'AndroidDomain', displayName: 'Android domain', pluralDisplayName: 'Android domains',
  primaryKeyPropertyApiName: 'domainId', titlePropertyApiName: 'label',
  properties: { domainId: string, label: string, scope: string, nextCoverage: string },
});

export const androidConcept = defineObject({
  apiName: 'AndroidConcept', displayName: 'Android concept', pluralDisplayName: 'Android concepts',
  primaryKeyPropertyApiName: 'conceptId', titlePropertyApiName: 'label',
  properties: { conceptId: string, label: string, kind: string, domainId: string, sourceId: string, summary: string },
});

export const androidRelationship = defineObject({
  apiName: 'AndroidRelationship', displayName: 'Android relationship', pluralDisplayName: 'Android relationships',
  primaryKeyPropertyApiName: 'relationshipId', titlePropertyApiName: 'predicate',
  properties: { relationshipId: string, subjectId: string, predicate: string, objectId: string, sourceId: string },
});

export const androidRequirement = defineObject({
  apiName: 'AndroidRequirement', displayName: 'Android requirement', pluralDisplayName: 'Android requirements',
  primaryKeyPropertyApiName: 'requirementId', titlePropertyApiName: 'label',
  properties: { requirementId: string, label: string, conceptId: string, sourceId: string, scope: string, criterion: string, authority: string },
});

export const androidVerification = defineObject({
  apiName: 'AndroidVerification', displayName: 'Android verification', pluralDisplayName: 'Android verifications',
  primaryKeyPropertyApiName: 'verificationId', titlePropertyApiName: 'label',
  properties: { verificationId: string, label: string, requirementId: string, sourceId: string, environment: string, procedure: string },
});

export const androidTarget = defineObject({
  apiName: 'AndroidTarget', displayName: 'Android target', pluralDisplayName: 'Android targets',
  primaryKeyPropertyApiName: 'targetId', titlePropertyApiName: 'label',
  properties: { targetId: string, label: string, environment: string, architecture: string, sourceId: string },
});

export const androidBuild = defineObject({
  apiName: 'AndroidBuild', displayName: 'Android build', pluralDisplayName: 'Android builds',
  primaryKeyPropertyApiName: 'buildId', titlePropertyApiName: 'fingerprint',
  properties: { buildId: string, fingerprint: string, manifestSha256: string, targetId: string, variant: string },
});

export const androidArtifact = defineObject({
  apiName: 'AndroidArtifact', displayName: 'Android artifact', pluralDisplayName: 'Android artifacts',
  primaryKeyPropertyApiName: 'artifactId', titlePropertyApiName: 'label',
  properties: { artifactId: string, label: string, buildId: string, sha256: string, kind: string, signingClass: string },
});

export const androidEvidence = defineObject({
  apiName: 'AndroidEvidence', displayName: 'Android evidence', pluralDisplayName: 'Android evidence records',
  primaryKeyPropertyApiName: 'evidenceId', titlePropertyApiName: 'result',
  properties: { evidenceId: string, verificationId: string, artifactId: string, result: string, observedAt: { type: 'timestamp' }, receiptUri: string },
});

defineLink({
  apiName: 'domain-concepts',
  one: { object: androidDomain, metadata: { apiName: 'concepts' } },
  toMany: { object: androidConcept, metadata: { apiName: 'domain' } },
  manyForeignKeyProperty: 'domainId',
});
defineLink({
  apiName: 'source-concepts',
  one: { object: androidSource, metadata: { apiName: 'concepts' } },
  toMany: { object: androidConcept, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'concept-outgoing',
  one: { object: androidConcept, metadata: { apiName: 'outgoingRelationships' } },
  toMany: { object: androidRelationship, metadata: { apiName: 'subject' } },
  manyForeignKeyProperty: 'subjectId',
});
defineLink({
  apiName: 'concept-incoming',
  one: { object: androidConcept, metadata: { apiName: 'incomingRelationships' } },
  toMany: { object: androidRelationship, metadata: { apiName: 'relatedConcept' } },
  manyForeignKeyProperty: 'objectId',
});
defineLink({
  apiName: 'source-relationships',
  one: { object: androidSource, metadata: { apiName: 'relationships' } },
  toMany: { object: androidRelationship, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'concept-requirements',
  one: { object: androidConcept, metadata: { apiName: 'requirements' } },
  toMany: { object: androidRequirement, metadata: { apiName: 'concept' } },
  manyForeignKeyProperty: 'conceptId',
});
defineLink({
  apiName: 'source-requirements',
  one: { object: androidSource, metadata: { apiName: 'requirements' } },
  toMany: { object: androidRequirement, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'requirement-verifications',
  one: { object: androidRequirement, metadata: { apiName: 'verifications' } },
  toMany: { object: androidVerification, metadata: { apiName: 'requirement' } },
  manyForeignKeyProperty: 'requirementId',
});
defineLink({
  apiName: 'source-verifications',
  one: { object: androidSource, metadata: { apiName: 'verifications' } },
  toMany: { object: androidVerification, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'source-targets',
  one: { object: androidSource, metadata: { apiName: 'targets' } },
  toMany: { object: androidTarget, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'target-builds',
  one: { object: androidTarget, metadata: { apiName: 'builds' } },
  toMany: { object: androidBuild, metadata: { apiName: 'target' } },
  manyForeignKeyProperty: 'targetId',
});
defineLink({
  apiName: 'build-artifacts',
  one: { object: androidBuild, metadata: { apiName: 'artifacts' } },
  toMany: { object: androidArtifact, metadata: { apiName: 'build' } },
  manyForeignKeyProperty: 'buildId',
});
defineLink({
  apiName: 'artifact-evidence',
  one: { object: androidArtifact, metadata: { apiName: 'evidence' } },
  toMany: { object: androidEvidence, metadata: { apiName: 'artifact' } },
  manyForeignKeyProperty: 'artifactId',
});
defineLink({
  apiName: 'verification-evidence',
  one: { object: androidVerification, metadata: { apiName: 'evidence' } },
  toMany: { object: androidEvidence, metadata: { apiName: 'verification' } },
  manyForeignKeyProperty: 'verificationId',
});
