// Additive top-level test entry so `pnpm test` (`node --test test/*.test.mts test/osdk/*.test.mts`)
// automatically executes `test/snapshot-v2/write-persistence.test.mts` without modifying existing files.

import './snapshot-v2/write-persistence.test.mts';
