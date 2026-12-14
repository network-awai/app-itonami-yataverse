import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
} from "@osdk/maker";

// Fresh property type factories prevent @osdk/maker from sharing/mutating displayName across properties.
const string = () => ({ type: "string" }) as const;
const integer = () => ({ type: "integer" }) as const;
const double = () => ({ type: "double" }) as const;
const boolean = () => ({ type: "boolean" }) as const;
const timestamp = () => ({ type: "timestamp" }) as const;

export const tokkyoKankatsu = defineObject({
  apiName: "TokkyoKankatsu",
  displayName: "Tokkyo Kankatsu",
  pluralDisplayName: "Tokkyo Kankatsu List",
  primaryKeyPropertyApiName: "kankatsuCode",
  titlePropertyApiName: "meisho",
  properties: {
    kankatsuCode: string(),
    meisho: string(),
    officeName: string(),
    statutoryTermYears: integer(),
    coverageStatus: string(),
    shutsuganCount: integer(),
    updatedAt: timestamp(),
  },
});

export const tokkyoGensen = defineObject({
  apiName: "TokkyoGensen",
  displayName: "Tokkyo Gensen",
  pluralDisplayName: "Tokkyo Gensen List",
  primaryKeyPropertyApiName: "gensenId",
  titlePropertyApiName: "meisho",
  properties: {
    gensenId: string(),
    kankatsuCode: string(),
    meisho: string(),
    officialUrl: string(),
    allowedHost: string(),
    licenseTier: string(),
    licenseBasis: string(),
    distributionGate: string(),
    reviewStatus: string(),
    autoPublishAllowed: boolean(),
    fullTextBytesHeld: integer(),
    updatedAt: timestamp(),
  },
});

export const tokkyoShutsugan = defineObject({
  apiName: "TokkyoShutsugan",
  displayName: "Tokkyo Shutsugan",
  pluralDisplayName: "Tokkyo Shutsugan List",
  primaryKeyPropertyApiName: "shutsuganId",
  titlePropertyApiName: "daiMei",
  properties: {
    shutsuganId: string(),
    kankatsuCode: string(),
    gensenId: string(),
    bunyaCode: string(),
    daiMei: string(),
    shutsuganninOrg: string(),
    shutsuganYear: integer(),
    torokuYear: integer(),
    sonzokuYears: integer(),
    kaihoYoteiYear: integer(),
    joutai: string(),
    openLicenseKind: string(),
    essentiality: double(),
    fullTextSha256: string(),
    fullTextCid: string(),
    fullTextBytesHeld: integer(),
    sourcing: string(),
    reviewStatus: string(),
    updatedAt: timestamp(),
  },
});

export const tokkyoInyoHen = defineObject({
  apiName: "TokkyoInyoHen",
  displayName: "Tokkyo Inyo Hen",
  pluralDisplayName: "Tokkyo Inyo Hen List",
  primaryKeyPropertyApiName: "inyoHenId",
  titlePropertyApiName: "kankeiKind",
  properties: {
    inyoHenId: string(),
    motoShutsuganId: string(),
    sakiShutsuganId: string(),
    kankeiKind: string(),
    gensenId: string(),
    kansokuAt: string(),
    resolvedInCorpus: boolean(),
    updatedAt: timestamp(),
  },
});

export const tokkyoKaihoTokei = defineObject({
  apiName: "TokkyoKaihoTokei",
  displayName: "Tokkyo Kaiho Tokei",
  pluralDisplayName: "Tokkyo Kaiho Tokei List",
  primaryKeyPropertyApiName: "tokeiId",
  titlePropertyApiName: "bunyaMeisho",
  properties: {
    tokeiId: string(),
    cpcSection: string(),
    cpcSubclass: string(),
    bunyaMeisho: string(),
    kijunYear: integer(),
    tokkyoSuEst: integer(),
    expiredShare: double(),
    expiringSoonShare: double(),
    openLicenseShare: double(),
    essentiality: double(),
    namedHhiLowerBound: double(),
    routeKind: string(),
    sourcing: string(),
    biko: string(),
    updatedAt: timestamp(),
  },
});

export const tokkyoShushuJob = defineObject({
  apiName: "TokkyoShushuJob",
  displayName: "Tokkyo Shushu Job",
  pluralDisplayName: "Tokkyo Shushu Jobs",
  primaryKeyPropertyApiName: "shushuJobId",
  titlePropertyApiName: "queryCode",
  properties: {
    shushuJobId: string(),
    gensenId: string(),
    kankatsuCode: string(),
    queryCode: string(),
    grownFrom: string(),
    shushuStatus: string(),
    tickCount: integer(),
    fullTextBytesHeld: integer(),
    reviewStatus: string(),
    autoPublishAllowed: boolean(),
    grownAt: string(),
    updatedAt: timestamp(),
  },
});

export const tokkyoKenshoReceipt = defineObject({
  apiName: "TokkyoKenshoReceipt",
  displayName: "Tokkyo Kensho Receipt",
  pluralDisplayName: "Tokkyo Kensho Receipts",
  primaryKeyPropertyApiName: "receiptId",
  titlePropertyApiName: "cid",
  properties: {
    receiptId: string(),
    targetKind: string(),
    targetId: string(),
    sha256: string(),
    cid: string(),
    bytes: integer(),
    fullTextBytesHeld: integer(),
    yataverseEndpoint: string(),
    verificationState: string(),
    reviewStatus: string(),
    verifiedAt: timestamp(),
  },
});

function link(
  apiName: string,
  one: ReturnType<typeof defineObject>,
  list: string,
  many: ReturnType<typeof defineObject>,
  single: string,
  foreignKey: string,
) {
  return defineLink({
    apiName,
    one: { object: one, metadata: { apiName: list } },
    toMany: { object: many, metadata: { apiName: single } },
    manyForeignKeyProperty: foreignKey,
  });
}

export const kankatsuGensenLink = link(
  "tokkyo-kankatsu-gensen",
  tokkyoKankatsu,
  "gensenList",
  tokkyoGensen,
  "kankatsu",
  "kankatsuCode",
);

export const kankatsuShutsuganLink = link(
  "tokkyo-kankatsu-shutsugan",
  tokkyoKankatsu,
  "shutsuganList",
  tokkyoShutsugan,
  "kankatsu",
  "kankatsuCode",
);

export const kankatsuShushuJobsLink = link(
  "tokkyo-kankatsu-shushu-jobs",
  tokkyoKankatsu,
  "shushuJobs",
  tokkyoShushuJob,
  "kankatsu",
  "kankatsuCode",
);

export const gensenShutsuganLink = link(
  "tokkyo-gensen-shutsugan",
  tokkyoGensen,
  "shutsuganList",
  tokkyoShutsugan,
  "gensen",
  "gensenId",
);

export const gensenShushuJobsLink = link(
  "tokkyo-gensen-shushu-jobs",
  tokkyoGensen,
  "shushuJobs",
  tokkyoShushuJob,
  "gensen",
  "gensenId",
);

export const shutsuganInyoOutLink = link(
  "tokkyo-shutsugan-inyo-out",
  tokkyoShutsugan,
  "outgoingInyo",
  tokkyoInyoHen,
  "motoShutsugan",
  "motoShutsuganId",
);

export const kaihoTokeiShutsuganLink = link(
  "tokkyo-kaiho-tokei-shutsugan",
  tokkyoKaihoTokei,
  "shutsuganList",
  tokkyoShutsugan,
  "kaihoTokei",
  "bunyaCode",
);

export const registerTokkyoKankatsuAction = defineCreateObjectAction({
  objectType: tokkyoKankatsu,
  apiName: "register-tokkyo-kankatsu",
  displayName: "Register Tokkyo Kankatsu",
  description:
    "Register a public patent jurisdiction catalog entry (release-clock observation only; G1 non-adjudicating).",
  primaryKeyOption: "userInput",
});

export const registerTokkyoGensenAction = defineCreateObjectAction({
  objectType: tokkyoGensen,
  apiName: "register-tokkyo-gensen",
  displayName: "Register Tokkyo Gensen",
  description:
    "Register a reviewed primary patent source (allowlist-only api.uspto.gov/ops.epo.org/patentscope.wipo.int; hard-blocks commercial vendors).",
  primaryKeyOption: "userInput",
});

export const updateTokkyoGensenGateAction = defineModifyObjectAction({
  objectType: tokkyoGensen,
  apiName: "update-tokkyo-gensen-gate",
  displayName: "Update Tokkyo Gensen Gate",
  description:
    "Update license tier, reviewStatus, and distribution gate on a TokkyoGensen (fail-closed if unreviewed or autoPublishAllowed=true).",
});

export const upsertTokkyoShutsuganAction = defineCreateObjectAction({
  objectType: tokkyoShutsugan,
  apiName: "upsert-tokkyo-shutsugan",
  displayName: "Upsert Tokkyo Shutsugan",
  description:
    "Record a public patent bibliographic observation with SHA-256/CIDv1 raw locator only (fullTextBytesHeld=0, org-only per G6, G1 release-clock only).",
  primaryKeyOption: "userInput",
});

export const recordTokkyoInyoHenAction = defineCreateObjectAction({
  objectType: tokkyoInyoHen,
  apiName: "record-tokkyo-inyo-hen",
  displayName: "Record Tokkyo Inyo Hen",
  description:
    "Record a directed public patent citation graph observation edge without validity or infringement assertions (G1).",
  primaryKeyOption: "userInput",
});

export const recordTokkyoKaihoTokeiAction = defineCreateObjectAction({
  objectType: tokkyoKaihoTokei,
  apiName: "record-tokkyo-kaiho-tokei",
  displayName: "Record Tokkyo Kaiho Tokei",
  description:
    "Record a CPC subclass release-clock and assignee concentration lower-bound observation (G1 release map only).",
  primaryKeyOption: "userInput",
});

export const enqueueTokkyoShushuJobAction = defineCreateObjectAction({
  objectType: tokkyoShushuJob,
  apiName: "enqueue-tokkyo-shushu-job",
  displayName: "Enqueue Tokkyo Shushu Job",
  description:
    "Enqueue a bounded citation-frontier observation job targeting reviewed primary patent sources (fullTextBytesHeld=0, autoPublishAllowed=false).",
  primaryKeyOption: "userInput",
});

export const updateTokkyoShushuJobStatusAction = defineModifyObjectAction({
  objectType: tokkyoShushuJob,
  apiName: "update-tokkyo-shushu-job-status",
  displayName: "Update Tokkyo Shushu Job Status",
  description:
    "Update tick count and status of a TokkyoShushuJob while preserving fullTextBytesHeld=0 and autoPublishAllowed=false.",
});

export const recordTokkyoKenshoReceiptAction = defineCreateObjectAction({
  objectType: tokkyoKenshoReceipt,
  apiName: "record-tokkyo-kensho-receipt",
  displayName: "Record Tokkyo Kensho Receipt",
  description:
    "Record a verified SHA-256 -> CIDv1 raw sha2-256 verification receipt for a hirameki shard or snapshot/v2 artifact (fullTextBytesHeld=0).",
  primaryKeyOption: "userInput",
});
