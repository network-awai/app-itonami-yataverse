// Pure browser-safe digital twin logic for keishicho-sosa-twin (codex:JUN-1879).
// Zero node:* imports, zero fabricated lat/lng, deterministic routing matching
// network-awai/network-awai-apex docs/keishicho-sosa-twin-osdk/functions.mts.
import type {
  KeishichoBunyaRow,
  KeishichoBushoRow,
  KeishichoEdgeRow,
  KeishichoMikakuninRow,
  KeishichoShuttenRow,
  KeishichoStationRow,
  KeishichoTwinDataset,
} from '../../../ontology/keishicho-sosa-twin/dataset.generated.mts';
import { JEWEL_PALETTE_NIGHT, JEWEL_PALETTE_PAPER, type YataverseTheme } from '../atg/theme.mts';

export const HOMEN_ORDER = Object.freeze([
  'homen-1',
  'homen-2',
  'homen-3',
  'homen-4',
  'homen-5',
  'homen-6',
  'homen-7',
  'homen-8',
  'homen-9',
  'homen-10',
] as const);

export interface HomenSchematicTile {
  readonly homenId: string;
  readonly numLabel: string;
  readonly shortName: string;
  readonly areaSummary: string;
  readonly prosecutorId: 'tokyo-chiken' | 'tokyo-chiken-tachikawa';
  readonly prosecutorLabel: string;
  // Strictly schematic topological SVG grid coords (NOT latitude/longitude).
  readonly gx: number;
  readonly gy: number;
  readonly gw: number;
  readonly gh: number;
  readonly note?: string;
}

export const HOMEN_SCHEMATIC_TILES: readonly HomenSchematicTile[] = Object.freeze([
  { homenId: 'homen-9', numLabel: '第9', shortName: '第九方面', areaSummary: '八王子・青梅・町田・日野・福生・多摩・稲城・羽村・あきる野・西多摩郡', prosecutorId: 'tokyo-chiken-tachikawa', prosecutorLabel: '東京地検 立川支部', gx: 20, gy: 120, gw: 132, gh: 148, note: '南多摩・西多摩' },
  { homenId: 'homen-8', numLabel: '第8', shortName: '第八方面', areaSummary: '立川・武蔵野・三鷹・府中・昭島・調布・小金井・小平・東村山・国分寺・国立・西東京ほか17市', prosecutorId: 'tokyo-chiken-tachikawa', prosecutorLabel: '東京地検 立川支部', gx: 162, gy: 120, gw: 142, gh: 148, note: '北多摩17市' },
  { homenId: 'homen-10', numLabel: '第10', shortName: '第十方面', areaSummary: '北区・板橋区・練馬区', prosecutorId: 'tokyo-chiken', prosecutorLabel: '東京地検 本庁', gx: 314, gy: 32, gw: 152, gh: 72 },
  { homenId: 'homen-6', numLabel: '第6', shortName: '第六方面', areaSummary: '台東区・荒川区・足立区', prosecutorId: 'tokyo-chiken', prosecutorLabel: '東京地検 本庁', gx: 476, gy: 32, gw: 154, gh: 72 },
  { homenId: 'homen-4', numLabel: '第4', shortName: '第四方面', areaSummary: '新宿区・中野区・杉並区', prosecutorId: 'tokyo-chiken', prosecutorLabel: '東京地検 本庁', gx: 314, gy: 114, gw: 108, gh: 82 },
  { homenId: 'homen-5', numLabel: '第5', shortName: '第五方面', areaSummary: '文京区・豊島区', prosecutorId: 'tokyo-chiken', prosecutorLabel: '東京地検 本庁', gx: 432, gy: 114, gw: 96, gh: 82 },
  { homenId: 'homen-7', numLabel: '第7', shortName: '第七方面', areaSummary: '江東区(東京湾岸署除く)・墨田区・葛飾区・江戸川区', prosecutorId: 'tokyo-chiken', prosecutorLabel: '東京地検 本庁', gx: 538, gy: 114, gw: 132, gh: 82, note: '江東区分割(深川・城東)' },
  { homenId: 'homen-3', numLabel: '第3', shortName: '第三方面', areaSummary: '世田谷区・目黒区・渋谷区', prosecutorId: 'tokyo-chiken', prosecutorLabel: '東京地検 本庁', gx: 314, gy: 206, gw: 118, gh: 76 },
  { homenId: 'homen-1', numLabel: '第1', shortName: '第一方面', areaSummary: '千代田・中央・港・東京湾岸(江東区)・大島・新島・三宅・八丈・小笠原', prosecutorId: 'tokyo-chiken', prosecutorLabel: '東京地検 本庁', gx: 442, gy: 206, gw: 228, gh: 76, note: '都心3区 + 東京湾岸 + 島部5署' },
  { homenId: 'homen-2', numLabel: '第2', shortName: '第二方面', areaSummary: '品川区・大田区(東京空港署含む)', prosecutorId: 'tokyo-chiken', prosecutorLabel: '東京地検 本庁', gx: 344, gy: 292, gw: 220, gh: 64, note: '品川・大田・羽田空港' },
]);

export const EDGE_KINDS = Object.freeze([
  'command',
  'reporting',
  'referral',
  'escalation',
  'mla-relay',
  'oversight',
  'jurisdiction',
  'domain-handles',
] as const);
export type EdgeKind = (typeof EDGE_KINDS)[number];

export function edgeKindColor(kind: string, theme: YataverseTheme = 'paper'): string {
  const p = theme === 'night' ? JEWEL_PALETTE_NIGHT : JEWEL_PALETTE_PAPER;
  switch (kind) {
    case 'command': return p.cobalt.hex;
    case 'reporting': return p.teal.hex;
    case 'referral': return p.vermilion.hex;
    case 'escalation': return p.amber.hex;
    case 'mla-relay': return p.plum.hex;
    case 'oversight': return p.viridian.hex;
    case 'jurisdiction': return p.ochre.hex;
    case 'domain-handles': return theme === 'night' ? '#9ca3af' : '#57534e';
    default: return theme === 'night' ? '#9ca3af' : '#57534e';
  }
}

export function splitCsvList(value: string | readonly string[] | null | undefined): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((s) => String(s).trim()).filter(Boolean);
  return String(value).split(',').map((s) => s.trim()).filter(Boolean);
}

export function asBool(value: unknown): boolean {
  return value === true || value === 'true';
}

export function normalizeSqlRows(response: unknown): Record<string, unknown>[] {
  if (!response || typeof response !== 'object') return [];
  const obj = response as Record<string, unknown>;
  const target = (obj.result && typeof obj.result === 'object' ? obj.result : obj) as Record<string, unknown>;
  const rows = target.rows;
  if (!Array.isArray(rows)) return [];
  if (rows.length === 0) return [];
  const columns = Array.isArray(target.columns)
    ? target.columns.map((c) => (typeof c === 'string' ? c : String((c as Record<string, unknown>)?.name ?? '')))
    : null;
  if (Array.isArray(rows[0]) && columns) {
    return (rows as unknown[][]).map((r) =>
      Object.fromEntries(columns.map((col, idx) => [col, r[idx] === undefined ? null : r[idx]])),
    );
  }
  return rows as Record<string, unknown>[];
}

const WRITE_SQL_RE = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|REPLACE|MERGE|GRANT|REVOKE|PRAGMA|ATTACH|DETACH|COPY|VACUUM|EXEC|EXECUTE)\b/i;
const MULTI_STMT_RE = /;\s*\S/;

export function assertReadOnlySelectSql(raw: string): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('SQL query must be a non-empty read-only SELECT statement.');
  }
  const bytes = new TextEncoder().encode(raw).length;
  if (bytes > 8192) {
    throw new Error('SQL query exceeds 8,192 bytes.');
  }
  const trimmed = raw.trim().replace(/;\s*$/, '');
  if (MULTI_STMT_RE.test(trimmed)) {
    throw new Error('Only a single read-only SQL statement is allowed.');
  }
  if (WRITE_SQL_RE.test(trimmed)) {
    throw new Error('Write or DDL keywords are rejected; read-only SELECT/WITH only.');
  }
  if (!/^(SELECT|WITH|EXPLAIN)\b/i.test(trimmed)) {
    throw new Error('Query must start with SELECT, WITH, or EXPLAIN.');
  }
  return trimmed;
}

export interface KeishichoStats {
  readonly stations: number;
  readonly busho: number;
  readonly edges: number;
  readonly bunya: number;
  readonly shutten: number;
  readonly mikakunin: number;
  readonly stationsByHomen: Readonly<Record<string, number>>;
  readonly bushoByTier: readonly { key: string; count: number }[];
  readonly bushoByAgencyGroup: readonly { key: string; count: number }[];
  readonly edgesByKind: readonly { key: string; count: number }[];
  readonly shuttenByKind: readonly { key: string; count: number }[];
  readonly shuttenObservedCount: number;
  readonly mikakuninByJotai: readonly { key: string; count: number }[];
  readonly wardsWithCounts: readonly { ward: string; count: number }[];
}

function countSorted(items: readonly string[], preferredOrder?: readonly string[]): { key: string; count: number }[] {
  const m = new Map<string, number>();
  for (const k of items) m.set(k, (m.get(k) ?? 0) + 1);
  if (preferredOrder) {
    const out: { key: string; count: number }[] = [];
    for (const key of preferredOrder) {
      if (m.has(key)) { out.push({ key, count: m.get(key)! }); m.delete(key); }
    }
    for (const [key, count] of [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      out.push({ key, count });
    }
    return out;
  }
  return [...m.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

export function computeKeishichoStats(data: KeishichoTwinDataset): KeishichoStats {
  const stationsByHomen: Record<string, number> = {};
  for (const h of HOMEN_ORDER) stationsByHomen[h] = 0;
  for (const s of data.keisatsusho) {
    stationsByHomen[s.homenId] = (stationsByHomen[s.homenId] ?? 0) + 1;
  }
  const wardMap = new Map<string, number>();
  for (const s of data.keisatsusho) {
    wardMap.set(s.shozaichiKu, (wardMap.get(s.shozaichiKu) ?? 0) + 1);
  }
  const wardsWithCounts = [...wardMap.entries()]
    .map(([ward, count]) => ({ ward, count }))
    .sort((a, b) => b.count - a.count || a.ward.localeCompare(b.ward, 'ja'));

  return {
    stations: data.keisatsusho.length,
    busho: data.soshikiBusho.length,
    edges: data.tetsuzukiEdge.length,
    bunya: data.jikenBunya.length,
    shutten: data.shutten.length,
    mikakunin: data.mikakunin.length,
    stationsByHomen,
    bushoByTier: countSorted(
      data.soshikiBusho.map((b) => b.tier),
      ['oversight', 'national', 'mpd-hq', 'mpd-bureau', 'mpd-division', 'mpd-homen', 'prosecutor'],
    ),
    bushoByAgencyGroup: countSorted(
      data.soshikiBusho.map((b) => b.agencyGroup),
      ['mpd', 'npa', 'prosecutor', 'psc', 'shinsakai'],
    ),
    edgesByKind: countSorted(data.tetsuzukiEdge.map((e) => e.edgeKind), EDGE_KINDS),
    shuttenByKind: countSorted(data.shutten.map((s) => s.shubetsu)),
    shuttenObservedCount: data.shutten.filter((s) => s.jotai === 'observed').length,
    mikakuninByJotai: countSorted(data.mikakunin.map((m) => m.jotai), ['refuted', 'hypothesis', 'unknown']),
    wardsWithCounts,
  };
}

export function filterStations(
  stations: readonly KeishichoStationRow[],
  filter: { homenId?: string; wardOrCity?: string; query?: string },
): KeishichoStationRow[] {
  const homen = filter.homenId?.trim() || '';
  const ward = filter.wardOrCity?.trim() || '';
  const q = filter.query?.trim().toLowerCase() || '';
  return stations.filter((s) => {
    if (homen && s.homenId !== homen) return false;
    if (ward && s.shozaichiKu !== ward) return false;
    if (q) {
      const hay = `${s.stationId} ${s.meisho} ${s.meishoKana ?? ''} ${s.shozaichiKu} ${s.address} ${s.homenId}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function filterBusho(
  busho: readonly KeishichoBushoRow[],
  filter: { tier?: string; agencyGroup?: string; publicFilingOnly?: boolean; query?: string },
): KeishichoBushoRow[] {
  const tier = filter.tier?.trim() || '';
  const agency = filter.agencyGroup?.trim() || '';
  const q = filter.query?.trim().toLowerCase() || '';
  return busho.filter((b) => {
    if (tier && b.tier !== tier) return false;
    if (agency && b.agencyGroup !== agency) return false;
    if (filter.publicFilingOnly && !asBool(b.acceptsPublicFiling)) return false;
    if (q) {
      const hay = `${b.bushoId} ${b.meisho} ${b.meishoEn} ${b.tier} ${b.agencyGroup} ${b.yakuwari}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface RoutingSimInput {
  readonly domainId: string;
  readonly stationId?: string;
  readonly hasCrossBorderElement?: boolean;
  readonly isCorporate?: boolean;
  readonly art79Complaint?: boolean;
  readonly shinsakaiReview?: boolean;
}

export interface RoutingChainStep {
  readonly stage: 'station' | 'homen' | 'mpd-division' | 'prosecutor' | 'npa-mla-relay' | 'oversight';
  readonly nodeId: string;
  readonly meisho: string;
  readonly role: string;
}

export interface RoutingSimResult {
  readonly valid: boolean;
  readonly domain: KeishichoBunyaRow | null;
  readonly station: KeishichoStationRow | null;
  readonly homenId: string | null;
  readonly mpdDivisions: readonly string[];
  readonly prosecutors: readonly string[];
  readonly npaAndMlaRelay: readonly string[];
  readonly oversightNodes: readonly string[];
  readonly activeNodeIds: readonly string[];
  readonly activeEdgeIds: readonly string[];
  readonly chain: readonly RoutingChainStep[];
  readonly legalBasis: readonly string[];
  readonly kanrenJoinRefs: readonly string[];
  readonly mikakunin: readonly KeishichoMikakuninRow[];
  readonly privatePersonRequestsMlaDirectly: false;
  readonly proposalOnly: true;
  readonly filesOrContactsAnyOffice: false;
  readonly nonLegalAdvice: true;
  readonly notes: readonly string[];
}

const CORE_BASIS = [
  '犯罪捜査規範61条',
  '犯罪捜査規範63条',
  '犯罪捜査規範69条',
  '犯罪捜査規範78条',
  '刑訴242条',
  '刑訴246条',
] as const;

export function simulateMpdRouting(data: KeishichoTwinDataset, input: RoutingSimInput): RoutingSimResult {
  const bushoById = new Map(data.soshikiBusho.map((b) => [b.bushoId, b]));
  const stationById = new Map(data.keisatsusho.map((s) => [s.stationId, s]));
  const domain = data.jikenBunya.find((d) => d.bunyaId === input.domainId) ?? null;

  if (!domain) {
    return {
      valid: false,
      domain: null,
      station: null,
      homenId: null,
      mpdDivisions: [],
      prosecutors: [],
      npaAndMlaRelay: [],
      oversightNodes: [],
      activeNodeIds: [],
      activeEdgeIds: [],
      chain: [],
      legalBasis: [],
      kanrenJoinRefs: [],
      mikakunin: [],
      privatePersonRequestsMlaDirectly: false,
      proposalOnly: true,
      filesOrContactsAnyOffice: false,
      nonLegalAdvice: true,
      notes: ['unknown domainId; no route fabricated'],
    };
  }

  const station = input.stationId ? stationById.get(input.stationId) ?? null : null;
  const homenId = station ? station.homenId : null;
  const isComplaintDomain = domain.bunyaId === 'police-complaint-art79';
  const hasCrossBorder = input.hasCrossBorderElement === true;
  const isCorporate = input.isCorporate === true;
  const wantsArt79 = isComplaintDomain || input.art79Complaint === true;
  const wantsShinsakai = input.shinsakaiReview === true;

  const lead = splitCsvList(domain.leadBushoIds);
  let mpdDivisions: string[];
  if (domain.bunyaId === 'cyber-crypto-unauthorized-access') {
    mpdDivisions = [
      'mpd-cyber-hanzai-ka',
      'mpd-cyber-honbu',
      'mpd-keijibu',
      'mpd-hanzai-shueki-ka',
      'mpd-sosa-2ka',
      ...(isCorporate ? ['mpd-cyber-kogeki-center'] : []),
      ...(hasCrossBorder ? ['mpd-kokusai-hanzai-ka'] : []),
    ];
  } else if (domain.bunyaId === 'fraud-white-collar') {
    mpdDivisions = isCorporate
      ? [
          'mpd-sosa-2ka',
          'mpd-hanzai-shueki-ka',
          'mpd-tokubetsu-sosaka',
          'mpd-keijibu',
          ...(hasCrossBorder ? ['mpd-kokusai-hanzai-ka'] : []),
        ]
      : [...lead, ...(hasCrossBorder ? ['mpd-kokusai-hanzai-ka'] : [])];
  } else if (isComplaintDomain) {
    mpdDivisions = [...lead];
  } else {
    mpdDivisions = [...lead, ...(hasCrossBorder ? ['mpd-kokusai-hanzai-ka'] : [])];
  }
  mpdDivisions = [...new Set(mpdDivisions)].filter((id) => bushoById.get(id)?.agencyGroup === 'mpd');

  let prosecutors: string[] = [];
  if (!isComplaintDomain) {
    const base = splitCsvList(domain.prosecutorIds);
    if ((homenId === 'homen-8' || homenId === 'homen-9') && !base.includes('tokyo-chiken-tachikawa')) {
      base.push('tokyo-chiken-tachikawa');
    }
    prosecutors = [...new Set(base)].filter((id) => bushoById.get(id)?.agencyGroup === 'prosecutor');
  }

  const npaAndMlaRelay: string[] = [];
  const kanrenJoinRefs: string[] = ['keiji-tetsuzuki:v3:JP', 'kokusai-cyber-sousa:v2:JP'];
  if (hasCrossBorder && !isComplaintDomain) {
    npaAndMlaRelay.push('npa', 'npa-kokusai-sosa-kanrikan');
    if (domain.bunyaId === 'cyber-crypto-unauthorized-access') {
      npaAndMlaRelay.push('npa-cyber-keisatsukyoku', 'npa-cyber-sosa-ka');
    }
    kanrenJoinRefs.push(
      'keiji-tetsuzuki:moj-kokusai-keiji-kanrikan',
      'keiji-tetsuzuki:mla-outgoing',
      'keiji-tetsuzuki:icpo-cooperation',
      'keiji-tetsuzuki:preservation-24-7',
    );
  }

  const oversightNodes: string[] = [];
  if (wantsArt79) oversightNodes.push('tokyo-koan-iinkai');
  if (wantsShinsakai) oversightNodes.push('tokyo-kensatsu-shinsakai');

  const basisList = [...splitCsvList(domain.legalBasis)];
  if (!isComplaintDomain) basisList.push(...CORE_BASIS);
  if (hasCrossBorder && !isComplaintDomain) {
    basisList.push('犯罪捜査規範第14章（223条〜238条）', '国際捜査共助法3条・5条・14条・18条');
  }
  if (wantsArt79) basisList.push('警察法79条');
  if (wantsShinsakai) basisList.push('検察審査会法2条・30条');
  const legalBasis = [...new Set(basisList)];

  const chain: RoutingChainStep[] = [];
  if (station) {
    chain.push({
      stage: 'station',
      nodeId: station.stationId,
      meisho: station.meisho,
      role: '初動受理・管轄確認（犯罪捜査規範61条・69条・78条）',
    });
  }
  if (homenId) {
    const h = bushoById.get(homenId);
    if (h) {
      chain.push({
        stage: 'homen',
        nodeId: h.bushoId,
        meisho: h.meisho,
        role: '方面本部 監察・連絡調整（警視庁方面本部規程3条）',
      });
    }
  }
  for (const id of mpdDivisions) {
    const b = bushoById.get(id);
    if (b) {
      chain.push({
        stage: 'mpd-division',
        nodeId: b.bushoId,
        meisho: b.meisho,
        role: splitCsvList(b.yakuwari)[0] ?? b.meishoEn,
      });
    }
  }
  for (const id of prosecutors) {
    const b = bushoById.get(id);
    if (b) {
      chain.push({
        stage: 'prosecutor',
        nodeId: b.bushoId,
        meisho: b.meisho,
        role: '送致・捜査・処分（刑事訴訟法246条）',
      });
    }
  }
  for (const id of npaAndMlaRelay) {
    const b = bushoById.get(id);
    if (b) {
      chain.push({
        stage: 'npa-mla-relay',
        nodeId: b.bushoId,
        meisho: b.meisho,
        role: '捜査機関間の国際中継 / ICPO NCB（個人直接MLA請求不可）',
      });
    }
  }
  for (const id of oversightNodes) {
    const b = bushoById.get(id);
    if (b) {
      chain.push({
        stage: 'oversight',
        nodeId: b.bushoId,
        meisho: b.meisho,
        role: id === 'tokyo-koan-iinkai'
          ? '警察法第79条 文書苦情処理（個別捜査の直接指揮は対象外）'
          : '検察官の不起訴処分当否の審査（検察審査会法2条・30条）',
      });
    }
  }

  const activeNodeSet = new Set<string>([
    ...mpdDivisions,
    ...prosecutors,
    ...npaAndMlaRelay,
    ...oversightNodes,
    ...(homenId ? [homenId] : []),
  ]);
  if (activeNodeSet.has('mpd-keijibu') || activeNodeSet.has('mpd-seianbu') || activeNodeSet.has('mpd-cyber-honbu') || activeNodeSet.has('mpd-tokuryu-honbu')) {
    activeNodeSet.add('mpd-hq');
  }
  if (wantsArt79) activeNodeSet.add('mpd-koho-ka');
  if (hasCrossBorder && !isComplaintDomain) activeNodeSet.add('kokka-koan-iinkai');

  const activeEdgeIds = data.tetsuzukiEdge
    .filter((e) => activeNodeSet.has(e.fromId) && activeNodeSet.has(e.toId))
    .map((e) => e.edgeId);

  const relIds = new Set<string>([domain.bunyaId, ...activeNodeSet]);
  const mikakunin = data.mikakunin.filter((m) =>
    splitCsvList(m.kanrenIds).some((id) => relIds.has(id)),
  );

  const notes: string[] = [];
  if (hasCrossBorder && !isComplaintDomain) {
    notes.push('越境要素あり：国際犯罪対策課（令8公委規則8で捜査共助課統合）→警察庁経由の機関間中継。民間人による直接MLA請求は不可。');
  }
  if (domain.bunyaId === 'organized-international-crime') {
    notes.push('令7条例111により警視庁 旧組織犯罪対策部は廃止・刑事部へ統合済み（警察庁側には存続）。');
  }
  if (wantsArt79) {
    notes.push('警察法79条の文書苦情は東京都公安委員会宛て。個別事件の捜査指揮は行われない。');
  }
  if (wantsShinsakai) {
    notes.push('不起訴処分への不服は東京検察審査会（東京第一〜第六・立川）へ審査申立て。');
  }
  if (homenId === 'homen-8' || homenId === 'homen-9') {
    notes.push('多摩地域（第八・第九方面）のため東京地検 立川支部を検察候補に追加。');
  }
  notes.push('proposalOnly=true：公開制度構造の決定論的シミュレーションであり、提出・連絡・法的助言を行わない。');

  return {
    valid: true,
    domain,
    station,
    homenId,
    mpdDivisions,
    prosecutors,
    npaAndMlaRelay,
    oversightNodes,
    activeNodeIds: [...activeNodeSet],
    activeEdgeIds,
    chain,
    legalBasis,
    kanrenJoinRefs: [...new Set(kanrenJoinRefs)],
    mikakunin,
    privatePersonRequestsMlaDirectly: false,
    proposalOnly: true,
    filesOrContactsAnyOffice: false,
    nonLegalAdvice: true,
    notes,
  };
}

export interface VertexNodeLayout {
  readonly id: string;
  readonly busho: KeishichoBushoRow;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly lane: string;
}

export interface VertexEdgeLayout {
  readonly edge: KeishichoEdgeRow;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly cx: number;
  readonly cy: number;
}

export interface VertexGraphLayout {
  readonly width: number;
  readonly height: number;
  readonly lanes: readonly { id: string; label: string; y: number }[];
  readonly nodes: readonly VertexNodeLayout[];
  readonly edges: readonly VertexEdgeLayout[];
}

function shortNodeLabel(b: KeishichoBushoRow): string {
  return b.meisho
    .replace(/^警視庁/, '')
    .replace(/^刑事部 /, '')
    .replace(/^生活安全部 /, '')
    .replace(/^公安部 /, '')
    .replace(/^交通部 /, '')
    .replace(/^地域部 /, '')
    .replace(/^総務部 /, '')
    .replace(/^警察庁 /, '')
    .replace(/^東京地方検察庁 /, '地検 ')
    .replace(/（東京第一〜第六・立川検察審査会）$/, '')
    .replace(/（刑事局組織犯罪対策部）$/, '')
    .slice(0, 14);
}

export function computeVertexGraphLayout(data: KeishichoTwinDataset): VertexGraphLayout {
  const usedIds = new Set<string>();
  for (const e of data.tetsuzukiEdge) {
    usedIds.add(e.fromId);
    usedIds.add(e.toId);
  }
  const laneOrder = [
    { id: 'oversight-npa', label: 'Oversight & NPA', y: 66 },
    { id: 'mpd-hq', label: 'MPD HQ & Cross-HQ', y: 170 },
    { id: 'mpd-bureau', label: 'MPD Bureaus', y: 274 },
    { id: 'mpd-division', label: 'MPD Divisions', y: 382 },
    { id: 'mpd-homen', label: 'Aspect HQs', y: 490 },
    { id: 'prosecutor', label: 'Prosecutors & Inquest', y: 602 },
  ] as const;

  const bucketOf = (b: KeishichoBushoRow): string => {
    if (b.bushoId === 'tokyo-kensatsu-shinsakai' || b.tier === 'prosecutor') return 'prosecutor';
    if (b.tier === 'oversight' || b.tier === 'national') return 'oversight-npa';
    if (b.bushoId === 'mpd-hq' || b.bushoId === 'mpd-cyber-honbu' || b.bushoId === 'mpd-tokuryu-honbu') return 'mpd-hq';
    if (b.tier === 'mpd-bureau') return 'mpd-bureau';
    if (b.tier === 'mpd-homen') return 'mpd-homen';
    return 'mpd-division';
  };

  const buckets = new Map<string, KeishichoBushoRow[]>();
  for (const l of laneOrder) buckets.set(l.id, []);
  for (const b of data.soshikiBusho) {
    if (!usedIds.has(b.bushoId)) continue;
    buckets.get(bucketOf(b))!.push(b);
  }

  const width = 1140;
  const height = 682;
  const leftPad = 148;
  const rightPad = 24;
  const usableW = width - leftPad - rightPad;

  const nodes: VertexNodeLayout[] = [];
  const byId = new Map<string, VertexNodeLayout>();
  for (const lane of laneOrder) {
    const list = (buckets.get(lane.id) ?? []).sort((a, b) => a.bushoId.localeCompare(b.bushoId));
    const count = list.length;
    if (count === 0) continue;
    const gap = Math.min(12, usableW / Math.max(1, count * 9));
    const w = Math.min(138, Math.max(76, (usableW - gap * (count - 1)) / count));
    const h = 38;
    const totalW = count * w + (count - 1) * gap;
    const startX = leftPad + (usableW - totalW) / 2;
    list.forEach((b, idx) => {
      const node: VertexNodeLayout = {
        id: b.bushoId,
        busho: b,
        label: shortNodeLabel(b),
        x: Math.round(startX + idx * (w + gap)),
        y: lane.y - h / 2,
        w: Math.round(w),
        h,
        lane: lane.id,
      };
      nodes.push(node);
      byId.set(node.id, node);
    });
  }

  const edges: VertexEdgeLayout[] = [];
  data.tetsuzukiEdge.forEach((edge, idx) => {
    const a = byId.get(edge.fromId);
    const b = byId.get(edge.toId);
    if (!a || !b) return;
    const ax = a.x + a.w / 2;
    const bx = b.x + b.w / 2;
    const downward = b.y >= a.y;
    const ay = downward ? a.y + a.h : a.y;
    const by = downward ? b.y : b.y + b.h;
    const sameRow = Math.abs(a.y - b.y) < 10;
    const curveOffset = ((idx % 5) - 2) * 14;
    const cx = sameRow ? (ax + bx) / 2 : (ax + bx) / 2 + curveOffset;
    const cy = sameRow ? a.y - 36 - (idx % 3) * 14 : (ay + by) / 2;
    edges.push({ edge, x1: ax, y1: ay, x2: bx, y2: by, cx, cy });
  });

  return { width, height, lanes: laneOrder, nodes, edges };
}

export interface NotebookSqlCell {
  readonly id: string;
  readonly indexLabel: string;
  readonly title: string;
  readonly caption: string;
  readonly sql: string;
}

export const KEISHICHO_NOTEBOOK_CELLS: readonly NotebookSqlCell[] = Object.freeze([
  {
    id: 'homen-station-join',
    indexLabel: '[01]',
    title: '方面本部 × 警察署 管轄署数 JOIN（合計 102署）',
    caption: 'Keisatsusho と SoshikiBusho を homenId = bushoId で結合し、10方面本部ごとの公式署数を集計する。',
    sql: 'SELECT b.bushoId, b.meisho, COUNT(*) AS stations FROM Keisatsusho s JOIN SoshikiBusho b ON b.bushoId = s.homenId GROUP BY b.bushoId, b.meisho ORDER BY stations DESC, b.bushoId ASC',
  },
  {
    id: 'cross-agency-edges',
    indexLabel: '[02]',
    title: '送致・国際中継・エスカレーション関係（犯罪捜査規範・国際捜査共助法）',
    caption: 'TetsuzukiEdge と発着 SoshikiBusho を二重結合し、mla-relay / referral / escalation の法令根拠を確認する。',
    sql: "SELECT e.edgeKind, f.meisho AS fromNode, t.meisho AS toNode, e.legalBasis FROM TetsuzukiEdge e JOIN SoshikiBusho f ON f.bushoId = e.fromId JOIN SoshikiBusho t ON t.bushoId = e.toId WHERE e.edgeKind IN ('mla-relay', 'referral', 'escalation') ORDER BY e.edgeKind ASC, f.meisho ASC",
  },
  {
    id: 'mikakunin-transitions',
    indexLabel: '[03]',
    title: '未確認・制度移行ラグ（令7条例111 / 令8公委規則8 / 再編計画案）',
    caption: 'Mikakunin 全7件を状態別に取得する。observed に偽装せず、公開目録の更新ラグと未確定案を明示する。',
    sql: 'SELECT mikakuninId, jotai, koumoku, kanrenIds FROM Mikakunin ORDER BY jotai ASC, mikakuninId ASC',
  },
]);

export function findShuttenMap(shutten: readonly KeishichoShuttenRow[]): Map<string, KeishichoShuttenRow> {
  return new Map(shutten.map((s) => [s.shuttenId, s]));
}
