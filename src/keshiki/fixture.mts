// Deterministic synthetic Tokyo Bay Port / Haneda L0 fixture for Keshiki Track 1
// (codex:AWAI-4769 / parent AWAI-4766 / item:1667).
//
// Strictly synthetic contract check (`dataOrigin: "synthetic-contract-check"`, `isFixture: true`,
// `liveTelemetry: false`, zero fabricated real-world claims, zero PII, zero secrets).
import {
  KESHIKI_ALLOWED_SCALE_LEVEL,
  canonicalJsonStringify,
  keshikiConnectorId,
  sha256Prefixed,
  type ChangeDetectionDelta,
  type DetectedObjectHypothesis,
  type ImagerySceneObservation,
  type ImageryToEntityLink,
  type KeshikiBundle,
  type KeshikiSourceAuditEntry,
  type SurfaceReconstructionArtifact,
} from '../ontology/keshiki-schema.mts';

export const FIXTURE_RECORDED_AT = '2026-12-29T00:00:00.000Z' as const;
const SYNTHETIC_LICENSE = 'synthetic-contract-check-cc0' as const;

function makeAudit(
  draft: Omit<KeshikiSourceAuditEntry, 'checkedAt' | 'fullTextBytesHeld' | 'source'>,
): KeshikiSourceAuditEntry {
  return {
    ...draft,
    checkedAt: FIXTURE_RECORDED_AT,
    fullTextBytesHeld: 0,
    source: keshikiConnectorId('KeshikiSourceAuditEntry'),
  };
}

function makeScene(draft: {
  sceneId: string;
  modality: ImagerySceneObservation['modality'];
  sourceId: string;
  lat: number;
  lon: number;
  bbox: [number, number, number, number];
  capturedAt: string;
  cloudCoverPct: number | null;
  gsdMeters: number | null;
  piiGateStatus: ImagerySceneObservation['piiGateStatus'];
}): ImagerySceneObservation {
  const bboxJson = JSON.stringify(draft.bbox);
  const sha256Digest = sha256Prefixed(canonicalJsonStringify({
    sceneId: draft.sceneId,
    modality: draft.modality,
    sourceId: draft.sourceId,
    lat: draft.lat,
    lon: draft.lon,
    bbox: draft.bbox,
    capturedAt: draft.capturedAt,
    dataOrigin: 'synthetic-contract-check',
  }));
  return {
    sceneId: draft.sceneId,
    modality: draft.modality,
    sourceId: draft.sourceId,
    sourceLicense: SYNTHETIC_LICENSE,
    commercialOk: true,
    licenseVerified: true,
    scaleLevel: KESHIKI_ALLOWED_SCALE_LEVEL,
    lat: draft.lat,
    lon: draft.lon,
    bboxJson,
    capturedAt: draft.capturedAt,
    recordedAt: FIXTURE_RECORDED_AT,
    cloudCoverPct: draft.cloudCoverPct,
    gsdMeters: draft.gsdMeters,
    piiGateStatus: draft.piiGateStatus,
    b2PackCid: null,
    sha256Digest,
    dataOrigin: 'synthetic-contract-check',
    source: keshikiConnectorId('ImagerySceneObservation'),
  };
}

function makeObject(draft: {
  objectId: string;
  sceneId: string;
  objectClass: DetectedObjectHypothesis['objectClass'];
  lat: number;
  lon: number;
  bbox: [number, number, number, number];
  confidence: number | null;
  detectorId: string;
  falsifiers: readonly string[];
}): DetectedObjectHypothesis {
  const bboxJson = JSON.stringify(draft.bbox);
  const falsifiersJson = JSON.stringify(draft.falsifiers);
  const inputsDigest = sha256Prefixed(canonicalJsonStringify({
    objectId: draft.objectId,
    sceneId: draft.sceneId,
    objectClass: draft.objectClass,
    lat: draft.lat,
    lon: draft.lon,
    bbox: draft.bbox,
    detectorId: draft.detectorId,
    falsifiers: draft.falsifiers,
  }));
  return {
    objectId: draft.objectId,
    sceneId: draft.sceneId,
    objectClass: draft.objectClass,
    scaleLevel: KESHIKI_ALLOWED_SCALE_LEVEL,
    lat: draft.lat,
    lon: draft.lon,
    bboxJson,
    confidence: draft.confidence,
    detectorId: draft.detectorId,
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    executionEnabled: false,
    piiExcluded: true,
    fullTextBytesHeld: 0,
    falsifiersJson,
    inputsDigest,
    source: keshikiConnectorId('DetectedObjectHypothesis'),
  };
}

function makeDelta(draft: {
  deltaId: string;
  beforeSceneId: string;
  afterSceneId: string;
  changeKind: ChangeDetectionDelta['changeKind'];
  validFrom: string;
  validTo: string;
  magnitudeScore: number | null;
  spectralDeltaNdvi: number | null;
  spectralDeltaNdbi: number | null;
  spectralDeltaNdwi: number | null;
  falsifiers: readonly string[];
}): ChangeDetectionDelta {
  return {
    deltaId: draft.deltaId,
    beforeSceneId: draft.beforeSceneId,
    afterSceneId: draft.afterSceneId,
    changeKind: draft.changeKind,
    validFrom: draft.validFrom,
    validTo: draft.validTo,
    magnitudeScore: draft.magnitudeScore,
    spectralDeltaNdvi: draft.spectralDeltaNdvi,
    spectralDeltaNdbi: draft.spectralDeltaNdbi,
    spectralDeltaNdwi: draft.spectralDeltaNdwi,
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    falsifiersJson: JSON.stringify(draft.falsifiers),
    source: keshikiConnectorId('ChangeDetectionDelta'),
  };
}

function makeReconstruction(draft: {
  artifactId: string;
  sceneGroupId: string;
  method: SurfaceReconstructionArtifact['method'];
  splatCount: number | null;
  format: SurfaceReconstructionArtifact['format'];
  executionPlane: SurfaceReconstructionArtifact['executionPlane'];
  piiGateStatus: SurfaceReconstructionArtifact['piiGateStatus'];
  legacyOriginRef: string | null;
  falsifiers: readonly string[];
}): SurfaceReconstructionArtifact {
  const archiveSha256 = sha256Prefixed(canonicalJsonStringify({
    artifactId: draft.artifactId,
    sceneGroupId: draft.sceneGroupId,
    method: draft.method,
    splatCount: draft.splatCount,
    executionPlane: draft.executionPlane,
    legacyOriginRef: draft.legacyOriginRef,
  }));
  return {
    artifactId: draft.artifactId,
    sceneGroupId: draft.sceneGroupId,
    method: draft.method,
    splatCount: draft.splatCount,
    format: draft.format,
    executionPlane: draft.executionPlane,
    b2ManifestCid: null,
    archiveSha256,
    piiGateStatus: draft.piiGateStatus,
    legacyOriginRef: draft.legacyOriginRef,
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    falsifiersJson: JSON.stringify(draft.falsifiers),
    source: keshikiConnectorId('SurfaceReconstructionArtifact'),
  };
}

function makeLink(draft: {
  linkId: string;
  objectId: string;
  targetDomain: ImageryToEntityLink['targetDomain'];
  targetEntityId: string;
  relationKind: ImageryToEntityLink['relationKind'];
  promptSeed: string | null;
  falsifiers: readonly string[];
}): ImageryToEntityLink {
  const promptSha256 = draft.promptSeed === null ? null : sha256Prefixed(draft.promptSeed);
  const evidenceDigest = sha256Prefixed(canonicalJsonStringify({
    linkId: draft.linkId,
    objectId: draft.objectId,
    targetDomain: draft.targetDomain,
    targetEntityId: draft.targetEntityId,
    relationKind: draft.relationKind,
    promptSha256,
    falsifiers: draft.falsifiers,
  }));
  return {
    linkId: draft.linkId,
    objectId: draft.objectId,
    targetDomain: draft.targetDomain,
    targetEntityId: draft.targetEntityId,
    relationKind: draft.relationKind,
    epistemicStatus: 'hypothesis',
    observedPromotion: 'forbidden',
    verdictProhibited: true,
    falsifiersJson: JSON.stringify(draft.falsifiers),
    promptSha256,
    evidenceDigest,
    source: keshikiConnectorId('ImageryToEntityLink'),
  };
}

export function buildKeshikiFixtureBundle(): KeshikiBundle {
  const sourceAudits: KeshikiSourceAuditEntry[] = [
    makeAudit({
      auditId: 'aud-s2-l2a-stac',
      sourceId: 'sentinel-2-l2a-stac',
      modality: 'satellite-optical',
      httpsUrl: 'https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a',
      licenseTag: 'CC-BY-4.0-ESA-Copernicus',
      commercialOk: true,
      apiKeyRequired: false,
      status: 'admitted',
    }),
    makeAudit({
      auditId: 'aud-s1-grd-stac',
      sourceId: 'sentinel-1-grd-stac',
      modality: 'satellite-sar',
      httpsUrl: 'https://planetarycomputer.microsoft.com/api/stac/v1/collections/sentinel-1-grd',
      licenseTag: 'CC-BY-4.0-ESA-Copernicus',
      commercialOk: true,
      apiKeyRequired: false,
      status: 'admitted',
    }),
    makeAudit({
      auditId: 'aud-panoramax-sv',
      sourceId: 'panoramax-open-streetview',
      modality: 'streetview-panorama',
      httpsUrl: 'https://api.panoramax.xyz/api/collections',
      licenseTag: 'CC-BY-SA-4.0',
      commercialOk: true,
      apiKeyRequired: false,
      status: 'admitted',
    }),
    makeAudit({
      auditId: 'aud-mapillary-v4',
      sourceId: 'mapillary-v4-graph',
      modality: 'streetview-perspective',
      httpsUrl: 'https://graph.mapillary.com/images',
      licenseTag: 'CC-BY-SA-4.0-token-required',
      commercialOk: true,
      apiKeyRequired: true,
      status: 'blocked-api-key-required',
    }),
    makeAudit({
      auditId: 'aud-vhr-unverified',
      sourceId: 'example-vhr-optical',
      modality: 'satellite-optical',
      httpsUrl: 'https://example.invalid/keshiki/vhr-catalog',
      licenseTag: 'license-unverified',
      commercialOk: false,
      apiKeyRequired: false,
      status: 'blocked-license-unverified',
    }),
    makeAudit({
      auditId: 'aud-dashcam-pii',
      sourceId: 'example-unblurred-dashcam',
      modality: 'streetview-perspective',
      httpsUrl: 'https://example.invalid/keshiki/unblurred-dashcam',
      licenseTag: 'unknown-pii-risk',
      commercialOk: false,
      apiKeyRequired: false,
      status: 'rejected-pii-gate',
    }),
  ];

  const scenes: ImagerySceneObservation[] = [
    makeScene({
      sceneId: 'scn-tokyobay-s2-t1',
      modality: 'satellite-optical',
      sourceId: 'sentinel-2-l2a-stac',
      lat: 35.58,
      lon: 139.77,
      bbox: [139.7, 35.52, 139.84, 35.64],
      capturedAt: '2026-11-15T01:30:00.000Z',
      cloudCoverPct: 8.4,
      gsdMeters: 10,
      piiGateStatus: 'not-applicable-orbital',
    }),
    makeScene({
      sceneId: 'scn-tokyobay-s2-t2',
      modality: 'satellite-optical',
      sourceId: 'sentinel-2-l2a-stac',
      lat: 35.58,
      lon: 139.77,
      bbox: [139.7, 35.52, 139.84, 35.64],
      capturedAt: '2026-12-15T01:30:00.000Z',
      cloudCoverPct: 4.2,
      gsdMeters: 10,
      piiGateStatus: 'not-applicable-orbital',
    }),
    makeScene({
      sceneId: 'scn-tokyobay-s1-sar-t2',
      modality: 'satellite-sar',
      sourceId: 'sentinel-1-grd-stac',
      lat: 35.58,
      lon: 139.77,
      bbox: [139.7, 35.52, 139.84, 35.64],
      capturedAt: '2026-12-16T08:45:00.000Z',
      cloudCoverPct: null,
      gsdMeters: 10,
      piiGateStatus: 'not-applicable-orbital',
    }),
    makeScene({
      sceneId: 'scn-haneda-sv-pano-t2',
      modality: 'streetview-panorama',
      sourceId: 'panoramax-open-streetview',
      lat: 35.5494,
      lon: 139.7798,
      bbox: [139.74, 35.53, 139.8, 35.57],
      capturedAt: '2026-12-18T03:15:00.000Z',
      cloudCoverPct: null,
      gsdMeters: null,
      piiGateStatus: 'redacted-verified',
    }),
  ];

  const detectedObjects: DetectedObjectHypothesis[] = [
    makeObject({
      objectId: 'obj-oi-vessel-01',
      sceneId: 'scn-tokyobay-s1-sar-t2',
      objectClass: 'vessel',
      lat: 35.6125,
      lon: 139.7832,
      bbox: [139.781, 35.611, 139.785, 35.614],
      confidence: 0.84,
      detectorId: 'det-sar-cfar-v1-syn',
      falsifiers: [
        'Reject if cross-polarized VV/VH backscatter matches fixed breakwater geometry.',
        'Reject if cloud-free optical scene from the same window shows open water.',
      ],
    }),
    makeObject({
      objectId: 'obj-oi-vessel-02',
      sceneId: 'scn-tokyobay-s2-t2',
      objectClass: 'vessel',
      lat: 35.605,
      lon: 139.791,
      bbox: [139.789, 35.6035, 139.793, 35.6065],
      confidence: null,
      detectorId: 'det-opt-hull-v1-syn',
      falsifiers: [
        'Reject until detector confidence calibration completes on synthetic hull masks.',
      ],
    }),
    makeObject({
      objectId: 'obj-oi-crane-01',
      sceneId: 'scn-tokyobay-s2-t2',
      objectClass: 'port-crane',
      lat: 35.614,
      lon: 139.779,
      bbox: [139.778, 35.613, 139.78, 35.615],
      confidence: 0.91,
      detectorId: 'det-opt-gantry-v1-syn',
      falsifiers: [
        'Reject if elevated shadow azimuth fails to align with solar geometry at capturedAt.',
      ],
    }),
    makeObject({
      objectId: 'obj-haneda-aircraft-01',
      sceneId: 'scn-tokyobay-s2-t2',
      objectClass: 'aircraft',
      lat: 35.552,
      lon: 139.781,
      bbox: [139.78, 35.551, 139.782, 35.553],
      confidence: 0.88,
      detectorId: 'det-opt-apron-v1-syn',
      falsifiers: [
        'Reject if wingspan aspect ratio contradicts parked airframe templates.',
      ],
    }),
    makeObject({
      objectId: 'obj-haneda-solar-01',
      sceneId: 'scn-tokyobay-s2-t2',
      objectClass: 'solar-array',
      lat: 35.562,
      lon: 139.758,
      bbox: [139.756, 35.561, 139.76, 35.563],
      confidence: 0.79,
      detectorId: 'det-opt-pv-v1-syn',
      falsifiers: [
        'Reject if NIR/SWIR reflectance profile matches dark asphalt apron instead of PV glass.',
      ],
    }),
    makeObject({
      objectId: 'obj-keihin-tank-01',
      sceneId: 'scn-tokyobay-s2-t1',
      objectClass: 'storage-tank',
      lat: 35.535,
      lon: 139.742,
      bbox: [139.74, 35.534, 139.744, 35.536],
      confidence: 0.76,
      detectorId: 'det-opt-cylinder-v1-syn',
      falsifiers: [
        'Reject if circular shadow disappears across repeat oblique acquisitions.',
      ],
    }),
    makeObject({
      objectId: 'obj-haneda-constr-sv-01',
      sceneId: 'scn-haneda-sv-pano-t2',
      objectClass: 'construction-site',
      lat: 35.5498,
      lon: 139.7785,
      bbox: [139.777, 35.549, 139.78, 35.551],
      confidence: 0.67,
      detectorId: 'det-sv-pano-seg-v1-syn',
      falsifiers: [
        'Reject if temporary hoarding disappears in follow-up redacted street-view pass.',
      ],
    }),
  ];

  const changeDeltas: ChangeDetectionDelta[] = [
    makeDelta({
      deltaId: 'chg-oi-vessel-arrival-01',
      beforeSceneId: 'scn-tokyobay-s2-t1',
      afterSceneId: 'scn-tokyobay-s1-sar-t2',
      changeKind: 'vessel-arrival',
      validFrom: '2026-11-15T01:30:00.000Z',
      validTo: '2026-12-16T08:45:00.000Z',
      magnitudeScore: 0.82,
      spectralDeltaNdvi: null,
      spectralDeltaNdbi: null,
      spectralDeltaNdwi: null,
      falsifiers: [
        'Reject if SAR bright target persists under identical incidence angle with no optical hull match.',
      ],
    }),
    makeDelta({
      deltaId: 'chg-haneda-solar-exp-01',
      beforeSceneId: 'scn-tokyobay-s2-t1',
      afterSceneId: 'scn-tokyobay-s2-t2',
      changeKind: 'solar-expansion',
      validFrom: '2026-11-15T01:30:00.000Z',
      validTo: '2026-12-15T01:30:00.000Z',
      magnitudeScore: 0.64,
      spectralDeltaNdvi: -0.09,
      spectralDeltaNdbi: 0.14,
      spectralDeltaNdwi: -0.03,
      falsifiers: [
        'Reject if NDBI increase is explained by seasonal dry-grass senescence or wet roof glare.',
      ],
    }),
  ];

  const reconstructions: SurfaceReconstructionArtifact[] = [
    makeReconstruction({
      artifactId: 'rec-tokyobay-waterfront-01',
      sceneGroupId: 'grp-tokyobay-oi-haneda-syn',
      method: 'gsplat-3dgs',
      splatCount: 240000,
      format: 'metadata-only',
      executionPlane: 'gad-vulkan',
      piiGateStatus: 'redacted-verified',
      legacyOriginRef: 'ADR-2605092800',
      falsifiers: [
        'Reject if camera-pose reprojection error exceeds 2.5 px on synthetic held-out frames.',
      ],
    }),
  ];

  const entityLinks: ImageryToEntityLink[] = [
    makeLink({
      linkId: 'lnk-oi-vessel-berth-01',
      objectId: 'obj-oi-vessel-01',
      targetDomain: 'chikyu-kukan',
      targetEntityId: 'nga-world-port-index:JP-TYO-OI-BERTH-SYN',
      relationKind: 'port-berth-match',
      promptSeed: 'synthetic-prompt:lnk-oi-vessel-berth-01',
      falsifiers: ['Reject if berth polygon offset exceeds 50m after orthorectification.'],
    }),
    makeLink({
      linkId: 'lnk-oi-crane-berth-01',
      objectId: 'obj-oi-crane-01',
      targetDomain: 'chikyu-kukan',
      targetEntityId: 'nga-world-port-index:JP-TYO-CRANE-SYN',
      relationKind: 'port-berth-match',
      promptSeed: 'synthetic-prompt:lnk-oi-crane-berth-01',
      falsifiers: ['Reject if crane quay alignment diverges from WPI harbor chart footprint.'],
    }),
    makeLink({
      linkId: 'lnk-haneda-aircraft-rwy-01',
      objectId: 'obj-haneda-aircraft-01',
      targetDomain: 'chikyu-kukan',
      targetEntityId: 'ourairports:RJTT-RWY-05-23-SYN',
      relationKind: 'runway-match',
      promptSeed: 'synthetic-prompt:lnk-haneda-aircraft-rwy-01',
      falsifiers: ['Reject if coordinate falls outside OurAirports RJTT apron/runway corridor.'],
    }),
    makeLink({
      linkId: 'lnk-haneda-solar-isic-01',
      objectId: 'obj-haneda-solar-01',
      targetDomain: 'industrial-isic',
      targetEntityId: 'syn-isic:3510-electric-power',
      relationKind: 'footprint-match',
      promptSeed: null,
      falsifiers: ['Reject if roof array serves non-generation thermal heating only.'],
    }),
    makeLink({
      linkId: 'lnk-keihin-tank-corp-01',
      objectId: 'obj-keihin-tank-01',
      targetDomain: 'hojin-chishiki',
      targetEntityId: 'syn-corp:keihin-energy-terminal',
      relationKind: 'spatial-coincidence',
      promptSeed: 'synthetic-prompt:lnk-keihin-tank-corp-01',
      falsifiers: ['Reject if parcel boundary does not overlap the registered tank farm footprint.'],
    }),
  ];

  return {
    scenes,
    detectedObjects,
    changeDeltas,
    reconstructions,
    entityLinks,
    sourceAudits,
  };
}

export const KESHIKI_SYNTHETIC_FIXTURE = Object.freeze({
  label: 'synthetic-tokyo-bay-haneda-l0-contract-fixture' as const,
  dataOrigin: 'synthetic-contract-check' as const,
  isFixture: true as const,
  liveTelemetry: false as const,
  scaleLevel: KESHIKI_ALLOWED_SCALE_LEVEL,
  recordedAt: FIXTURE_RECORDED_AT,
  bundle: Object.freeze(buildKeshikiFixtureBundle()),
});
