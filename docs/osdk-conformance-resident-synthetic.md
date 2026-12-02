# OSDK loopback conformance (resident)

- Client: official `@osdk/client` 2.95.0 (`createClient(baseUrl, ontologyRid, auth)`), Node v24.20.0
- Target: resident http://127.0.0.1:8788/ (pc-7735hs-shipment: 600 objects, bot-execution: 264 objects, storage-worktree: 180 objects)
- Run at: 2026-12-02T11:24:46.118Z
- Result: 37 pass, 0 fail, 5 n/a

| Ontology | list | pagination | get | where | aggregate | link | action-create | action-modify | action-delete | reject-params | reject-missing-pk | reject-duplicate | reject-criteria | subscribe |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pc-7735hs-shipment | pass | pass | pass | pass | pass | pass | pass | n/a | n/a | pass | pass | pass | pass | pass |
| bot-execution | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | pass | pass |
| storage-worktree | pass | pass | pass | pass | pass | pass | pass | n/a | n/a | pass | pass | pass | pass | pass |

`n/a`: the ontology defines no action of that kind (see Spec-Gaps in docs/osdk-loopback-server.md).

| Ontology | Operation | Status | Detail |
| --- | --- | --- | --- |
| pc-7735hs-shipment | list | pass | 50 types, 600 objects |
| pc-7735hs-shipment | pagination | pass | DesktopShipment: 12 rows in pages of 3; forged token rejected |
| pc-7735hs-shipment | get | pass | DesktopShipment/shipmentId:000; missing key rejected |
| pc-7735hs-shipment | where | pass | DesktopShipment: 7 clauses (eq, in, startsWith, $or, $not, isNull, $and) |
| pc-7735hs-shipment | aggregate | pass | DesktopShipment: count, groupBy deviceId |
| pc-7735hs-shipment | link | pass | DesktopShipment.automations -> 3 DesktopShipmentAutomation; reverse shipment; pivotTo |
| pc-7735hs-shipment | action-create | pass | plan-kanji-job -> KanjiJob/conf-pc-7735hs-shipment-c0e1a22f |
| pc-7735hs-shipment | action-modify | skip | ontology defines no modify action |
| pc-7735hs-shipment | action-delete | skip | ontology defines no delete action |
| pc-7735hs-shipment | reject-params | pass | plan-kanji-job.blockers (string) given number |
| pc-7735hs-shipment | reject-missing-pk | pass | plan-kanji-job without jobId |
| pc-7735hs-shipment | reject-duplicate | pass | plan-kanji-job with existing conf-pc-7735hs-shipment-c0e1a22f: 409 ObjectAlreadyExists |
| pc-7735hs-shipment | reject-criteria | pass | plan-kanji-job: overlay criterion rejected the submission |
| pc-7735hs-shipment | subscribe | pass | ADDED_OR_UPDATED for conf-pc-7735hs-shipment-c0e1a22f |
| bot-execution | list | pass | 22 types, 264 objects |
| bot-execution | pagination | pass | DiskVolume: 12 rows in pages of 3; forged token rejected |
| bot-execution | get | pass | DiskVolume/volumeId:000; missing key rejected |
| bot-execution | where | pass | DiskVolume: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| bot-execution | aggregate | pass | DiskVolume: count, apfsSnapshotCount min/max/sum/avg, groupBy backingImagePath |
| bot-execution | link | pass | DiskVolume.folders -> 3 ManagedFolder; reverse volume; pivotTo |
| bot-execution | action-create | pass | acquire-workspace-lease -> WorkspaceLease/conf-bot-execution-d3316e7a |
| bot-execution | action-modify | pass | release-workspace-lease: WorkspaceLease.requestId updated; missing target rejected |
| bot-execution | action-delete | skip | ontology defines no delete action |
| bot-execution | reject-params | pass | acquire-workspace-lease.acquiredAt (timestamp) given string |
| bot-execution | reject-missing-pk | pass | acquire-workspace-lease without leaseId |
| bot-execution | reject-duplicate | pass | acquire-workspace-lease with existing conf-bot-execution-d3316e7a: 409 ObjectAlreadyExists |
| bot-execution | reject-criteria | pass | acquire-workspace-lease: overlay criterion rejected the submission |
| bot-execution | subscribe | pass | ADDED_OR_UPDATED for conf-bot-execution-d3316e7a; update after modify |
| storage-worktree | list | pass | 15 types, 180 objects |
| storage-worktree | pagination | pass | CapacityRecoveryJob: 12 rows in pages of 3; forged token rejected |
| storage-worktree | get | pass | CapacityRecoveryJob/jobId:000; missing key rejected |
| storage-worktree | where | pass | CapacityRecoveryJob: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| storage-worktree | aggregate | pass | CapacityRecoveryJob: count, actualReleaseBytes min/max/sum/avg, groupBy blockers |
| storage-worktree | link | pass | CapacityRecoveryJob.archives -> 3 RelocationArchive; reverse job; pivotTo |
| storage-worktree | action-create | pass | record-hygiene-run -> HygieneRun/conf-storage-worktree-22b3baad |
| storage-worktree | action-modify | skip | ontology defines no modify action |
| storage-worktree | action-delete | skip | ontology defines no delete action |
| storage-worktree | reject-params | pass | record-hygiene-run.apfsSnapshotCount (integer) given string |
| storage-worktree | reject-missing-pk | pass | record-hygiene-run without runId |
| storage-worktree | reject-duplicate | pass | record-hygiene-run with existing conf-storage-worktree-22b3baad: 409 ObjectAlreadyExists |
| storage-worktree | reject-criteria | pass | record-hygiene-run: overlay criterion rejected the submission |
| storage-worktree | subscribe | pass | ADDED_OR_UPDATED for conf-storage-worktree-22b3baad |
