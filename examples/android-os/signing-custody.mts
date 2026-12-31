// Signing key custody for Awai OS: the objects of signing-ontology.mts with today's values, and the functions
// that answer "where is this key, who approves its use, and can this artifact be signed now".
// Owner decision 2026-12-06 (AWAI-4304): signing keys live in 1Password, not in macOS Keychain.
// Public values only. No private material and no 1Password item identifier is recorded here.
export const signingCustodyObservedOn = '2026-12-06';

export type StorePolicy = 'signing-keys-allowed' | 'signing-keys-not-allowed';
export type KeyStore = { storeId: string; label: string; kind: '1password-vault' | 'macos-keychain'; access: string; policy: StorePolicy; decidedOn: string; note: string };

export const keyStores: KeyStore[] = [
  { storeId: 'op-owner-vault', label: '1Password のオーナーの保管庫', kind: '1password-vault',
    access: '使うたびにオーナー本人が 1Password の確認を承認する', policy: 'signing-keys-allowed', decidedOn: '2026-12-06',
    note: '署名鍵の正の置き場所。鍵は 1Password が生成し、署名のときだけ op read からツールへ渡す。' },
  { storeId: 'op-delegated-vault', label: '1Password の委譲用の保管庫', kind: '1password-vault',
    access: '読み取り専用の service account。承認の画面なしで、台帳と規則の範囲で使う', policy: 'signing-keys-allowed', decidedOn: '2026-12-06',
    note: 'オーナーが写した鍵だけが入る（AWAI-4298）。' },
  { storeId: 'macos-keychain', label: 'macOS の Keychain（21mbp）', kind: 'macos-keychain',
    access: 'その Mac のログイン中の利用者', policy: 'signing-keys-not-allowed', decidedOn: '2026-12-06',
    note: '署名鍵は置かない。例外は委譲署名の service account のトークンで、これは 1Password に届くための資格情報であって署名鍵ではない。' },
];

export type Approval = 'owner-each-time' | 'delegated';
export type KeyStatus = 'planned' | 'active' | 'retired' | 'lost';
export type SigningKey = {
  keyId: string; label: string; storeId: string; algorithm: string; approval: Approval; status: KeyStatus;
  publicFingerprint: string; issuedOn: string; tracker: string; note: string;
};

export const signingKeys: SigningKey[] = [
  { keyId: 'release-manifest-2026-11', label: 'リリース manifest の鍵（初代）', storeId: 'macos-keychain', algorithm: 'ed25519',
    approval: 'owner-each-time', status: 'lost', publicFingerprint: 'ed25519:RGv1eWiw0J2Y4P689Yxp34cFzdUYjSP9cFXr5ryDTAs=',
    issuedOn: '2026-11-17', tracker: 'AWAI-3067',
    note: '1 台の Mac の Keychain だけにあり、同期なし。2026-12-06 に Keychain でも 1Password でも見つからなかった。公開鍵は 11 月の manifest の検証用に残す。' },
  { keyId: 'release-manifest-2026-12', label: 'リリース manifest の鍵', storeId: 'op-owner-vault', algorithm: 'ed25519',
    approval: 'owner-each-time', status: 'active', publicFingerprint: 'ed25519:ZnLmC0of2jQTlC6eO8cCa5WNv1ia+p0+v0v3IL8f3Qw=', issuedOn: '2026-12-06', tracker: 'AWAI-4304',
    note: '1Password が生成した。公開鍵は awai-os の android/release-signing/keys/release-2026-12.pub（awai-os#676）。' },
  { keyId: 'ota-release', label: 'OTA の署名鍵', storeId: 'op-delegated-vault', algorithm: 'rsa-4096',
    approval: 'delegated', status: 'active', publicFingerprint: 'x509-sha256:7e0b9ffd7f423b8967ceadd810fdcd85c8ff908e25c23d1c7a6663667f946327',
    issuedOn: '', tracker: 'AWAI-4298', note: '原本はオーナーの保管庫。発行日はこの記録では未確認。' },
  { keyId: 'avb-release-v2', label: 'AVB の署名鍵（7735HS 製品）', storeId: 'op-delegated-vault', algorithm: 'rsa-4096',
    approval: 'delegated', status: 'active', publicFingerprint: 'avb-sha1:401ba8350c86b6f735921af6ce7ca4146cec1a63',
    issuedOn: '', tracker: 'AWAI-4298', note: '原本はオーナーの保管庫。発行日はこの記録では未確認。' },
  { keyId: 'uefi-pk-v1', label: 'UEFI Secure Boot の PK', storeId: 'op-owner-vault', algorithm: 'rsa-2048',
    approval: 'owner-each-time', status: 'active', publicFingerprint: 'x509-sha256:0ef3e8bfc865b3b1032ba481b824288a52fec187acfcfbed103a12ab3285221c', issuedOn: '', tracker: 'AWAI-4316',
    note: '2026-12-07 に owner の承認で PK と KEK の登録データを署名し、7735HS #2 に登録した。発行日はこの記録では未確認。' },
  { keyId: 'uefi-kek-v1', label: 'UEFI Secure Boot の KEK', storeId: 'op-owner-vault', algorithm: 'rsa-2048',
    approval: 'owner-each-time', status: 'active', publicFingerprint: 'x509-sha256:2af00756556a29a0cc9fc73cfbcfdcf5900b6161a19f8a8c51c7d6dcd505c195', issuedOn: '', tracker: 'AWAI-4316',
    note: 'db と dbx の更新を署名する。2026-12-07 に db の登録データを署名した。' },
  { keyId: 'uefi-db-v1', label: 'UEFI Secure Boot の db（EFI の署名）', storeId: 'op-owner-vault', algorithm: 'rsa-2048',
    approval: 'owner-each-time', status: 'active', publicFingerprint: 'x509-sha256:f3cf86caba4898bd24346ab02a3646872da53b0c21f8d969b72214dc752284ab', issuedOn: '', tracker: 'AWAI-4316',
    note: 'この鍵の署名がある EFI は 29 種（secure-boot.mts の棚卸し）。台帳は無い。' },
  { keyId: 'vm-arm64-ota-v1', label: 'OTA の署名鍵（arm64 の VM）', storeId: 'op-delegated-vault', algorithm: 'rsa-4096',
    approval: 'delegated', status: 'active', publicFingerprint: 'x509-sha256:ec0166df82775bc5c53cca256dbe5b6b27d03955cc4a3258ba38bb01abbcf83b', issuedOn: '2026-12-31', tracker: 'AWAI-4885',
    note: '原本はオーナーの保管庫。委任用の保管庫に写しがある。' },
  { keyId: 'vm-arm64-avb-v1', label: 'AVB の署名鍵（arm64 の VM）', storeId: 'op-delegated-vault', algorithm: 'rsa-4096',
    approval: 'delegated', status: 'active', publicFingerprint: 'avb-sha256:0748679ab9f161aa1618555f441aa4792873d70c380cd3d972c4f805dd32433e', issuedOn: '2026-12-31', tracker: 'AWAI-4885',
    note: '原本はオーナーの保管庫。委任用の保管庫に写しがある。' },
  { keyId: 'vm-arm64-uefi-pk-v1', label: 'UEFI Secure Boot の PK（arm64 の VM）', storeId: 'op-owner-vault', algorithm: 'rsa-2048',
    approval: 'owner-each-time', status: 'active', publicFingerprint: 'x509-sha256:28298fdc7a6aa7ed0beec20fbb899889668e6df2b9e8b92decbe882b85d7637c', issuedOn: '2026-12-31', tracker: 'AWAI-4885',
    note: 'まだ何も署名していない。委任しない。' },
  { keyId: 'vm-arm64-uefi-kek-v1', label: 'UEFI Secure Boot の KEK（arm64 の VM）', storeId: 'op-owner-vault', algorithm: 'rsa-2048',
    approval: 'owner-each-time', status: 'active', publicFingerprint: 'x509-sha256:e775a218833fea5ee96f5e2795e6ace59d3b73783461c6ce5bd08e58f7a237d2', issuedOn: '2026-12-31', tracker: 'AWAI-4885',
    note: 'まだ何も署名していない。委任しない。' },
  { keyId: 'vm-arm64-uefi-db-v1', label: 'UEFI Secure Boot の db（arm64 の VM）', storeId: 'op-owner-vault', algorithm: 'rsa-2048',
    approval: 'owner-each-time', status: 'active', publicFingerprint: 'x509-sha256:12333ab26ce4ec453b9179d4d05f8e38d2055ef2d3110aa4f317f866d34f97d2', issuedOn: '2026-12-31', tracker: 'AWAI-4885',
    note: 'まだ何も署名していない。委任しない。' },
];

export type SigningUse = { useId: string; keyId: string; label: string; artifactKind: string; tool: string; verifiedBy: string; onDevice: string };

export const signingUses: SigningUse[] = [
  { useId: 'feed-manifest', keyId: 'release-manifest-2026-12', label: '配信するファイルの manifest', artifactKind: 'release-manifest',
    tool: 'op read | AwaiReleaseSigner sign（awai-os android/release-signing）', verifiedBy: 'publish-index.py が公開の前に検証',
    onDevice: '端末は検証しない（AWAI-4294）' },
  { useId: 'ota-payload', keyId: 'ota-release', label: 'OTA の payload', artifactKind: 'ota-payload',
    tool: 'delegated-sign.py（台帳つき）', verifiedBy: 'AOSP の check_ota_package_signature', onDevice: 'update_engine が otacerts で検証' },
  { useId: 'ota-whole-file', keyId: 'ota-release', label: 'OTA の ZIP 全体', artifactKind: 'ota-whole-file',
    tool: 'delegated-sign.py（台帳つき）', verifiedBy: 'AOSP の check_ota_package_signature', onDevice: 'Updater が取り込み時に検証' },
  { useId: 'vbmeta', keyId: 'avb-release-v2', label: '最上位の vbmeta', artifactKind: 'vbmeta',
    tool: 'avbtool の signing helper から delegated-sign.py', verifiedBy: 'avbtool verify_image', onDevice: '起動時に AVB が検証（verified boot green）' },
  { useId: 'secure-boot', keyId: 'uefi-pk-v1', label: 'UEFI の PK・KEK の登録データ', artifactKind: 'uefi-auth',
    tool: 'uefi-keys/sign-request.py（awai-os#710、op document get を標準入力で openssl cms へ）', verifiedBy: 'uefi-auth.py check（openssl cms -verify）',
    onDevice: 'ファームウェアが時刻つき認証で検証して書く。7735HS #2 に登録済み（2026-12-07）' },
  { useId: 'secure-boot-db', keyId: 'uefi-kek-v1', label: 'UEFI の db・dbx の更新', artifactKind: 'uefi-auth',
    tool: 'uefi-keys/sign-request.py（awai-os#710）', verifiedBy: 'uefi-auth.py check', onDevice: 'ファームウェアが KEK で検証して書く。db は 7735HS #2 に登録済み、dbx は空' },
  { useId: 'efi-image', keyId: 'uefi-db-v1', label: 'EFI 実行ファイル（GBL、Recovery、診断）', artifactKind: 'efi-authenticode',
    tool: 'db-sign.py', verifiedBy: 'sbverify / osslsigncode verify', onDevice: 'Secure Boot 有効のファームウェアが db で検証して起動する' },
];

export type SigningRecord = {
  recordId: string; keyId: string; useId: string; build: string; artifactSha256: string; issue: string;
  signedOn: string; approval: 'owner-prompt' | 'delegated-ledger'; ledgerEntry: string;
};

// The signatures made for the first pilot feed offer. Earlier ledger entries (1 to 6) are in ota-policy.mts.
export const signingRecords: SigningRecord[] = [
  { recordId: 'ledger-7', keyId: 'avb-release-v2', useId: 'vbmeta', build: '1796450122',
    artifactSha256: '8a66e9d16f25ab4ce41e062df600d39857c7b435f5229bde6027a7d380583c21', issue: 'AWAI-4304', signedOn: '2026-12-06',
    approval: 'delegated-ledger', ledgerEntry: '7' },
  { recordId: 'ledger-8', keyId: 'ota-release', useId: 'ota-payload', build: '1796450122', artifactSha256: '', issue: 'AWAI-4304',
    signedOn: '2026-12-06', approval: 'delegated-ledger', ledgerEntry: '8' },
  { recordId: 'ledger-9', keyId: 'ota-release', useId: 'ota-payload', build: '1796450122', artifactSha256: '', issue: 'AWAI-4304',
    signedOn: '2026-12-06', approval: 'delegated-ledger', ledgerEntry: '9' },
  { recordId: 'ledger-10', keyId: 'ota-release', useId: 'ota-whole-file', build: '1796450122',
    artifactSha256: '456b9d25a24d6ec72ada8f4b3c7e2cbd02ba9eeea17804ac9d70660064b86461', issue: 'AWAI-4304', signedOn: '2026-12-06',
    approval: 'delegated-ledger', ledgerEntry: '10' },
  { recordId: 'manifest-1796450122', keyId: 'release-manifest-2026-12', useId: 'feed-manifest', build: '1796450122',
    artifactSha256: '06c29472cae41635cc5336823547e340a0489a5494aac9e7d0655828f630638e', issue: 'AWAI-4304', signedOn: '2026-12-06',
    approval: 'owner-prompt', ledgerEntry: '' },
];

const storeOf = (key: SigningKey) => keyStores.find(store => store.storeId === key.storeId);

// A key that is planned or in use must sit in a store where signing keys are allowed.
export const custodyViolations = () => signingKeys
  .filter(key => (key.status === 'active' || key.status === 'planned') && storeOf(key)?.policy !== 'signing-keys-allowed')
  .map(key => key.keyId);

// Where the signature for one kind of artifact comes from today.
export function signingPath(artifactKind: string) {
  const use = signingUses.find(candidate => candidate.artifactKind === artifactKind);
  const key = use && signingKeys.find(candidate => candidate.keyId === use.keyId);
  if (!use || !key) return undefined;
  return { useId: use.useId, keyId: key.keyId, storeId: key.storeId, approval: key.approval, status: key.status, tool: use.tool };
}

// The artifact kinds that cannot be signed now, with the reason.
export const blockedArtifacts = (artifactKinds: string[]) => artifactKinds.flatMap(kind => {
  const path = signingPath(kind);
  if (!path) return [{ artifactKind: kind, reason: 'no-key' }];
  if (path.status !== 'active') return [{ artifactKind: kind, reason: `key-${path.status}` }];
  return [];
});

// Unattended signing covers a set of artifacts only when each one has an active, delegated key.
export const canSignUnattended = (artifactKinds: string[]) =>
  artifactKinds.every(kind => { const path = signingPath(kind); return path?.status === 'active' && path.approval === 'delegated'; });

// What the owner has to approve in person for a set of artifacts.
export const ownerApprovalsFor = (artifactKinds: string[]) => artifactKinds
  .map(signingPath).filter(path => path?.approval === 'owner-each-time').map(path => path!.keyId);

// The artifacts a build needs, and the extra one a feed offer needs.
export const buildArtifacts = ['vbmeta', 'ota-payload', 'ota-whole-file'];
export const feedOfferArtifacts = [...buildArtifacts, 'release-manifest'];
