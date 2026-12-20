import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace recordMarketAnalysis {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    asset: {
      description: undefined;
      displayName: 'Asset';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    avgDurationSeconds: {
      description: undefined;
      displayName: 'AvgDurationSeconds';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    avgSpreadBps: {
      description: undefined;
      displayName: 'AvgSpreadBps';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    comparableKnownCount: {
      description: undefined;
      displayName: 'ComparableKnownCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    comparableRatio: {
      description: undefined;
      displayName: 'ComparableRatio';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    evidenceRefs: {
      description: undefined;
      displayName: 'EvidenceRefs';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    freshKnownCount: {
      description: undefined;
      displayName: 'FreshKnownCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    freshRatio: {
      description: undefined;
      displayName: 'FreshRatio';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    marketAnalysisId: {
      description: undefined;
      displayName: 'MarketAnalysisId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    maxDurationSeconds: {
      description: undefined;
      displayName: 'MaxDurationSeconds';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    maxSpreadBps: {
      description: undefined;
      displayName: 'MaxSpreadBps';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    minDurationSeconds: {
      description: undefined;
      displayName: 'MinDurationSeconds';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    minSpreadBps: {
      description: undefined;
      displayName: 'MinSpreadBps';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    observationCount: {
      description: undefined;
      displayName: 'ObservationCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    signalCount: {
      description: undefined;
      displayName: 'SignalCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    venuePair: {
      description: undefined;
      displayName: 'VenuePair';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * Record a deterministic observed-market analysis. No future-return prediction, investment advice or execution.
   */
  export interface Params {
    readonly asset: ActionParam.PrimitiveType<'string'>;

    readonly avgDurationSeconds?: ActionParam.PrimitiveType<'double'> | null;

    readonly avgSpreadBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly comparableKnownCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly comparableRatio?: ActionParam.PrimitiveType<'double'> | null;

    readonly evidenceRefs?: ActionParam.PrimitiveType<'string'> | null;

    readonly freshKnownCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly freshRatio?: ActionParam.PrimitiveType<'double'> | null;

    readonly marketAnalysisId?: ActionParam.PrimitiveType<'string'> | null;

    readonly maxDurationSeconds?: ActionParam.PrimitiveType<'integer'> | null;

    readonly maxSpreadBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly minDurationSeconds?: ActionParam.PrimitiveType<'integer'> | null;

    readonly minSpreadBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly observationCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly signalCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly venuePair: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a deterministic observed-market analysis. No future-return prediction, investment advice or execution.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: recordMarketAnalysis.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<recordMarketAnalysis.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a deterministic observed-market analysis. No future-return prediction, investment advice or execution.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} asset
 * @param {ActionParam.PrimitiveType<"double">} [avgDurationSeconds]
 * @param {ActionParam.PrimitiveType<"double">} [avgSpreadBps]
 * @param {ActionParam.PrimitiveType<"integer">} [comparableKnownCount]
 * @param {ActionParam.PrimitiveType<"double">} [comparableRatio]
 * @param {ActionParam.PrimitiveType<"string">} [evidenceRefs]
 * @param {ActionParam.PrimitiveType<"integer">} [freshKnownCount]
 * @param {ActionParam.PrimitiveType<"double">} [freshRatio]
 * @param {ActionParam.PrimitiveType<"string">} [marketAnalysisId]
 * @param {ActionParam.PrimitiveType<"integer">} [maxDurationSeconds]
 * @param {ActionParam.PrimitiveType<"double">} [maxSpreadBps]
 * @param {ActionParam.PrimitiveType<"integer">} [minDurationSeconds]
 * @param {ActionParam.PrimitiveType<"double">} [minSpreadBps]
 * @param {ActionParam.PrimitiveType<"integer">} [observationCount]
 * @param {ActionParam.PrimitiveType<"integer">} [signalCount]
 * @param {ActionParam.PrimitiveType<"string">} venuePair
 */
export interface recordMarketAnalysis extends ActionDefinition<recordMarketAnalysis.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'recordMarketAnalysis';
    description: 'Record a deterministic observed-market analysis. No future-return prediction, investment advice or execution.';
    displayName: 'Record Market Analysis';
    modifiedEntities: {
      MarketAnalysis: {
        created: true;
        modified: false;
      };
    };
    parameters: recordMarketAnalysis.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.record-market-analysis';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'record-market-analysis';

    signatures: recordMarketAnalysis.Signatures;
  };
  apiName: 'recordMarketAnalysis';
  type: 'action';
  unsanitizedApiName: 'record-market-analysis';
  osdkMetadata: typeof $osdkMetadata;
}

export const recordMarketAnalysis: recordMarketAnalysis = {
  apiName: 'recordMarketAnalysis',
  type: 'action',
  unsanitizedApiName: 'record-market-analysis',
  osdkMetadata: $osdkMetadata,
};
