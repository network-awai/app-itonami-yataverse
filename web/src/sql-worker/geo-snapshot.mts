// AWAI-4717 + AWAI-4751: Worker-only wrapper that turns pure geo + temporal datasets
// into an OntologySnapshot for executeSql() inside the browser SQL Web Worker (0 server SQL calls).
import { buildOntologySnapshot } from '../../../src/ontology.mts';
import { materializeGeoDatasets } from './geo-datasets.mts';
import { materializeTemporalDatasets } from './temporal-datasets.mts';

export function buildGeoDatasetSnapshot() {
  const geo = materializeGeoDatasets();
  const temporal = materializeTemporalDatasets();
  return buildOntologySnapshot({
    id: 'yataverse-geo-datasets',
    includeDefaults: false,
    datasets: { ...geo, ...temporal } as unknown as Record<string, Array<Record<string, unknown>>>,
  });
}
