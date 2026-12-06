# OSDK loopback conformance

- Client: official `@osdk/client` 2.96.0 (`createClient(baseUrl, ontologyRid, auth)`), Node v26.0.0
- Target: in-process loopback server, synthetic seed (12 rows per type), no data directory
- Run at: 2026-12-03T15:37:38.305Z
- Result: 109 pass, 0 fail, 17 n/a

| Ontology | list | pagination | get | where | aggregate | link | action-create | action-modify | action-delete | reject-params | reject-missing-pk | reject-duplicate | reject-criteria | subscribe |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pc-7735hs-shipment | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | pass | pass |
| bot-execution | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | pass | pass |
| storage-worktree | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | pass | pass |
| flow-needs-you | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | n/a | pass |
| patrol-ontology | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | n/a | pass |
| kanji-itonami-p0-dapps | pass | pass | pass | pass | pass | pass | pass | n/a | n/a | pass | pass | pass | n/a | pass |
| itonami-ui | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass | pass | pass | n/a | pass |
| itonami-browser | pass | pass | pass | pass | pass | pass | pass | n/a | n/a | pass | pass | pass | n/a | pass |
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
| pc-7735hs-shipment | action-create | pass | plan-kanji-job -> KanjiJob/conf-pc-7735hs-shipment-00c5dbc4 |
| pc-7735hs-shipment | action-modify | pass | update-kanji-job: KanjiJob.shipmentId updated; missing target rejected |
| pc-7735hs-shipment | action-delete | skip | ontology defines no delete action |
| pc-7735hs-shipment | reject-params | pass | plan-kanji-job.blockers (string) given number |
| pc-7735hs-shipment | reject-missing-pk | pass | plan-kanji-job without jobId |
| pc-7735hs-shipment | reject-duplicate | pass | plan-kanji-job with existing conf-pc-7735hs-shipment-00c5dbc4: 409 ObjectAlreadyExists |
| pc-7735hs-shipment | reject-criteria | pass | plan-kanji-job: overlay criterion rejected the submission |
| pc-7735hs-shipment | subscribe | pass | ADDED_OR_UPDATED for conf-pc-7735hs-shipment-00c5dbc4; update after modify |
| bot-execution | list | pass | 22 types, 264 objects |
| bot-execution | pagination | pass | DiskVolume: 12 rows in pages of 3; forged token rejected |
| bot-execution | get | pass | DiskVolume/volumeId:000; missing key rejected |
| bot-execution | where | pass | DiskVolume: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| bot-execution | aggregate | pass | DiskVolume: count, apfsSnapshotCount min/max/sum/avg, groupBy backingImagePath |
| bot-execution | link | pass | DiskVolume.folders -> 3 ManagedFolder; reverse volume; pivotTo |
| bot-execution | action-create | pass | acquire-workspace-lease -> WorkspaceLease/conf-bot-execution-662731b6 |
| bot-execution | action-modify | pass | release-workspace-lease: WorkspaceLease.requestId updated; missing target rejected |
| bot-execution | action-delete | skip | ontology defines no delete action |
| bot-execution | reject-params | pass | acquire-workspace-lease.acquiredAt (timestamp) given string |
| bot-execution | reject-missing-pk | pass | acquire-workspace-lease without leaseId |
| bot-execution | reject-duplicate | pass | acquire-workspace-lease with existing conf-bot-execution-662731b6: 409 ObjectAlreadyExists |
| bot-execution | reject-criteria | pass | acquire-workspace-lease: overlay criterion rejected the submission |
| bot-execution | subscribe | pass | ADDED_OR_UPDATED for conf-bot-execution-662731b6; update after modify |
| storage-worktree | list | pass | 24 types, 288 objects |
| storage-worktree | pagination | pass | CapacityRecoveryJob: 12 rows in pages of 3; forged token rejected |
| storage-worktree | get | pass | CapacityRecoveryJob/jobId:000; missing key rejected |
| storage-worktree | where | pass | CapacityRecoveryJob: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| storage-worktree | aggregate | pass | CapacityRecoveryJob: count, actualReleaseBytes min/max/sum/avg, groupBy blockers |
| storage-worktree | link | pass | CapacityRecoveryJob.archives -> 3 RelocationArchive; reverse job; pivotTo |
| storage-worktree | action-create | pass | record-hygiene-run -> HygieneRun/conf-storage-worktree-cf36d8a2 |
| storage-worktree | action-modify | pass | update-folder-disposition: ManagedFolderNode.folderCategory updated; missing target rejected |
| storage-worktree | action-delete | skip | ontology defines no delete action |
| storage-worktree | reject-params | pass | record-hygiene-run.apfsSnapshotCount (integer) given string |
| storage-worktree | reject-missing-pk | pass | record-hygiene-run without runId |
| storage-worktree | reject-duplicate | pass | record-hygiene-run with existing conf-storage-worktree-cf36d8a2: 409 ObjectAlreadyExists |
| storage-worktree | reject-criteria | pass | record-hygiene-run: overlay criterion rejected the submission |
| storage-worktree | subscribe | pass | ADDED_OR_UPDATED for conf-storage-worktree-cf36d8a2 |
| flow-needs-you | list | pass | 5 types, 60 objects |
| flow-needs-you | pagination | pass | BotQueue: 12 rows in pages of 3; forged token rejected |
| flow-needs-you | get | pass | BotQueue/botName:000; missing key rejected |
| flow-needs-you | where | pass | BotQueue: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| flow-needs-you | aggregate | pass | BotQueue: count, inProgressCount min/max/sum/avg, groupBy agent |
| flow-needs-you | link | pass | BotQueue.items -> 3 PendingDecisionItem; reverse queue; pivotTo |
| flow-needs-you | action-create | pass | record-digest-run -> FlowDigestRun/conf-flow-needs-you-d60f4e57 |
| flow-needs-you | action-modify | pass | apply-24h-timeout: PendingDecisionItem.botName updated; missing target rejected |
| flow-needs-you | action-delete | skip | ontology defines no delete action |
| flow-needs-you | reject-params | pass | record-digest-run.autoAdvanceEligible (integer) given string |
| flow-needs-you | reject-missing-pk | pass | record-digest-run without runId |
| flow-needs-you | reject-duplicate | pass | record-digest-run with existing conf-flow-needs-you-d60f4e57: 409 ObjectAlreadyExists |
| flow-needs-you | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| flow-needs-you | subscribe | pass | ADDED_OR_UPDATED for conf-flow-needs-you-d60f4e57 |
| patrol-ontology | list | pass | 9 types, 108 objects |
| patrol-ontology | pagination | pass | AutomationJob: 12 rows in pages of 3; forged token rejected |
| patrol-ontology | get | pass | AutomationJob/id:000; missing key rejected |
| patrol-ontology | where | pass | AutomationJob: 7 clauses (eq, in, startsWith, $or, $not, isNull, $and) |
| patrol-ontology | aggregate | pass | AutomationJob: count, groupBy name |
| patrol-ontology | link | pass | AutomationJob.runs -> 3 AutomationRun; reverse job; pivotTo |
| patrol-ontology | action-create | pass | detect-stall-incident -> StallIncident/conf-patrol-ontology-5b07bb0c |
| patrol-ontology | action-modify | pass | resolve-stall-incident: StallIncident.snapshotId updated; missing target rejected |
| patrol-ontology | action-delete | skip | ontology defines no delete action |
| patrol-ontology | reject-params | pass | detect-stall-incident.kind (string) given number |
| patrol-ontology | reject-missing-pk | pass | detect-stall-incident without id |
| patrol-ontology | reject-duplicate | pass | detect-stall-incident with existing conf-patrol-ontology-5b07bb0c: 409 ObjectAlreadyExists |
| patrol-ontology | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| patrol-ontology | subscribe | pass | ADDED_OR_UPDATED for conf-patrol-ontology-5b07bb0c; update after modify |
| kanji-itonami-p0-dapps | list | pass | 16 types, 192 objects |
| kanji-itonami-p0-dapps | pagination | pass | CloudItonamiAppTrack: 12 rows in pages of 3; forged token rejected |
| kanji-itonami-p0-dapps | get | pass | CloudItonamiAppTrack/trackId:000; missing key rejected |
| kanji-itonami-p0-dapps | where | pass | CloudItonamiAppTrack: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| kanji-itonami-p0-dapps | aggregate | pass | CloudItonamiAppTrack: count, osdkAdoptionScore min/max/sum/avg, groupBy appId |
| kanji-itonami-p0-dapps | link | pass | CloudItonamiAppTrack.maturityAssessments -> 3 OsdkMaturityAssessment; reverse track; pivotTo |
| kanji-itonami-p0-dapps | action-create | pass | record-osdk-maturity-assessment -> OsdkMaturityAssessment/conf-kanji-itonami-p0-dapps-43a87e41 |
| kanji-itonami-p0-dapps | action-modify | skip | no create action for CloudItonamiAppTrack |
| kanji-itonami-p0-dapps | action-delete | skip | ontology defines no delete action |
| kanji-itonami-p0-dapps | reject-params | pass | record-osdk-maturity-assessment.gaps (string) given number |
| kanji-itonami-p0-dapps | reject-missing-pk | pass | record-osdk-maturity-assessment without assessmentId |
| kanji-itonami-p0-dapps | reject-duplicate | pass | record-osdk-maturity-assessment with existing conf-kanji-itonami-p0-dapps-43a87e41: 409 ObjectAlreadyExists |
| kanji-itonami-p0-dapps | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| kanji-itonami-p0-dapps | subscribe | pass | ADDED_OR_UPDATED for conf-kanji-itonami-p0-dapps-43a87e41 |
| itonami-ui | list | pass | 2 types, 24 objects |
| itonami-ui | pagination | pass | ItonamiAppScreen: 12 rows in pages of 3; forged token rejected |
| itonami-ui | get | pass | ItonamiAppScreen/screenId:000; missing key rejected |
| itonami-ui | where | pass | ItonamiAppScreen: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| itonami-ui | aggregate | pass | ItonamiAppScreen: count, groupBy appId |
| itonami-ui | link | pass | ItonamiAppScreen.reviews -> 3 ItonamiReviewItem; reverse screen; pivotTo |
| itonami-ui | action-create | pass | create-review-item -> ItonamiReviewItem/conf-itonami-ui-cdfbed86 |
| itonami-ui | action-modify | pass | modify-review-item: ItonamiReviewItem.screenId updated; missing target rejected |
| itonami-ui | action-delete | skip | ontology defines no delete action |
| itonami-ui | reject-params | pass | create-review-item.actorKind (string) given number |
| itonami-ui | reject-missing-pk | pass | create-review-item without reviewId |
| itonami-ui | reject-duplicate | pass | create-review-item with existing conf-itonami-ui-cdfbed86: 409 ObjectAlreadyExists |
| itonami-ui | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| itonami-ui | subscribe | pass | ADDED_OR_UPDATED for conf-itonami-ui-cdfbed86; update after modify |
| itonami-browser | list | pass | 9 types, 108 objects |
| itonami-browser | pagination | pass | BrowserTab: 12 rows in pages of 3; forged token rejected |
| itonami-browser | get | pass | BrowserTab/tabId:000; missing key rejected |
| itonami-browser | where | pass | BrowserTab: 9 clauses (eq, in, startsWith, $or, $not, isNull, $and, gt, lt) |
| itonami-browser | aggregate | pass | BrowserTab: count, progress min/max/sum/avg, groupBy cdpTargetId |
| itonami-browser | link | pass | BrowserTab.cdpSessions -> 3 CdpSession; reverse tab; pivotTo |
| itonami-browser | action-create | pass | attach-cdp-session -> CdpSession/conf-itonami-browser-b01d79b7 |
| itonami-browser | action-modify | skip | ontology defines no modify action |
| itonami-browser | action-delete | skip | ontology defines no delete action |
| itonami-browser | reject-params | pass | attach-cdp-session.clientId (string) given number |
| itonami-browser | reject-missing-pk | pass | attach-cdp-session without operationId |
| itonami-browser | reject-duplicate | pass | attach-cdp-session with existing conf-itonami-browser-b01d79b7: 409 ObjectAlreadyExists |
| itonami-browser | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| itonami-browser | subscribe | pass | ADDED_OR_UPDATED for conf-itonami-browser-b01d79b7 |
| delete-probe | list | pass | 2 types, 24 objects |
| delete-probe | pagination | pass | ProbeParent: 12 rows in pages of 3; forged token rejected |
| delete-probe | get | pass | ProbeParent/parentId:000; missing key rejected |
| delete-probe | where | pass | ProbeParent: 7 clauses (eq, in, startsWith, $or, $not, isNull, $and) |
| delete-probe | aggregate | pass | ProbeParent: count, groupBy label |
| delete-probe | link | pass | ProbeParent.items -> 3 ProbeItem; reverse parent; pivotTo |
| delete-probe | action-create | pass | create-probe-item -> ProbeItem/conf-delete-probe-f9e47dd6 |
| delete-probe | action-modify | skip | ontology defines no modify action |
| delete-probe | action-delete | pass | delete-probe-item: ProbeItem/conf-delete-probe-f9e47dd6-d deleted |
| delete-probe | reject-params | pass | create-probe-item.label (string) given number |
| delete-probe | reject-missing-pk | pass | create-probe-item without itemId |
| delete-probe | reject-duplicate | pass | create-probe-item with existing conf-delete-probe-f9e47dd6: 409 ObjectAlreadyExists |
| delete-probe | reject-criteria | skip | no submission criteria (ontology or overlay) for the create action |
| delete-probe | subscribe | pass | ADDED_OR_UPDATED for conf-delete-probe-f9e47dd6; REMOVED after delete |
