# OSDK loopback conformance

- Client: official `@osdk/client` 2.96.0 (`createClient(baseUrl, ontologyRid, auth)`), Node v26.0.0
- Target: in-process loopback server, synthetic seed (12 rows per type), no data directory
- Run at: 2026-12-03T13:37:27.932Z
- Result: 98 pass, 0 fail, 14 n/a

| Ontology | list | pagination | get | where | aggregate | link | action-create | action-modify | action-delete | reject-params | reject-missing-pk | reject-duplicate | reject-criteria | subscribe |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pc-7735hs-shipment | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | pass | pass |
| bot-execution | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | pass | pass |
| storage-worktree | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | pass | pass |
| flow-needs-you | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | n/a | pass |
| patrol-ontology | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | n/a | pass |
| itonami-p0-dapp | pass | pass | pass | pass | pass | pass | pass | n/a | n/a | pass | pass | pass | n/a | pass |
| itonami-ui | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | n/a | pass |
| delete-probe | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | pass | n/a | pass |

`n/a`: the ontology defines no action of that kind (see Spec-Gaps in docs/osdk-loopback-server.md).

| Ontology | Operation | Status | Detail |
| --- | --- | --- | --- |
| pc-7735hs-shipment | list | pass | 52 types, 624 objects |
| pc-7735hs-shipment | pagination | pass | DesktopShipment: 12 rows in pages of 3; forged token rejected |
| pc-7735hs-shipment | get | pass | DesktopShipment/shipmentId:000; missing key rejected |
| pc-7735hs-shipment | where | pass | DesktopShipment: 7 clauses (eq, in, startsWith, $or, $not, isNull, $and) |
| pc-7735hs-shipment | aggregate | pass | DesktopShipment: count, groupBy deviceId |
| pc-7735hs-shipment | link | pass | DesktopShipment.automations -> 3 DesktopShipmentAutomation; reverse shipment; pivotTo |
| pc-7735hs-shipment | action-create | pass | plan-kanji-job -> KanjiJob/conf-pc-7735hs-shipment-9a8629f0 |
| pc-7735hs-shipment | action-modify | pass | update-kanji-job: KanjiJob.shipmentId updated; missing target rejected |
| pc-7735hs-shipment | action-delete | skip | ontology defines no delete action |
| pc-7735hs-shipment | reject-params | pass | plan-kanji-job.blockers (string) given number |
| pc-7735hs-shipment | reject-missing-pk | pass | plan-kanji-job without jobId |
| pc-7735hs-shipment | reject-duplicate | pass | plan-kanji-job with existing conf-pc-7735hs-shipment-9a8629f0: 409 ObjectAlreadyExists |
| pc-7735hs-shipment | reject-criteria | pass | plan-kanji-job: overlay criterion rejected the submission |
| pc-7735hs-shipment | subscribe | pass | ADDED_OR_UPDATED for conf-pc-7735hs-shipment-9a8629f0; update after modify |
| bot-execution | list | pass | 22 types, 264 objects |
| bot-execution | pagination | pass | DiskVolume: 12 rows in pages of 3; forged token rejected |
| bot-execution | get | pass | DiskVolume/volumeId:000; missing key rejected |
| bot-execution | where | pass | DiskVolume: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| bot-execution | aggregate | pass | DiskVolume: count, apfsSnapshotCount min/max/sum/avg, groupBy backingImagePath |
| bot-execution | link | pass | DiskVolume.folders -> 3 ManagedFolder; reverse volume; pivotTo |
| bot-execution | action-create | pass | acquire-workspace-lease -> WorkspaceLease/conf-bot-execution-a02ce9d9 |
| bot-execution | action-modify | pass | release-workspace-lease: WorkspaceLease.requestId updated; missing target rejected |
| bot-execution | action-delete | skip | ontology defines no delete action |
| bot-execution | reject-params | pass | acquire-workspace-lease.acquiredAt (timestamp) given string |
| bot-execution | reject-missing-pk | pass | acquire-workspace-lease without leaseId |
| bot-execution | reject-duplicate | pass | acquire-workspace-lease with existing conf-bot-execution-a02ce9d9: 409 ObjectAlreadyExists |
| bot-execution | reject-criteria | pass | acquire-workspace-lease: overlay criterion rejected the submission |
| bot-execution | subscribe | pass | ADDED_OR_UPDATED for conf-bot-execution-a02ce9d9; update after modify |
| storage-worktree | list | pass | 24 types, 288 objects |
| storage-worktree | pagination | pass | CapacityRecoveryJob: 12 rows in pages of 3; forged token rejected |
| storage-worktree | get | pass | CapacityRecoveryJob/jobId:000; missing key rejected |
| storage-worktree | where | pass | CapacityRecoveryJob: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| storage-worktree | aggregate | pass | CapacityRecoveryJob: count, actualReleaseBytes min/max/sum/avg, groupBy blockers |
| storage-worktree | link | pass | CapacityRecoveryJob.archives -> 3 RelocationArchive; reverse job; pivotTo |
| storage-worktree | action-create | pass | record-hygiene-run -> HygieneRun/conf-storage-worktree-62d11ba2 |
| storage-worktree | action-modify | pass | update-folder-disposition: ManagedFolderNode.folderCategory updated; missing target rejected |
| storage-worktree | action-delete | skip | ontology defines no delete action |
| storage-worktree | reject-params | pass | record-hygiene-run.apfsSnapshotCount (integer) given string |
| storage-worktree | reject-missing-pk | pass | record-hygiene-run without runId |
| storage-worktree | reject-duplicate | pass | record-hygiene-run with existing conf-storage-worktree-62d11ba2: 409 ObjectAlreadyExists |
| storage-worktree | reject-criteria | pass | record-hygiene-run: overlay criterion rejected the submission |
| storage-worktree | subscribe | pass | ADDED_OR_UPDATED for conf-storage-worktree-62d11ba2 |
| flow-needs-you | list | pass | 5 types, 60 objects |
| flow-needs-you | pagination | pass | BotQueue: 12 rows in pages of 3; forged token rejected |
| flow-needs-you | get | pass | BotQueue/botName:000; missing key rejected |
| flow-needs-you | where | pass | BotQueue: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| flow-needs-you | aggregate | pass | BotQueue: count, inProgressCount min/max/sum/avg, groupBy agent |
| flow-needs-you | link | pass | BotQueue.items -> 3 PendingDecisionItem; reverse queue; pivotTo |
| flow-needs-you | action-create | pass | record-digest-run -> FlowDigestRun/conf-flow-needs-you-f4fd034f |
| flow-needs-you | action-modify | pass | apply-24h-timeout: PendingDecisionItem.botName updated; missing target rejected |
| flow-needs-you | action-delete | skip | ontology defines no delete action |
| flow-needs-you | reject-params | pass | record-digest-run.autoAdvanceEligible (integer) given string |
| flow-needs-you | reject-missing-pk | pass | record-digest-run without runId |
| flow-needs-you | reject-duplicate | pass | record-digest-run with existing conf-flow-needs-you-f4fd034f: 409 ObjectAlreadyExists |
| flow-needs-you | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| flow-needs-you | subscribe | pass | ADDED_OR_UPDATED for conf-flow-needs-you-f4fd034f |
| patrol-ontology | list | pass | 9 types, 108 objects |
| patrol-ontology | pagination | pass | AutomationJob: 12 rows in pages of 3; forged token rejected |
| patrol-ontology | get | pass | AutomationJob/id:000; missing key rejected |
| patrol-ontology | where | pass | AutomationJob: 7 clauses (eq, in, startsWith, $or, $not, isNull, $and) |
| patrol-ontology | aggregate | pass | AutomationJob: count, groupBy name |
| patrol-ontology | link | pass | AutomationJob.runs -> 3 AutomationRun; reverse job; pivotTo |
| patrol-ontology | action-create | pass | detect-stall-incident -> StallIncident/conf-patrol-ontology-2b992d70 |
| patrol-ontology | action-modify | pass | resolve-stall-incident: StallIncident.snapshotId updated; missing target rejected |
| patrol-ontology | action-delete | skip | ontology defines no delete action |
| patrol-ontology | reject-params | pass | detect-stall-incident.kind (string) given number |
| patrol-ontology | reject-missing-pk | pass | detect-stall-incident without id |
| patrol-ontology | reject-duplicate | pass | detect-stall-incident with existing conf-patrol-ontology-2b992d70: 409 ObjectAlreadyExists |
| patrol-ontology | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| patrol-ontology | subscribe | pass | ADDED_OR_UPDATED for conf-patrol-ontology-2b992d70; update after modify |
| itonami-p0-dapp | list | pass | 16 types, 192 objects |
| itonami-p0-dapp | pagination | pass | CloudItonamiAppTrack: 12 rows in pages of 3; forged token rejected |
| itonami-p0-dapp | get | pass | CloudItonamiAppTrack/trackId:000; missing key rejected |
| itonami-p0-dapp | where | pass | CloudItonamiAppTrack: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| itonami-p0-dapp | aggregate | pass | CloudItonamiAppTrack: count, osdkAdoptionScore min/max/sum/avg, groupBy appId |
| itonami-p0-dapp | link | pass | CloudItonamiAppTrack.maturityAssessments -> 3 OsdkMaturityAssessment; reverse track; pivotTo |
| itonami-p0-dapp | action-create | pass | record-osdk-maturity-assessment -> OsdkMaturityAssessment/conf-itonami-p0-dapp-6c441004 |
| itonami-p0-dapp | action-modify | skip | no create action for CloudItonamiAppTrack |
| itonami-p0-dapp | action-delete | skip | ontology defines no delete action |
| itonami-p0-dapp | reject-params | pass | record-osdk-maturity-assessment.gaps (string) given number |
| itonami-p0-dapp | reject-missing-pk | pass | record-osdk-maturity-assessment without assessmentId |
| itonami-p0-dapp | reject-duplicate | pass | record-osdk-maturity-assessment with existing conf-itonami-p0-dapp-6c441004: 409 ObjectAlreadyExists |
| itonami-p0-dapp | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| itonami-p0-dapp | subscribe | pass | ADDED_OR_UPDATED for conf-itonami-p0-dapp-6c441004 |
| itonami-ui | list | pass | 2 types, 24 objects |
| itonami-ui | pagination | pass | ItonamiAppScreen: 12 rows in pages of 3; forged token rejected |
| itonami-ui | get | pass | ItonamiAppScreen/screenId:000; missing key rejected |
| itonami-ui | where | pass | ItonamiAppScreen: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| itonami-ui | aggregate | pass | ItonamiAppScreen: count, groupBy appId |
| itonami-ui | link | pass | ItonamiAppScreen.reviews -> 3 ItonamiReviewItem; reverse screen; pivotTo |
| itonami-ui | action-create | pass | create-review-item -> ItonamiReviewItem/conf-itonami-ui-d0770a3e |
| itonami-ui | action-modify | pass | modify-review-item: ItonamiReviewItem.screenId updated; missing target rejected |
| itonami-ui | action-delete | skip | ontology defines no delete action |
| itonami-ui | reject-params | pass | create-review-item.actorKind (string) given number |
| itonami-ui | reject-missing-pk | pass | create-review-item without reviewId |
| itonami-ui | reject-duplicate | pass | create-review-item with existing conf-itonami-ui-d0770a3e: 409 ObjectAlreadyExists |
| itonami-ui | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| itonami-ui | subscribe | pass | ADDED_OR_UPDATED for conf-itonami-ui-d0770a3e; update after modify |
| delete-probe | list | pass | 2 types, 24 objects |
| delete-probe | pagination | pass | ProbeParent: 12 rows in pages of 3; forged token rejected |
| delete-probe | get | pass | ProbeParent/parentId:000; missing key rejected |
| delete-probe | where | pass | ProbeParent: 7 clauses (eq, in, startsWith, $or, $not, isNull, $and) |
| delete-probe | aggregate | pass | ProbeParent: count, groupBy label |
| delete-probe | link | pass | ProbeParent.items -> 3 ProbeItem; reverse parent; pivotTo |
| delete-probe | action-create | pass | create-probe-item -> ProbeItem/conf-delete-probe-4c75f3eb |
| delete-probe | action-modify | skip | ontology defines no modify action |
| delete-probe | action-delete | pass | delete-probe-item: ProbeItem/conf-delete-probe-4c75f3eb-d deleted |
| delete-probe | reject-params | pass | create-probe-item.label (string) given number |
| delete-probe | reject-missing-pk | pass | create-probe-item without itemId |
| delete-probe | reject-duplicate | pass | create-probe-item with existing conf-delete-probe-4c75f3eb: 409 ObjectAlreadyExists |
| delete-probe | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| delete-probe | subscribe | pass | ADDED_OR_UPDATED for conf-delete-probe-4c75f3eb; REMOVED after delete |
