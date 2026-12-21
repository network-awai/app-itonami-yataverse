# Ontology Conceptual Positioning Map (`yataverse.ontology.position-map/v1`)

The canonical source is [`ontology/position-map/position-map.mts`](../ontology/position-map/position-map.mts).
It is a viewer-neutral, assessment-only schema for mapping any ontology's concepts,
approaches, or proposed design positions. It does not replace the existing
[`yataverse.ontology.graph/v1`](../src/ontology-viz.mts) graph contract and grants no
permission or execution authority.

## Minimal shape

- `schema` and `version` identify `yataverse.ontology.position-map/v1`.
- `axes` name the conceptual dimensions and their low/high meanings; `axisSets` pair any
  two axes as the switchable x/y view; `defaultAxisSetId` chooses the initial view.
- `subjects` are the mapped concepts or approaches. Each subject has a `positions` entry
  for every axis set, with an optional `accepted` coordinate and an optional `proposed`
  coordinate. Both lifecycles can be present at once.
- A coordinate is `qualitative`, `numeric`, or `projected`. Every coordinate carries
  normalized `x`/`y` in `0..100` and evidence references. Numeric coordinates retain the
  measured values and unit; projected coordinates declare the method and loss statement.
- `deltaVectors` compare accepted and proposed coordinates and carry the recomputed `dx`,
  `dy`, and Euclidean distance.
- `evaluationMatrices` store criterion-by-subject status cells (`native`, `partial`,
  `indirect`, `none`, `unknown`) with evidence, so a viewer can render a feature matrix
  without inventing claims from the map geometry.
- `designDecision` records the design choice with the canonical
  `design-default@2026-12-18.2` weights and recomputable totals. The policy reference pins
  both the `west-manifest` blob SHA and its content SHA-256.

All coordinates and matrix cells point into the map's `evidence` table. Missing or
unknown evidence remains explicit instead of being zero-filled.

## AWAI-4234 React + deck.gl integration

`positionMapProjection(map, axisSetId)` and `projectPositionMapForDeck(...)` are the pure
mapping boundary for the viewer. The React application can switch axis sets, render
accepted and proposed points as separate `ScatterplotLayer` data, draw delta vectors from
the returned coordinates, and select a subject for its inspector. The WebGL layer remains
outside the schema and tests; the mapper is deterministic and testable in Node.

The existing `yataverse.ontology.graph/v1` viewer stays unchanged. The positioning map is
a separate schema and can be rendered in the new viewer alongside, rather than by
modifying, the existing SVG graph.

## DesignDecision

The canonical decision is `yataverse.position-map.schema` in
[`position-map.mts`](../ontology/position-map/position-map.mts). It scores three options:
a viewer-neutral JSON schema with a pure adapter, a deck.gl-coupled schema, and embedding
the map in the existing SVG graph model. The `a-viewer-neutral-json` option wins under the
canonical six-criterion weights, with totals recomputed by
`recomputePositionMapDesignDecision` and checked by `test/ontology-position-map.test.mts`.
