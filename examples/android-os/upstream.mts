import repositoryObservations from './repository-observations.json' with { type: 'json' };

const reviewedOn = '2026-12-03';
const boardSources = [
  ['lineage-virtio-arm64', 'arm64', 'e333e1459d5430dcf5d364adce60edfaa00f6823'],
  ['lineage-virtio-x86-64', 'x86_64', '0e8571a0d7fce749856e9dea72e99a8a83f8f9b4'],
].map(([id, architecture, revision]) => ({
  sourceId: id + '-source',
  label: `LineageOS ${architecture} Virtio board`,
  publisher: 'LineageOS',
  url: `https://github.com/LineageOS/android_device_virt_virtio_${architecture}/blob/${revision}/BoardConfig.mk`,
  revision,
  reviewedOn,
}));

export const upstreamSources = [
  ['aosp-2008', 'Android source release announcement', 'Google', 'https://android-developers.googleblog.com/2008/10/android-is-now-open-source.html', '2008-10-21'],
  ['aosp-14', 'Android 14 source release announcement', 'Google', 'https://android-developers.googleblog.com/2023/10/android-14-is-live-in-aosp.html', '2023-10-04'],
  ['lineage-2016', 'Yes, this is us', 'LineageOS', 'https://lineageos.org/Yes-this-is-us/', '2016-12-24'],
  ['lineage-team', 'LineageOS contributors', 'LineageOS', 'https://wiki.lineageos.org/contributors.html', 'rolling documentation'],
  ['lineage-version', 'LineageOS software versions for felix', 'LineageOS', 'https://wiki.lineageos.org/devices/felix/', 'rolling documentation'],
  ['virtio-1.0', 'Virtio 1.0 Committee Specification 04', 'OASIS', 'https://docs.oasis-open.org/virtio/virtio/v1.0/cs04/virtio-v1.0-cs04.html', '2016-03-03'],
  ['virtio-1.2', 'Virtio 1.2 Committee Specification 01', 'OASIS', 'https://docs.oasis-open.org/virtio/virtio/v1.2/cs01/virtio-v1.2-cs01.html', '2022-07-01'],
  ['arm-history', 'Official history of Arm', 'Arm', 'https://newsroom.arm.com/blog/arm-official-history', 'rolling documentation'],
  ['intel-8086', 'Intel introduces the 8086', 'Intel', 'https://timeline.intel.com/1978/the-beginning-of-a-legend%3A-the-8086', '1978-06-08 event'],
  ['intel-engineering', 'Intel at 50: The 8086 and Operation Crush', 'Intel', 'https://download.intel.com/newsroom/2021/archive/2018-05-31-news-intel-50-8086-operation-crush.pdf', '2018-05-31'],
  ['amd64-manual', 'AMD64 application programming manual', 'AMD', 'https://www.amd.com/content/dam/amd/en/documents/processor-tech-docs/programmer-references/24592.pdf', 'Publication 24592'],
  ['android-abis', 'Android NDK application binary interfaces', 'Google', 'https://developer.android.com/ndk/guides/abis', 'rolling documentation'],
  ['cuttlefish-start', 'Get started with Cuttlefish', 'Google', 'https://source.android.com/docs/devices/cuttlefish/get-started', 'rolling documentation'],
].map(([sourceId, label, publisher, url, revision]) => ({ sourceId, label, publisher, url, revision, reviewedOn })).concat(boardSources);

export const upstreamDomains = [{
  domainId: 'upstream',
  label: 'Upstream projects and architectures',
  scope: 'Android distributions, virtual devices, CPU architectures and development provenance',
  nextCoverage: 'Release tags, project-level manifest pins, additional maintainers and time series',
}];

export const upstreamConcepts = [
  ['cyanogenmod', 'CyanogenMod', 'distribution', 'lineage-2016', 'Community Android distribution preceding LineageOS.'],
  ['lineageos', 'LineageOS', 'distribution', 'lineage-2016', 'Continuation of CyanogenMod and a downstream Android distribution.'],
  ['lineage-24', 'LineageOS 24.0', 'release-line', 'lineage-version', 'LineageOS release line based on Android 17.'],
  ['virtio', 'Virtio', 'interface', 'virtio-1.2', 'Standard interface between virtual devices and guest drivers.'],
  ['lineage-virtio-arm64', 'LineageOS Virtio Arm64', 'configuration', 'lineage-virtio-arm64-source', 'Arm64 guest device configuration.'],
  ['lineage-virtio-x86-64', 'LineageOS Virtio x86-64', 'configuration', 'lineage-virtio-x86-64-source', 'x86-64 guest device configuration.'],
  ['arm', 'Arm', 'architecture-family', 'arm-history', 'Processor architecture family originating in the Acorn ARM project.'],
  ['arm64', 'AArch64 / Android arm64-v8a', 'architecture-abi', 'android-abis', 'AArch64 is the architecture used by the Android arm64-v8a ABI.'],
  ['x86', 'x86', 'architecture-family', 'intel-8086', 'Processor architecture family originating with the Intel 8086. Android also uses x86 as its 32-bit ABI name.'],
  ['x86-64', 'x86-64 / Android x86_64', 'architecture-abi', 'amd64-manual', '64-bit x86 architecture, also known as AMD64. Android names the 64-bit ABI x86_64.'],
].map(([conceptId, label, kind, sourceId, summary]) => ({ conceptId, label, kind, domainId: 'upstream', sourceId, summary }));

export const upstreamRelationships = [
  ['lineageos', 'continues', 'cyanogenmod', 'lineage-2016'],
  ['lineageos', 'downstream_of', 'aosp', 'lineage-version'],
  ['lineage-24', 'release_line_of', 'lineageos', 'lineage-version'],
  ['arm64', 'part_of', 'arm', 'android-abis'],
  ['x86-64', 'extends', 'x86', 'amd64-manual'],
  ['lineage-virtio-arm64', 'targets', 'arm64', 'lineage-virtio-arm64-source'],
  ['lineage-virtio-x86-64', 'targets', 'x86-64', 'lineage-virtio-x86-64-source'],
  ['lineage-virtio-arm64', 'uses', 'virtio', 'lineage-virtio-arm64-source'],
  ['lineage-virtio-x86-64', 'uses', 'virtio', 'lineage-virtio-x86-64-source'],
  ['cuttlefish', 'supports_guest', 'arm64', 'cuttlefish-start'],
  ['cuttlefish', 'supports_guest', 'x86-64', 'cuttlefish-start'],
  ['awai-lineage-desktop', 'uses', 'lineage-24', 'awai-build'],
  ['awai-lineage-desktop', 'uses', 'lineage-virtio-x86-64', 'awai-build'],
].map(([subjectId, predicate, objectId, sourceId]) => ({
  relationshipId: `${subjectId}:${predicate}:${objectId}`, subjectId, predicate, objectId, sourceId,
}));

const organizations = [
  ['google', 'Google', 'company', 'aosp-2008'],
  ['lineage-team', 'LineageOS Project', 'community', 'lineage-team'],
  ['oasis-virtio-tc', 'OASIS Virtual I/O Device Technical Committee', 'standards-committee', 'virtio-1.2'],
  ['acorn', 'Acorn Computers', 'company', 'arm-history'],
  ['arm-ltd', 'Arm', 'company', 'arm-history'],
  ['intel', 'Intel', 'company', 'intel-8086'],
  ['amd', 'AMD', 'company', 'amd64-manual'],
].map(([organizationId, label, kind, sourceId]) => ({ organizationId, label, kind, sourceId }));

const peopleAndRoles = [
  ['dave-burke', 'Dave Burke', 'google', 'aosp', 'Android engineering VP and Android 14 source release announcer', '2023-10-04', 'aosp-14'],
  ['npjohnson', 'Nolen Johnson (npjohnson)', 'lineage-team', 'lineageos', 'Listed director', '2026-12-03 observation', 'lineage-team'],
  ['mikeioannina', 'Michael Bestas (mikeioannina)', 'lineage-team', 'lineageos', 'Listed director', '2026-12-03 observation', 'lineage-team'],
  ['michael-tsirkin', 'Michael S. Tsirkin', 'oasis-virtio-tc', 'virtio', 'Virtio 1.2 editor and committee chair', '2022-07-01', 'virtio-1.2'],
  ['cornelia-huck', 'Cornelia Huck', 'oasis-virtio-tc', 'virtio', 'Virtio 1.2 editor and committee chair', '2022-07-01', 'virtio-1.2'],
  ['rusty-russell', 'Rusty Russell', 'oasis-virtio-tc', 'virtio', 'Credited Virtio 1.0 editor', '2016-03-03', 'virtio-1.0'],
  ['sophie-wilson', 'Sophie Wilson', 'acorn', 'arm', 'ARM1 design', '1985', 'arm-history'],
  ['steve-furber', 'Steve Furber', 'acorn', 'arm', 'ARM1 design', '1985', 'arm-history'],
  ['jim-mckevitt', 'Jim McKevitt', 'intel', 'x86', '8086 lead engineer', '1978', 'intel-engineering'],
];
const engineers = peopleAndRoles.map(([engineerId, label, , , , , sourceId]) => ({ engineerId, label, sourceId }));
const contributions = peopleAndRoles.map(([engineerId, , organizationId, conceptId, role, period, sourceId]) => ({
  contributionId: `${engineerId}:${conceptId}:${sourceId}`, engineerId, organizationId, conceptId, role, period, sourceId,
}));

const milestones = [
  ['intel-8086-launch', 'Intel introduced the 8086', 'x86', '1978-06-08', 'intel-8086'],
  ['arm1-first-silicon', 'ARM1 first silicon', 'arm', '1985-04', 'arm-history'],
  ['aosp-open-source', 'Android source release announcement', 'aosp', '2008-10-21', 'aosp-2008'],
  ['virtio-1.0-cs04', 'Virtio 1.0 Committee Specification 04', 'virtio', '2016-03-03', 'virtio-1.0'],
  ['lineage-continuation', 'LineageOS announced the CyanogenMod continuation', 'lineageos', '2016-12-24', 'lineage-2016'],
  ['virtio-1.2-cs01', 'Virtio 1.2 Committee Specification 01', 'virtio', '2022-07-01', 'virtio-1.2'],
  ['aosp-14-source', 'Android 14 source release', 'aosp', '2023-10-04', 'aosp-14'],
].map(([milestoneId, label, conceptId, occurred, sourceId]) => ({ milestoneId, label, conceptId, occurred, sourceId }));

export const upstreamCatalog = {
  AndroidOrganization: organizations,
  AndroidEngineer: engineers,
  AndroidContribution: contributions,
  AndroidMilestone: milestones,
  ...repositoryObservations,
};
