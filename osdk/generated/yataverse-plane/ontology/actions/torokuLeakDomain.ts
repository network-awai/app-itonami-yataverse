import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace torokuLeakDomain {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    domain: {
      description: undefined;
      displayName: 'Domain';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    domainId: {
      description: undefined;
      displayName: 'DomainId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    eventCount: {
      description: undefined;
      displayName: 'EventCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    firstBreachDate: {
      description: undefined;
      displayName: 'FirstBreachDate';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    latestAddedDate: {
      description: undefined;
      displayName: 'LatestAddedDate';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    sources: {
      description: undefined;
      displayName: 'Sources';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    surfaces: {
      description: undefined;
      displayName: 'Surfaces';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Register an affected-domain rollup across leak sources.
   */
  export interface Params {
    readonly domain?: ActionParam.PrimitiveType<'string'> | null;

    readonly domainId?: ActionParam.PrimitiveType<'string'> | null;

    readonly eventCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly firstBreachDate?: ActionParam.PrimitiveType<'string'> | null;

    readonly latestAddedDate?: ActionParam.PrimitiveType<'string'> | null;

    readonly sources?: ActionParam.PrimitiveType<'string'> | null;

    readonly surfaces?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Register an affected-domain rollup across leak sources.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: torokuLeakDomain.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<torokuLeakDomain.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Register an affected-domain rollup across leak sources.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [domain]
 * @param {ActionParam.PrimitiveType<"string">} [domainId]
 * @param {ActionParam.PrimitiveType<"integer">} [eventCount]
 * @param {ActionParam.PrimitiveType<"string">} [firstBreachDate]
 * @param {ActionParam.PrimitiveType<"string">} [latestAddedDate]
 * @param {ActionParam.PrimitiveType<"string">} [sources]
 * @param {ActionParam.PrimitiveType<"string">} [surfaces]
 */
export interface torokuLeakDomain extends ActionDefinition<torokuLeakDomain.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'torokuLeakDomain';
    description: 'Register an affected-domain rollup across leak sources.';
    displayName: 'Toroku Leak Domain';
    modifiedEntities: {
      LeakDomain: {
        created: true;
        modified: false;
      };
    };
    parameters: torokuLeakDomain.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.toroku-leak-domain';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'toroku-leak-domain';

    signatures: torokuLeakDomain.Signatures;
  };
  apiName: 'torokuLeakDomain';
  type: 'action';
  unsanitizedApiName: 'toroku-leak-domain';
  osdkMetadata: typeof $osdkMetadata;
}

export const torokuLeakDomain: torokuLeakDomain = {
  apiName: 'torokuLeakDomain',
  type: 'action',
  unsanitizedApiName: 'toroku-leak-domain',
  osdkMetadata: $osdkMetadata,
};
