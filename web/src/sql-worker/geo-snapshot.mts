// AWAI-4717 + AWAI-4751 + AWAI-4755: Worker-only wrapper that turns pure geo + temporal + phase 3
// datasets into an OntologySnapshot for executeSql() inside the browser SQL Web Worker (0 server SQL calls).
import { buildOntologySnapshot } from '../../../src/ontology.mts';
import { materializeGeoDatasets } from './geo-datasets.mts';
import { materializeTemporalDatasets } from './temporal-datasets.mts';
import { materializePhase3SqlTables, type Phase3SqlInput } from './phase3-datasets.mts';
import { materializeSubEarthSqlTables, type SubEarthSqlInput } from './sub-earth-datasets.mts';

export function buildGeoDatasetSnapshot(extra?: Phase3SqlInput & SubEarthSqlInput) {
  const geo = materializeGeoDatasets();
  const temporal = materializeTemporalDatasets();
  const phase3 = materializePhase3SqlTables(extra);
  const subEarth = materializeSubEarthSqlTables(extra);
  return buildOntologySnapshot({
    id: 'yataverse-geo-datasets',
    includeDefaults: false,
    datasets: { ...geo, ...temporal, ...phase3, ...subEarth } as unknown as Record<string, Array<Record<string, unknown>>>,
  });
}
