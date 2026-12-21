import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace recordArbitrageStrategy {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    clearHurdleCount: {
      description: undefined;
      displayName: 'ClearHurdleCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    dataAvailability: {
      description: undefined;
      displayName: 'DataAvailability';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    evidenceRef: {
      description: undefined;
      displayName: 'EvidenceRef';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    feeAssumptionBps: {
      description: undefined;
      displayName: 'FeeAssumptionBps';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    hurdleBps: {
      description: undefined;
      displayName: 'HurdleBps';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    knownFrictionModel: {
      description: undefined;
      displayName: 'KnownFrictionModel';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    missingEvidenceFields: {
      description: undefined;
      displayName: 'MissingEvidenceFields';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    observedEpisodeCount: {
      description: undefined;
      displayName: 'ObservedEpisodeCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    paperCostEvidenceRef: {
      description: undefined;
      displayName: 'PaperCostEvidenceRef';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    paperCostScore: {
      description: undefined;
      displayName: 'PaperCostScore';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    requiredDataKinds: {
      description: undefined;
      displayName: 'RequiredDataKinds';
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
    strategyClass: {
      description: undefined;
      displayName: 'StrategyClass';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    strategyId: {
      description: undefined;
      displayName: 'StrategyId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    title: {
      description: undefined;
      displayName: 'Title';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Record a paper-stage strategy hypothesis with required data kinds, data availability, known friction model and missing evidence. Execution stays none, executionEnabled stays false and requiresOwner stays true.
   */
  export interface Params {
    readonly clearHurdleCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly dataAvailability: ActionParam.PrimitiveType<'string'>;

    readonly evidenceRef?: ActionParam.PrimitiveType<'string'> | null;

    readonly feeAssumptionBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly hurdleBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly knownFrictionModel?: ActionParam.PrimitiveType<'string'> | null;

    readonly missingEvidenceFields?: ActionParam.PrimitiveType<'string'> | null;

    readonly observedEpisodeCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly paperCostEvidenceRef?: ActionParam.PrimitiveType<'string'> | null;

    readonly paperCostScore?: ActionParam.PrimitiveType<'double'> | null;

    readonly requiredDataKinds?: ActionParam.PrimitiveType<'string'> | null;

    readonly slippageAssumptionBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly strategyClass: ActionParam.PrimitiveType<'string'>;

    readonly strategyId?: ActionParam.PrimitiveType<'string'> | null;

    readonly title?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a paper-stage strategy hypothesis with required data kinds, data availability, known friction model and missing evidence. Execution stays none, executionEnabled stays false and requiresOwner stays true.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: recordArbitrageStrategy.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<recordArbitrageStrategy.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a paper-stage strategy hypothesis with required data kinds, data availability, known friction model and missing evidence. Execution stays none, executionEnabled stays false and requiresOwner stays true.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"integer">} [clearHurdleCount]
 * @param {ActionParam.PrimitiveType<"string">} dataAvailability
 * @param {ActionParam.PrimitiveType<"string">} [evidenceRef]
 * @param {ActionParam.PrimitiveType<"double">} [feeAssumptionBps]
 * @param {ActionParam.PrimitiveType<"double">} [hurdleBps]
 * @param {ActionParam.PrimitiveType<"string">} [knownFrictionModel]
 * @param {ActionParam.PrimitiveType<"string">} [missingEvidenceFields]
 * @param {ActionParam.PrimitiveType<"integer">} [observedEpisodeCount]
 * @param {ActionParam.PrimitiveType<"string">} [paperCostEvidenceRef]
 * @param {ActionParam.PrimitiveType<"double">} [paperCostScore]
 * @param {ActionParam.PrimitiveType<"string">} [requiredDataKinds]
 * @param {ActionParam.PrimitiveType<"double">} [slippageAssumptionBps]
 * @param {ActionParam.PrimitiveType<"string">} strategyClass
 * @param {ActionParam.PrimitiveType<"string">} [strategyId]
 * @param {ActionParam.PrimitiveType<"string">} [title]
 */
export interface recordArbitrageStrategy extends ActionDefinition<recordArbitrageStrategy.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'recordArbitrageStrategy';
    description: 'Record a paper-stage strategy hypothesis with required data kinds, data availability, known friction model and missing evidence. Execution stays none, executionEnabled stays false and requiresOwner stays true.';
    displayName: 'Record Arbitrage Strategy';
    modifiedEntities: {
      ArbitrageStrategy: {
        created: true;
        modified: false;
      };
    };
    parameters: recordArbitrageStrategy.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.record-arbitrage-strategy';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'record-arbitrage-strategy';

    signatures: recordArbitrageStrategy.Signatures;
  };
  apiName: 'recordArbitrageStrategy';
  type: 'action';
  unsanitizedApiName: 'record-arbitrage-strategy';
  osdkMetadata: typeof $osdkMetadata;
}

export const recordArbitrageStrategy: recordArbitrageStrategy = {
  apiName: 'recordArbitrageStrategy',
  type: 'action',
  unsanitizedApiName: 'record-arbitrage-strategy',
  osdkMetadata: $osdkMetadata,
};
