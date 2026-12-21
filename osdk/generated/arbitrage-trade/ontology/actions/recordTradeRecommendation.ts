import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace recordTradeRecommendation {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    chosenOption: {
      description: undefined;
      displayName: 'ChosenOption';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    evidenceRefs: {
      description: undefined;
      displayName: 'EvidenceRefs';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    inputsDigest: {
      description: undefined;
      displayName: 'InputsDigest';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    ownerDecisionRequired: {
      description: undefined;
      displayName: 'OwnerDecisionRequired';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    ownerReason: {
      description: undefined;
      displayName: 'OwnerReason';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    rationale: {
      description: undefined;
      displayName: 'Rationale';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    recommendationId: {
      description: undefined;
      displayName: 'RecommendationId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    scorecardId: {
      description: undefined;
      displayName: 'ScorecardId';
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
    suggestion: {
      description: undefined;
      displayName: 'Suggestion';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    totalScore: {
      description: undefined;
      displayName: 'TotalScore';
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
  };

  /**
   * Record a design-only suggestion for owner review. It never authorizes execution and requiresOwner remains true.
   */
  export interface Params {
    readonly chosenOption?: ActionParam.PrimitiveType<'string'> | null;

    readonly evidenceRefs?: ActionParam.PrimitiveType<'string'> | null;

    readonly inputsDigest?: ActionParam.PrimitiveType<'string'> | null;

    readonly ownerDecisionRequired?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly ownerReason?: ActionParam.PrimitiveType<'string'> | null;

    readonly rationale?: ActionParam.PrimitiveType<'string'> | null;

    readonly recommendationId?: ActionParam.PrimitiveType<'string'> | null;

    readonly scorecardId: ActionParam.PrimitiveType<'string'>;

    readonly signalId?: ActionParam.PrimitiveType<'string'> | null;

    readonly suggestion: ActionParam.PrimitiveType<'string'>;

    readonly totalScore?: ActionParam.PrimitiveType<'double'> | null;

    readonly tradeDesignId?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a design-only suggestion for owner review. It never authorizes execution and requiresOwner remains true.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: recordTradeRecommendation.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<recordTradeRecommendation.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a design-only suggestion for owner review. It never authorizes execution and requiresOwner remains true.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [chosenOption]
 * @param {ActionParam.PrimitiveType<"string">} [evidenceRefs]
 * @param {ActionParam.PrimitiveType<"string">} [inputsDigest]
 * @param {ActionParam.PrimitiveType<"boolean">} [ownerDecisionRequired]
 * @param {ActionParam.PrimitiveType<"string">} [ownerReason]
 * @param {ActionParam.PrimitiveType<"string">} [rationale]
 * @param {ActionParam.PrimitiveType<"string">} [recommendationId]
 * @param {ActionParam.PrimitiveType<"string">} scorecardId
 * @param {ActionParam.PrimitiveType<"string">} [signalId]
 * @param {ActionParam.PrimitiveType<"string">} suggestion
 * @param {ActionParam.PrimitiveType<"double">} [totalScore]
 * @param {ActionParam.PrimitiveType<"string">} [tradeDesignId]
 */
export interface recordTradeRecommendation extends ActionDefinition<recordTradeRecommendation.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'recordTradeRecommendation';
    description: 'Record a design-only suggestion for owner review. It never authorizes execution and requiresOwner remains true.';
    displayName: 'Record Trade Recommendation Suggest';
    modifiedEntities: {
      TradeRecommendation: {
        created: true;
        modified: false;
      };
    };
    parameters: recordTradeRecommendation.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.record-trade-recommendation';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'record-trade-recommendation';

    signatures: recordTradeRecommendation.Signatures;
  };
  apiName: 'recordTradeRecommendation';
  type: 'action';
  unsanitizedApiName: 'record-trade-recommendation';
  osdkMetadata: typeof $osdkMetadata;
}

export const recordTradeRecommendation: recordTradeRecommendation = {
  apiName: 'recordTradeRecommendation',
  type: 'action',
  unsanitizedApiName: 'record-trade-recommendation',
  osdkMetadata: $osdkMetadata,
};
