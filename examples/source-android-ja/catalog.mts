import type { Row } from '../../src/osdk/store.mts';

export const SOURCE_ANDROID_DATASET_ID = 'source-android-ja-redistributable-2026-12-03';
export const SOURCE_ANDROID_POLICY_ID = 'source-android-ja-compliance-v1';
export const SOURCE_ANDROID_ONTOLOGY_RID = 'ri.ontology.main.ontology.source-android-ja';
export const SOURCE_ANDROID_REDISTRIBUTABLE_ROOT_CID = 'bafyreihaylgtjjse46hahevxvk653nwuzztapmcic3q2l2qca7n75rzznm';
export const SOURCE_ANDROID_REDISTRIBUTABLE_ROOT_BYTES = 4706;
export const SOURCE_ANDROID_REDISTRIBUTABLE_ROOT_SHA256 = 'e0c2cd34a644e78e0392b7aabdddb6d4ce6607b04816e1a5ea0207dbfec7396b';

export const EXPECTED_APACHE_2_SHA256 = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30';
export const REQUIRED_LICENSE_ID = 'Apache-2.0 AND CC-BY-4.0';

export const AOSP_ATTRIBUTION_EN =
  'Portions of this page are modifications based on work created and shared by the Android Open Source Project and used according to terms described in the Creative Commons 4.0 Attribution License.';
export const AOSP_ATTRIBUTION_JA =
  'このページには、Android オープンソース プロジェクトにより作成および公開されたコンテンツの改変が含まれており、クリエイティブ・コモンズ 4.0 表示ライセンスの規約に基づいて利用されています。';
export const TRADEMARK_NOTICE =
  'Android is a trademark of Google LLC. Java and OpenJDK are trademarks or registered trademarks of Oracle and/or its affiliates.';
export const NON_ENDORSEMENT_NOTICE =
  'Independent derived ontology and search corpus; not endorsed by, sponsored by, or affiliated with Google LLC, the Android Open Source Project (AOSP), or Oracle and/or its affiliates.';

export const PERMITTED_USES = ['ontology-indexing', 'technical-search'] as const;
export const PROHIBITED_USES = [
  'machine-learning-training',
  'ai-model-training',
  'llm-pretraining-or-finetuning',
] as const;

export type PermittedUse = (typeof PERMITTED_USES)[number];

/** Future re-crawl throttle caps mandated by Decision msg_f49be0e5487a. */
export const MAX_RECRAWL_REQUESTS_PER_SEC = 2;
export const MAX_RECRAWL_CONCURRENCY = 4;
export const RECRAWL_THROTTLE_DECISION_REF = 'msg_f49be0e5487a';

export const YATAVERSE_BASE_URL = 'https://yataverse.com';
export const YATAVERSE_IPFS_PREFIX = '/ipfs/';
export const DATALAD_REPO_URL = 'https://github.com/network-awai/data-source-android-ja';
export const DATALAD_PR_REF = 'https://github.com/network-awai/data-source-android-ja/pull/1';
export const DATALAD_BRANCH = 'update/redistributable-pack';

export interface PackArtifactDescriptor {
  artifactId: string;
  datasetId: string;
  name: string;
  category: 'licenses' | 'audit' | 'content' | 'ontology';
  mediaType: string;
  bytes: number;
  sha256: string;
  cid: string;
  yataverseUrl: string;
  annexKeyHint: string;
}

export interface PackCarDescriptor {
  carId: string;
  datasetId: string;
  chunkIndex: number;
  filename: string;
  bytes: number;
  sha256: string;
  blockCount: number;
  rootCount: number;
  yataverseReceiptCid: string;
  pinStatus: 'pinned-and-verified';
}

export interface RecrawlPlanInput {
  maxRequestsPerSec: number;
  maxConcurrency: number;
  respectRobotsTxt: boolean;
  intendedUse: string;
}

export interface CleanPageAttributionInput {
  pageId: string;
  originalUrl: string;
  attributionEn: string;
  attributionJa: string;
  licenseId: string;
}

const ipfsUrl = (cid: string) => `${YATAVERSE_BASE_URL}${YATAVERSE_IPFS_PREFIX}${cid}`;

export const PACK_ARTIFACTS: readonly PackArtifactDescriptor[] = [
  {
    artifactId: 'licenses-apache-2-0',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    name: 'licenses/LICENSE-APACHE-2.0.txt',
    category: 'licenses',
    mediaType: 'text/plain',
    bytes: 11358,
    sha256: EXPECTED_APACHE_2_SHA256,
    cid: 'bafkreigpy52jxfxwhpjrypccwxchdp3vnakakpuepqiph2yagql3yur5ga',
    yataverseUrl: ipfsUrl('bafkreigpy52jxfxwhpjrypccwxchdp3vnakakpuepqiph2yagql3yur5ga'),
    annexKeyHint: 'SHA256E-s11358--cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30.0.txt',
  },
  {
    artifactId: 'licenses-notice-and-trademarks',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    name: 'licenses/NOTICE-AND-TRADEMARKS.md',
    category: 'licenses',
    mediaType: 'text/markdown',
    bytes: 2878,
    sha256: 'a9228dc57424d6f524308723e5daaabcf966d21161b16b2e6b3a9c4e0730bb82',
    cid: 'bafkreifjekg4k5be232simeheps5vkv47ftneelbwfvs42z2trhaomf3qi',
    yataverseUrl: ipfsUrl('bafkreifjekg4k5be232simeheps5vkv47ftneelbwfvs42z2trhaomf3qi'),
    annexKeyHint: 'SHA256E-s2878--a9228dc57424d6f524308723e5daaabcf966d21161b16b2e6b3a9c4e0730bb82.md',
  },
  {
    artifactId: 'audit-crawl-compliance-report',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    name: 'audit/crawl-compliance-report.json',
    category: 'audit',
    mediaType: 'application/json',
    bytes: 9210,
    sha256: '9d77e3f9c9753afa3f47e9b4ebfb7801266f53029b4fb8e05883c2417257acba',
    cid: 'bafkreie5o7r7tslvhl5d6r7jwtv7w6abezxvgau3j64oawedyjaxev5mxi',
    yataverseUrl: ipfsUrl('bafkreie5o7r7tslvhl5d6r7jwtv7w6abezxvgau3j64oawedyjaxev5mxi'),
    annexKeyHint: 'SHA256E-s9210--9d77e3f9c9753afa3f47e9b4ebfb7801266f53029b4fb8e05883c2417257acba.json',
  },
  {
    artifactId: 'content-pages-clean',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    name: 'content/pages-clean.jsonl.gz',
    category: 'content',
    mediaType: 'application/gzip',
    bytes: 9474804,
    sha256: 'd6fd84d96978d0d709a787f91135ec3312c307df3fb414be33b5c061c0f63102',
    cid: 'bafkreigw7wcns2ly2dlqtj4h7eitl3btclbqpxz7wqkl4m5vybq4b5rrai',
    yataverseUrl: ipfsUrl('bafkreigw7wcns2ly2dlqtj4h7eitl3btclbqpxz7wqkl4m5vybq4b5rrai'),
    annexKeyHint: 'SHA256E-s9474804--d6fd84d96978d0d709a787f91135ec3312c307df3fb414be33b5c061c0f63102.jsonl.gz',
  },
  {
    artifactId: 'ontology-metadata',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    name: 'ontology/ontology-metadata.json',
    category: 'ontology',
    mediaType: 'application/json',
    bytes: 123095,
    sha256: '2d9688da752980e97d5429a817ee08865ab6866b82e766d7472cb4b6d95d66da',
    cid: 'bafkreibns2enu5jjqdux2vbjval64ceglk3im24c45tnorzmws3nsxlg3i',
    yataverseUrl: ipfsUrl('bafkreibns2enu5jjqdux2vbjval64ceglk3im24c45tnorzmws3nsxlg3i'),
    annexKeyHint: 'SHA256E-s123095--2d9688da752980e97d5429a817ee08865ab6866b82e766d7472cb4b6d95d66da.json',
  },
  {
    artifactId: 'ontology-sections-clean',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    name: 'ontology/sections-clean.jsonl.gz',
    category: 'ontology',
    mediaType: 'application/gzip',
    bytes: 49334,
    sha256: '1fd9841ce1a3203e850ef778f01be399764b20d2d50a61cd30d8414d3b3debd8',
    cid: 'bafkreia73gcbzyndea7ikdxxpdybxy4zozfsbuwvbjq42mgyifgtwppl3a',
    yataverseUrl: ipfsUrl('bafkreia73gcbzyndea7ikdxxpdybxy4zozfsbuwvbjq42mgyifgtwppl3a'),
    annexKeyHint: 'SHA256E-s49334--1fd9841ce1a3203e850ef778f01be399764b20d2d50a61cd30d8414d3b3debd8.jsonl.gz',
  },
  {
    artifactId: 'ontology-headings-clean',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    name: 'ontology/headings-clean.jsonl.gz',
    category: 'ontology',
    mediaType: 'application/gzip',
    bytes: 1164216,
    sha256: '1f4d7c8d950c287bc53c439b51764fa45a69d40108fa186b9b2077558d004739',
    cid: 'bafkreia7jv6i3fimfb54kpcdtnixmt5elju5iaii7imgxgzao5ky2achhe',
    yataverseUrl: ipfsUrl('bafkreia7jv6i3fimfb54kpcdtnixmt5elju5iaii7imgxgzao5ky2achhe'),
    annexKeyHint: 'SHA256E-s1164216--1f4d7c8d950c287bc53c439b51764fa45a69d40108fa186b9b2077558d004739.jsonl.gz',
  },
  {
    artifactId: 'ontology-links-clean',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    name: 'ontology/links-clean.jsonl.gz',
    category: 'ontology',
    mediaType: 'application/gzip',
    bytes: 1649626,
    sha256: '34bd50c5a1c75760c21e98c35ecc581d14fcaee138139d9b80620b81d8de1af0',
    cid: 'bafkreibuxvimliohk5qmehuyynpmywa5ct6k5yjycoozxadcboa5rxq26a',
    yataverseUrl: ipfsUrl('bafkreibuxvimliohk5qmehuyynpmywa5ct6k5yjycoozxadcboa5rxq26a'),
    annexKeyHint: 'SHA256E-s1649626--34bd50c5a1c75760c21e98c35ecc581d14fcaee138139d9b80620b81d8de1af0.jsonl.gz',
  },
  {
    artifactId: 'ontology-entities-clean',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    name: 'ontology/entities-clean.jsonl.gz',
    category: 'ontology',
    mediaType: 'application/gzip',
    bytes: 146714,
    sha256: '3c65b15e52f56bf899ca5f0b1797d19c41876fc6f9c88046efef70796cd1fd70',
    cid: 'bafkreib4mwyv4uxvnp4jtss7bmlzpum4igdw7rxzzcaen37pob4wzup5oa',
    yataverseUrl: ipfsUrl('bafkreib4mwyv4uxvnp4jtss7bmlzpum4igdw7rxzzcaen37pob4wzup5oa'),
    annexKeyHint: 'SHA256E-s146714--3c65b15e52f56bf899ca5f0b1797d19c41876fc6f9c88046efef70796cd1fd70.jsonl.gz',
  },
];

export const PACK_CARS: readonly PackCarDescriptor[] = [
  {
    carId: 'part-001',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    chunkIndex: 0,
    filename: 'part-001.car',
    bytes: 12631972,
    sha256: '27ac38b7262b1f3273b2b1d63f60493c8916c221637b411818cb9319bd8466be',
    blockCount: 9,
    rootCount: 9,
    yataverseReceiptCid: 'bafyreihtp65xzqmvhp3e4v6rqujrxeikpnrxpoqcy23qbxbkkolrnz6z5m',
    pinStatus: 'pinned-and-verified',
  },
  {
    carId: 'part-002',
    datasetId: SOURCE_ANDROID_DATASET_ID,
    chunkIndex: 1,
    filename: 'part-002.car',
    bytes: 4803,
    sha256: '3768e5f71db2f3c5c57265f92b25e018279a8f2dbf7f249e4abd2699377195ca',
    blockCount: 1,
    rootCount: 1,
    yataverseReceiptCid: 'bafyreiegkmrzpi2z2loqrkmhfmgk3as466yrnezp5vkrbjiwui5d2totpy',
    pinStatus: 'pinned-and-verified',
  },
];

export const catalog: Record<string, Row[]> = {
  SourceAndroidCompliancePolicy: [
    {
      policyId: SOURCE_ANDROID_POLICY_ID,
      licenseId: REQUIRED_LICENSE_ID,
      apache2Sha256: EXPECTED_APACHE_2_SHA256,
      apache2Url: 'https://www.apache.org/licenses/LICENSE-2.0',
      ccBy4Url: 'https://creativecommons.org/licenses/by/4.0/',
      ccBy4LegalCodeUrl: 'https://creativecommons.org/licenses/by/4.0/legalcode',
      sourceLicenseUrl: 'https://source.android.com/license',
      attributionEn: AOSP_ATTRIBUTION_EN,
      attributionJa: AOSP_ATTRIBUTION_JA,
      trademarkNotice: TRADEMARK_NOTICE,
      nonEndorsementNotice: NON_ENDORSEMENT_NOTICE,
      permittedUses: PERMITTED_USES.join(','),
      prohibitedUses: PROHIBITED_USES.join(','),
      usageRestrictionSummary: 'Ontology indexing and technical search ONLY; ML/AI/LLM training strictly prohibited.',
      recrawlMaxRequestsPerSec: MAX_RECRAWL_REQUESTS_PER_SEC,
      recrawlMaxConcurrency: MAX_RECRAWL_CONCURRENCY,
      recrawlThrottleDecisionRef: RECRAWL_THROTTLE_DECISION_REF,
      respectRobotsTxt: true,
      authuserUrlCount: 0,
      sitemapAuthuserUrlCount: 0,
      excludedHttpErrorCount: 3,
      excludedBinaryDocCount: 40,
      excludedMetaLegalCount: 5,
      excludedSeparateLicenseCount: 10,
      excludedNotLicensedCount: 0,
    },
  ],
  SourceAndroidRedistributablePack: [
    {
      datasetId: SOURCE_ANDROID_DATASET_ID,
      policyId: SOURCE_ANDROID_POLICY_ID,
      schema: 'awai.source-android-ja.redistributable-ipld-manifest.v1',
      sourceOntologyRid: SOURCE_ANDROID_ONTOLOGY_RID,
      sourceUrl: 'https://source.android.com/?hl=ja',
      snapshotCreatedAt: '2026-12-03T01:30:00.000Z',
      generatedAt: '2026-12-03T01:29:22.740Z',
      rootCid: SOURCE_ANDROID_REDISTRIBUTABLE_ROOT_CID,
      rootBytes: SOURCE_ANDROID_REDISTRIBUTABLE_ROOT_BYTES,
      rootSha256: SOURCE_ANDROID_REDISTRIBUTABLE_ROOT_SHA256,
      artifactCount: 9,
      carCount: 2,
      verifiedBlockCount: 10,
      totalPayloadBytes: 12631235,
      totalCarBytes: 12636775,
      includedPageCount: 4763,
      excludedPageCount: 58,
      sectionCount: 747,
      headingCount: 49956,
      linkCount: 51507,
      entityCount: 10516,
      yataverseBaseUrl: YATAVERSE_BASE_URL,
      yataversePinStatus: 'pinned-and-verified',
      dataladRepoUrl: DATALAD_REPO_URL,
      dataladPrRef: DATALAD_PR_REF,
      dataladBranch: DATALAD_BRANCH,
    },
  ],
  SourceAndroidPackArtifact: PACK_ARTIFACTS.map((artifact) => ({ ...artifact })),
  SourceAndroidPackCar: PACK_CARS.map((car) => ({ ...car })),
  SourceAndroidCrawlAuditRun: [
    {
      runId: 'run-2026-12-02T11-29-57-026Z',
      datasetId: SOURCE_ANDROID_DATASET_ID,
      mode: 'full',
      status: 'completed',
      startedAt: '2026-12-02T11:29:57.027Z',
      finishedAt: '2026-12-02T11:40:58.352Z',
      durationMs: 661325,
      pageRequests: 4821,
      sitemapRequests: 6,
      totalRequests: 4827,
      requestsPerSecond: 7.3,
      maxConcurrency: 16,
      respectRobotsTxt: true,
      userAgent: 'AwaiSourceAndroidOsdkBot/1.0 (+https://source.android.com/?hl=ja)',
    },
    {
      runId: 'run-2026-12-02T11-41-05-967Z',
      datasetId: SOURCE_ANDROID_DATASET_ID,
      mode: 'retry-errors',
      status: 'completed',
      startedAt: '2026-12-02T11:41:05.968Z',
      finishedAt: '2026-12-02T11:41:45.473Z',
      durationMs: 39505,
      pageRequests: 3,
      sitemapRequests: 6,
      totalRequests: 9,
      requestsPerSecond: 0.23,
      maxConcurrency: 16,
      respectRobotsTxt: true,
      userAgent: 'AwaiSourceAndroidOsdkBot/1.0 (+https://source.android.com/?hl=ja)',
    },
  ],
  SourceAndroidCleanPage: [],
  SourceAndroidRecrawlPlan: [],
};

export function assertPermittedUse(intendedUse: string): asserts intendedUse is PermittedUse {
  if (!(PERMITTED_USES as readonly string[]).includes(intendedUse)) {
    throw new Error(
      `Prohibited or unsupported intendedUse "${intendedUse}": only ${PERMITTED_USES.join(', ')} are permitted; ML/AI/LLM training is prohibited.`,
    );
  }
}

export function assertRecrawlThrottleCompliant(plan: RecrawlPlanInput): void {
  if (!Number.isFinite(plan.maxRequestsPerSec) || plan.maxRequestsPerSec <= 0 || plan.maxRequestsPerSec > MAX_RECRAWL_REQUESTS_PER_SEC) {
    throw new Error(
      `Re-crawl rate ${plan.maxRequestsPerSec} req/s violates ${RECRAWL_THROTTLE_DECISION_REF} cap (must be > 0 and <= ${MAX_RECRAWL_REQUESTS_PER_SEC} req/s).`,
    );
  }
  if (!Number.isSafeInteger(plan.maxConcurrency) || plan.maxConcurrency < 1 || plan.maxConcurrency > MAX_RECRAWL_CONCURRENCY) {
    throw new Error(
      `Re-crawl concurrency ${plan.maxConcurrency} violates ${RECRAWL_THROTTLE_DECISION_REF} cap (must be integer 1..${MAX_RECRAWL_CONCURRENCY}).`,
    );
  }
  if (!plan.respectRobotsTxt) {
    throw new Error('Future source.android.com re-crawl must set respectRobotsTxt=true.');
  }
  assertPermittedUse(plan.intendedUse);
}

export function assertCleanPageAttributionCompliant(page: CleanPageAttributionInput): void {
  if (!page.pageId || !page.pageId.startsWith('/')) {
    throw new Error(`Invalid AOSP pageId "${page.pageId}": must start with "/".`);
  }
  let parsed: URL;
  try {
    parsed = new URL(page.originalUrl);
  } catch {
    throw new Error(`Invalid originalUrl "${page.originalUrl}".`);
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'source.android.com') {
    throw new Error(`originalUrl must point to https://source.android.com/, got "${page.originalUrl}".`);
  }
  if (parsed.searchParams.has('authuser') || /authuser=/i.test(page.originalUrl)) {
    throw new Error(`originalUrl must not contain authuser= query parameters: "${page.originalUrl}".`);
  }
  if (!/modifications based on/i.test(page.attributionEn) || !/Android Open Source Project/i.test(page.attributionEn) || !/Creative Commons 4\.0 Attribution License/i.test(page.attributionEn)) {
    throw new Error(`Page ${page.pageId} is missing required English AOSP "modifications based on" CC BY 4.0 attribution.`);
  }
  if (!page.attributionJa.includes('Android オープンソース プロジェクト') || !page.attributionJa.includes('改変') || !page.attributionJa.includes('クリエイティブ・コモンズ 4.0 表示ライセンス')) {
    throw new Error(`Page ${page.pageId} is missing required Japanese AOSP modified-work CC BY 4.0 attribution.`);
  }
  if (page.licenseId !== REQUIRED_LICENSE_ID) {
    throw new Error(`Page ${page.pageId} must declare licenseId "${REQUIRED_LICENSE_ID}", got "${page.licenseId}".`);
  }
}

export function assertPackIntegrity(rows: Record<string, Row[]> = catalog): void {
  const policies = rows.SourceAndroidCompliancePolicy ?? [];
  const packs = rows.SourceAndroidRedistributablePack ?? [];
  const artifacts = rows.SourceAndroidPackArtifact ?? [];
  const cars = rows.SourceAndroidPackCar ?? [];
  const cleanPages = rows.SourceAndroidCleanPage ?? [];
  const recrawlPlans = rows.SourceAndroidRecrawlPlan ?? [];

  if (policies.length !== 1) throw new Error(`Expected exactly 1 compliance policy, got ${policies.length}`);
  if (packs.length !== 1) throw new Error(`Expected exactly 1 redistributable pack, got ${packs.length}`);

  const policy = policies[0];
  const pack = packs[0];

  if (pack.rootCid !== SOURCE_ANDROID_REDISTRIBUTABLE_ROOT_CID) {
    throw new Error(`Unexpected rootCid ${String(pack.rootCid)}`);
  }
  if (artifacts.length !== pack.artifactCount) {
    throw new Error(`Artifact count mismatch: ${artifacts.length} !== ${String(pack.artifactCount)}`);
  }
  if (cars.length !== pack.carCount) {
    throw new Error(`CAR count mismatch: ${cars.length} !== ${String(pack.carCount)}`);
  }

  const payloadBytes = artifacts.reduce((sum, item) => sum + Number(item.bytes), 0);
  if (payloadBytes !== pack.totalPayloadBytes) {
    throw new Error(`Total payload bytes mismatch: ${payloadBytes} !== ${String(pack.totalPayloadBytes)}`);
  }
  const carBytes = cars.reduce((sum, item) => sum + Number(item.bytes), 0);
  if (carBytes !== pack.totalCarBytes) {
    throw new Error(`Total CAR bytes mismatch: ${carBytes} !== ${String(pack.totalCarBytes)}`);
  }
  const verifiedBlocks = cars.reduce((sum, item) => sum + Number(item.blockCount), 0);
  if (verifiedBlocks !== pack.verifiedBlockCount) {
    throw new Error(`Verified block count mismatch: ${verifiedBlocks} !== ${String(pack.verifiedBlockCount)}`);
  }

  for (const artifact of artifacts) {
    const cid = String(artifact.cid ?? '');
    if (String(artifact.yataverseUrl) !== `${YATAVERSE_BASE_URL}${YATAVERSE_IPFS_PREFIX}${cid}`) {
      throw new Error(`Artifact ${String(artifact.artifactId)} yataverseUrl does not match CID ${cid}`);
    }
  }

  if (policy.licenseId !== REQUIRED_LICENSE_ID || policy.apache2Sha256 !== EXPECTED_APACHE_2_SHA256) {
    throw new Error('Compliance policy must pin Apache-2.0 AND CC-BY-4.0 with verified Apache 2.0 SHA-256.');
  }
  if (policy.authuserUrlCount !== 0 || policy.sitemapAuthuserUrlCount !== 0) {
    throw new Error('Compliance policy requires authuserUrlCount=0 and sitemapAuthuserUrlCount=0.');
  }
  if (Number(policy.recrawlMaxRequestsPerSec) > MAX_RECRAWL_REQUESTS_PER_SEC || Number(policy.recrawlMaxConcurrency) > MAX_RECRAWL_CONCURRENCY) {
    throw new Error(`Compliance policy re-crawl cap exceeds ${RECRAWL_THROTTLE_DECISION_REF} limits.`);
  }
  if (!String(policy.trademarkNotice).includes('Google LLC') || !String(policy.trademarkNotice).includes('Oracle')) {
    throw new Error('Compliance policy must include Android (Google LLC) and Java/OpenJDK (Oracle) trademark notices.');
  }
  if (!String(policy.nonEndorsementNotice).includes('not endorsed by')) {
    throw new Error('Compliance policy must include non-endorsement disclaimer.');
  }
  const excludedSum =
    Number(policy.excludedHttpErrorCount) +
    Number(policy.excludedBinaryDocCount) +
    Number(policy.excludedMetaLegalCount) +
    Number(policy.excludedSeparateLicenseCount) +
    Number(policy.excludedNotLicensedCount);
  if (excludedSum !== Number(pack.excludedPageCount)) {
    throw new Error(`Excluded page count sum mismatch: ${excludedSum} !== ${String(pack.excludedPageCount)}`);
  }

  for (const page of cleanPages) {
    assertCleanPageAttributionCompliant({
      pageId: String(page.pageId),
      originalUrl: String(page.originalUrl),
      attributionEn: String(page.attributionEn),
      attributionJa: String(page.attributionJa),
      licenseId: String(page.licenseId),
    });
  }

  for (const plan of recrawlPlans) {
    assertRecrawlThrottleCompliant({
      maxRequestsPerSec: Number(plan.maxRequestsPerSec),
      maxConcurrency: Number(plan.maxConcurrency),
      respectRobotsTxt: Boolean(plan.respectRobotsTxt),
      intendedUse: String(plan.intendedUse),
    });
  }
}
