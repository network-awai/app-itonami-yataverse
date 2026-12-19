import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace torokuWatchProbe {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    breaches: {
      description: undefined;
      displayName: 'Breaches';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    leakCount: {
      description: undefined;
      displayName: 'LeakCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    probedAt: {
      description: undefined;
      displayName: 'ProbedAt';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    sha16: {
      description: undefined;
      displayName: 'Sha16';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    status: {
      description: undefined;
      displayName: 'Status';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * Record a sha16-keyed watchlist probe result. The raw address never enters the ledger.
   */
  export interface Params {
    readonly breaches?: ActionParam.PrimitiveType<'string'> | null;

    readonly leakCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly probedAt?: ActionParam.PrimitiveType<'string'> | null;

    readonly sha16?: ActionParam.PrimitiveType<'string'> | null;

    readonly status: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a sha16-keyed watchlist probe result. The raw address never enters the ledger.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: torokuWatchProbe.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<torokuWatchProbe.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a sha16-keyed watchlist probe result. The raw address never enters the ledger.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [breaches]
 * @param {ActionParam.PrimitiveType<"integer">} [leakCount]
 * @param {ActionParam.PrimitiveType<"string">} [probedAt]
 * @param {ActionParam.PrimitiveType<"string">} [sha16]
 * @param {ActionParam.PrimitiveType<"string">} status
 */
export interface torokuWatchProbe extends ActionDefinition<torokuWatchProbe.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'torokuWatchProbe';
    description: 'Record a sha16-keyed watchlist probe result. The raw address never enters the ledger.';
    displayName: 'Toroku Watch Probe';
    modifiedEntities: {
      WatchProbe: {
        created: true;
        modified: false;
      };
    };
    parameters: torokuWatchProbe.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.toroku-watch-probe';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'toroku-watch-probe';

    signatures: torokuWatchProbe.Signatures;
  };
  apiName: 'torokuWatchProbe';
  type: 'action';
  unsanitizedApiName: 'toroku-watch-probe';
  osdkMetadata: typeof $osdkMetadata;
}

export const torokuWatchProbe: torokuWatchProbe = {
  apiName: 'torokuWatchProbe',
  type: 'action',
  unsanitizedApiName: 'toroku-watch-probe',
  osdkMetadata: $osdkMetadata,
};
