import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace defineCapPolicy {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    capPolicyId: {
      description: undefined;
      displayName: 'CapPolicyId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    currency: {
      description: undefined;
      displayName: 'Currency';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    dailyLimit: {
      description: undefined;
      displayName: 'DailyLimit';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    effectiveFrom: {
      description: undefined;
      displayName: 'EffectiveFrom';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    evidenceRef: {
      description: undefined;
      displayName: 'EvidenceRef';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    perTradeLimit: {
      description: undefined;
      displayName: 'PerTradeLimit';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    reviewedAt: {
      description: undefined;
      displayName: 'ReviewedAt';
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
    totalExposureLimit: {
      description: undefined;
      displayName: 'TotalExposureLimit';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
  };

  /**
   * Record a Phase B cap policy draft with per-trade, daily and total exposure limits. Limits are governed values; agents cannot change them and execution stays disabled.
   */
  export interface Params {
    readonly capPolicyId?: ActionParam.PrimitiveType<'string'> | null;

    readonly currency?: ActionParam.PrimitiveType<'string'> | null;

    readonly dailyLimit?: ActionParam.PrimitiveType<'double'> | null;

    readonly effectiveFrom?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly evidenceRef?: ActionParam.PrimitiveType<'string'> | null;

    readonly perTradeLimit?: ActionParam.PrimitiveType<'double'> | null;

    readonly reviewedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly status: ActionParam.PrimitiveType<'string'>;

    readonly totalExposureLimit?: ActionParam.PrimitiveType<'double'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a Phase B cap policy draft with per-trade, daily and total exposure limits. Limits are governed values; agents cannot change them and execution stays disabled.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: defineCapPolicy.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<defineCapPolicy.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a Phase B cap policy draft with per-trade, daily and total exposure limits. Limits are governed values; agents cannot change them and execution stays disabled.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [capPolicyId]
 * @param {ActionParam.PrimitiveType<"string">} [currency]
 * @param {ActionParam.PrimitiveType<"double">} [dailyLimit]
 * @param {ActionParam.PrimitiveType<"timestamp">} [effectiveFrom]
 * @param {ActionParam.PrimitiveType<"string">} [evidenceRef]
 * @param {ActionParam.PrimitiveType<"double">} [perTradeLimit]
 * @param {ActionParam.PrimitiveType<"timestamp">} [reviewedAt]
 * @param {ActionParam.PrimitiveType<"string">} status
 * @param {ActionParam.PrimitiveType<"double">} [totalExposureLimit]
 */
export interface defineCapPolicy extends ActionDefinition<defineCapPolicy.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'defineCapPolicy';
    description: 'Record a Phase B cap policy draft with per-trade, daily and total exposure limits. Limits are governed values; agents cannot change them and execution stays disabled.';
    displayName: 'Define Cap Policy';
    modifiedEntities: {
      CapPolicy: {
        created: true;
        modified: false;
      };
    };
    parameters: defineCapPolicy.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.define-cap-policy';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'define-cap-policy';

    signatures: defineCapPolicy.Signatures;
  };
  apiName: 'defineCapPolicy';
  type: 'action';
  unsanitizedApiName: 'define-cap-policy';
  osdkMetadata: typeof $osdkMetadata;
}

export const defineCapPolicy: defineCapPolicy = {
  apiName: 'defineCapPolicy',
  type: 'action',
  unsanitizedApiName: 'define-cap-policy',
  osdkMetadata: $osdkMetadata,
};
