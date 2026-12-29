// Ontology for the Aozora PDS on pds.yataverse.com (scope codex:aozora-pds-yataverse, owner
// decision item 1164: a separate subdomain, not the yataverse.com apex).
//
// One object type (YataversePdsTarget) and one action (set-pds-live-writes). The action follows
// the OSDK apply contract: VALIDATE_ONLY returns the validation and no edits; VALIDATE_AND_EXECUTE
// returns the same validation and, only when it is VALID, the edits. The evaluation is
// deterministic: the same target, parameters and actor always give the same answer.
//
// Live writes are off by default and requiresOwner. Turning them on needs an owner actor and an
// owner decision reference; an agent is refused (requiresOwner: true). Turning them off is always
// allowed, because it only narrows what the service does. The Worker does not run this action:
// its effective state comes from the deployed vars PDS_LIVE_WRITES and
// PDS_LIVE_WRITES_OWNER_DECISION (see liveWriteGate), so an executed action is a proposal for the
// next reviewed deploy, never a switch an HTTP caller can flip.
import type { ActionTypeV2 } from '@osdk/foundry.ontologies';

export const PDS_HOSTNAME = 'pds.yataverse.com';
export const PDS_ORIGIN = `https://${PDS_HOSTNAME}`;
// The PDS's own service DID (did:web on its host), as ATProto PDSes do. did:web:yataverse.com
// names this PDS as its #atproto_pds service too (worker/, ATPROTO_PDS_ENDPOINT).
export const PDS_SERVICE_DID = `did:web:${PDS_HOSTNAME}`;

export const yataversePdsTarget = {
  apiName: 'YataversePdsTarget',
  rid: 'ri.ontology.main.object-type.0c0c679e-41a6-4f33-be06-926739adbb38',
  displayName: 'Yataverse PDS Target',
  pluralDisplayName: 'Yataverse PDS Targets',
  description: 'The ATProto PDS that Aozora uses on pds.yataverse.com. Public reads and OAuth metadata; live writes are off and requiresOwner.',
  primaryKeyPropertyApiName: 'targetId',
  titlePropertyApiName: 'pdsOrigin',
  properties: {
    targetId: { type: 'string', displayName: 'Target ID' },
    pdsOrigin: { type: 'string', displayName: 'PDS Origin' },
    authServerOrigin: { type: 'string', displayName: 'Authorization Server Origin' },
    serviceDid: { type: 'string', displayName: 'Service DID' },
    liveWritesEnabled: { type: 'boolean', displayName: 'Live Writes Enabled' },
    liveWritesRequiresOwner: { type: 'boolean', displayName: 'Live Writes Require Owner' },
    ownerDecisionRef: { type: 'string', displayName: 'Owner Decision Reference' },
  },
} as const;

export type PdsTarget = {
  targetId: string;
  pdsOrigin: string;
  authServerOrigin: string;
  serviceDid: string;
  liveWritesEnabled: boolean;
  liveWritesRequiresOwner: boolean;
  ownerDecisionRef: string;
};

/** The default and only target. The auth server is the PDS origin (Aozora fails closed otherwise). */
export const DEFAULT_PDS_TARGET: Readonly<PdsTarget> = Object.freeze({
  targetId: PDS_HOSTNAME,
  pdsOrigin: PDS_ORIGIN,
  authServerOrigin: PDS_ORIGIN,
  serviceDid: PDS_SERVICE_DID,
  liveWritesEnabled: false,
  liveWritesRequiresOwner: true,
  ownerDecisionRef: '',
});

export const setPdsLiveWritesAction: ActionTypeV2 = {
  apiName: 'set-pds-live-writes',
  displayName: 'Set PDS Live Writes',
  description: 'Propose turning live writes on or off for the Aozora PDS on pds.yataverse.com. Turning them on requires the owner and an owner decision reference.',
  status: 'ACTIVE',
  rid: 'ri.actions.main.action-type.2ad4a8eb-5d33-4a7f-af84-9eb8f48737f6',
  parameters: {
    target: { displayName: 'Target', dataType: { type: 'string' }, required: true, typeClasses: [] },
    liveWritesEnabled: { displayName: 'Live Writes Enabled', dataType: { type: 'boolean' }, required: true, typeClasses: [] },
    ownerDecisionRef: { displayName: 'Owner Decision Reference', dataType: { type: 'string' }, required: false, typeClasses: [] },
  },
  operations: [{ type: 'modifyObject', objectTypeApiName: yataversePdsTarget.apiName }],
};

export type ApplyMode = 'VALIDATE_ONLY' | 'VALIDATE_AND_EXECUTE';
export type Actor = { kind: 'owner' | 'agent'; id: string };
export type SetLiveWritesParams = { target: string; liveWritesEnabled: boolean; ownerDecisionRef?: string };

export type ApplyResult = {
  validation: { result: 'VALID' | 'INVALID'; reasons: string[]; requiresOwner: boolean };
  edits?: { type: 'modifyObject'; objectType: string; primaryKey: string; properties: Partial<PdsTarget> }[];
};

const OWNER_DECISION_REF = /^[A-Za-z0-9][A-Za-z0-9:._\/-]{0,127}$/;

/** Deterministic evaluation of set-pds-live-writes against one target. */
export function applySetPdsLiveWrites(target: PdsTarget, params: SetLiveWritesParams, opts: { mode: ApplyMode; actor: Actor }): ApplyResult {
  const reasons: string[] = [];
  let requiresOwner = false;
  if (opts.mode !== 'VALIDATE_ONLY' && opts.mode !== 'VALIDATE_AND_EXECUTE') reasons.push('unknown-mode');
  if (params?.target !== target.targetId) reasons.push('target-mismatch');
  if (typeof params?.liveWritesEnabled !== 'boolean') reasons.push('liveWritesEnabled-not-boolean');
  if (params?.liveWritesEnabled === true) {
    if (target.liveWritesRequiresOwner) requiresOwner = true;
    if (opts.actor?.kind !== 'owner') reasons.push('requires-owner');
    const ref = params.ownerDecisionRef ?? '';
    if (!OWNER_DECISION_REF.test(ref)) reasons.push('owner-decision-ref-missing');
  }
  const validation = { result: reasons.length ? 'INVALID' as const : 'VALID' as const, reasons, requiresOwner };
  if (opts.mode !== 'VALIDATE_AND_EXECUTE' || validation.result !== 'VALID') return { validation };
  const on = params.liveWritesEnabled === true;
  return {
    validation,
    edits: [{
      type: 'modifyObject', objectType: yataversePdsTarget.apiName, primaryKey: target.targetId,
      properties: { liveWritesEnabled: on, ownerDecisionRef: on ? params.ownerDecisionRef! : '' },
    }],
  };
}

/** The target as deployed: live writes are on only when both vars say so. */
export function deployedTarget(env: { PDS_LIVE_WRITES?: string; PDS_LIVE_WRITES_OWNER_DECISION?: string; PDS_ENVIRONMENT?: string; PDS_PUBLIC_ORIGIN?: string }): PdsTarget {
  const ref = String(env?.PDS_LIVE_WRITES_OWNER_DECISION ?? '').trim();
  const on = env?.PDS_LIVE_WRITES === 'on' && OWNER_DECISION_REF.test(ref);
  const base = { ...DEFAULT_PDS_TARGET, liveWritesEnabled: on, ownerDecisionRef: on ? ref : '' };
  const st = stagingOrigin(env);
  return st ? { ...base, targetId: new URL(st).hostname, pdsOrigin: st, authServerOrigin: st, serviceDid: `did:web:${new URL(st).hostname}` } : base;
}

/**
 * A staging environment (PDS_ENVIRONMENT=staging) runs on its own workers.dev origin, never on
 * pds.yataverse.com. Its writes go only to test repositories and are switched by
 * PDS_STAGING_WRITES, not by the production owner flag.
 */
export function stagingOrigin(env: { PDS_ENVIRONMENT?: string; PDS_PUBLIC_ORIGIN?: string }): string | null {
  if (env?.PDS_ENVIRONMENT !== 'staging') return null;
  try {
    const u = new URL(String(env.PDS_PUBLIC_ORIGIN ?? ''));
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'))) return null;
    if (u.hostname === PDS_HOSTNAME || u.origin !== String(env.PDS_PUBLIC_ORIGIN)) return null;
    return u.origin;
  } catch { return null; }
}

/**
 * What a write request gets before it reaches the write path: null when writes are allowed here,
 * else the refusal. Production: only with PDS_LIVE_WRITES=on and an owner decision reference
 * (set-pds-live-writes, requiresOwner). Staging: only with PDS_STAGING_WRITES=on.
 */
export function liveWriteGate(env): { status: number; error: string; message: string; requiresOwner: true } | null {
  const t = deployedTarget(env);
  if (stagingOrigin(env)) {
    if (env?.PDS_STAGING_WRITES === 'on') return null;
    return { status: 403, error: 'LiveWritesDisabled', requiresOwner: true, message: `Staging writes are off on ${t.pdsOrigin}.` };
  }
  if (!t.liveWritesEnabled) {
    return { status: 403, error: 'LiveWritesDisabled', requiresOwner: true,
      message: `Live writes are off on ${t.pdsOrigin} (YataversePdsTarget.liveWritesEnabled=false). Turning them on is an owner decision.` };
  }
  return null;
}

// ---- KeyCustody (ADR-0093): where each signing key lives. Public material only. --------------
export const keyCustody = {
  apiName: 'KeyCustody',
  rid: 'ri.ontology.main.object-type.5b0f4f8e-2f6b-4c0e-9d0a-6f3e2a7c9b11',
  displayName: 'Key Custody',
  pluralDisplayName: 'Key Custody Records',
  description: 'A signing key held in a host keystore. Only the key reference and public key are recorded; the private key never leaves the keystore.',
  primaryKeyPropertyApiName: 'keyRef',
  titlePropertyApiName: 'keyRef',
  properties: {
    keyRef: { type: 'string', displayName: 'Key Reference' },
    keystore: { type: 'string', displayName: 'Keystore' },
    host: { type: 'string', displayName: 'Host' },
    algorithm: { type: 'string', displayName: 'Algorithm' },
    publicKeyMultibase: { type: 'string', displayName: 'Public Key (Multikey)' },
    publicKeyFingerprint: { type: 'string', displayName: 'Public Key SHA-256' },
    purpose: { type: 'string', displayName: 'Purpose' },
    environment: { type: 'string', displayName: 'Environment' },
    createdAt: { type: 'timestamp', displayName: 'Created At' },
  },
} as const;

export const KEY_CUSTODY = Object.freeze([
  Object.freeze({ keyRef: 'yataverse-pds-staging', keystore: 'secure-enclave', host: '21mbp', algorithm: 'ES256 (P-256)',
    publicKeyMultibase: 'zDnaef5kpbm9Hy2TatTosnNrBcRFxQ8gCve19cT7ucBMpb5ka',
    publicKeyFingerprint: '926b04531bd879c88bec318689fad3791f08fbfc862aad3b1e4e4958acff2d5d',
    purpose: 'staging PDS service key and staging test repo signing key', environment: 'staging', createdAt: '2026-12-16T06:34:00Z' }),
  Object.freeze({ keyRef: 'yataverse-pds-prod', keystore: 'secure-enclave', host: '21mbp', algorithm: 'ES256 (P-256)',
    publicKeyMultibase: 'zDnaeS45epmK2xjARWDXiCNzmv9L41qVmKbxtbH77BgVjVbtr',
    publicKeyFingerprint: 'f6afa45b855a480eedbacb2935e0f6b32027dda3691f2ea8110341d9aa0748b5',
    purpose: 'pds.yataverse.com service key and repo signing key of the accounts the owner adds to PDS_REPOS', environment: 'production', createdAt: '2026-12-16T06:34:00Z' }),
  Object.freeze({ keyRef: 'itonami-bot-gishi', keystore: 'secure-enclave', host: '21mbp', algorithm: 'ES256 (P-256)',
    publicKeyMultibase: 'zDnaegNi5mhKAbe3RMSAoKwFTZzktz3bow26RXTSJBtgsSMTf',
    publicKeyFingerprint: 'c3b76ed1fc3c243dca282439bcd671719ecd737296bc49838f0f4dfb15de1f6d',
    purpose: 'repo signing key and request key of the Itonami bot account did:web:gishi.pds.yataverse.com', environment: 'production', createdAt: '2026-12-16T11:44:12Z' }),
  Object.freeze({ keyRef: 'itonami-bot-honne', keystore: 'secure-enclave', host: '21mbp', algorithm: 'ES256 (P-256)',
    publicKeyMultibase: 'zDnaeWEdJMHAoMm6oxJUPGNYAMZAw2m77A4H126GvDtx2YXwC',
    publicKeyFingerprint: '42176e36abdc2c1e2bf727794288c1259495ed12f6de3ea7683a27b06e285248',
    purpose: 'repo signing key and request key of the Itonami bot account did:web:honne.pds.yataverse.com', environment: 'production', createdAt: '2026-12-20T09:11:08Z' }),
  Object.freeze({ keyRef: 'itonami-bot-dokushinjutsu', keystore: 'secure-enclave', host: '21mbp', algorithm: 'ES256 (P-256)',
    publicKeyMultibase: 'zDnaeZ8mRkCpF7Wsw5opfCgAQxXzEkGMsZrQpxDrRrW7ud9k9',
    publicKeyFingerprint: 'fe6bf1df7ef7b0da7a32b2e1b18083d5bbc1b4ab9d1e0c402c9e573bf4178c17',
    purpose: 'repo signing key and request key of the Itonami bot account did:web:dokushinjutsu.pds.yataverse.com', environment: 'production', createdAt: '2026-12-20T09:11:10Z' }),
  Object.freeze({ keyRef: 'itonami-bot-hyoka', keystore: 'secure-enclave', host: '21mbp', algorithm: 'ES256 (P-256)',
    publicKeyMultibase: 'zDnaeeQTUMvdvFyWTiTMmQjPVCjUZ1Yz8KbzJRtvhgc3ujUFj',
    publicKeyFingerprint: 'cbb8251c5d7731639adc0b7b82d8dfc42086c13523d928f06c0f2f56ca67c148',
    purpose: 'repo signing key and request key of the Itonami bot account did:web:hyoka.pds.yataverse.com', environment: 'production', createdAt: '2026-12-21T11:09:22Z' }),
  Object.freeze({ keyRef: 'itonami-bot-chikyukukan', keystore: 'secure-enclave', host: '21mbp', algorithm: 'ES256 (P-256)',
    publicKeyMultibase: 'zDnaem7qz9K8WBYeYWa56EaXvjaVSTxre8TrW29hhsNonqz7Y',
    publicKeyFingerprint: '00658e8c9e496f5eb81b1041346d9acf7f6f3b3f8c29e032aa969d880ec44333',
    purpose: 'repo signing key and request key of the Itonami bot account did:web:chikyukukan.pds.yataverse.com', environment: 'production', createdAt: '2026-12-29T07:12:32.784Z' }),
  Object.freeze({ keyRef: 'itonami-bot-angoshisan', keystore: 'secure-enclave', host: '21mbp', algorithm: 'ES256 (P-256)',
    publicKeyMultibase: 'zDnaejZZRBjD4YLJBzHoTY8CxXeoVyHECQQCCLfrpvn7rHnN3',
    publicKeyFingerprint: '19f378fb51a0a5a21e7ef972266d30c9f1e1b3446254110db909b751b6f0d626',
    purpose: 'repo signing key and request key of the Itonami bot account did:web:angoshisan.pds.yataverse.com', environment: 'production', createdAt: '2026-12-29T07:12:32.992Z' }),
  Object.freeze({ keyRef: 'itonami-bot-mangaka', keystore: 'secure-enclave', host: '21mbp', algorithm: 'ES256 (P-256)',
    publicKeyMultibase: 'zDnaeugjCP6rdvLtp2cBJj1D2k9qRKvgH6MozPnmx1E3DZBgd',
    publicKeyFingerprint: '52b355d6d73fa1c92969496912633d993839eb5274fea46add8246d46a7fa02b',
    purpose: 'repo signing key and request key of the Itonami bot account did:web:mangaka.pds.yataverse.com', environment: 'production', createdAt: '2026-12-29T08:59:31.043Z' }),
]);

// ---- PdsBotAccount (codex:itonami-aozora-activity-report, owner item 1211) -------------------
// An Itonami bot's own account on this PDS: did:web:<label>.pds.yataverse.com, handle
// <label>.pds.yataverse.com, served by this Worker on that one custom domain (west-manifest rule
// 30 evaluatePdsBotSubdomain; rule 29 hosts it). The account signs its own write requests with its
// Secure Enclave key (account-key JWT, account-auth.mts); its commits are signed by the same key
// through the relay. Everything that names bot accounts is derived from this list: the hosted
// repos (live-repos.proposed.json), the Worker routes, the relay's SIGNER_KEYS and
// PDS_ACCOUNT_KEY_AUTH_DIDS. Removing an account: drop it here, regenerate, redeploy.
export const pdsBotAccount = {
  apiName: 'PdsBotAccount',
  rid: 'ri.ontology.main.object-type.7d2c1a90-3b5e-4f61-9a8e-2c4b6d8e0f13',
  displayName: 'PDS Bot Account',
  pluralDisplayName: 'PDS Bot Accounts',
  description: 'An Itonami bot account hosted on pds.yataverse.com under its own did:web subdomain. Public key and key reference only.',
  primaryKeyPropertyApiName: 'did',
  titlePropertyApiName: 'handle',
  properties: {
    did: { type: 'string', displayName: 'DID' },
    handle: { type: 'string', displayName: 'Handle' },
    botLabel: { type: 'string', displayName: 'Bot Label (romaji)' },
    displayName: { type: 'string', displayName: 'Display Name' },
    keyRef: { type: 'string', displayName: 'Key Reference' },
    publicKeyMultibase: { type: 'string', displayName: 'Public Key (Multikey)' },
    publicKeyFingerprint: { type: 'string', displayName: 'Public Key SHA-256' },
  },
} as const;

export type PdsBotAccount = { did: string; handle: string; botLabel: string; displayName: string; keyRef: string; publicKeyMultibase: string; publicKeyFingerprint: string };

const botAccount = (label: string, displayName: string, keyRef: string): Readonly<PdsBotAccount> => {
  const k = KEY_CUSTODY.find((x) => x.keyRef === keyRef)!;
  const host = `${label}.${PDS_HOSTNAME}`;
  return Object.freeze({ did: `did:web:${host}`, handle: host, botLabel: label, displayName, keyRef, publicKeyMultibase: k.publicKeyMultibase, publicKeyFingerprint: k.publicKeyFingerprint });
};

/** 技師 (gishi): the Itonami Software Engineer bot. */
export const PDS_BOT_ACCOUNTS: readonly Readonly<PdsBotAccount>[] = Object.freeze([
  botAccount('gishi', '技師 (Itonami Software Engineer)', 'itonami-bot-gishi'),
  botAccount('honne', '本音 (Honne)', 'itonami-bot-honne'),
  botAccount('dokushinjutsu', '読唇術 (Dokushinjutsu)', 'itonami-bot-dokushinjutsu'),
  botAccount('hyoka', '評価 (Hyoka)', 'itonami-bot-hyoka'),
  botAccount('chikyukukan', '地球空間 (Chikyu-Kukan)', 'itonami-bot-chikyukukan'),
  botAccount('angoshisan', '暗号資産 (Angoshisan)', 'itonami-bot-angoshisan'),
  botAccount('mangaka', '漫画家 (Mangaka)', 'itonami-bot-mangaka'),
]);

/** Hosted-repo entries (PDS_REPOS) for the bot accounts. */
export const botRepoEntries = () => PDS_BOT_ACCOUNTS.map((b) => ({ did: b.did, handle: b.handle, signingKey: b.publicKeyMultibase }));
/** Canonical hosted-repo entries (PDS_REPOS) for the service account plus all bot accounts. */
export const expectedLiveRepos = () => {
  const prod = KEY_CUSTODY.find((k) => k.keyRef === 'yataverse-pds-prod')!;
  return [{ did: DEFAULT_PDS_TARGET.serviceDid, handle: PDS_HOSTNAME, signingKey: prod.publicKeyMultibase }, ...botRepoEntries()];
};
/** Worker custom domains: the PDS host and one per bot. */
export const pdsRoutePatterns = () => [PDS_HOSTNAME, ...PDS_BOT_ACCOUNTS.map((b) => b.handle)];

