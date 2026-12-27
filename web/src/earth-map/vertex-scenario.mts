// AWAI-4717: Pure browser + Node Palantir Vertex scenario impact engine
// mirroring src/osdk/scenarios.mts diff semantics (before / after / objectType / primaryKey).
// Proposal-only simulation (Data != Authority). Zero node:* imports.
import { CROSS_DOMAIN_BRIDGES } from '../../../ontology/catalog/domain-catalog.mts';
import type { GeoAirportRow, GeoDomainAnchorRow, GeoRouteRow } from '../sql-worker/geo-datasets.mts';

export type VertexToggleId = 'hub-disruption' | 'corridor-cap-50pct' | 'cross-domain-ripple';
export type VertexAnchorKind = 'airport' | 'domain' | 'country' | 'route';

export interface VertexScenarioDiffEntry {
  readonly objectType: 'Airport' | 'AviationCorridor' | 'DomainAnchor';
  readonly primaryKey: string;
  readonly before: Readonly<Record<string, unknown>>;
  readonly after: Readonly<Record<string, unknown>>;
}

export interface VertexGraphNode {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly kind: 'hub' | 'airport' | 'domain' | 'country';
  readonly impacted: boolean;
  readonly x: number;
  readonly y: number;
  readonly focusKind?: VertexAnchorKind;
  readonly focusId?: string;
}

export interface VertexGraphEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly kind: 'corridor' | 'country' | 'domain-bridge';
  readonly impacted: boolean;
}

export interface VertexScenarioMetrics {
  readonly affectedRoutes: number;
  readonly affectedAirports: number;
  readonly totalDistanceDeltaKm: number;
  readonly linkedDomainsCount: number;
  readonly capacityRetainedPct: number;
}

export interface VertexScenarioResult {
  readonly scenarioId: string;
  readonly proposalOnly: true;
  readonly anchorKind: VertexAnchorKind;
  readonly anchorId: string;
  readonly anchorLabel: string;
  readonly toggles: readonly VertexToggleId[];
  readonly impactedRouteIds: readonly string[];
  readonly impactedAirportIdents: readonly string[];
  readonly impactedDomainIds: readonly string[];
  readonly metrics: VertexScenarioMetrics;
  readonly diffEntries: readonly VertexScenarioDiffEntry[];
  readonly graphNodes: readonly VertexGraphNode[];
  readonly graphEdges: readonly VertexGraphEdge[];
  readonly explanationRules: readonly string[];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function evaluateVertexScenario(input: {
  anchorKind: VertexAnchorKind;
  anchorId: string;
  toggles: readonly VertexToggleId[];
  airports: readonly GeoAirportRow[];
  routes: readonly GeoRouteRow[];
  domainAnchors: readonly GeoDomainAnchorRow[];
}): VertexScenarioResult {
  const activeToggles = new Set<VertexToggleId>(input.toggles);
  const sortedToggles = [...activeToggles].sort();
  const airportsByIdent = new Map(input.airports.map((a) => [a.ident, a] as const));
  const domainsById = new Map(input.domainAnchors.map((d) => [d.domain_id, d] as const));

  let hubAirport: GeoAirportRow | undefined;
  let anchorDomainId: string | null = null;
  let anchorLabel = input.anchorId || 'RJTT';
  let resolvedKind: VertexAnchorKind = input.anchorKind;
  let resolvedId = input.anchorId || 'RJTT';

  if (input.anchorKind === 'airport') {
    hubAirport = airportsByIdent.get(input.anchorId) ?? airportsByIdent.get('RJTT') ?? input.airports[0];
    if (hubAirport) {
      resolvedId = hubAirport.ident;
      anchorLabel = (hubAirport.iata ? hubAirport.iata + ' · ' : '') + hubAirport.name;
    }
  } else if (input.anchorKind === 'route') {
    const matched = input.routes.find((r) => r.route_id === input.anchorId);
    hubAirport = (matched && airportsByIdent.get(matched.origin_ident)) ?? airportsByIdent.get('RJTT') ?? input.airports[0];
    if (matched) {
      resolvedId = matched.route_id;
      anchorLabel = matched.origin_iata + ' ↔ ' + matched.dest_iata;
    }
  } else if (input.anchorKind === 'domain') {
    const domain = domainsById.get(input.anchorId);
    anchorDomainId = domain?.domain_id ?? input.anchorId;
    anchorLabel = domain ? domain.display_name : input.anchorId;
    hubAirport = (domain?.hub_ident ? airportsByIdent.get(domain.hub_ident) : undefined)
      ?? airportsByIdent.get('RJTT')
      ?? input.airports[0];
  } else {
    const countryAirports = input.airports
      .filter((a) => a.iso === input.anchorId)
      .sort((a, b) => b.route_degree - a.route_degree);
    hubAirport = countryAirports[0] ?? airportsByIdent.get('RJTT') ?? input.airports[0];
    if (countryAirports[0]) {
      anchorLabel = countryAirports[0].country_name + ' (' + countryAirports[0].iso + ')';
    }
  }

  const hubIdent = hubAirport?.ident ?? 'RJTT';
  const incidentRoutes = input.routes
    .filter((r) => (
      input.anchorKind === 'country'
        ? (r.origin_iso === resolvedId || r.dest_iso === resolvedId)
        : input.anchorKind === 'route'
          ? (r.route_id === resolvedId || r.origin_ident === hubIdent || r.dest_ident === hubIdent)
          : (r.origin_ident === hubIdent || r.dest_ident === hubIdent)
    ))
    .sort((a, b) => (b.carrier_count - a.carrier_count) || (b.distance_km - a.distance_km) || (a.route_id < b.route_id ? -1 : 1));

  const primaryDomain = anchorDomainId ?? 'aviation';
  const linkedDomainSet = new Set<string>();
  for (const bridge of CROSS_DOMAIN_BRIDGES) {
    if (bridge.fromDomain === primaryDomain) linkedDomainSet.add(bridge.toDomain);
    if (bridge.toDomain === primaryDomain) linkedDomainSet.add(bridge.fromDomain);
  }
  if (primaryDomain === 'aviation') {
    for (const d of ['geospatial', 'corporate', 'legal', 'sekai']) {
      if (domainsById.has(d)) linkedDomainSet.add(d);
    }
  } else if (domainsById.has('aviation')) {
    linkedDomainSet.add('aviation');
  }
  const linkedDomainIds = [...linkedDomainSet].sort();

  const hubDisruption = activeToggles.has('hub-disruption');
  const corridorCap = activeToggles.has('corridor-cap-50pct');
  const crossDomainRipple = activeToggles.has('cross-domain-ripple');

  const impactedRoutes: GeoRouteRow[] = [];
  const impactedAirportSet = new Set<string>();
  const impactedDomainSet = new Set<string>();
  const diffEntries: VertexScenarioDiffEntry[] = [];
  const explanationRules: string[] = [];
  let totalDistanceDeltaKm = 0;

  if (hubDisruption) {
    for (const route of incidentRoutes) {
      impactedRoutes.push(route);
      impactedAirportSet.add(route.origin_ident);
      impactedAirportSet.add(route.dest_ident);
      totalDistanceDeltaKm += route.distance_km * 0.18;
    }
    if (hubAirport) {
      diffEntries.push({
        objectType: 'Airport',
        primaryKey: hubAirport.ident,
        before: { status: 'operational', capacityPct: 100 },
        after: { status: 'disrupted', capacityPct: 0 },
      });
    }
    explanationRules.push(
      'Hub Disruption: ' + hubIdent + ' outage marks ' + incidentRoutes.length + ' incident corridors for detour (+18% estimated great-circle diversion).',
    );
  }

  if (corridorCap) {
    const capSlice = incidentRoutes.slice(0, Math.max(1, Math.ceil(incidentRoutes.length * 0.5)));
    const alreadyIds = new Set(impactedRoutes.map((r) => r.route_id));
    for (const route of capSlice) {
      if (!alreadyIds.has(route.route_id)) {
        impactedRoutes.push(route);
        alreadyIds.add(route.route_id);
      }
      impactedAirportSet.add(route.origin_ident);
      impactedAirportSet.add(route.dest_ident);
      if (!hubDisruption) totalDistanceDeltaKm += route.distance_km * 0.08;
    }
    for (const route of capSlice.slice(0, 6)) {
      diffEntries.push({
        objectType: 'AviationCorridor',
        primaryKey: route.route_id,
        before: { capacityPct: 100, rerouteRequired: false },
        after: { capacityPct: 50, rerouteRequired: true },
      });
    }
    explanationRules.push(
      'Corridor Cap 50%: top ' + capSlice.length + ' corridors by carrier frequency operate at half capacity.',
    );
  }

  if (crossDomainRipple) {
    for (const domainId of linkedDomainIds) {
      impactedDomainSet.add(domainId);
      diffEntries.push({
        objectType: 'DomainAnchor',
        primaryKey: domainId,
        before: { rippleStatus: 'nominal' },
        after: { rippleStatus: 'review-flagged', sourceAnchor: resolvedId },
      });
    }
    explanationRules.push(
      'Cross-Domain Ripple: propagates review flag across ' + linkedDomainIds.length + ' linked catalog domains (' + linkedDomainIds.join(', ') + ').',
    );
  }

  if (sortedToggles.length === 0) {
    explanationRules.push(
      'Baseline: ' + incidentRoutes.length + ' observed corridors anchored at ' + hubIdent + '; toggle a What-if scenario to evaluate impact.',
    );
  }
  explanationRules.push('Proposal-only simulation (Data != Authority).');

  // Build bounded directed SVG graph (368x196 coordinate space).
  const graphNodes: VertexGraphNode[] = [];
  const graphEdges: VertexGraphEdge[] = [];
  const centerNodeId = 'hub:' + hubIdent;
  const centerLabel = hubAirport ? (hubAirport.iata ?? hubAirport.ident) : hubIdent;
  const centerImpacted = hubDisruption || corridorCap;

  graphNodes.push({
    id: centerNodeId,
    label: hubAirport ? hubAirport.name : resolvedId,
    shortLabel: centerLabel,
    kind: 'hub',
    impacted: centerImpacted,
    x: 184,
    y: 98,
    focusKind: 'airport',
    focusId: hubIdent,
  });

  if (hubAirport) {
    const countryNodeId = 'country:' + hubAirport.iso;
    graphNodes.push({
      id: countryNodeId,
      label: hubAirport.country_name,
      shortLabel: hubAirport.iso,
      kind: 'country',
      impacted: hubDisruption,
      x: 184,
      y: 26,
      focusKind: 'country',
      focusId: hubAirport.iso,
    });
    graphEdges.push({
      id: 'edge:' + centerNodeId + '->' + countryNodeId,
      from: centerNodeId,
      to: countryNodeId,
      label: 'in-country',
      kind: 'country',
      impacted: hubDisruption,
    });
  }

  const impactedRouteIdSet = new Set(impactedRoutes.map((r) => r.route_id));
  const peerRoutes = incidentRoutes.slice(0, 6);
  const leftYs = [40, 68, 98, 128, 156, 178];
  peerRoutes.forEach((route, idx) => {
    const peerIdent = route.origin_ident === hubIdent ? route.dest_ident : route.origin_ident;
    const peerIata = route.origin_ident === hubIdent ? route.dest_iata : route.origin_iata;
    const peerName = route.origin_ident === hubIdent ? route.dest_name : route.origin_name;
    const nodeId = 'airport:' + peerIdent;
    const edgeImpacted = impactedRouteIdSet.has(route.route_id);
    if (!graphNodes.some((n) => n.id === nodeId)) {
      graphNodes.push({
        id: nodeId,
        label: peerName,
        shortLabel: peerIata,
        kind: 'airport',
        impacted: edgeImpacted,
        x: 52,
        y: leftYs[idx % leftYs.length]!,
        focusKind: 'airport',
        focusId: peerIdent,
      });
    }
    graphEdges.push({
      id: 'edge:' + route.route_id,
      from: centerNodeId,
      to: nodeId,
      label: Math.round(route.distance_km) + 'km',
      kind: 'corridor',
      impacted: edgeImpacted,
    });
  });

  const shownDomains = linkedDomainIds.slice(0, 4);
  const rightYs = [44, 82, 120, 158];
  shownDomains.forEach((domainId, idx) => {
    const dom = domainsById.get(domainId);
    const nodeId = 'domain:' + domainId;
    const domImpacted = impactedDomainSet.has(domainId);
    graphNodes.push({
      id: nodeId,
      label: dom ? dom.display_name : domainId,
      shortLabel: domainId.length > 12 ? domainId.slice(0, 11) + '…' : domainId,
      kind: 'domain',
      impacted: domImpacted,
      x: 316,
      y: rightYs[idx % rightYs.length]!,
      focusKind: domainsById.has(domainId) ? 'domain' : undefined,
      focusId: domainsById.has(domainId) ? domainId : undefined,
    });
    graphEdges.push({
      id: 'edge:bridge:' + domainId,
      from: centerNodeId,
      to: nodeId,
      label: 'bridge',
      kind: 'domain-bridge',
      impacted: domImpacted,
    });
  });

  const capacityRetainedPct = hubDisruption ? 0 : corridorCap ? 50 : 100;
  const scenarioId = 'scn.earth.' + resolvedId + '.' + (sortedToggles.join('+') || 'baseline');

  return {
    scenarioId,
    proposalOnly: true,
    anchorKind: resolvedKind,
    anchorId: resolvedId,
    anchorLabel,
    toggles: sortedToggles,
    impactedRouteIds: impactedRoutes.map((r) => r.route_id),
    impactedAirportIdents: [...impactedAirportSet].sort(),
    impactedDomainIds: [...impactedDomainSet].sort(),
    metrics: {
      affectedRoutes: impactedRoutes.length,
      affectedAirports: impactedAirportSet.size,
      totalDistanceDeltaKm: round1(totalDistanceDeltaKm),
      linkedDomainsCount: crossDomainRipple ? linkedDomainIds.length : 0,
      capacityRetainedPct,
    },
    diffEntries,
    graphNodes,
    graphEdges,
    explanationRules,
  };
}
