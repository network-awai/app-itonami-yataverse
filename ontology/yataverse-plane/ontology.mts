import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
} from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (...values: string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
});

export const kirokuDanmen = defineObject({
  apiName: "KirokuDanmen",
  displayName: "Kiroku Danmen",
  pluralDisplayName: "Kiroku Danmen",
  description: "Verified Yataverse ontology snapshot or snapshot/v2 pack record.",
  primaryKeyPropertyApiName: "danmenId",
  titlePropertyApiName: "hyodai",
  properties: {
    danmenId: str(),
    basisCid: str(),
    hyodai: str(),
    sobaKind: str(),
    jijitsuSu: int(),
    quadSu: int(),
    kakoShoyusha: str(),
    hokankoStatus: str(),
    shomeiKensho: bool(),
    torokuJikoku: ts(),
  },
});

export const kirokuShomei = defineObject({
  apiName: "KirokuShomei",
  displayName: "Kiroku Shomei",
  pluralDisplayName: "Kiroku Shomei",
  description: "Ed25519 storage receipt linked to a KirokuDanmen snapshot.",
  primaryKeyPropertyApiName: "shomeiId",
  titlePropertyApiName: "receiptCid",
  properties: {
    shomeiId: str(),
    danmenId: str(),
    receiptCid: str(),
    kagiEpoch: int(),
    shomeiSha: str(),
    kenshoKekka: str(),
    hakkoJikoku: ts(),
  },
});

export const kensakuBun = defineObject({
  apiName: "KensakuBun",
  displayName: "Kensaku Bun",
  pluralDisplayName: "Kensaku Bun",
  description: "Saved read-only Yataverse Ontology SQL query specification.",
  primaryKeyPropertyApiName: "bunId",
  titlePropertyApiName: "hyodai",
  properties: {
    bunId: str(),
    danmenId: str(),
    hyodai: str(),
    sqlBun: str(),
    keiroKind: str(),
    saigoGyoSu: int(),
    jikkoJikoku: ts(),
  },
});

export const hozenKisei = defineObject({
  apiName: "HozenKisei",
  displayName: "Hozen Kisei",
  pluralDisplayName: "Hozen Kisei",
  description: "Retention and read-deny guard policy attached to a KirokuDanmen.",
  primaryKeyPropertyApiName: "kiseiId",
  titlePropertyApiName: "kiseiKind",
  properties: {
    kiseiId: str(),
    danmenId: str(),
    kiseiKind: str(),
    kanryoJikoku: ts(),
    kagiMode: str(),
    kokaStatus: str(),
  },
});

export const kakuninHoshin = defineObject({
  apiName: "KakuninHoshin",
  displayName: "Kakunin Hoshin",
  pluralDisplayName: "Kakunin Hoshin",
  description: "Deterministic fail-closed confirmation policy evaluation ledger entry.",
  primaryKeyPropertyApiName: "hoshinId",
  titlePropertyApiName: "sosaApiName",
  properties: {
    hoshinId: str(),
    sosaApiName: str(),
    kakuninTier: str(),
    kagyakuSei: bool(),
    eikyoHani: str(),
    gaibuSoshin: bool(),
    kojinJoho: bool(),
    handanRiyu: str(),
  },
});

export const danmenToShomei = defineLink({
  apiName: "danmen-shomei",
  one: {
    object: kirokuDanmen,
    metadata: { apiName: "shomeiIchiran" },
  },
  toMany: {
    object: kirokuShomei,
    metadata: { apiName: "danmen" },
  },
  manyForeignKeyProperty: "danmenId",
});

export const danmenToKensaku = defineLink({
  apiName: "danmen-kensaku",
  one: {
    object: kirokuDanmen,
    metadata: { apiName: "kensakuIchiran" },
  },
  toMany: {
    object: kensakuBun,
    metadata: { apiName: "danmen" },
  },
  manyForeignKeyProperty: "danmenId",
});

export const danmenToKisei = defineLink({
  apiName: "danmen-kisei",
  one: {
    object: kirokuDanmen,
    metadata: { apiName: "kiseiIchiran" },
  },
  toMany: {
    object: hozenKisei,
    metadata: { apiName: "danmen" },
  },
  manyForeignKeyProperty: "danmenId",
});

export const torokuKirokuDanmen = defineCreateObjectAction({
  objectType: kirokuDanmen,
  apiName: "toroku-kiroku-danmen",
  displayName: "Toroku Kiroku Danmen",
  description: "Register a verified snapshot or snapshot/v2 pack in the KirokuDanmen ledger.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    sobaKind: {
      required: true,
      allowedValues: oneOf("snapshot-v1", "snapshot-v2", "foundry-v2"),
    },
    hokankoStatus: {
      required: true,
      allowedValues: oneOf("verified", "pinned", "archived", "denied"),
    },
  },
});

export const torokuKensakuBun = defineCreateObjectAction({
  objectType: kensakuBun,
  apiName: "toroku-kensaku-bun",
  displayName: "Toroku Kensaku Bun",
  description: "Save a read-only allowlisted Yataverse Ontology SQL query to KensakuBun.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    keiroKind: {
      required: true,
      allowedValues: oneOf("executeOntology", "ontologySql", "snapshotV2Sql"),
    },
  },
});

export const koushinHozenKisei = defineModifyObjectAction({
  objectType: hozenKisei,
  apiName: "koushin-hozen-kisei",
  displayName: "Koushin Hozen Kisei",
  description: "Update the lifecycle status or mode on an existing HozenKisei policy record.",
  parameterConfiguration: {
    kokaStatus: {
      required: true,
      allowedValues: oneOf("active", "expiring", "revoked"),
    },
  },
});

export const kakuninHoshinKiroku = defineCreateObjectAction({
  objectType: kakuninHoshin,
  apiName: "kakunin-hoshin-kiroku",
  displayName: "Kakunin Hoshin Kiroku",
  description: "Record an evaluated deterministic ConfirmationPolicy decision.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    kakuninTier: {
      required: true,
      allowedValues: oneOf("1-click", "modal", "host-confirm", "blocked"),
    },
  },
});

// ── AWAI-4499: Auto-Pack, Tiered Compaction & Partitioned Inverted Index control plane ──
// Backblaze B2 only (`r2Used: false`), 0 Durable Objects, `K <= 16`, single-frame Per-Page Zstd.

export const asshukuHoshin = defineObject({
  apiName: "AsshukuHoshin",
  displayName: "Asshuku Hoshin",
  pluralDisplayName: "Asshuku Hoshin",
  description: "Auto-pack and tiered compaction policy for snapshot/v2 branches on Backblaze B2 (K <= 16, 0 DO).",
  primaryKeyPropertyApiName: "hoshinId",
  titlePropertyApiName: "hyodai",
  properties: {
    hoshinId: str(),
    hyodai: str(),
    taishoDomain: str(),
    kiseiId: str(),
    storageBackend: str(),
    maxDeltaChainK: int(),
    maxPackBytes: int(),
    groupCommitMaxBatch: int(),
    compressionMode: str(),
    singleZstdFrameRequired: bool(),
    l0EdgeCacheBytes: int(),
    indexPartitionMaxBytes: int(),
    autoTriggerEnabled: bool(),
    kokaStatus: str(),
    koushinJikoku: ts(),
  },
});

export const asshukuJikko = defineObject({
  apiName: "AsshukuJikko",
  displayName: "Asshuku Jikko",
  pluralDisplayName: "Asshuku Jikko",
  description: "Compaction / auto-pack execution job and HeadCAS receipt (VALIDATE_ONLY -> VALIDATE_AND_EXECUTE).",
  primaryKeyPropertyApiName: "jikkoId",
  titlePropertyApiName: "jikkoId",
  properties: {
    jikkoId: str(),
    hoshinId: str(),
    danmenId: str(),
    branchName: str(),
    expectedHeadCid: str(),
    resultBasePackCid: str(),
    resultHeadCid: str(),
    mergedDeltaCount: int(),
    inputBytes: int(),
    outputBytes: int(),
    compressionRatioBps: int(),
    casStatus: str(),
    b2BackedOnly: bool(),
    r2Used: bool(),
    fullTextBytesHeld: int(),
    piiExcluded: bool(),
    jikkoMode: str(),
    jikkoJikoku: ts(),
  },
});

export const tenchiSakuinBunkatsu = defineObject({
  apiName: "TenchiSakuinBunkatsu",
  displayName: "Tenchi Sakuin Bunkatsu",
  pluralDisplayName: "Tenchi Sakuin Bunkatsu",
  description: "Partitioned Backblaze B2 inverted index shard descriptor (<= 2 Range reads per partition).",
  primaryKeyPropertyApiName: "bunkatsuId",
  titlePropertyApiName: "keyPrefixScope",
  properties: {
    bunkatsuId: str(),
    hoshinId: str(),
    sakuinPackCid: str(),
    sakuinRootCid: str(),
    keyPrefixScope: str(),
    shardsCoveredCount: int(),
    entitiesCoveredCount: int(),
    keyCount: int(),
    archiveBytes: int(),
    maxRangeReads: int(),
    kenshoStatus: str(),
    torokuJikoku: ts(),
  },
});

export const hoshinToJikko = defineLink({
  apiName: "hoshin-jikko",
  one: {
    object: asshukuHoshin,
    metadata: { apiName: "jikkoIchiran" },
  },
  toMany: {
    object: asshukuJikko,
    metadata: { apiName: "hoshin" },
  },
  manyForeignKeyProperty: "hoshinId",
});

export const danmenToAsshuku = defineLink({
  apiName: "danmen-asshuku",
  one: {
    object: kirokuDanmen,
    metadata: { apiName: "asshukuIchiran" },
  },
  toMany: {
    object: asshukuJikko,
    metadata: { apiName: "danmen" },
  },
  manyForeignKeyProperty: "danmenId",
});

export const hoshinToSakuin = defineLink({
  apiName: "hoshin-sakuin",
  one: {
    object: asshukuHoshin,
    metadata: { apiName: "sakuinIchiran" },
  },
  toMany: {
    object: tenchiSakuinBunkatsu,
    metadata: { apiName: "hoshin" },
  },
  manyForeignKeyProperty: "hoshinId",
});

export const kiseiToHoshin = defineLink({
  apiName: "hoshin-kisei",
  one: {
    object: hozenKisei,
    metadata: { apiName: "asshukuHoshinIchiran" },
  },
  toMany: {
    object: asshukuHoshin,
    metadata: { apiName: "kisei" },
  },
  manyForeignKeyProperty: "kiseiId",
});

export const torokuAsshukuHoshin = defineCreateObjectAction({
  objectType: asshukuHoshin,
  apiName: "toroku-asshuku-hoshin",
  displayName: "Toroku Asshuku Hoshin",
  description: "Register a Backblaze B2-only auto-pack and tiered compaction policy (K <= 16, single-frame Zstd).",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    storageBackend: {
      required: true,
      allowedValues: oneOf("backblaze-b2"),
    },
    compressionMode: {
      required: true,
      allowedValues: oneOf("zstd-per-page", "none"),
    },
    kokaStatus: {
      required: true,
      allowedValues: oneOf("active", "paused", "fail-closed"),
    },
  },
});

export const koushinAsshukuHoshin = defineModifyObjectAction({
  objectType: asshukuHoshin,
  apiName: "koushin-asshuku-hoshin",
  displayName: "Koushin Asshuku Hoshin",
  description: "Update thresholds or lifecycle status on an existing AsshukuHoshin compaction policy.",
  parameterConfiguration: {
    kokaStatus: {
      required: true,
      allowedValues: oneOf("active", "paused", "fail-closed"),
    },
  },
});

export const jikkoAsshukuPack = defineCreateObjectAction({
  objectType: asshukuJikko,
  apiName: "jikko-asshuku-pack",
  displayName: "Jikko Asshuku Pack",
  description: "Record a VALIDATE_ONLY plan or VALIDATE_AND_EXECUTE HeadCAS compaction receipt in AsshukuJikko.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    casStatus: {
      required: true,
      allowedValues: oneOf("validated", "committed", "cas-conflict", "rejected"),
    },
    jikkoMode: {
      required: true,
      allowedValues: oneOf("validate-only", "validate-and-execute"),
    },
  },
});

// Torrent peer sync (Cloudflare Container, webseed only): a torrent is
// fetched by the Container from BEP19 webseeds, sealed to the owner Mac
// public key, streamed back as ciphertext, and pinned directly to B2.
// The torrent payload never transits a local host. The Mac keeps only the
// recipient private key and the B2 write credential for the pin step.

export const torrentPeerSync = defineObject({
  apiName: "TorrentPeerSync",
  displayName: "Torrent Peer Sync",
  pluralDisplayName: "Torrent Peer Syncs",
  description: "Cloudflare Container webseed torrent sync record: infohash, manifest CID and pin target, with no plaintext or key material.",
  primaryKeyPropertyApiName: "syncId",
  titlePropertyApiName: "infoHash",
  properties: {
    syncId: str(),
    infoHash: str(),
    magnet: str(),
    manifestCid: str(),
    selectedFiles: str(),
    chunkBytes: int(),
    blockCount: int(),
    totalBytes: int(),
    executorKind: str(),
    pinTarget: str(),
    localPayloadTransit: bool(),
    homeIpExposedToOrigin: bool(),
    r2Used: bool(),
    syncStatus: str(),
    jikkoJikoku: ts(),
  },
});

export const torokuTorrentPeerSync = defineCreateObjectAction({
  objectType: torrentPeerSync,
  apiName: "toroku-torrent-peer-sync",
  displayName: "Toroku Torrent Peer Sync",
  description: "Record a Container webseed sync and its B2 pin result without plaintext or secret material.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    executorKind: {
      required: true,
      allowedValues: oneOf("cloudflare-container", "resident-peer"),
    },
    pinTarget: {
      required: true,
      allowedValues: oneOf("b2", "yataverse"),
    },
    syncStatus: {
      required: true,
      allowedValues: oneOf("verified", "failed", "rejected"),
    },
  },
});

export const torokuTenchiSakuinBunkatsu = defineCreateObjectAction({
  objectType: tenchiSakuinBunkatsu,
  apiName: "toroku-tenchi-sakuin-bunkatsu",
  displayName: "Toroku Tenchi Sakuin Bunkatsu",
  description: "Register a verified partitioned inverted index shard descriptor stored on Backblaze B2.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    kenshoStatus: {
      required: true,
      allowedValues: oneOf("verified", "stale", "failed"),
    },
  },
});

// Leak-event monitoring (darkweb surfacing + watchlist probes). Events are
// normalized from public breach corpora; criminal counts stay claims. Probe
// rows are keyed by sha256(email)[:16] only. Alerts are derived records that
// drive the next response action without storing any raw address.

export const leakEvent = defineObject({
  apiName: "LeakEvent",
  displayName: "Leak Event",
  pluralDisplayName: "Leak Events",
  description: "Normalized breach or darkweb leak event from HIBP, XposedOrNot, ransomware.live or darkfield. Counts from criminal claims stay claims.",
  primaryKeyPropertyApiName: "eventId",
  titlePropertyApiName: "name",
  properties: {
    eventId: str(),
    source: str(),
    name: str(),
    breachDate: str(),
    addedDate: str(),
    discovered: str(),
    firstSeenAt: str(),
    domain: str(),
    surface: str(),
    evidence: str(),
    attribution: str(),
    url: str(),
    dataClasses: str(),
    emailLeaked: bool(),
    passwordLeaked: bool(),
    claimedCount: int(),
    verified: bool(),
    sensitive: bool(),
    stealerLog: bool(),
    malware: bool(),
    isClaim: bool(),
    danmenId: str(),
    actorId: str(),
    domainId: str(),
  },
});

export const watchProbe = defineObject({
  apiName: "WatchProbe",
  displayName: "Watch Probe",
  pluralDisplayName: "Watch Probes",
  description: "Per-address leak probe keyed by sha256(email)[:16]. Status is leaked, clean, or unknown; unknown is recorded when no probe key exists.",
  primaryKeyPropertyApiName: "sha16",
  titlePropertyApiName: "sha16",
  properties: {
    sha16: str(),
    status: str(),
    leakCount: int(),
    breaches: str(),
    probedAt: str(),
  },
});

export const leakAlert = defineObject({
  apiName: "LeakAlert",
  displayName: "Leak Alert",
  pluralDisplayName: "Leak Alerts",
  description: "Derived response alert joining a watchlist hit to its leak event, with severity and next action. No raw address is stored.",
  primaryKeyPropertyApiName: "alertId",
  titlePropertyApiName: "alertId",
  properties: {
    alertId: str(),
    sha16: str(),
    eventId: str(),
    severity: str(),
    actionKind: str(),
    reason: str(),
    createdAt: str(),
  },
});

export const danmenToLeakEvent = defineLink({
  apiName: "danmen-leak-event",
  one: {
    object: kirokuDanmen,
    metadata: { apiName: "leakEventIchiran" },
  },
  toMany: {
    object: leakEvent,
    metadata: { apiName: "danmen" },
  },
  manyForeignKeyProperty: "danmenId",
});

export const torokuLeakEvent = defineCreateObjectAction({
  objectType: leakEvent,
  apiName: "toroku-leak-event",
  displayName: "Toroku Leak Event",
  description: "Register a normalized leak event in the monitoring ledger.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    source: {
      required: true,
      allowedValues: oneOf("hibp", "xposedornot", "ransomware.live", "darkfield"),
    },
    surface: {
      required: true,
      allowedValues: oneOf("stealer-log", "darkweb-forum", "darkweb-market", "onion", "paste", "malware", "combo-list", "ransomware-leak-site", "web-scrape", "clearweb", "unknown"),
    },
  },
});

export const torokuWatchProbe = defineCreateObjectAction({
  objectType: watchProbe,
  apiName: "toroku-watch-probe",
  displayName: "Toroku Watch Probe",
  description: "Record a sha16-keyed watchlist probe result. The raw address never enters the ledger.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    status: {
      required: true,
      allowedValues: oneOf("leaked", "clean", "unknown"),
    },
  },
});

export const torokuLeakAlert = defineCreateObjectAction({
  objectType: leakAlert,
  apiName: "toroku-leak-alert",
  displayName: "Toroku Leak Alert",
  description: "Record a derived leak alert with severity and next response action.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    severity: {
      required: true,
      allowedValues: oneOf("critical", "high", "medium", "low"),
    },
    actionKind: {
      required: true,
      allowedValues: oneOf("rotate-credentials-and-change-password", "change-password-and-enable-mfa", "enable-mfa-and-monitor", "monitor"),
    },
  },
});

export const leakActor = defineObject({
  apiName: "LeakActor",
  displayName: "Leak Actor",
  pluralDisplayName: "Leak Actors",
  description: "Attribution-derived actor (ransomware group or attributed threat actor). Display names are kept exactly as published, including email-like handles and real addresses, for ontology linking (2026-12-20 owner directive).",
  primaryKeyPropertyApiName: "actorId",
  titlePropertyApiName: "displayName",
  properties: {
    actorId: str(),
    displayName: str(),
    kind: str(),
    primarySource: str(),
    eventCount: int(),
    darkEventCount: int(),
    firstSeenAt: str(),
    lastSeenAt: str(),
  },
});

export const leakDomain = defineObject({
  apiName: "LeakDomain",
  displayName: "Leak Domain",
  pluralDisplayName: "Leak Domains",
  description: "Affected domain rollup across sources. Sources and surfaces are comma-joined summaries derived from LeakEvent records.",
  primaryKeyPropertyApiName: "domainId",
  titlePropertyApiName: "domain",
  properties: {
    domainId: str(),
    domain: str(),
    eventCount: int(),
    sources: str(),
    surfaces: str(),
    firstBreachDate: str(),
    latestAddedDate: str(),
  },
});

export const actorToLeakEvent = defineLink({
  apiName: "actor-leak-event",
  one: {
    object: leakActor,
    metadata: { apiName: "leakEventIchiran" },
  },
  toMany: {
    object: leakEvent,
    metadata: { apiName: "actor" },
  },
  manyForeignKeyProperty: "actorId",
});

export const domainToLeakEvent = defineLink({
  apiName: "domain-leak-event",
  one: {
    object: leakDomain,
    metadata: { apiName: "leakEventIchiran" },
  },
  toMany: {
    object: leakEvent,
    metadata: { apiName: "domain" },
  },
  manyForeignKeyProperty: "domainId",
});

export const torokuLeakActor = defineCreateObjectAction({
  objectType: leakActor,
  apiName: "toroku-leak-actor",
  displayName: "Toroku Leak Actor",
  description: "Register an attribution-derived leak actor rollup.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    kind: {
      required: true,
      allowedValues: oneOf("ransomware-group", "attributed-actor", "unknown"),
    },
  },
});

export const torokuLeakDomain = defineCreateObjectAction({
  objectType: leakDomain,
  apiName: "toroku-leak-domain",
  displayName: "Toroku Leak Domain",
  description: "Register an affected-domain rollup across leak sources.",
  primaryKeyOption: "userInput",
});

export const leakAnalysis = defineObject({
  apiName: "LeakAnalysis",
  displayName: "Leak Analysis",
  pluralDisplayName: "Leak Analyses",
  description: "Murakumo worker analysis of one decompressed torrent member. Stored as a claim with prompt hash; deterministic rules still decide alerts.",
  primaryKeyPropertyApiName: "analysisId",
  titlePropertyApiName: "path",
  properties: {
    analysisId: str(),
    path: str(),
    kind: str(),
    summary: str(),
    actorHints: str(),
    domains: str(),
    hasEmails: bool(),
    hasPasswords: bool(),
    severity: str(),
    model: str(),
    promptSha256: str(),
  },
});

export const torokuLeakAnalysis = defineCreateObjectAction({
  objectType: leakAnalysis,
  apiName: "toroku-leak-analysis",
  displayName: "Toroku Leak Analysis",
  description: "Record a Murakumo ontology analysis claim for one decompressed member.",
  primaryKeyOption: "userInput",
  parameterConfiguration: {
    severity: {
      required: true,
      allowedValues: oneOf("critical", "high", "medium", "low", "unknown"),
    },
  },
});

