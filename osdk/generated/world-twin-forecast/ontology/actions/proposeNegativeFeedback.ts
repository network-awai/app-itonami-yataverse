import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace proposeNegativeFeedback {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    brierScore: {
      description: undefined;
      displayName: 'BrierScore';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    calibrationBiasJson: {
      description: undefined;
      displayName: 'CalibrationBiasJson';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    generatedAt: {
      description: undefined;
      displayName: 'GeneratedAt';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    inputsDigest: {
      description: undefined;
      displayName: 'InputsDigest';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    meanError: {
      description: undefined;
      displayName: 'MeanError';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    missCount: {
      description: undefined;
      displayName: 'MissCount';
      multiplicity: false;
      nullable: false;
      type: 'integer';
    };
    openCount: {
      description: undefined;
      displayName: 'OpenCount';
      multiplicity: false;
      nullable: false;
      type: 'integer';
    };
    proposalId: {
      description: undefined;
      displayName: 'ProposalId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    recommendedAction: {
      description: undefined;
      displayName: 'RecommendedAction';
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
    scoredCount: {
      description: undefined;
      displayName: 'ScoredCount';
      multiplicity: false;
      nullable: false;
      type: 'integer';
    };
    snapshotDigest: {
      description: undefined;
      displayName: 'SnapshotDigest';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * VALIDATE_ONLY append-only negative feedback proposal. Fixes proposalOnly=true, grantsAuthority=false, executionEnabled=false, requiresOwner=true, and forbids zero-filling brierScore when scoredCount=0.
   */
  export interface Params {
    readonly brierScore?: ActionParam.PrimitiveType<'double'> | null;

    readonly calibrationBiasJson: ActionParam.PrimitiveType<'string'>;

    readonly generatedAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly inputsDigest: ActionParam.PrimitiveType<'string'>;

    readonly meanError?: ActionParam.PrimitiveType<'double'> | null;

    readonly missCount: ActionParam.PrimitiveType<'integer'>;

    readonly openCount: ActionParam.PrimitiveType<'integer'>;

    readonly proposalId: ActionParam.PrimitiveType<'string'>;

    readonly recommendedAction: ActionParam.PrimitiveType<'string'>;

    readonly scope: ActionParam.PrimitiveType<'string'>;

    readonly scoredCount: ActionParam.PrimitiveType<'integer'>;

    readonly snapshotDigest: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * VALIDATE_ONLY append-only negative feedback proposal. Fixes proposalOnly=true, grantsAuthority=false, executionEnabled=false, requiresOwner=true, and forbids zero-filling brierScore when scoredCount=0.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: proposeNegativeFeedback.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<proposeNegativeFeedback.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * VALIDATE_ONLY append-only negative feedback proposal. Fixes proposalOnly=true, grantsAuthority=false, executionEnabled=false, requiresOwner=true, and forbids zero-filling brierScore when scoredCount=0.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"double">} [brierScore]
 * @param {ActionParam.PrimitiveType<"string">} calibrationBiasJson
 * @param {ActionParam.PrimitiveType<"timestamp">} generatedAt
 * @param {ActionParam.PrimitiveType<"string">} inputsDigest
 * @param {ActionParam.PrimitiveType<"double">} [meanError]
 * @param {ActionParam.PrimitiveType<"integer">} missCount
 * @param {ActionParam.PrimitiveType<"integer">} openCount
 * @param {ActionParam.PrimitiveType<"string">} proposalId
 * @param {ActionParam.PrimitiveType<"string">} recommendedAction
 * @param {ActionParam.PrimitiveType<"string">} scope
 * @param {ActionParam.PrimitiveType<"integer">} scoredCount
 * @param {ActionParam.PrimitiveType<"string">} snapshotDigest
 */
export interface proposeNegativeFeedback extends ActionDefinition<proposeNegativeFeedback.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'proposeNegativeFeedback';
    description: 'VALIDATE_ONLY append-only negative feedback proposal. Fixes proposalOnly=true, grantsAuthority=false, executionEnabled=false, requiresOwner=true, and forbids zero-filling brierScore when scoredCount=0.';
    displayName: 'Propose Negative Feedback';
    modifiedEntities: {
      ForecastErrorFeedbackProposal: {
        created: true;
        modified: false;
      };
    };
    parameters: proposeNegativeFeedback.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.world-twin-forecast.propose-negative-feedback';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'propose-negative-feedback';

    signatures: proposeNegativeFeedback.Signatures;
  };
  apiName: 'proposeNegativeFeedback';
  type: 'action';
  unsanitizedApiName: 'propose-negative-feedback';
  osdkMetadata: typeof $osdkMetadata;
}

export const proposeNegativeFeedback: proposeNegativeFeedback = {
  apiName: 'proposeNegativeFeedback',
  type: 'action',
  unsanitizedApiName: 'propose-negative-feedback',
  osdkMetadata: $osdkMetadata,
};
