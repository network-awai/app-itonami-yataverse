// AWAI-4717: Worker-only wrapper that turns pure geo datasets into an OntologySnapshot
// for executeSql() inside the browser SQL Web Worker (0 server SQL calls).
import { buildOntologySnapshot } from '../../../src/ontology.mts';
import { materializeGeoDatasets } from './geo-datasets.mts';

export function buildGeoDatasetSnapshot() {
  const rows = materializeGeoDatasets();
  return buildOntologySnapshot({
    id: 'yataverse-geo-datasets',
    includeDefaults: false,
    datasets: rows as unknown as Record<string, Array<Record<string, unknown>>>,
  });
}
