// gad (x86_64 build and lab host for Awai OS): disk inventory sorted by the critical path of the
// active goals, and what was pruned. Observed on 2026-12-06. Self-contained: not yet linked into the
// shipment ontology. Sizes are GiB from `du` and are rounded.

export const gadStorageSourceId = 'awai-gad-storage-cpm-20261206';

export const gadStorageSources = [{
  sourceId: gadStorageSourceId,
  label: 'gad のディスク棚卸しとクリティカルパス分類（2026-12-06）',
  tracker: 'JUN-17',
}];

// Active goals the classification is measured against.
export const paths = [
  { pathId: 'p1-7735hs-release-ota', label: '7735HS のリリースと OTA', issues: ['AWAI-3064', 'AWAI-3612'], priority: 1 },
  { pathId: 'p2-jacob-arm64-vm', label: 'jacob の Awai VM 用 ARM64 イメージの build（gad で 80〜100 GB 必要と見積もり）', issues: ['AWAI-4258'], priority: 2 },
] as const;

export type PathId = (typeof paths)[number]['pathId'];
export type Owner = 'claude' | 'codex' | 'kanji' | 'awai-desktop' | 'shared';
// critical: a running process or a later step on the path reads it. evidence: produced on an
// active path but nothing reads it now. off-path: on no active path. regenerable: a cache.
export type CpmClass = 'critical' | 'evidence' | 'off-path' | 'regenerable';
export type Decision = 'keep' | 'ask-owner' | 'pruned';

export type StorageItem = {
  itemId: string;
  location: string;
  gib: number;
  owner: Owner;
  issues: string[];
  path: PathId | null;
  cpm: CpmClass;
  liveProcesses: string[];
  decision: Decision;
  note: string;
};

const ao = 'workspaces/codex/awai-3064-mainline-real-build/.agent-output';
const ade = 'awai-desktop-e0b6e768';

export const items: StorageItem[] = [
  { itemId: 'release-source-root', location: `${ao}/awai-3612-rng.*`, gib: 48.2, owner: 'codex', issues: ['AWAI-3612'],
    path: 'p1-7735hs-release-ota', cpm: 'critical', liveProcesses: ['nginx（OTA 配信）'], decision: 'keep',
    note: 'リリースの source-root。claude 側 4 つの source-root.txt が参照する。' },
  { itemId: 'ota-tools', location: `${ao}/dev-ota-native-1796280975.*`, gib: 8.1, owner: 'codex', issues: ['AWAI-3064'],
    path: 'p1-7735hs-release-ota', cpm: 'critical', liveProcesses: [], decision: 'keep', note: '1796450119 の OTA 生成に使った。' },
  { itemId: 'pinned-aosp-tree', location: `${ade}/src`, gib: 260, owner: 'awai-desktop', issues: [],
    path: 'p2-jacob-arm64-vm', cpm: 'critical', liveProcesses: [], decision: 'keep', note: 'ARM64 build の overlayfs の下層にする予定。out が 41 GiB。' },
  { itemId: 'rc-118-target-files', location: 'workspaces/claude/awai-3612-rc-seinfo.*', gib: 12.6, owner: 'claude', issues: ['AWAI-3612'],
    path: 'p1-7735hs-release-ota', cpm: 'critical', liveProcesses: [], decision: 'keep', note: '1796450119 の元にした 118 の target files。' },
  { itemId: 'ota-119', location: 'workspaces/claude/awai-4283-wifi-sta-overlay', gib: 6.3, owner: 'claude', issues: ['AWAI-4283'],
    path: 'p1-7735hs-release-ota', cpm: 'critical', liveProcesses: [], decision: 'keep', note: '署名済み OTA 1796450119。device-dhcp の lab-http が配信する。' },
  { itemId: 'device-lab-network', location: 'workspaces/claude/awai-3612-device-dhcp', gib: 2.4, owner: 'claude', issues: ['AWAI-3612'],
    path: 'p1-7735hs-release-ota', cpm: 'critical', liveProcesses: ['dnsmasq', 'lab-http', 'http.server 8774'], decision: 'keep', note: '7735HS の lab LAN。' },
  { itemId: 'v2-transition', location: 'workspaces/claude/awai-3612-v2-transition.*', gib: 19.5, owner: 'claude', issues: ['AWAI-3612'],
    path: 'p1-7735hs-release-ota', cpm: 'critical', liveProcesses: ['serve-recovery 8772', 'VM の監視 2 本'], decision: 'keep', note: '' },
  { itemId: 'tpm-backends', location: `${ao}/awai-3612-{gbl-normal-backend,prod-tpm-trace}.*, factory-full-v4-*`, gib: 5.6, owner: 'codex', issues: ['AWAI-3612'],
    path: 'p1-7735hs-release-ota', cpm: 'critical', liveProcesses: ['swtpm 2 本', 'qemu-system-x86_64'], decision: 'keep', note: '' },
  { itemId: 'claude-3612-evidence', location: 'workspaces/claude/awai-3612-{firmware-path,mapper-gm,logkmsg,efi-v2,ramoops,lab-adb}*', gib: 58.1, owner: 'claude', issues: ['AWAI-3612'],
    path: 'p1-7735hs-release-ota', cpm: 'evidence', liveProcesses: [], decision: 'ask-owner', note: '互いのスクリプトから参照がある。本流セッションの持ち物。' },
  { itemId: 'codex-ao-evidence', location: `${ao}/*（上の critical 以外、約 100 件）`, gib: 164, owner: 'codex', issues: ['AWAI-3064', 'AWAI-3612'],
    path: 'p1-7735hs-release-ota', cpm: 'evidence', liveProcesses: [], decision: 'ask-owner',
    note: '最大は gbl-native 42、gbl-android-vm 29.8、exact-signed-factory 24.4。最大の回収候補で、AWAI-3612 で持ち主に確認中。' },
  { itemId: 'codex-launcher', location: 'workspaces/codex/awai-4244-{native,demo}*', gib: 26.3, owner: 'codex', issues: ['AWAI-4244'],
    path: null, cpm: 'off-path', liveProcesses: [], decision: 'ask-owner', note: 'AWAI-4244 は In Progress。' },
  { itemId: 'codex-ota-vm-misc', location: 'workspaces/codex/{awai-ota-vm,awai-idle-ota,awai-qa-ota,awai-vm-arm64,awai-3563-branded-nvme}*', gib: 32.9, owner: 'codex', issues: ['AWAI-3563'],
    path: null, cpm: 'off-path', liveProcesses: [], decision: 'ask-owner', note: '3563 以外は issue の印がない。' },
  { itemId: 'kanji-aosp-source', location: 'workspaces/kanji/awai-4240-aosp-source', gib: 8.8, owner: 'kanji', issues: ['AWAI-4240'],
    path: null, cpm: 'off-path', liveProcesses: [], decision: 'keep', note: '別のエージェントの作業。' },
  { itemId: 'desktop-qa-leftovers', location: `${ade}/{qa-*,qa809-1128,vm-*,ota-65c5c42-to-26e6581e,p0-26e6581e-20261128}（45 件）`, gib: 79.9, owner: 'awai-desktop', issues: [],
    path: null, cpm: 'off-path', liveProcesses: [], decision: 'pruned',
    note: '11/27〜12/1 の APK QA、旧 OTA（65c5c42→26e6581e）、e7500 VM。参照もプロセスもなく、4.9〜8.5 日更新なし。owner 承認のうえ削除した（2026-12-06）。' },
  { itemId: 'docker-cache', location: 'docker（停止コンテナ 16、build cache）', gib: 8.2, owner: 'shared', issues: [],
    path: null, cpm: 'regenerable', liveProcesses: [], decision: 'pruned',
    note: 'コンテナ 2.6 GB と build cache 5.7 GB を削除した。名前付きイメージ（awai-desktop と mithril）とボリュームは残した。' },
];

export const diskFreeGiB = { before: 44, after: 132, floor: 40 };
