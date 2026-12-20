import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace createTradeDesignDraft {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    asset: {
      description: undefined;
      displayName: 'Asset';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    costEvidenceRef: {
      description: undefined;
      displayName: 'CostEvidenceRef';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    costPerformanceScore: {
      description: undefined;
      displayName: 'CostPerformanceScore';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    feeAssumptionBps: {
      description: undefined;
      displayName: 'FeeAssumptionBps';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    limitPrice: {
      description: undefined;
      displayName: 'LimitPrice';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    marketId: {
      description: undefined;
      displayName: 'MarketId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    maxNotional: {
      description: undefined;
      displayName: 'MaxNotional';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    quantity: {
      description: undefined;
      displayName: 'Quantity';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    side: {
      description: undefined;
      displayName: 'Side';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    signalId: {
      description: undefined;
      displayName: 'SignalId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    slippageAssumptionBps: {
      description: undefined;
      displayName: 'SlippageAssumptionBps';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    tradeDesignId: {
      description: undefined;
      displayName: 'TradeDesignId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    venue: {
      description: undefined;
      displayName: 'Venue';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    venueId: {
      description: undefined;
      displayName: 'VenueId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Create a design-only draft for review. Live activation requires owner approval; execution is none.
   */
  export interface Params {
    readonly asset?: ActionParam.PrimitiveType<'string'> | null;

    readonly costEvidenceRef?: ActionParam.PrimitiveType<'string'> | null;

    readonly costPerformanceScore?: ActionParam.PrimitiveType<'double'> | null;

    readonly feeAssumptionBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly limitPrice?: ActionParam.PrimitiveType<'double'> | null;

    readonly marketId?: ActionParam.PrimitiveType<'string'> | null;

    readonly maxNotional?: ActionParam.PrimitiveType<'double'> | null;

    readonly quantity?: ActionParam.PrimitiveType<'double'> | null;

    readonly side: ActionParam.PrimitiveType<'string'>;

    readonly signalId?: ActionParam.PrimitiveType<'string'> | null;

    readonly slippageAssumptionBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly tradeDesignId?: ActionParam.PrimitiveType<'string'> | null;

    readonly venue?: ActionParam.PrimitiveType<'string'> | null;

    readonly venueId?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Create a design-only draft for review. Live activation requires owner approval; execution is none.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: createTradeDesignDraft.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<createTradeDesignDraft.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Create a design-only draft for review. Live activation requires owner approval; execution is none.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [asset]
 * @param {ActionParam.PrimitiveType<"string">} [costEvidenceRef]
 * @param {ActionParam.PrimitiveType<"double">} [costPerformanceScore]
 * @param {ActionParam.PrimitiveType<"double">} [feeAssumptionBps]
 * @param {ActionParam.PrimitiveType<"double">} [limitPrice]
 * @param {ActionParam.PrimitiveType<"string">} [marketId]
 * @param {ActionParam.PrimitiveType<"double">} [maxNotional]
 * @param {ActionParam.PrimitiveType<"double">} [quantity]
 * @param {ActionParam.PrimitiveType<"string">} side
 * @param {ActionParam.PrimitiveType<"string">} [signalId]
 * @param {ActionParam.PrimitiveType<"double">} [slippageAssumptionBps]
 * @param {ActionParam.PrimitiveType<"string">} [tradeDesignId]
 * @param {ActionParam.PrimitiveType<"string">} [venue]
 * @param {ActionParam.PrimitiveType<"string">} [venueId]
 */
export interface createTradeDesignDraft extends ActionDefinition<createTradeDesignDraft.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'createTradeDesignDraft';
    description: 'Create a design-only draft for review. Live activation requires owner approval; execution is none.';
    displayName: 'Create Trade Design Draft';
    modifiedEntities: {
      TradeDesign: {
        created: true;
        modified: false;
      };
    };
    parameters: createTradeDesignDraft.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.create-trade-design-draft';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'create-trade-design-draft';

    signatures: createTradeDesignDraft.Signatures;
  };
  apiName: 'createTradeDesignDraft';
  type: 'action';
  unsanitizedApiName: 'create-trade-design-draft';
  osdkMetadata: typeof $osdkMetadata;
}

export const createTradeDesignDraft: createTradeDesignDraft = {
  apiName: 'createTradeDesignDraft',
  type: 'action',
  unsanitizedApiName: 'create-trade-design-draft',
  osdkMetadata: $osdkMetadata,
};
