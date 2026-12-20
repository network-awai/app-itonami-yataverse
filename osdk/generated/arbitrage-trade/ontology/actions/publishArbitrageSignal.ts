import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace publishArbitrageSignal {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    asset: {
      description: undefined;
      displayName: 'Asset';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    durationSeconds: {
      description: undefined;
      displayName: 'DurationSeconds';
      multiplicity: false;
      nullable: true;
      type: 'integer';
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
    opportunityId: {
      description: undefined;
      displayName: 'OpportunityId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    paperPnl: {
      description: undefined;
      displayName: 'PaperPnl';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    publishedAt: {
      description: undefined;
      displayName: 'PublishedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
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
    spreadBps: {
      description: undefined;
      displayName: 'SpreadBps';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    status: {
      description: undefined;
      displayName: 'Status';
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
   * Proposal-only signal publication. The action fixes execution to none and keeps executionEnabled false.
   */
  export interface Params {
    readonly asset?: ActionParam.PrimitiveType<'string'> | null;

    readonly durationSeconds?: ActionParam.PrimitiveType<'integer'> | null;

    readonly evidenceRefs?: ActionParam.PrimitiveType<'string'> | null;

    readonly feeAssumptionBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly opportunityId?: ActionParam.PrimitiveType<'string'> | null;

    readonly paperPnl?: ActionParam.PrimitiveType<'double'> | null;

    readonly publishedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly signalId?: ActionParam.PrimitiveType<'string'> | null;

    readonly slippageAssumptionBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly spreadBps?: ActionParam.PrimitiveType<'double'> | null;

    readonly status: ActionParam.PrimitiveType<'string'>;

    readonly venuePair?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Proposal-only signal publication. The action fixes execution to none and keeps executionEnabled false.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: publishArbitrageSignal.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<publishArbitrageSignal.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Proposal-only signal publication. The action fixes execution to none and keeps executionEnabled false.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [asset]
 * @param {ActionParam.PrimitiveType<"integer">} [durationSeconds]
 * @param {ActionParam.PrimitiveType<"string">} [evidenceRefs]
 * @param {ActionParam.PrimitiveType<"double">} [feeAssumptionBps]
 * @param {ActionParam.PrimitiveType<"string">} [opportunityId]
 * @param {ActionParam.PrimitiveType<"double">} [paperPnl]
 * @param {ActionParam.PrimitiveType<"timestamp">} [publishedAt]
 * @param {ActionParam.PrimitiveType<"string">} [signalId]
 * @param {ActionParam.PrimitiveType<"double">} [slippageAssumptionBps]
 * @param {ActionParam.PrimitiveType<"double">} [spreadBps]
 * @param {ActionParam.PrimitiveType<"string">} status
 * @param {ActionParam.PrimitiveType<"string">} [venuePair]
 */
export interface publishArbitrageSignal extends ActionDefinition<publishArbitrageSignal.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'publishArbitrageSignal';
    description: 'Proposal-only signal publication. The action fixes execution to none and keeps executionEnabled false.';
    displayName: 'Publish Arbitrage Signal';
    modifiedEntities: {
      ArbitrageSignal: {
        created: true;
        modified: false;
      };
    };
    parameters: publishArbitrageSignal.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.publish-arbitrage-signal';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'publish-arbitrage-signal';

    signatures: publishArbitrageSignal.Signatures;
  };
  apiName: 'publishArbitrageSignal';
  type: 'action';
  unsanitizedApiName: 'publish-arbitrage-signal';
  osdkMetadata: typeof $osdkMetadata;
}

export const publishArbitrageSignal: publishArbitrageSignal = {
  apiName: 'publishArbitrageSignal',
  type: 'action',
  unsanitizedApiName: 'publish-arbitrage-signal',
  osdkMetadata: $osdkMetadata,
};
