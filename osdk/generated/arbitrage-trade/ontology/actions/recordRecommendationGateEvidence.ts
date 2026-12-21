import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace recordRecommendationGateEvidence {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    asset: {
      description: undefined;
      displayName: 'Asset';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    assetAllowlisted: {
      description: undefined;
      displayName: 'AssetAllowlisted';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    capPolicyId: {
      description: undefined;
      displayName: 'CapPolicyId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    capStatus: {
      description: undefined;
      displayName: 'CapStatus';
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
    evidenceId: {
      description: undefined;
      displayName: 'EvidenceId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    gateSummary: {
      description: undefined;
      displayName: 'GateSummary';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    killSwitchId: {
      description: undefined;
      displayName: 'KillSwitchId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    killSwitchState: {
      description: undefined;
      displayName: 'KillSwitchState';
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
    scorecardId: {
      description: undefined;
      displayName: 'ScorecardId';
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
    venueAllowlisted: {
      description: undefined;
      displayName: 'VenueAllowlisted';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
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
   * Attach read-only cap, allowlist and kill-switch evidence to a scorecard. This action never changes or lifts a gate.
   */
  export interface Params {
    readonly asset?: ActionParam.PrimitiveType<'string'> | null;

    readonly assetAllowlisted?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly capPolicyId?: ActionParam.PrimitiveType<'string'> | null;

    readonly capStatus?: ActionParam.PrimitiveType<'string'> | null;

    readonly dailyLimit?: ActionParam.PrimitiveType<'double'> | null;

    readonly evidenceId?: ActionParam.PrimitiveType<'string'> | null;

    readonly gateSummary?: ActionParam.PrimitiveType<'string'> | null;

    readonly killSwitchId?: ActionParam.PrimitiveType<'string'> | null;

    readonly killSwitchState?: ActionParam.PrimitiveType<'string'> | null;

    readonly perTradeLimit?: ActionParam.PrimitiveType<'double'> | null;

    readonly scorecardId: ActionParam.PrimitiveType<'string'>;

    readonly totalExposureLimit?: ActionParam.PrimitiveType<'double'> | null;

    readonly venueAllowlisted?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly venueId?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Attach read-only cap, allowlist and kill-switch evidence to a scorecard. This action never changes or lifts a gate.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: recordRecommendationGateEvidence.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<recordRecommendationGateEvidence.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Attach read-only cap, allowlist and kill-switch evidence to a scorecard. This action never changes or lifts a gate.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [asset]
 * @param {ActionParam.PrimitiveType<"boolean">} [assetAllowlisted]
 * @param {ActionParam.PrimitiveType<"string">} [capPolicyId]
 * @param {ActionParam.PrimitiveType<"string">} [capStatus]
 * @param {ActionParam.PrimitiveType<"double">} [dailyLimit]
 * @param {ActionParam.PrimitiveType<"string">} [evidenceId]
 * @param {ActionParam.PrimitiveType<"string">} [gateSummary]
 * @param {ActionParam.PrimitiveType<"string">} [killSwitchId]
 * @param {ActionParam.PrimitiveType<"string">} [killSwitchState]
 * @param {ActionParam.PrimitiveType<"double">} [perTradeLimit]
 * @param {ActionParam.PrimitiveType<"string">} scorecardId
 * @param {ActionParam.PrimitiveType<"double">} [totalExposureLimit]
 * @param {ActionParam.PrimitiveType<"boolean">} [venueAllowlisted]
 * @param {ActionParam.PrimitiveType<"string">} [venueId]
 */
export interface recordRecommendationGateEvidence extends ActionDefinition<recordRecommendationGateEvidence.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'recordRecommendationGateEvidence';
    description: 'Attach read-only cap, allowlist and kill-switch evidence to a scorecard. This action never changes or lifts a gate.';
    displayName: 'Record Recommendation Gate Evidence';
    modifiedEntities: {
      RecommendationGateEvidence: {
        created: true;
        modified: false;
      };
    };
    parameters: recordRecommendationGateEvidence.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.record-recommendation-gate-evidence';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'record-recommendation-gate-evidence';

    signatures: recordRecommendationGateEvidence.Signatures;
  };
  apiName: 'recordRecommendationGateEvidence';
  type: 'action';
  unsanitizedApiName: 'record-recommendation-gate-evidence';
  osdkMetadata: typeof $osdkMetadata;
}

export const recordRecommendationGateEvidence: recordRecommendationGateEvidence = {
  apiName: 'recordRecommendationGateEvidence',
  type: 'action',
  unsanitizedApiName: 'record-recommendation-gate-evidence',
  osdkMetadata: $osdkMetadata,
};
