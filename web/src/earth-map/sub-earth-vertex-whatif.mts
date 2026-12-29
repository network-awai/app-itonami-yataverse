// AWAI-4801: Deterministic Sub-Earth Tokyo Station Vertex What-if evaluator
// (roadwork-art77, supplier-halt, permit-audit).
// Pure module: zero node:* imports, zero DOM globals, zero external hosts.
// Data != Authority: proposalOnly: true, grantsAuthority: false, dataEqualsAuthority: false.
import {
  traverseTokyoStationOntology,
  type SubEarthGraphNode,
  type SubEarthSemanticGraphPayload,
} from '../../../ontology/sub-earth/tokyo-station-ontology.mts';
import type { L2PlateauBuilding, L3StreetObject } from './sub-earth-loader.mts';

export type SubEarthVertexScenarioId =
  | 'roadwork-art77'
  | 'supplier-halt'
  | 'permit-audit';

export interface SubEarthVertexMetrics {
  readonly primaryCount: number;
  readonly primaryLabel: string;
  readonly secondaryCount: number;
  readonly secondaryLabel: string;
  readonly statuteCount: number;
  readonly corporateCount: number;
}

export interface SubEarthVertexWhatIfResult {
  readonly scenarioId: SubEarthVertexScenarioId;
  readonly title: string;
  readonly subtitle: string;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly deterministic: true;
  readonly metrics: SubEarthVertexMetrics;
  readonly impactedRoadRids: readonly string[];
  readonly impactedBuildingRids: readonly string[];
  readonly impactedSiteRids: readonly string[];
  readonly impactedEquipmentRids: readonly string[];
  readonly governingStatutes: readonly SubEarthGraphNode[];
  readonly affectedTenders: readonly SubEarthGraphNode[];
  readonly affectedCorporates: readonly SubEarthGraphNode[];
  readonly affectedCommodities: readonly SubEarthGraphNode[];
  readonly affectedPermits: readonly SubEarthGraphNode[];
  readonly governedBuildings: readonly {
    readonly rid: string;
    readonly nameJa: string;
    readonly zoningCode: string;
    readonly heightMeters: number;
    readonly hasActiveConstruction: boolean;
  }[];
  readonly explanationRules: readonly string[];
}

export interface EvaluateSubEarthVertexInput {
  readonly scenarioId: SubEarthVertexScenarioId;
  readonly graph: SubEarthSemanticGraphPayload | null;
  readonly buildings?: readonly L2PlateauBuilding[];
  readonly streetObjects?: readonly L3StreetObject[];
}

const RID_PREFIX = 'ri.ontology.yataverse.sub-earth.';
const rid = (slug: string) => RID_PREFIX + slug;

function extractQueryString(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const qIdx = trimmed.indexOf('?');
  if (qIdx >= 0) {
    const afterQ = trimmed.slice(qIdx + 1);
    const hIdx = afterQ.indexOf('#');
    return hIdx >= 0 ? afterQ.slice(0, hIdx) : afterQ;
  }
  if (trimmed.includes('=')) {
    const hIdx = trimmed.indexOf('#');
    return hIdx >= 0 ? trimmed.slice(0, hIdx) : trimmed;
  }
  return '';
}

function normalizeSubEarthVertexToken(raw: string | null | undefined): SubEarthVertexScenarioId | null {
  if (typeof raw !== 'string') return null;
  const tok = raw.trim().toLowerCase();
  if (tok === 'roadwork-art77' || tok === 'roadwork' || tok === 'art77') return 'roadwork-art77';
  if (tok === 'supplier-halt' || tok === 'supplier' || tok === 'unspsc') return 'supplier-halt';
  if (tok === 'permit-audit' || tok === 'permit' || tok === 'audit') return 'permit-audit';
  return null;
}

export function parseSubEarthVertexParam(searchOrUrl = '', hash = ''): SubEarthVertexScenarioId | null {
  const fromSearch = normalizeSubEarthVertexToken(new URLSearchParams(extractQueryString(searchOrUrl)).get('vertex'));
  if (fromSearch) return fromSearch;
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const fromHash = normalizeSubEarthVertexToken(new URLSearchParams(hash.slice(qIdx + 1)).get('vertex'));
      if (fromHash) return fromHash;
    }
  }
  return null;
}

function pickNodes(graph: SubEarthSemanticGraphPayload | null, slugs: readonly string[]): SubEarthGraphNode[] {
  if (!graph) return [];
  const wanted = new Set(slugs.map(rid));
  return graph.nodes
    .filter((n) => wanted.has(n.rid))
    .sort((a, b) => a.rid.localeCompare(b.rid));
}

function fallbackTraversalStatutes(
  graph: SubEarthSemanticGraphPayload | null,
  rootSlugs: readonly string[],
  mustIncludeSlugs: readonly string[],
): SubEarthGraphNode[] {
  const byRid = new Map<string, SubEarthGraphNode>();
  if (graph) {
    for (const rootSlug of rootSlugs) {
      const tr = traverseTokyoStationOntology(graph, rid(rootSlug), 5);
      if (tr) {
        for (const s of tr.governingStatutes) {
          byRid.set(s.rid, s);
        }
      }
    }
    for (const s of pickNodes(graph, mustIncludeSlugs)) {
      byRid.set(s.rid, s);
    }
    const priorityRank = (r: string) => {
      const idx = mustIncludeSlugs.findIndex((slug) => r.endsWith('.' + slug));
      return idx >= 0 ? idx : mustIncludeSlugs.length;
    };
    return [...byRid.values()].sort(
      (a, b) => (priorityRank(a.rid) - priorityRank(b.rid)) || a.rid.localeCompare(b.rid),
    );
  }
  return [...byRid.values()].sort((a, b) => a.rid.localeCompare(b.rid));
}

export function evaluateSubEarthVertexWhatIf(
  input: EvaluateSubEarthVertexInput,
): SubEarthVertexWhatIfResult {
  const { scenarioId, graph } = input;
  const buildings = input.buildings ?? [];
  const streetObjects = input.streetObjects ?? [];

  if (scenarioId === 'roadwork-art77') {
    const impactedRoadRids = [
      rid('road-sotobori-dori'),
      rid('road-yaesu-dori'),
      rid('road-gyoko-dori'),
    ];
    const impactedBuildingRids = [
      rid('bldg-yaesu-2-mid-redev-tower'),
      rid('bldg-midtown-yaesu'),
      rid('bldg-tokyo-station-marunouchi'),
      rid('bldg-grantokyo-north'),
      rid('bldg-grantokyo-south'),
    ];
    const impactedSiteRids = [
      rid('site-sotobori-paving'),
      rid('site-yaesu-2-mid'),
    ];
    const impactedEquipmentRids = streetObjects
      .filter((o) => o.kotobaType === ':supply/HeavyEquipment' && o.siteRid && impactedSiteRids.includes(o.siteRid))
      .map((o) => o.rid);

    const governingStatutes = fallbackTraversalStatutes(
      graph,
      ['site-sotobori-paving', 'site-yaesu-2-mid'],
      ['statute-rta-art77', 'statute-rta-art4', 'statute-road-act-art32', 'statute-bsa-art6'],
    );
    const affectedTenders = pickNodes(graph, ['tender-sotobori-2026', 'tender-tokyo-signal-2026']);
    const affectedCorporates = pickNodes(graph, ['corp-kajima', 'corp-obayashi', 'corp-shimizu', 'corp-mitsui-fudosan']);
    const affectedCommodities = pickNodes(graph, ['unspsc-30121600', 'unspsc-46161500', 'unspsc-39111600', 'unspsc-22101500']);
    const affectedPermits = pickNodes(graph, ['permit-marunouchi-rta77-yaesu', 'permit-mlit-ro32-sotobori']);

    const governedBuildings = buildings
      .filter((b) => impactedBuildingRids.includes(b.rid))
      .map((b) => ({
        rid: b.rid,
        nameJa: b.nameJa,
        zoningCode: b.zoningCode,
        heightMeters: b.heightMeters,
        hasActiveConstruction: b.hasActiveConstruction,
      }));

    return {
      scenarioId,
      title: '道路交通法 第77条・外堀通り車線規制工事',
      subtitle: '八重洲口・外堀通り工事帯の規制影響・許認可・関係法人シミュレーション',
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      deterministic: true,
      metrics: {
        primaryCount: impactedRoadRids.length,
        primaryLabel: '対象道路',
        secondaryCount: impactedBuildingRids.length,
        secondaryLabel: '隣接街区棟',
        statuteCount: governingStatutes.length,
        corporateCount: affectedCorporates.length,
      },
      impactedRoadRids,
      impactedBuildingRids,
      impactedSiteRids,
      impactedEquipmentRids: impactedEquipmentRids.length > 0
        ? impactedEquipmentRids
        : [rid('equip-yaesu-crane-01'), rid('equip-sotobori-excavator-01')],
      governingStatutes,
      affectedTenders,
      affectedCorporates,
      affectedCommodities,
      affectedPermits,
      governedBuildings,
      explanationRules: [
        '外堀通り・八重洲通り・行幸通りの 3 幹線と隣接 5 街区棟への車線減少影響をハイライト表示。',
        '道路交通法 第77条（道路使用許可）・第4条（標識・信号の効力）・道路法 第32条（占用許可）・建築基準法 第6条を適用法令として抽出。',
        '重機ノード（タワークレーン・油圧ショベル）は street-view 仮説 (hypothesis) のまま維持し observed へ昇格しません。',
        'proposalOnly · deterministic simulation (Data != Authority)',
      ],
    };
  }

  if (scenarioId === 'supplier-halt') {
    const impactedSiteRids = [
      rid('site-yaesu-2-mid'),
      rid('site-sotobori-paving'),
    ];
    const impactedBuildingRids = [
      rid('bldg-yaesu-2-mid-redev-tower'),
      rid('bldg-torch-tower-block'),
    ];
    const impactedRoadRids = [
      rid('road-sotobori-dori'),
      rid('road-eitai-dori'),
    ];
    const impactedEquipmentRids = [rid('equip-yaesu-crane-01')];

    const governingStatutes = fallbackTraversalStatutes(
      graph,
      ['equip-yaesu-crane-01', 'work-yaesu-superstructure'],
      ['statute-isha-art37', 'statute-cba-art3'],
    );
    const affectedTenders = pickNodes(graph, ['tender-sotobori-2026']);
    const affectedCorporates = pickNodes(graph, ['corp-tadano', 'corp-nippon-steel', 'corp-kajima', 'corp-mitsui-fudosan']);
    const affectedCommodities = pickNodes(graph, ['unspsc-22101600', 'unspsc-30101500']);
    const affectedPermits = pickNodes(graph, ['permit-marunouchi-rta77-yaesu']);

    const governedBuildings = buildings
      .filter((b) => impactedBuildingRids.includes(b.rid))
      .map((b) => ({
        rid: b.rid,
        nameJa: b.nameJa,
        zoningCode: b.zoningCode,
        heightMeters: b.heightMeters,
        hasActiveConstruction: b.hasActiveConstruction,
      }));

    return {
      scenarioId,
      title: 'UNSPSC 供給停止（クレーン / 構造用鋼材）',
      subtitle: '22101600・30101500 供給停止時の波及工事・メーカー・施工法人評価',
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      deterministic: true,
      metrics: {
        primaryCount: affectedCommodities.length || 2,
        primaryLabel: '停止品目',
        secondaryCount: impactedSiteRids.length,
        secondaryLabel: '波及工事帯',
        statuteCount: governingStatutes.length,
        corporateCount: affectedCorporates.length,
      },
      impactedRoadRids,
      impactedBuildingRids,
      impactedSiteRids,
      impactedEquipmentRids,
      governingStatutes,
      affectedTenders,
      affectedCorporates,
      affectedCommodities,
      affectedPermits,
      governedBuildings,
      explanationRules: [
        'UNSPSC 22101600（クレーン・揚重機械）と 30101500（構造用鋼材・H形鋼）の供給途絶を想定。',
        'タワークレーン #1（hypothesis）と八重洲二丁目中地区・Torch Tower 再開発街区への波及をトレース。',
        '製造業者（タダノ・日本製鉄）および施工法人（鹿島建設・三井不動産）と労働安全衛生法 第37条・建設業法 第3条を紐付け。',
        'proposalOnly · deterministic simulation (Data != Authority)',
      ],
    };
  }

  // permit-audit
  const activeRedevBuildings = buildings.filter((b) => b.hasActiveConstruction || b.usageClass.includes('redevelopment'));
  const impactedBuildingRids = activeRedevBuildings.length > 0
    ? activeRedevBuildings.map((b) => b.rid)
    : [
        rid('bldg-yaesu-2-mid-redev-tower'),
        rid('bldg-torch-tower-block'),
        rid('bldg-tokyo-station-north-dome'),
        rid('bldg-kokusai-teigeki-block'),
      ];
  const impactedSiteRids = [
    rid('site-yaesu-2-mid'),
    rid('site-sotobori-paving'),
    rid('site-marunouchi-north-plaza'),
  ];
  const impactedRoadRids = [
    rid('road-sotobori-dori'),
    rid('road-marunouchi-naka-dori'),
  ];

  const governingStatutes = pickNodes(graph, [
    'statute-bsa-art6',
    'statute-bsa-art48',
    'statute-cba-art3',
    'statute-cba-art26',
  ]);
  const affectedTenders = pickNodes(graph, ['tender-sotobori-2026']);
  const affectedCorporates = pickNodes(graph, ['corp-kajima', 'corp-obayashi', 'corp-shimizu', 'corp-mitsui-fudosan', 'corp-mitsubishi-estate']);
  const affectedCommodities = pickNodes(graph, ['unspsc-30101500', 'unspsc-30111500']);
  const affectedPermits = pickNodes(graph, ['permit-marunouchi-rta77-yaesu', 'permit-mlit-ro32-sotobori']);

  const governedBuildings = (activeRedevBuildings.length > 0 ? activeRedevBuildings : buildings.slice(0, 4)).map((b) => ({
    rid: b.rid,
    nameJa: b.nameJa,
    zoningCode: b.zoningCode,
    heightMeters: b.heightMeters,
    hasActiveConstruction: b.hasActiveConstruction,
  }));

  return {
    scenarioId: 'permit-audit',
    title: '建築基準法・建設業法 許認可チェック',
    subtitle: '建築確認(第6条)・用途地域(第48条)・建設業許可(第3条)・監理技術者(第26条)',
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    deterministic: true,
    metrics: {
      primaryCount: impactedBuildingRids.length,
      primaryLabel: '監査対象棟',
      secondaryCount: affectedPermits.length || 2,
      secondaryLabel: '参照許可',
      statuteCount: governingStatutes.length,
      corporateCount: affectedCorporates.length,
    },
    impactedRoadRids,
    impactedBuildingRids,
    impactedSiteRids,
    impactedEquipmentRids: [],
    governingStatutes,
    affectedTenders,
    affectedCorporates,
    affectedCommodities,
    affectedPermits,
    governedBuildings,
    explanationRules: [
      '建築基準法 第6条（建築確認）・第48条（商業地域用途制限）の対象となる再開発街区棟と容積率条件を一覧化。',
      '建設業法 第3条（許可）・第26条（主任・監理技術者配置）の監査対象として元請法人と参照許可を照合。',
      '本ビューは決定論的なチェックリスト提案のみであり、法的判断や行政処分を構成しません。',
      'proposalOnly · deterministic simulation (Data != Authority)',
    ],
  };
}
