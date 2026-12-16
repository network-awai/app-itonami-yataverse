// Deterministic fail-closed ConfirmationPolicy evaluator for yataverse.com OSDK actions
// and Ontology SQL routes (pure TS — zero Node/DOM dependencies).

export type ConfirmationReversibility = "reversible" | "irreversible";

export type ConfirmationImpactScope =
  | "public-read"
  | "single-record"
  | "workspace"
  | "production-fleet"
  | "external-org";

export type ConfirmationTier = "1-click" | "modal" | "host-confirm" | "blocked";

export interface ConfirmationPolicyInput {
  readonly sosaApiName: string;
  readonly reversibility: ConfirmationReversibility;
  readonly impactScope: ConfirmationImpactScope;
  readonly externalEgress: boolean;
  readonly containsPersonalData: boolean;
  readonly originTrusted?: boolean;
}

export interface ConfirmationPolicyDecision {
  readonly sosaApiName: string;
  readonly tier: ConfirmationTier;
  readonly allowed: boolean;
  readonly requiresOwner: boolean;
  readonly reasons: readonly string[];
}

const VALID_REVERSIBILITY = new Set<string>(["reversible", "irreversible"]);
const VALID_SCOPES = new Set<string>([
  "public-read",
  "single-record",
  "workspace",
  "production-fleet",
  "external-org",
]);

/**
 * Evaluate a deterministic ConfirmationPolicy decision from reversibility,
 * impact scope, external egress, personal data presence, and origin trust.
 * Fails closed (`blocked`, `allowed: false`, `requiresOwner: true`) on any
 * missing/invalid input, untrusted origin, or external-org scope.
 */
export function evaluateConfirmationPolicy(input: ConfirmationPolicyInput): ConfirmationPolicyDecision {
  const reasons: string[] = [];
  const sosaApiName = typeof input?.sosaApiName === "string" ? input.sosaApiName.trim() : "";

  if (
    !sosaApiName
    || !VALID_REVERSIBILITY.has(input.reversibility)
    || !VALID_SCOPES.has(input.impactScope)
    || typeof input.externalEgress !== "boolean"
    || typeof input.containsPersonalData !== "boolean"
  ) {
    return {
      sosaApiName: sosaApiName || "unknown",
      tier: "blocked",
      allowed: false,
      requiresOwner: true,
      reasons: ["invalid-or-incomplete-confirmation-input"],
    };
  }

  if (input.originTrusted === false) {
    reasons.push("untrusted-origin-fail-closed");
    return {
      sosaApiName,
      tier: "blocked",
      allowed: false,
      requiresOwner: true,
      reasons,
    };
  }

  if (input.impactScope === "external-org") {
    reasons.push("external-org-scope-excluded");
    return {
      sosaApiName,
      tier: "blocked",
      allowed: false,
      requiresOwner: true,
      reasons,
    };
  }

  if (
    input.reversibility === "irreversible"
    || input.containsPersonalData
    || input.impactScope === "production-fleet"
  ) {
    if (input.reversibility === "irreversible") reasons.push("irreversible-operation");
    if (input.containsPersonalData) reasons.push("personal-data-present");
    if (input.impactScope === "production-fleet") reasons.push("production-fleet-impact");
    return {
      sosaApiName,
      tier: "host-confirm",
      allowed: true,
      requiresOwner: true,
      reasons,
    };
  }

  if (input.externalEgress || input.impactScope === "workspace") {
    if (input.externalEgress) reasons.push("external-egress-requires-review");
    if (input.impactScope === "workspace") reasons.push("workspace-wide-impact");
    return {
      sosaApiName,
      tier: "modal",
      allowed: true,
      requiresOwner: false,
      reasons,
    };
  }

  reasons.push("reversible-bounded-operation");
  return {
    sosaApiName,
    tier: "1-click",
    allowed: true,
    requiresOwner: false,
    reasons,
  };
}

export const YATAVERSE_ACTION_CONFIRMATION_POLICIES: Readonly<
  Record<string, ConfirmationPolicyDecision>
> = Object.freeze({
  "toroku-kiroku-danmen": evaluateConfirmationPolicy({
    sosaApiName: "toroku-kiroku-danmen",
    reversibility: "reversible",
    impactScope: "single-record",
    externalEgress: false,
    containsPersonalData: false,
  }),
  "toroku-kensaku-bun": evaluateConfirmationPolicy({
    sosaApiName: "toroku-kensaku-bun",
    reversibility: "reversible",
    impactScope: "single-record",
    externalEgress: false,
    containsPersonalData: false,
  }),
  "koushin-hozen-kisei": evaluateConfirmationPolicy({
    sosaApiName: "koushin-hozen-kisei",
    reversibility: "reversible",
    impactScope: "workspace",
    externalEgress: false,
    containsPersonalData: false,
  }),
  "kakunin-hoshin-kiroku": evaluateConfirmationPolicy({
    sosaApiName: "kakunin-hoshin-kiroku",
    reversibility: "irreversible",
    impactScope: "production-fleet",
    externalEgress: false,
    containsPersonalData: false,
  }),
  "toroku-asshuku-hoshin": evaluateConfirmationPolicy({
    sosaApiName: "toroku-asshuku-hoshin",
    reversibility: "reversible",
    impactScope: "single-record",
    externalEgress: false,
    containsPersonalData: false,
  }),
  "koushin-asshuku-hoshin": evaluateConfirmationPolicy({
    sosaApiName: "koushin-asshuku-hoshin",
    reversibility: "reversible",
    impactScope: "workspace",
    externalEgress: false,
    containsPersonalData: false,
  }),
  "jikko-asshuku-pack": evaluateConfirmationPolicy({
    sosaApiName: "jikko-asshuku-pack",
    reversibility: "reversible",
    impactScope: "single-record",
    externalEgress: false,
    containsPersonalData: false,
  }),
  "toroku-tenchi-sakuin-bunkatsu": evaluateConfirmationPolicy({
    sosaApiName: "toroku-tenchi-sakuin-bunkatsu",
    reversibility: "reversible",
    impactScope: "single-record",
    externalEgress: false,
    containsPersonalData: false,
  }),
  "sql.executeOntology": evaluateConfirmationPolicy({
    sosaApiName: "sql.executeOntology",
    reversibility: "reversible",
    impactScope: "public-read",
    externalEgress: false,
    containsPersonalData: false,
  }),
  "sql.ontologySql": evaluateConfirmationPolicy({
    sosaApiName: "sql.ontologySql",
    reversibility: "reversible",
    impactScope: "public-read",
    externalEgress: false,
    containsPersonalData: false,
  }),
  "sql.snapshotV2Sql": evaluateConfirmationPolicy({
    sosaApiName: "sql.snapshotV2Sql",
    reversibility: "reversible",
    impactScope: "public-read",
    externalEgress: false,
    containsPersonalData: false,
  }),
});
