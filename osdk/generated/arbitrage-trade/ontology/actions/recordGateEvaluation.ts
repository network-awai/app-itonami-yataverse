import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace recordGateEvaluation {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    activationRequestId: {
      description: undefined;
      displayName: 'ActivationRequestId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    evidenceDigest: {
      description: undefined;
      displayName: 'EvidenceDigest';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    evidenceRef: {
      description: undefined;
      displayName: 'EvidenceRef';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    expiresAt: {
      description: undefined;
      displayName: 'ExpiresAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    gate: {
      description: undefined;
      displayName: 'Gate';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    gateEvaluationId: {
      description: undefined;
      displayName: 'GateEvaluationId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    note: {
      description: undefined;
      displayName: 'Note';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    observedAt: {
      description: undefined;
      displayName: 'ObservedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    status: {
      description: undefined;
      displayName: 'Status';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * Record one Phase B gate evaluation. Missing or unknown evidence stays not-ready; a ready result never grants execution.
   */
  export interface Params {
    readonly activationRequestId?: ActionParam.PrimitiveType<'string'> | null;

    readonly evidenceDigest?: ActionParam.PrimitiveType<'string'> | null;

    readonly evidenceRef?: ActionParam.PrimitiveType<'string'> | null;

    readonly expiresAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly gate: ActionParam.PrimitiveType<'string'>;

    readonly gateEvaluationId?: ActionParam.PrimitiveType<'string'> | null;

    readonly note?: ActionParam.PrimitiveType<'string'> | null;

    readonly observedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly status: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record one Phase B gate evaluation. Missing or unknown evidence stays not-ready; a ready result never grants execution.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: recordGateEvaluation.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<recordGateEvaluation.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record one Phase B gate evaluation. Missing or unknown evidence stays not-ready; a ready result never grants execution.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [activationRequestId]
 * @param {ActionParam.PrimitiveType<"string">} [evidenceDigest]
 * @param {ActionParam.PrimitiveType<"string">} [evidenceRef]
 * @param {ActionParam.PrimitiveType<"timestamp">} [expiresAt]
 * @param {ActionParam.PrimitiveType<"string">} gate
 * @param {ActionParam.PrimitiveType<"string">} [gateEvaluationId]
 * @param {ActionParam.PrimitiveType<"string">} [note]
 * @param {ActionParam.PrimitiveType<"timestamp">} [observedAt]
 * @param {ActionParam.PrimitiveType<"string">} status
 */
export interface recordGateEvaluation extends ActionDefinition<recordGateEvaluation.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'recordGateEvaluation';
    description: 'Record one Phase B gate evaluation. Missing or unknown evidence stays not-ready; a ready result never grants execution.';
    displayName: 'Record Gate Evaluation';
    modifiedEntities: {
      GateEvaluation: {
        created: true;
        modified: false;
      };
    };
    parameters: recordGateEvaluation.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.record-gate-evaluation';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'record-gate-evaluation';

    signatures: recordGateEvaluation.Signatures;
  };
  apiName: 'recordGateEvaluation';
  type: 'action';
  unsanitizedApiName: 'record-gate-evaluation';
  osdkMetadata: typeof $osdkMetadata;
}

export const recordGateEvaluation: recordGateEvaluation = {
  apiName: 'recordGateEvaluation',
  type: 'action',
  unsanitizedApiName: 'record-gate-evaluation',
  osdkMetadata: $osdkMetadata,
};
