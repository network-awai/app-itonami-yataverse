import { defineAction, defineLink, defineObject } from '@osdk/maker';

const text = () => ({ type: 'string' }) as const;
const integer = () => ({ type: 'integer' }) as const;
const double = () => ({ type: 'double' }) as const;
const boolean = () => ({ type: 'boolean' }) as const;
const timestamp = () => ({ type: 'timestamp' }) as const;

export const compliancePolicy = defineObject({
  apiName: 'SourceAndroidCompliancePolicy',
  displayName: 'source.android.com Compliance Policy',
  pluralDisplayName: 'source.android.com Compliance Policies',
  primaryKeyPropertyApiName: 'policyId',
  titlePropertyApiName: 'licenseId',
  properties: {
    policyId: text(),
    licenseId: text(),
    apache2Sha256: text(),
    apache2Url: text(),
    ccBy4Url: text(),
    ccBy4LegalCodeUrl: text(),
    sourceLicenseUrl: text(),
    attributionEn: text(),
    attributionJa: text(),
    trademarkNotice: text(),
    nonEndorsementNotice: text(),
    permittedUses: text(),
    prohibitedUses: text(),
    usageRestrictionSummary: text(),
    recrawlMaxRequestsPerSec: double(),
    recrawlMaxConcurrency: integer(),
    recrawlThrottleDecisionRef: text(),
    respectRobotsTxt: boolean(),
    authuserUrlCount: integer(),
    sitemapAuthuserUrlCount: integer(),
    excludedHttpErrorCount: integer(),
    excludedBinaryDocCount: integer(),
    excludedMetaLegalCount: integer(),
    excludedSeparateLicenseCount: integer(),
    excludedNotLicensedCount: integer(),
  },
});

export const redistributablePack = defineObject({
  apiName: 'SourceAndroidRedistributablePack',
  displayName: 'source.android.com Redistributable Pack',
  pluralDisplayName: 'source.android.com Redistributable Packs',
  primaryKeyPropertyApiName: 'datasetId',
  titlePropertyApiName: 'datasetId',
  properties: {
    datasetId: text(),
    policyId: text(),
    schema: text(),
    sourceOntologyRid: text(),
    sourceUrl: text(),
    snapshotCreatedAt: timestamp(),
    generatedAt: timestamp(),
    rootCid: text(),
    rootBytes: integer(),
    rootSha256: text(),
    artifactCount: integer(),
    carCount: integer(),
    verifiedBlockCount: integer(),
    totalPayloadBytes: integer(),
    totalCarBytes: integer(),
    includedPageCount: integer(),
    excludedPageCount: integer(),
    sectionCount: integer(),
    headingCount: integer(),
    linkCount: integer(),
    entityCount: integer(),
    yataverseBaseUrl: text(),
    yataversePinStatus: text(),
    dataladRepoUrl: text(),
    dataladPrRef: text(),
    dataladBranch: text(),
  },
});

export const packArtifact = defineObject({
  apiName: 'SourceAndroidPackArtifact',
  displayName: 'source.android.com Pack Artifact',
  pluralDisplayName: 'source.android.com Pack Artifacts',
  primaryKeyPropertyApiName: 'artifactId',
  titlePropertyApiName: 'name',
  properties: {
    artifactId: text(),
    datasetId: text(),
    name: text(),
    category: text(),
    mediaType: text(),
    bytes: integer(),
    sha256: text(),
    cid: text(),
    yataverseUrl: text(),
    annexKeyHint: text(),
  },
});

export const packCar = defineObject({
  apiName: 'SourceAndroidPackCar',
  displayName: 'source.android.com Pack CAR',
  pluralDisplayName: 'source.android.com Pack CARs',
  primaryKeyPropertyApiName: 'carId',
  titlePropertyApiName: 'filename',
  properties: {
    carId: text(),
    datasetId: text(),
    chunkIndex: integer(),
    filename: text(),
    bytes: integer(),
    sha256: text(),
    blockCount: integer(),
    rootCount: integer(),
    yataverseReceiptCid: text(),
    pinStatus: text(),
  },
});

export const crawlAuditRun = defineObject({
  apiName: 'SourceAndroidCrawlAuditRun',
  displayName: 'source.android.com Crawl Audit Run',
  pluralDisplayName: 'source.android.com Crawl Audit Runs',
  primaryKeyPropertyApiName: 'runId',
  titlePropertyApiName: 'mode',
  properties: {
    runId: text(),
    datasetId: text(),
    mode: text(),
    status: text(),
    startedAt: timestamp(),
    finishedAt: timestamp(),
    durationMs: integer(),
    pageRequests: integer(),
    sitemapRequests: integer(),
    totalRequests: integer(),
    requestsPerSecond: double(),
    maxConcurrency: integer(),
    respectRobotsTxt: boolean(),
    userAgent: text(),
  },
});

export const cleanPage = defineObject({
  apiName: 'SourceAndroidCleanPage',
  displayName: 'source.android.com Clean Page',
  pluralDisplayName: 'source.android.com Clean Pages',
  primaryKeyPropertyApiName: 'pageId',
  titlePropertyApiName: 'title',
  properties: {
    pageId: text(),
    datasetId: text(),
    originalUrl: text(),
    title: text(),
    locale: text(),
    topSection: text(),
    licenseId: text(),
    attributionEn: text(),
    attributionJa: text(),
    contentSha256: text(),
    recordedAt: timestamp(),
  },
});

export const recrawlPlan = defineObject({
  apiName: 'SourceAndroidRecrawlPlan',
  displayName: 'source.android.com Re-crawl Plan',
  pluralDisplayName: 'source.android.com Re-crawl Plans',
  primaryKeyPropertyApiName: 'planId',
  titlePropertyApiName: 'mode',
  properties: {
    planId: text(),
    datasetId: text(),
    mode: text(),
    maxRequestsPerSec: double(),
    maxConcurrency: integer(),
    respectRobotsTxt: boolean(),
    intendedUse: text(),
    requestedBy: text(),
    requestedAt: timestamp(),
  },
});

defineLink({
  apiName: 'policy-packs',
  one: { object: compliancePolicy, metadata: { apiName: 'packs' } },
  toMany: { object: redistributablePack, metadata: { apiName: 'compliancePolicy' } },
  manyForeignKeyProperty: 'policyId',
});

defineLink({
  apiName: 'pack-artifacts',
  one: { object: redistributablePack, metadata: { apiName: 'artifacts' } },
  toMany: { object: packArtifact, metadata: { apiName: 'pack' } },
  manyForeignKeyProperty: 'datasetId',
});

defineLink({
  apiName: 'pack-cars',
  one: { object: redistributablePack, metadata: { apiName: 'cars' } },
  toMany: { object: packCar, metadata: { apiName: 'pack' } },
  manyForeignKeyProperty: 'datasetId',
});

defineLink({
  apiName: 'pack-crawl-runs',
  one: { object: redistributablePack, metadata: { apiName: 'crawlRuns' } },
  toMany: { object: crawlAuditRun, metadata: { apiName: 'pack' } },
  manyForeignKeyProperty: 'datasetId',
});

defineLink({
  apiName: 'pack-clean-pages',
  one: { object: redistributablePack, metadata: { apiName: 'cleanPages' } },
  toMany: { object: cleanPage, metadata: { apiName: 'pack' } },
  manyForeignKeyProperty: 'datasetId',
});

defineLink({
  apiName: 'pack-recrawl-plans',
  one: { object: redistributablePack, metadata: { apiName: 'recrawlPlans' } },
  toMany: { object: recrawlPlan, metadata: { apiName: 'pack' } },
  manyForeignKeyProperty: 'datasetId',
});

const parameter = (parameterId: string) => ({ type: 'parameterId', parameterId }) as const;
const staticString = (value: string) => ({ type: 'staticValue', staticValue: { type: 'string', string: { string: value } } }) as const;
const staticInteger = (value: number) => ({ type: 'staticValue', staticValue: { type: 'integer', integer: { integer: value } } }) as const;
const staticDouble = (value: number) => ({ type: 'staticValue', staticValue: { type: 'double', double: { double: value } } }) as const;
const staticBoolean = (value: boolean) => ({ type: 'staticValue', staticValue: { type: 'boolean', boolean: { boolean: value } } }) as const;

defineAction({
  apiName: 'schedule-source-android-recrawl',
  displayName: 'Schedule compliant source.android.com re-crawl',
  description: 'Enforces msg_f49be0e5487a throttle caps (<= 2 req/s, concurrency <= 4), robots.txt compliance, and ontology/search-only usage.',
  status: 'active',
  parameters: [
    {
      id: 'planId',
      displayName: 'Plan ID',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'pack',
      displayName: 'Redistributable Pack',
      type: { type: 'objectReference', objectReference: { objectTypeId: 'SourceAndroidRedistributablePack' } },
      validation: { required: true, allowedValues: { type: 'objectQuery' } },
    },
    {
      id: 'mode',
      displayName: 'Crawl Mode',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'maxRequestsPerSec',
      displayName: 'Max Requests Per Second (<= 2)',
      type: 'double',
      validation: { required: true, allowedValues: { type: 'range' } },
    },
    {
      id: 'maxConcurrency',
      displayName: 'Max Concurrency (<= 4)',
      type: 'integer',
      validation: { required: true, allowedValues: { type: 'range' } },
    },
    {
      id: 'respectRobotsTxt',
      displayName: 'Respect robots.txt',
      type: 'boolean',
      validation: { required: true, allowedValues: { type: 'boolean' } },
    },
    {
      id: 'intendedUse',
      displayName: 'Intended Use (ontology-indexing | technical-search)',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'requestedBy',
      displayName: 'Requested By',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'requestedAt',
      displayName: 'Requested At',
      type: 'timestamp',
      validation: { required: true, allowedValues: { type: 'datetime' } },
    },
  ],
  rules: [{
    type: 'addObjectRule',
    addObjectRule: {
      objectTypeId: 'SourceAndroidRecrawlPlan',
      propertyValues: {
        planId: parameter('planId'),
        datasetId: parameter('pack'),
        mode: parameter('mode'),
        maxRequestsPerSec: parameter('maxRequestsPerSec'),
        maxConcurrency: parameter('maxConcurrency'),
        respectRobotsTxt: parameter('respectRobotsTxt'),
        intendedUse: parameter('intendedUse'),
        requestedBy: parameter('requestedBy'),
        requestedAt: parameter('requestedAt'),
      },
    },
  }],
  validation: [
    {
      condition: {
        type: 'comparison',
        comparison: { operator: 'LESS_THAN_OR_EQUALS', left: parameter('maxRequestsPerSec'), right: staticDouble(2) },
      },
      displayMetadata: {
        failureMessage: 'recrawl-rps-cap: Future source.android.com re-crawl must enforce <= 2 req/s (msg_f49be0e5487a).',
        typeClasses: [],
      },
    },
    {
      condition: {
        type: 'comparison',
        comparison: { operator: 'GREATER_THAN', left: parameter('maxRequestsPerSec'), right: staticDouble(0) },
      },
      displayMetadata: {
        failureMessage: 'recrawl-rps-positive: maxRequestsPerSec must be > 0.',
        typeClasses: [],
      },
    },
    {
      condition: {
        type: 'comparison',
        comparison: { operator: 'LESS_THAN_OR_EQUALS', left: parameter('maxConcurrency'), right: staticInteger(4) },
      },
      displayMetadata: {
        failureMessage: 'recrawl-concurrency-cap: Future source.android.com re-crawl must enforce concurrency <= 4 (msg_f49be0e5487a).',
        typeClasses: [],
      },
    },
    {
      condition: {
        type: 'comparison',
        comparison: { operator: 'GREATER_THAN_OR_EQUALS', left: parameter('maxConcurrency'), right: staticInteger(1) },
      },
      displayMetadata: {
        failureMessage: 'recrawl-concurrency-positive: maxConcurrency must be >= 1.',
        typeClasses: [],
      },
    },
    {
      condition: {
        type: 'comparison',
        comparison: { operator: 'EQUALS', left: parameter('respectRobotsTxt'), right: staticBoolean(true) },
      },
      displayMetadata: {
        failureMessage: 'robots-txt-required: respectRobotsTxt must be true.',
        typeClasses: [],
      },
    },
    {
      condition: {
        type: 'or',
        or: {
          conditions: [
            {
              type: 'comparison',
              comparison: { operator: 'EQUALS', left: parameter('intendedUse'), right: staticString('ontology-indexing') },
            },
            {
              type: 'comparison',
              comparison: { operator: 'EQUALS', left: parameter('intendedUse'), right: staticString('technical-search') },
            },
          ],
        },
      },
      displayMetadata: {
        failureMessage: 'permitted-use-only: Only ontology-indexing and technical-search are permitted; ML/AI/LLM training is strictly prohibited.',
        typeClasses: [],
      },
    },
  ],
});

defineAction({
  apiName: 'register-clean-aosp-page',
  displayName: 'Register attributed clean AOSP page metadata',
  description: 'Registers a clean source.android.com page metadata record requiring per-page AOSP modifications-based-on attribution, original source.android.com URL without authuser, and Apache-2.0 AND CC-BY-4.0 license.',
  status: 'active',
  parameters: [
    {
      id: 'pageId',
      displayName: 'Page ID',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'pack',
      displayName: 'Redistributable Pack',
      type: { type: 'objectReference', objectReference: { objectTypeId: 'SourceAndroidRedistributablePack' } },
      validation: { required: true, allowedValues: { type: 'objectQuery' } },
    },
    {
      id: 'originalUrl',
      displayName: 'Original source.android.com URL',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'title',
      displayName: 'Page Title',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'locale',
      displayName: 'Locale',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'topSection',
      displayName: 'Top Section',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'licenseId',
      displayName: 'License ID',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'attributionEn',
      displayName: 'AOSP Attribution (EN)',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'attributionJa',
      displayName: 'AOSP Attribution (JA)',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'contentSha256',
      displayName: 'Content SHA-256',
      type: 'string',
      validation: { required: true, allowedValues: { type: 'text' } },
    },
    {
      id: 'recordedAt',
      displayName: 'Recorded At',
      type: 'timestamp',
      validation: { required: true, allowedValues: { type: 'datetime' } },
    },
  ],
  rules: [{
    type: 'addObjectRule',
    addObjectRule: {
      objectTypeId: 'SourceAndroidCleanPage',
      propertyValues: {
        pageId: parameter('pageId'),
        datasetId: parameter('pack'),
        originalUrl: parameter('originalUrl'),
        title: parameter('title'),
        locale: parameter('locale'),
        topSection: parameter('topSection'),
        licenseId: parameter('licenseId'),
        attributionEn: parameter('attributionEn'),
        attributionJa: parameter('attributionJa'),
        contentSha256: parameter('contentSha256'),
        recordedAt: parameter('recordedAt'),
      },
    },
  }],
  validation: [
    {
      condition: {
        type: 'comparison',
        comparison: {
          operator: 'MATCHES',
          left: parameter('originalUrl'),
          right: staticString('https://source\\.android\\.com/[^\\s]*'),
        },
      },
      displayMetadata: {
        failureMessage: 'aosp-source-url-required: originalUrl must point to https://source.android.com/.',
        typeClasses: [],
      },
    },
    {
      condition: {
        type: 'not',
        not: {
          condition: {
            type: 'comparison',
            comparison: {
              operator: 'MATCHES',
              left: parameter('originalUrl'),
              right: staticString('.*authuser=.*'),
            },
          },
        },
      },
      displayMetadata: {
        failureMessage: 'no-authuser-url: originalUrl must not include authuser= query parameters.',
        typeClasses: [],
      },
    },
    {
      condition: {
        type: 'comparison',
        comparison: {
          operator: 'MATCHES',
          left: parameter('attributionEn'),
          right: staticString('.*modifications based on.*Android Open Source Project.*Creative Commons 4\\.0 Attribution License.*'),
        },
      },
      displayMetadata: {
        failureMessage: 'aosp-attribution-en-required: Per-page English AOSP "modifications based on" CC BY 4.0 attribution is required.',
        typeClasses: [],
      },
    },
    {
      condition: {
        type: 'comparison',
        comparison: {
          operator: 'MATCHES',
          left: parameter('attributionJa'),
          right: staticString('.*Android オープンソース プロジェクト.*改変.*クリエイティブ・コモンズ 4\\.0 表示ライセンス.*'),
        },
      },
      displayMetadata: {
        failureMessage: 'aosp-attribution-ja-required: Per-page Japanese AOSP modified-work CC BY 4.0 attribution is required.',
        typeClasses: [],
      },
    },
    {
      condition: {
        type: 'comparison',
        comparison: {
          operator: 'EQUALS',
          left: parameter('licenseId'),
          right: staticString('Apache-2.0 AND CC-BY-4.0'),
        },
      },
      displayMetadata: {
        failureMessage: 'dual-license-required: licenseId must be "Apache-2.0 AND CC-BY-4.0".',
        typeClasses: [],
      },
    },
  ],
});
