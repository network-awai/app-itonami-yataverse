export { default } from './index.mts';
// Option A zero-DO rollback-safe release (JUN-1661, Item #1075, owner decision 2026-12-15):
// Durable Object class exports (AgentIdLedger, FoundryScenarioRevision, FoundryDatasetRevision)
// are omitted on this release branch so production keeps 100% rollback compatibility to
// d23ed197-d839-4092-be4c-a0661a7ac430 / 9872fe68-88d2-4182-bdf5-1431c6593f42 while Foundry
// Scenario, Main Publication, and Dataset coordinators run on Backblaze B2 IPLD + Ayatori
// HeadCAS (FOUNDRY_AYATORI_ZERO_DO=true, PR #407).
