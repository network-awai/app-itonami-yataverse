import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace recordRecommendationScorecard {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    chosenOption: {
      description: undefined;
      displayName: 'ChosenOption';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    criteria: {
      description: undefined;
      displayName: 'Criteria';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    criteriaJson: {
      description: undefined;
      displayName: 'CriteriaJson';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    criterionEvidenceJson: {
      description: undefined;
      displayName: 'CriterionEvidenceJson';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    decisionStatus: {
      description: undefined;
      displayName: 'DecisionStatus';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    evidenceRefs: {
      description: undefined;
      displayName: 'EvidenceRefs';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    gateStateEvidence: {
      description: undefined;
      displayName: 'GateStateEvidence';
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
    optionsConsidered: {
      description: undefined;
      displayName: 'OptionsConsidered';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    optionTotalsJson: {
      description: undefined;
      displayName: 'OptionTotalsJson';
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
    question: {
      description: undefined;
      displayName: 'Question';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    scope: {
      description: undefined;
      displayName: 'Scope';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    scopeType: {
      description: undefined;
      displayName: 'ScopeType';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    scoreBreakdownJson: {
      description: undefined;
      displayName: 'ScoreBreakdownJson';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    scorecardId: {
      description: undefined;
      displayName: 'ScorecardId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    signalId: {
      description: undefined;
      displayName: 'SignalId';
      multiplicity: false;
      nullable: true;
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
   * Record a DesignDecision-shaped scorecard. Weights are canonical policy inputs; the score is assessment-only and never grants authority.
   */
  export interface Params {
    readonly chosenOption: ActionParam.PrimitiveType<'string'>;

    readonly criteria?: ActionParam.PrimitiveType<'string'> | null;

    readonly criteriaJson?: ActionParam.PrimitiveType<'string'> | null;

    readonly criterionEvidenceJson?: ActionParam.PrimitiveType<'string'> | null;

    readonly decisionStatus: ActionParam.PrimitiveType<'string'>;

    readonly evidenceRefs?: ActionParam.PrimitiveType<'string'> | null;

    readonly gateStateEvidence?: ActionParam.PrimitiveType<'string'> | null;

    readonly inputsDigest?: ActionParam.PrimitiveType<'string'> | null;

    readonly optionsConsidered?: ActionParam.PrimitiveType<'string'> | null;

    readonly optionTotalsJson?: ActionParam.PrimitiveType<'string'> | null;

    readonly ownerDecisionRequired?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly ownerReason?: ActionParam.PrimitiveType<'string'> | null;

    readonly question: ActionParam.PrimitiveType<'string'>;

    readonly scope: ActionParam.PrimitiveType<'string'>;

    readonly scopeType?: ActionParam.PrimitiveType<'string'> | null;

    readonly scoreBreakdownJson?: ActionParam.PrimitiveType<'string'> | null;

    readonly scorecardId?: ActionParam.PrimitiveType<'string'> | null;

    readonly signalId?: ActionParam.PrimitiveType<'string'> | null;

    readonly totalScore?: ActionParam.PrimitiveType<'double'> | null;

    readonly tradeDesignId?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a DesignDecision-shaped scorecard. Weights are canonical policy inputs; the score is assessment-only and never grants authority.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: recordRecommendationScorecard.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<recordRecommendationScorecard.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a DesignDecision-shaped scorecard. Weights are canonical policy inputs; the score is assessment-only and never grants authority.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} chosenOption
 * @param {ActionParam.PrimitiveType<"string">} [criteria]
 * @param {ActionParam.PrimitiveType<"string">} [criteriaJson]
 * @param {ActionParam.PrimitiveType<"string">} [criterionEvidenceJson]
 * @param {ActionParam.PrimitiveType<"string">} decisionStatus
 * @param {ActionParam.PrimitiveType<"string">} [evidenceRefs]
 * @param {ActionParam.PrimitiveType<"string">} [gateStateEvidence]
 * @param {ActionParam.PrimitiveType<"string">} [inputsDigest]
 * @param {ActionParam.PrimitiveType<"string">} [optionsConsidered]
 * @param {ActionParam.PrimitiveType<"string">} [optionTotalsJson]
 * @param {ActionParam.PrimitiveType<"boolean">} [ownerDecisionRequired]
 * @param {ActionParam.PrimitiveType<"string">} [ownerReason]
 * @param {ActionParam.PrimitiveType<"string">} question
 * @param {ActionParam.PrimitiveType<"string">} scope
 * @param {ActionParam.PrimitiveType<"string">} [scopeType]
 * @param {ActionParam.PrimitiveType<"string">} [scoreBreakdownJson]
 * @param {ActionParam.PrimitiveType<"string">} [scorecardId]
 * @param {ActionParam.PrimitiveType<"string">} [signalId]
 * @param {ActionParam.PrimitiveType<"double">} [totalScore]
 * @param {ActionParam.PrimitiveType<"string">} [tradeDesignId]
 */
export interface recordRecommendationScorecard extends ActionDefinition<recordRecommendationScorecard.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'recordRecommendationScorecard';
    description: 'Record a DesignDecision-shaped scorecard. Weights are canonical policy inputs; the score is assessment-only and never grants authority.';
    displayName: 'Record Recommendation Scorecard';
    modifiedEntities: {
      RecommendationScorecard: {
        created: true;
        modified: false;
      };
    };
    parameters: recordRecommendationScorecard.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.record-recommendation-scorecard';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'record-recommendation-scorecard';

    signatures: recordRecommendationScorecard.Signatures;
  };
  apiName: 'recordRecommendationScorecard';
  type: 'action';
  unsanitizedApiName: 'record-recommendation-scorecard';
  osdkMetadata: typeof $osdkMetadata;
}

export const recordRecommendationScorecard: recordRecommendationScorecard = {
  apiName: 'recordRecommendationScorecard',
  type: 'action',
  unsanitizedApiName: 'record-recommendation-scorecard',
  osdkMetadata: $osdkMetadata,
};
