# Ontology Conceptual Positioning Map (`yataverse.ontology.position-map/v1`)

The canonical source is [`ontology/position-map/position-map.mts`](../ontology/position-map/position-map.mts).
It is a viewer-neutral, assessment-only schema for mapping any ontology's concepts,
approaches, or proposed design positions. It does not replace the existing
[`yataverse.ontology.graph/v1`](../src/ontology-viz.mts) graph contract and grants no
permission or execution authority (Data != Authority, proposalOnly).

## RID primary key (AWAI-4234)

Every resource is keyed by a Palantir RID in the same convention as `src/ontology.mts`
(`ri.<service>.<instance>.<type>.<locator>`, max 128 chars), pinned to the Yataverse
service segment `ri.ontology.yataverse.<type>.<slug>`:

- `PositionMap.rid` — `ri.ontology.yataverse.position-map.<mapId>` (compat alias `mapId`).
- `PositionMapSubject.rid` — `ri.ontology.yataverse.position-map-subject.<id>` (compat alias `id`; optional `targetOntologyRid`).
- `PositionMapAxis.rid` — `ri.ontology.yataverse.position-map-axis.<id>` (compat alias `id`).
- `PositionMapAxisSet.rid` — `ri.ontology.yataverse.position-map-axis-set.<id>` (compat alias `id`, plus `xAxisRid` / `yAxisRid`).
- `PositionMapEvidenceRef.rid` — `ri.ontology.yataverse.position-map-evidence.<id>` (compat alias `id`).
- `PositionMapEvaluationMatrix.rid` — `ri.ontology.yataverse.position-map-evaluation-matrix.<id>` (compat alias `id`).
- `PositionMapDeltaVector.subjectRid` / `axisSetRid` and `PositionMapEvaluationCell.subjectRid` mirror their slug aliases.
- Subject `positions` are keyed by axis-set RID canonically; the bare axis-set slug stays accepted as a compat alias during migration.

Validation is fail-closed. `POSITION_MAP_RID_RE`
(`/^ri\.[a-z][a-z0-9-]*\.[a-z0-9-]*\.[a-z][a-z0-9-]*\.[a-zA-Z0-9._-]+$/`, max 128 chars)
rejects malformed RIDs, over-length RIDs, derived-RID mismatches, and any CID placed in a
RID slot. Five-identity separation holds throughout: `basisRefs` and other content CIDs
(`bafy...`) are disjoint from `rid` and are never accepted where a RID is required, and a
RID never derives mutability or authority.

## Minimal shape

- `schema` and `version` identify `yataverse.ontology.position-map/v1`.
- `axes` name the conceptual dimensions and their low/high meanings; `axisSets` pair any
  two axes as the switchable x/y view; `defaultAxisSetId` (and `defaultAxisSetRid`) chooses the initial view.
- `subjects` are the mapped concepts or approaches. Each subject has a `positions` entry
  for every axis set, with an optional `accepted` coordinate and an optional `proposed`
  coordinate. Both lifecycles can be present at once.
- A coordinate is `qualitative`, `numeric`, or `projected`. Every coordinate carries
  normalized `x`/`y` in `0..100` and evidence references. Numeric coordinates retain the
  measured values and unit; projected coordinates declare the method and loss statement.
- `deltaVectors` compare accepted and proposed coordinates and carry the recomputed `dx`,
  `dy`, and Euclidean distance, with `subjectRid` / `axisSetRid` plus slug aliases.
- `evaluationMatrices` store criterion-by-subject status cells (`native`, `partial`,
  `indirect`, `none`, `unknown`) with evidence, so a viewer can render a feature matrix
  without inventing claims from the map geometry. Unknown cells carry an explicit `unknownReason`.
- `designDecision` (and `designDecisions[]`) records the design choices with the canonical
  `design-default@2026-12-18.2` weights and recomputable totals. The policy reference pins
  both the `west-manifest` blob SHA and its content SHA-256.

All coordinates and matrix cells point into the map's `evidence` table. Missing or
unknown evidence remains explicit instead of being zero-filled.

## Read-only API

- `GET /ontology/v1/position-maps` — catalog entries (`rid`, `mapId`, `title`, `defaultAxisSetRid`, `schema`, `subjectCount`, `axisSetCount`, `basisRefs`, `designDecisions`).
- `GET /ontology/v1/position-maps/:rid` — full validated map, projected axis-set layer, `deltaVectors`, `evaluationMatrices`, and recomputed `designDecisions`. Unknown RID returns 404; malformed RID (including a CID in the RID slot) returns 400.
- `GET /ontology/v1/position-map?rid=...&axisSetRid=...&basis=...` — query-string variant; `mapId` and `axisSetId` are accepted as documented compat aliases. `basis` must name a `basisRefs` entry and is rejected when it is a RID.

## AWAI-4234 React + deck.gl viewer

`GET /ontology/position-map` and `GET /ontology/position-map/:rid` serve the React viewer
from `web/src/position-map/` (built by `web/scripts/build.mts` into
`web/generated/position-map-assets.generated.mts`). deck.gl renders accepted/proposed
points with `ScatterplotLayer`, delta vectors with `LineLayer`, and labels with `TextLayer`.
When WebGL is unavailable (headless browser, happy-dom, low-GPU device) the viewer falls
back to the pure SVG renderer in `web/src/position-map/svg-fallback.mts`; the Worker also
serves `?format=svg` from the same geometry. `positionMapProjection` and
`projectPositionMapForDeck` emit `rid`, `subjectRid`, `axisSetRid`, and `targetOntologyRid`
alongside the pre-RID fields, keeping the mapper deterministic and testable in Node.

The existing `yataverse.ontology.graph/v1` viewer is unchanged. Navigation links to
`/ontology/position-map` appear on `/ontology`, `/ontology/viewer`, and `/ontology/workbench`.

## DesignDecision scorecard

- `yataverse.position-map.schema` (`a-viewer-neutral-json` wins) keeps the schema viewer-neutral.
- `yataverse.position-map.resource-id-key` (AWAI-4234) records the RID decision under
  `design-default@2026-12-18.2`: `opt:rid-primary-key-compat-alias` **146**, `opt:cid-only-key`
  **106**, `opt:bare-slug-id-keep` **104**, with `requiresOwner: false` and outcome
  `agent-executes`. Totals, ranking, gate classification, and `inputsDigest` recompute via
  `recomputePositionMapResourceIdKeyDecision` and are checked by
  `test/ontology-position-map.test.mts`.
