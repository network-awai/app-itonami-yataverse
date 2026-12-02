# OSDK loopback conformance

- Client: official `@osdk/client` 2.95.0 (`createClient(baseUrl, ontologyRid, auth)`), Node v26.0.0
- Target: in-process loopback server, synthetic seed (12 rows per type), no data directory
- Run at: 2026-12-02T10:28:38.595Z
- Result: 49 pass, 0 fail, 7 n/a

| Ontology | list | pagination | get | where | aggregate | link | action-create | action-modify | action-delete | reject-params | reject-missing-pk | reject-duplicate | reject-criteria | subscribe |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pc-7735hs-shipment | pass | pass | pass | pass | pass | pass | pass | n/a | n/a | pass | pass | pass | pass | pass |
| bot-execution | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | pass | pass |
| storage-worktree | pass | pass | pass | pass | pass | pass | pass | n/a | n/a | pass | pass | pass | pass | pass |
| delete-probe | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | pass | n/a | pass |

`n/a`: the ontology defines no action of that kind (see Spec-Gaps in docs/osdk-loopback-server.md).

| Ontology | Operation | Status | Detail |
| --- | --- | --- | --- |
| pc-7735hs-shipment | list | pass | 50 types, 600 objects |
| pc-7735hs-shipment | pagination | pass | DesktopShipment: 12 rows in pages of 3; forged token rejected |
| pc-7735hs-shipment | get | pass | DesktopShipment/shipmentId:000; missing key rejected |
| pc-7735hs-shipment | where | pass | DesktopShipment: 7 clauses (eq, in, startsWith, $or, $not, isNull, $and) |
| pc-7735hs-shipment | aggregate | pass | DesktopShipment: count, groupBy deviceId |
| pc-7735hs-shipment | link | pass | DesktopShipment.automations -> 3 DesktopShipmentAutomation; reverse shipment; pivotTo |
| pc-7735hs-shipment | action-create | pass | plan-kanji-job -> KanjiJob/conf-pc-7735hs-shipment-86879741 |
| pc-7735hs-shipment | action-modify | skip | ontology defines no modify action |
| pc-7735hs-shipment | action-delete | skip | ontology defines no delete action |
| pc-7735hs-shipment | reject-params | pass | plan-kanji-job.blockers (string) given number |
| pc-7735hs-shipment | reject-missing-pk | pass | plan-kanji-job without jobId |
| pc-7735hs-shipment | reject-duplicate | pass | plan-kanji-job with existing conf-pc-7735hs-shipment-86879741: 409 ObjectAlreadyExists |
| pc-7735hs-shipment | reject-criteria | pass | plan-kanji-job: overlay criterion rejected the submission |
| pc-7735hs-shipment | subscribe | pass | ADDED_OR_UPDATED for conf-pc-7735hs-shipment-86879741 |
| bot-execution | list | pass | 22 types, 264 objects |
| bot-execution | pagination | pass | DiskVolume: 12 rows in pages of 3; forged token rejected |
| bot-execution | get | pass | DiskVolume/volumeId:000; missing key rejected |
| bot-execution | where | pass | DiskVolume: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| bot-execution | aggregate | pass | DiskVolume: count, apfsSnapshotCount min/max/sum/avg, groupBy backingImagePath |
| bot-execution | link | pass | DiskVolume.folders -> 3 ManagedFolder; reverse volume; pivotTo |
| bot-execution | action-create | pass | acquire-workspace-lease -> WorkspaceLease/conf-bot-execution-52a2d279 |
| bot-execution | action-modify | pass | release-workspace-lease: WorkspaceLease.requestId updated; missing target rejected |
| bot-execution | action-delete | skip | ontology defines no delete action |
| bot-execution | reject-params | pass | acquire-workspace-lease.acquiredAt (timestamp) given string |
| bot-execution | reject-missing-pk | pass | acquire-workspace-lease without leaseId |
| bot-execution | reject-duplicate | pass | acquire-workspace-lease with existing conf-bot-execution-52a2d279: 409 ObjectAlreadyExists |
| bot-execution | reject-criteria | pass | acquire-workspace-lease: overlay criterion rejected the submission |
| bot-execution | subscribe | pass | ADDED_OR_UPDATED for conf-bot-execution-52a2d279; update after modify |
| storage-worktree | list | pass | 15 types, 180 objects |
| storage-worktree | pagination | pass | CapacityRecoveryJob: 12 rows in pages of 3; forged token rejected |
| storage-worktree | get | pass | CapacityRecoveryJob/jobId:000; missing key rejected |
| storage-worktree | where | pass | CapacityRecoveryJob: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| storage-worktree | aggregate | pass | CapacityRecoveryJob: count, actualReleaseBytes min/max/sum/avg, groupBy blockers |
| storage-worktree | link | pass | CapacityRecoveryJob.archives -> 3 RelocationArchive; reverse job; pivotTo |
| storage-worktree | action-create | pass | record-hygiene-run -> HygieneRun/conf-storage-worktree-42bbd1f9 |
| storage-worktree | action-modify | skip | ontology defines no modify action |
| storage-worktree | action-delete | skip | ontology defines no delete action |
| storage-worktree | reject-params | pass | record-hygiene-run.apfsSnapshotCount (integer) given string |
| storage-worktree | reject-missing-pk | pass | record-hygiene-run without runId |
| storage-worktree | reject-duplicate | pass | record-hygiene-run with existing conf-storage-worktree-42bbd1f9: 409 ObjectAlreadyExists |
| storage-worktree | reject-criteria | pass | record-hygiene-run: overlay criterion rejected the submission |
| storage-worktree | subscribe | pass | ADDED_OR_UPDATED for conf-storage-worktree-42bbd1f9 |
| delete-probe | list | pass | 2 types, 24 objects |
| delete-probe | pagination | pass | ProbeParent: 12 rows in pages of 3; forged token rejected |
| delete-probe | get | pass | ProbeParent/parentId:000; missing key rejected |
| delete-probe | where | pass | ProbeParent: 7 clauses (eq, in, startsWith, $or, $not, isNull, $and) |
| delete-probe | aggregate | pass | ProbeParent: count, groupBy label |
| delete-probe | link | pass | ProbeParent.items -> 3 ProbeItem; reverse parent; pivotTo |
| delete-probe | action-create | pass | create-probe-item -> ProbeItem/conf-delete-probe-8cb67d0d |
| delete-probe | action-modify | skip | ontology defines no modify action |
| delete-probe | action-delete | pass | delete-probe-item: ProbeItem/conf-delete-probe-8cb67d0d-d deleted |
| delete-probe | reject-params | pass | create-probe-item.label (string) given number |
| delete-probe | reject-missing-pk | pass | create-probe-item without itemId |
| delete-probe | reject-duplicate | pass | create-probe-item with existing conf-delete-probe-8cb67d0d: 409 ObjectAlreadyExists |
| delete-probe | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| delete-probe | subscribe | pass | ADDED_OR_UPDATED for conf-delete-probe-8cb67d0d; REMOVED after delete |
