// Awai 7735HS fleet and boot chain ontology (awai-7735hs-fleet).
//
// The fleet PCs, the EFI images signed for them, the factory images they are installed from, the operations run
// on the factory LAN (PXE arming, wipe approvals, install progress, VM boot tests) and what each boot showed.
// fleet-ops.mts is the executor: it records every change here through these Actions, runs only the operations
// listed in FLEET_OPERATION_KINDS, and keeps a local journal that stays authoritative when no OSDK server is
// reachable (the bot-execution gate pattern). Nothing here signs, holds a key or names a secret: a signing is
// recorded after sign-efi.py has run under the owner's 1Password approval, with the approval's reference only.
//
// Self-contained: only @osdk/maker is imported, so the Yataverse loopback server can vendor it unchanged.
import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
} from "@osdk/maker";

const string = { type: "string" } as const;
const timestamp = { type: "timestamp" } as const;
const integer = { type: "integer" } as const;
const double = { type: "double" } as const;
const boolean = { type: "boolean" } as const;

/**
 * Operations fleet-ops.mts can run. Product signing is not one of them (vm-sign uses only the VM-only db key).
 * gbl-build, vm-sign and vm-boot-test replace the GBL pipeline's shell scripts (AWAI-4373); vm-uefi-keys-test replaces
 * uefi-keys/vm-enroll.sh and vm-append.sh (AWAI-4375); vm-live-iso-check, vm-misc-recovery-test and vm-installer-test replace
 * vm-boot-check/bm-boot-check.sh, lab/misc-recovery/vm-repro.sh and installer/tests/vm/{mkiso,runvm}.sh (AWAI-4376);
 * build-derived-images, compose-rc-factory, make-tf-disk, build-uefi-keys-uki, build-misc-recovery, stage-brave-apk,
 * stage-setupwizard-apk, ab-packaging-check, ota-reference-build, create-persistence-images and collect-ota-readback
 * replace 17 host-side image, UKI, staging and OTA shell scripts under android/desktop (AWAI-4377);
 * apply-source-patches replaces the 14 host-side source patch applier shell scripts under android/desktop (AWAI-4378).
 */
export const FLEET_OPERATION_KINDS = [
  "arm-pxe-install",
  "arm-pxe-relocate",
  "disarm-pxe",
  "approve-wipe",
  "sync-install-steps",
  "vm-boot-test",
  "network-check",
  "gbl-build",
  "vm-sign",
  "vm-uefi-keys-test",
  "vm-live-iso-check",
  "vm-misc-recovery-test",
  "vm-installer-test",
  "build-derived-images",
  "compose-rc-factory",
  "compose-fleet-factory",
  "make-tf-disk",
  "build-uefi-keys-uki",
  "build-misc-recovery",
  "stage-brave-apk",
  "stage-setupwizard-apk",
  "ab-packaging-check",
  "ota-reference-build",
  "create-persistence-images",
  "collect-ota-readback",
  "apply-source-patches",
  "relocate-userdata",
] as const;

/** Allowed state changes of a FleetOperation. done and refused are terminal; failed may be planned again. */
export const FLEET_OPERATION_EDGES: Record<string, string[]> = {
  planned: ["admitted", "refused"],
  admitted: ["running", "refused"],
  running: ["done", "failed"],
  failed: ["planned"],
  done: [],
  refused: [],
};
/** Entering these states needs a bot-execution gate admission and an approval reference. */
export const FLEET_GATED_STATES = ["admitted"];

export const fleetUnit = defineObject({
  apiName: "FleetUnit",
  displayName: "Fleet Unit",
  pluralDisplayName: "Fleet Units",
  description: "One PC of a fleet, keyed by the id the fleet server gave it (for example 7735hs-609cbf).",
  primaryKeyPropertyApiName: "unitId",
  titlePropertyApiName: "unitId",
  properties: {
    unitId: string,
    fleetId: string,
    wiredMac: string,
    smbiosUuid: string,
    diskEui: string,
    diskModel: string,
    lanAddress: string,
    pxeAddress: string,
    /** setup-mode | product-v1 | product-v1+db-v2 | other: the UEFI key state last observed. */
    secureBootKeys: string,
    /** none | enroll | dbappend | installrc | relocate | ignore: the unit's line in the PXE hosts file. */
    pxeState: string,
    installedImageId: string,
    bootOrder: string,
    notes: string,
    updatedAt: timestamp,
    /** unreachable | lan-no-adb | adb-ready: what the last network-check operation saw (AWAI-4336). */
    networkState: string,
    /** host:port of the unit's wireless adb, when network-check found one. */
    adbEndpoint: string,
    networkCheckedAt: timestamp,
    /** The last question put to the owner about this unit, with what was tried first (fleet-ops escalate). */
    escalation: string,
    escalatedAt: timestamp,
  },
});

export const efiArtifact = defineObject({
  apiName: "EfiArtifact",
  displayName: "EFI Artifact",
  pluralDisplayName: "EFI Artifacts",
  description: "An EFI image built for the fleet (GBL, installer, key enrollment, ESP recovery) and its signing.",
  primaryKeyPropertyApiName: "artifactId",
  titlePropertyApiName: "displayName",
  properties: {
    artifactId: string,
    displayName: string,
    /** gbl | installer | key-enroll | db-append | esp-recovery | other */
    kind: string,
    unsignedSha256: string,
    unsignedBytes: double,
    signedSha256: string,
    /** db-v1 | db-v2 | pk | kek | vm-only | none */
    signerKey: string,
    /** Where the approval was given (issue comment, decision record). Never a secret or a vault path. */
    approvalRef: string,
    signedAt: timestamp,
    sourceRef: string,
    /** The Kanji GadBuildRun or job that built it, when there is one. */
    buildRunId: string,
    issueKey: string,
    notes: string,
  },
});

export const factoryImage = defineObject({
  apiName: "FactoryImage",
  displayName: "Factory Image",
  pluralDisplayName: "Factory Images",
  description: "A raw disk image the fleet installer writes, with the GBL on its ESP.",
  primaryKeyPropertyApiName: "imageId",
  titlePropertyApiName: "imageId",
  properties: {
    imageId: string,
    release: string,
    rawSha256: string,
    rawBytes: double,
    zstSha256: string,
    zstBytes: double,
    gblArtifactId: string,
    composedAt: timestamp,
    sourceRef: string,
    issueKey: string,
  },
});

export const fleetOperation = defineObject({
  apiName: "FleetOperation",
  displayName: "Fleet Operation",
  pluralDisplayName: "Fleet Operations",
  description: "One operation fleet-ops.mts runs. Its state moves only through apply-fleet-operation-transition.",
  primaryKeyPropertyApiName: "operationId",
  titlePropertyApiName: "kind",
  properties: {
    operationId: string,
    kind: string,
    unitId: string,
    artifactId: string,
    imageId: string,
    /** JSON object of the kind's inputs, validated by fleet-ops.mts before it runs anything. */
    parametersJson: string,
    state: string,
    approvalRef: string,
    requestedBy: string,
    createdAt: timestamp,
    updatedAt: timestamp,
    lastTransitionSeq: integer,
    resultSummary: string,
    evidenceSha256: string,
    issueKey: string,
  },
});

export const fleetOperationTransition = defineObject({
  apiName: "FleetOperationTransition",
  displayName: "Fleet Operation Transition",
  pluralDisplayName: "Fleet Operation Transitions",
  primaryKeyPropertyApiName: "transitionId",
  titlePropertyApiName: "toState",
  properties: {
    transitionId: string,
    operationId: string,
    seq: integer,
    fromState: string,
    toState: string,
    at: timestamp,
    actor: string,
    approvalRef: string,
    gateAdmissionId: string,
    gateReceiptId: string,
    resultSummary: string,
    evidenceSha256: string,
  },
});

export const fleetInstallStep = defineObject({
  apiName: "FleetInstallStep",
  displayName: "Fleet Install Step",
  pluralDisplayName: "Fleet Install Steps",
  description: "A progress report the fleet installer sent to the fleet server (registered, approved-wipe, writing, done, ...).",
  primaryKeyPropertyApiName: "stepId",
  titlePropertyApiName: "step",
  properties: {
    stepId: string,
    unitId: string,
    step: string,
    sender: string,
    at: timestamp,
    operationId: string,
  },
});

export const bootObservation = defineObject({
  apiName: "BootObservation",
  displayName: "Boot Observation",
  pluralDisplayName: "Boot Observations",
  description: "What one boot of a unit or a VM showed: GBL markers, refusal, AVB, kernel handoff and the boot PCRs.",
  primaryKeyPropertyApiName: "observationId",
  titlePropertyApiName: "summary",
  properties: {
    observationId: string,
    summary: string,
    /** unit | vm */
    subject: string,
    unitId: string,
    vmRun: string,
    bootIndex: integer,
    /** For example "pxe-ipv4,pxe-ipv6,disk" or "disk". */
    bootPath: string,
    gblArtifactId: string,
    imageId: string,
    tpmCommissioned: boolean,
    providersRegistered: boolean,
    refusal: string,
    avbColor: string,
    kernelHandoff: boolean,
    /** The GBL printed AWAI_EFI_RETURN_TO_FIRMWARE: it refused and handed the boot back to firmware (AWAI-4329). */
    returnedToFirmware: boolean,
    /** How often the GBL started in this boot; more than one means firmware started it again. */
    gblStarts: integer,
    /** An android VM boot: init processed sys.boot_completed=1 (AWAI-4332). Unset for GBL-only boots. */
    bootCompleted: boolean,
    /** An android VM boot: seconds until boot_completed, or until the time limit. */
    bootSeconds: integer,
    /** An android VM boot: the first system_server fatal line found in guest memory, if any. */
    bootFailure: string,
    /** The target-files ZIP written onto the VM disk for this boot (vm-boot-test targetFiles). */
    targetFilesSha256: string,
    pcr4Sha256: string,
    pcr7Sha256: string,
    pcr13Sha256: string,
    /** unit-console | vm-serial | fleet-server */
    source: string,
    evidenceRef: string,
    evidenceSha256: string,
    observedAt: timestamp,
    operationId: string,
    issueKey: string,
  },
});

function link(
  apiName: string,
  one: ReturnType<typeof defineObject>,
  manyName: string,
  many: ReturnType<typeof defineObject>,
  oneName: string,
  foreignKey: string,
) {
  return defineLink({
    apiName,
    one: { object: one, metadata: { apiName: manyName, displayName: manyName, pluralDisplayName: manyName, visibility: "NORMAL" } },
    toMany: { object: many, metadata: { apiName: oneName, displayName: oneName, pluralDisplayName: oneName, visibility: "NORMAL" } },
    manyForeignKeyProperty: foreignKey,
  } as never);
}

export const unitOperations = link("fleet-unit-operations", fleetUnit, "operations", fleetOperation, "unit", "unitId");
export const unitInstallSteps = link("fleet-unit-install-steps", fleetUnit, "installSteps", fleetInstallStep, "unit", "unitId");
export const unitBootObservations = link("fleet-unit-boot-observations", fleetUnit, "bootObservations", bootObservation, "unit", "unitId");
export const operationTransitions = link("fleet-operation-transitions", fleetOperation, "transitions", fleetOperationTransition, "operation", "operationId");
export const operationBootObservations = link("fleet-operation-boot-observations", fleetOperation, "bootObservations", bootObservation, "operation", "operationId");
export const artifactBootObservations = link("efi-artifact-boot-observations", efiArtifact, "bootObservations", bootObservation, "gblArtifact", "gblArtifactId");
export const artifactImages = link("efi-artifact-factory-images", efiArtifact, "factoryImages", factoryImage, "gblArtifact", "gblArtifactId");
export const imageUnits = link("factory-image-units", factoryImage, "installedUnits", fleetUnit, "installedImage", "installedImageId");

// ------------------------------------------------------------------------------------------- criteria helpers

type IrValue =
  | { type: "parameterId"; parameterId: string }
  | { type: "staticValue"; staticValue: { type: "string"; string: string } | { type: "stringList"; stringList: { strings: string[] } } }
  | { type: "objectParameterPropertyValue"; objectParameterPropertyValue: { parameterId: string; propertyTypeId: string } };
const param = (parameterId: string): IrValue => ({ type: "parameterId", parameterId });
const text = (value: string): IrValue => ({ type: "staticValue", staticValue: { type: "string", string: value } });
const texts = (values: readonly string[]): IrValue => ({ type: "staticValue", staticValue: { type: "stringList", stringList: { strings: [...values] } } });
const stored = (parameterId: string, propertyTypeId: string): IrValue =>
  ({ type: "objectParameterPropertyValue", objectParameterPropertyValue: { parameterId, propertyTypeId } });
const cmp = (operator: string, left: IrValue, right: IrValue) => ({ type: "comparison", comparison: { operator, left, right } }) as never;
const all = (...conditions: unknown[]) => ({ type: "and", conditions }) as never;
const any = (...conditions: unknown[]) => ({ type: "or", conditions }) as never;
const not = (condition: unknown) => ({ type: "not", not: condition }) as never;
const rule = (condition: unknown, failureMessage: string) =>
  ({ condition, displayMetadata: { failureMessage, typeClasses: [] } }) as never;

// ------------------------------------------------------------------------------------------------- actions

export const registerFleetUnit = defineCreateObjectAction({
  objectType: fleetUnit,
  apiName: "register-fleet-unit",
  displayName: "Register Fleet Unit",
  description: "Record a fleet PC the fleet server registered, with its wired MAC, SMBIOS UUID and disk EUI.",
  primaryKeyOption: "userInput",
});

export const updateFleetUnit = defineModifyObjectAction({
  objectType: fleetUnit,
  apiName: "update-fleet-unit",
  displayName: "Update Fleet Unit",
  description: "Record a change of a unit's keys, PXE line, installed image, boot order or address.",
});

export const recordEfiArtifact = defineCreateObjectAction({
  objectType: efiArtifact,
  apiName: "record-efi-artifact",
  displayName: "Record EFI Artifact",
  description: "Record an EFI image built for the fleet, by its unsigned SHA-256.",
  primaryKeyOption: "userInput",
});

export const recordEfiSigning = defineModifyObjectAction({
  objectType: efiArtifact,
  apiName: "record-efi-signing",
  displayName: "Record EFI Signing",
  description: "The signing ledger: the signed SHA-256, the db key used and where the owner approved it. Run after sign-efi.py.",
  actionLevelValidation: [
    rule(cmp("MATCHES", param("signedSha256"), text("^[0-9a-f]{64}$")), "signed-sha256: a lowercase hex SHA-256 is required"),
    rule(cmp("INTERSECTS", param("signerKey"), texts(["db-v1", "db-v2", "pk", "kek", "vm-only"])), "signer-key: db-v1, db-v2, pk, kek or vm-only"),
    rule(cmp("MATCHES", param("approvalRef"), text(".+")), "approval-missing: a signing needs the reference of the owner's approval"),
  ],
} as never);

export const recordFactoryImage = defineCreateObjectAction({
  objectType: factoryImage,
  apiName: "record-factory-image",
  displayName: "Record Factory Image",
  description: "Record a composed factory image and the GBL on its ESP.",
  primaryKeyOption: "userInput",
});

export const planFleetOperation = defineCreateObjectAction({
  objectType: fleetOperation,
  apiName: "plan-fleet-operation",
  displayName: "Plan Fleet Operation",
  description: "Plan one operation of a known kind. It starts in state planned; fleet-ops.mts sets lastTransitionSeq 0.",
  primaryKeyOption: "userInput",
  actionLevelValidation: [
    rule(cmp("INTERSECTS", param("kind"), texts(FLEET_OPERATION_KINDS)), "unknown-kind: not an operation fleet-ops.mts runs"),
    rule(cmp("EQUALS", param("state"), text("planned")), "initial-state: a new operation starts planned"),
  ],
} as never);

function transitionCriteria() {
  const edges = Object.entries(FLEET_OPERATION_EDGES)
    .filter(([, to]) => to.length > 0)
    .map(([from, to]) => all(cmp("EQUALS", param("fromState"), text(from)), cmp("INTERSECTS", param("toState"), texts(to))));
  return [
    rule(cmp("EQUALS", param("operationId"), stored("operation", "operationId")), "operation-mismatch: operationId must name the operation object"),
    rule(cmp("EQUALS", param("fromState"), stored("operation", "state")), "stale-from-state: fromState must equal the operation's current state"),
    rule(any(...edges), "illegal-transition: (fromState, toState) is not an allowed edge; done and refused are terminal"),
    rule(cmp("GREATER_THAN", param("seq"), stored("operation", "lastTransitionSeq")), "stale-seq: seq must be newer than the operation's lastTransitionSeq"),
    rule(any(not(cmp("INTERSECTS", param("toState"), texts(FLEET_GATED_STATES))),
      all(cmp("MATCHES", param("gateAdmissionId"), text(".+")), cmp("MATCHES", param("approvalRef"), text(".+")))),
    "gate-or-approval-missing: admitting an operation needs a gate admission and an approval reference"),
  ];
}

/** Records the transition and, in the same commit, moves the operation, only along FLEET_OPERATION_EDGES. */
function defineGuardedTransition() {
  const action = defineCreateObjectAction({
    objectType: fleetOperationTransition,
    apiName: "apply-fleet-operation-transition",
    displayName: "Apply Fleet Operation Transition",
    description: "Guarded state change: records the FleetOperationTransition and moves the FleetOperation (state, updatedAt, lastTransitionSeq, resultSummary, evidenceSha256) only if its stored state equals fromState, the edge is allowed, seq is newer and admission carries a gate admission and an approval.",
    primaryKeyOption: "userInput",
    parameterConfiguration: {
      operation: {
        customParameterType: { type: "objectReference", objectReference: { objectTypeId: "FleetOperation" } } as never,
        required: true,
        displayName: "Operation",
        description: "The operation being moved (its stored state and seq are checked).",
      },
    },
    actionLevelValidation: transitionCriteria(),
  } as never);
  const target = action as unknown as { rules: unknown[]; entities?: { affectedObjectTypes: string[] } };
  target.rules.push({
    type: "modifyObjectRule",
    modifyObjectRule: {
      objectToModify: "operation",
      propertyValues: {
        state: param("toState"),
        updatedAt: param("at"),
        lastTransitionSeq: param("seq"),
        resultSummary: param("resultSummary"),
        evidenceSha256: param("evidenceSha256"),
      },
      structFieldValues: {},
    },
  });
  if (target.entities && !target.entities.affectedObjectTypes.includes("FleetOperation")) target.entities.affectedObjectTypes.push("FleetOperation");
  return action;
}

export const applyFleetOperationTransition = defineGuardedTransition();

export const recordFleetInstallStep = defineCreateObjectAction({
  objectType: fleetInstallStep,
  apiName: "record-fleet-install-step",
  displayName: "Record Fleet Install Step",
  description: "Copy one fleet-server event (events.jsonl) for a unit.",
  primaryKeyOption: "userInput",
});

export const recordBootObservation = defineCreateObjectAction({
  objectType: bootObservation,
  apiName: "record-boot-observation",
  displayName: "Record Boot Observation",
  description: "Record what one boot of a unit or a VM showed, from its console or serial log.",
  primaryKeyOption: "userInput",
  actionLevelValidation: [
    rule(cmp("INTERSECTS", param("subject"), texts(["unit", "vm"])), "subject: unit or vm"),
  ],
} as never);

// ------------------------------------------------------------------------------------------- acceptance cases

/**
 * Valid runs of the actions with submission criteria, for the Yataverse acceptance smoke (AWAI-4331). Synthetic
 * values cannot meet the criteria, so the smoke commits these in order: a later case uses the objects of an earlier one.
 * They run only on a throwaway in-process server; the ids and digests are not real.
 */
const CASE_AT = "2026-12-24T00:00:00.000Z";
const caseTransition = (seq: number, fromState: string, toState: string, more: Record<string, string> = {}) => ({
  action: "apply-fleet-operation-transition",
  params: { operation: "accept-op", transitionId: `accept-op-${seq}`, operationId: "accept-op", seq, fromState, toState, at: CASE_AT, actor: "osdk-accept", ...more },
});
export const acceptanceCases = [
  { action: "record-efi-artifact", params: { artifactId: "accept-efi", displayName: "Acceptance EFI", kind: "gbl", unsignedSha256: "a".repeat(64) } },
  { action: "record-efi-signing", params: { objectToModifyParameter: "accept-efi", signedSha256: "b".repeat(64), signerKey: "vm-only", approvalRef: "accept:approval", signedAt: CASE_AT } },
  { action: "plan-fleet-operation", params: { operationId: "accept-op", kind: "network-check", state: "planned", requestedBy: "osdk-accept", createdAt: CASE_AT, lastTransitionSeq: 0 } },
  caseTransition(1, "planned", "admitted", { gateAdmissionId: "accept:gate", approvalRef: "accept:approval" }),
  { action: "record-boot-observation", params: { observationId: "accept-boot", summary: "Acceptance boot", subject: "vm" } },
];
