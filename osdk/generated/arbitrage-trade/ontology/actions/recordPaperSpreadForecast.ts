import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace recordPaperSpreadForecast {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    asset: {
      description: undefined;
      displayName: 'Asset';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    assumptions: {
      description: undefined;
      displayName: 'Assumptions';
      multiplicity: false;
      nullable: true;
      type: 'string';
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
    feeAssumptionBps: {
      description: undefined;
      displayName: 'FeeAssumptionBps';
      multiplicity: false;
      nullable: true;
      type: 'double';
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
    inputsDigest: {
      description: undefined;
      displayName: 'InputsDigest';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    netSpreadBps: {
      description: undefined;
      displayName: 'NetSpreadBps';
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
    observedDurationSeconds: {
      description: undefined;
      displayName: 'ObservedDurationSeconds';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    paperForecastId: {
      description: undefined;
      displayName: 'PaperForecastId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    persistenceEstimate: {
      description: undefined;
      displayName: 'PersistenceEstimate';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    persistenceHorizonSeconds: {
      description: undefined;
      displayName: 'PersistenceHorizonSeconds';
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
    signalId: {
      description: undefined;
      displayName: 'SignalId';
      multiplicity: false;
      nullable: false;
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
      nullable: false;
      type: 'string';
    };
    venuePair: {
      description: undefined;
      displayName: 'VenuePair';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Record a paper-only persistence estimate with explicit assumptions and evidence. It is not a market-price prediction or expected profit.
   */
  export interface Params {
    readonly asset?: ActionParam.PrimitiveType<'string'> | null;

    readonly assumptions?: ActionParam.PrimitiveType<'string'> | null;

    readonly comparableKnownCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly comparableRatio?: ActionParam.PrimitiveType<'double'> | null;

    readonly evidenceRefs?: ActionParam.PrimitiveType<'string'> | null;

    readonly feeAssumptionBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly freshKnownCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly freshRatio?: ActionParam.PrimitiveType<'double'> | null;

    readonly inputsDigest?: ActionParam.PrimitiveType<'string'> | null;

    readonly netSpreadBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly observationCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly observedDurationSeconds?: ActionParam.PrimitiveType<'integer'> | null;

    readonly paperForecastId?: ActionParam.PrimitiveType<'string'> | null;

    readonly persistenceEstimate?: ActionParam.PrimitiveType<'double'> | null;

    readonly persistenceHorizonSeconds?: ActionParam.PrimitiveType<'integer'> | null;

    readonly signalCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly signalId: ActionParam.PrimitiveType<'string'>;

    readonly slippageAssumptionBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly tradeDesignId: ActionParam.PrimitiveType<'string'>;

    readonly venuePair?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a paper-only persistence estimate with explicit assumptions and evidence. It is not a market-price prediction or expected profit.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: recordPaperSpreadForecast.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<recordPaperSpreadForecast.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a paper-only persistence estimate with explicit assumptions and evidence. It is not a market-price prediction or expected profit.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [asset]
 * @param {ActionParam.PrimitiveType<"string">} [assumptions]
 * @param {ActionParam.PrimitiveType<"integer">} [comparableKnownCount]
 * @param {ActionParam.PrimitiveType<"double">} [comparableRatio]
 * @param {ActionParam.PrimitiveType<"string">} [evidenceRefs]
 * @param {ActionParam.PrimitiveType<"double">} [feeAssumptionBps]
 * @param {ActionParam.PrimitiveType<"integer">} [freshKnownCount]
 * @param {ActionParam.PrimitiveType<"double">} [freshRatio]
 * @param {ActionParam.PrimitiveType<"string">} [inputsDigest]
 * @param {ActionParam.PrimitiveType<"double">} [netSpreadBps]
 * @param {ActionParam.PrimitiveType<"integer">} [observationCount]
 * @param {ActionParam.PrimitiveType<"integer">} [observedDurationSeconds]
 * @param {ActionParam.PrimitiveType<"string">} [paperForecastId]
 * @param {ActionParam.PrimitiveType<"double">} [persistenceEstimate]
 * @param {ActionParam.PrimitiveType<"integer">} [persistenceHorizonSeconds]
 * @param {ActionParam.PrimitiveType<"integer">} [signalCount]
 * @param {ActionParam.PrimitiveType<"string">} signalId
 * @param {ActionParam.PrimitiveType<"double">} [slippageAssumptionBps]
 * @param {ActionParam.PrimitiveType<"string">} tradeDesignId
 * @param {ActionParam.PrimitiveType<"string">} [venuePair]
 */
export interface recordPaperSpreadForecast extends ActionDefinition<recordPaperSpreadForecast.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'recordPaperSpreadForecast';
    description: 'Record a paper-only persistence estimate with explicit assumptions and evidence. It is not a market-price prediction or expected profit.';
    displayName: 'Record Paper Spread Forecast';
    modifiedEntities: {
      PaperSpreadForecast: {
        created: true;
        modified: false;
      };
    };
    parameters: recordPaperSpreadForecast.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.record-paper-spread-forecast';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'record-paper-spread-forecast';

    signatures: recordPaperSpreadForecast.Signatures;
  };
  apiName: 'recordPaperSpreadForecast';
  type: 'action';
  unsanitizedApiName: 'record-paper-spread-forecast';
  osdkMetadata: typeof $osdkMetadata;
}

export const recordPaperSpreadForecast: recordPaperSpreadForecast = {
  apiName: 'recordPaperSpreadForecast',
  type: 'action',
  unsanitizedApiName: 'record-paper-spread-forecast',
  osdkMetadata: $osdkMetadata,
};
