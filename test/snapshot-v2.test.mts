// Top-level additive test aggregator so `pnpm test` (`node --test test/*.test.mts test/osdk/*.test.mts`)
// automatically executes the full `test/snapshot-v2/*.test.mts` suite without touching `package.json`.

import './snapshot-v2/golden-vectors.test.mts';
import './snapshot-v2/carv2-and-scale.test.mts';
import './snapshot-v2/negative-controls.test.mts';
import './snapshot-v2/oac-and-bridge.test.mts';
import './snapshot-v2/private-pages.test.mts';
import './snapshot-v2/commit-dag.test.mts';
import './snapshot-v2/store-persistence.test.mts';
import './snapshot-v2/sql-table-adapter.test.mts';
import './snapshot-v2/native-bridge-client.test.mts';
import './snapshot-v2/carv2-blake3-zstd.test.mts';
import './snapshot-v2/tier-and-compaction.test.mts';
import './snapshot-v2/sql-pushdown-planner.test.mts';
import './snapshot-v2/vector-ann-index.test.mts';
import './snapshot-v2/oac-migration-pilot.test.mts';
import './snapshot-v2/entry-wiring.test.mts';
import './snapshot-v2/sql-scale-index.test.mts';
