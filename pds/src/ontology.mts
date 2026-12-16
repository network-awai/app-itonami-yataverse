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
export function deployedTarget(env: { PDS_LIVE_WRITES?: string; PDS_LIVE_WRITES_OWNER_DECISION?: string }): PdsTarget {
  const ref = String(env?.PDS_LIVE_WRITES_OWNER_DECISION ?? '').trim();
  const on = env?.PDS_LIVE_WRITES === 'on' && OWNER_DECISION_REF.test(ref);
  return { ...DEFAULT_PDS_TARGET, liveWritesEnabled: on, ownerDecisionRef: on ? ref : '' };
}

/**
 * What a write request gets. Writes never succeed in this Worker: with the flag off they are
 * refused as LiveWritesDisabled; with the flag on they are refused as not provisioned, because
 * this Worker issues no credentials, sessions or app passwords (ADR-0093) and has no write path.
 */
export function liveWriteGate(env): { status: number; error: string; message: string; requiresOwner: true } {
  const t = deployedTarget(env);
  if (!t.liveWritesEnabled) {
    return { status: 403, error: 'LiveWritesDisabled', requiresOwner: true,
      message: `Live writes are off on ${t.pdsOrigin} (YataversePdsTarget.liveWritesEnabled=false). Turning them on is an owner decision.` };
  }
  return { status: 501, error: 'WritePathNotProvisioned', requiresOwner: true,
    message: `Live writes are allowed by ${t.ownerDecisionRef}, but this PDS has no write path or credentials yet. Provisioning them is an owner decision.` };
}
