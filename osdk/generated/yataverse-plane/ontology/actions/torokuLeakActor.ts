import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace torokuLeakActor {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    actorId: {
      description: undefined;
      displayName: 'ActorId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    darkEventCount: {
      description: undefined;
      displayName: 'DarkEventCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    displayName: {
      description: undefined;
      displayName: 'DisplayName';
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
    firstSeenAt: {
      description: undefined;
      displayName: 'FirstSeenAt';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    kind: {
      description: undefined;
      displayName: 'Kind';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    lastSeenAt: {
      description: undefined;
      displayName: 'LastSeenAt';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    primarySource: {
      description: undefined;
      displayName: 'PrimarySource';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Register an attribution-derived leak actor rollup.
   */
  export interface Params {
    readonly actorId?: ActionParam.PrimitiveType<'string'> | null;

    readonly darkEventCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly displayName?: ActionParam.PrimitiveType<'string'> | null;

    readonly eventCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly firstSeenAt?: ActionParam.PrimitiveType<'string'> | null;

    readonly kind: ActionParam.PrimitiveType<'string'>;

    readonly lastSeenAt?: ActionParam.PrimitiveType<'string'> | null;

    readonly primarySource?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Register an attribution-derived leak actor rollup.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: torokuLeakActor.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<torokuLeakActor.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Register an attribution-derived leak actor rollup.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [actorId]
 * @param {ActionParam.PrimitiveType<"integer">} [darkEventCount]
 * @param {ActionParam.PrimitiveType<"string">} [displayName]
 * @param {ActionParam.PrimitiveType<"integer">} [eventCount]
 * @param {ActionParam.PrimitiveType<"string">} [firstSeenAt]
 * @param {ActionParam.PrimitiveType<"string">} kind
 * @param {ActionParam.PrimitiveType<"string">} [lastSeenAt]
 * @param {ActionParam.PrimitiveType<"string">} [primarySource]
 */
export interface torokuLeakActor extends ActionDefinition<torokuLeakActor.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'torokuLeakActor';
    description: 'Register an attribution-derived leak actor rollup.';
    displayName: 'Toroku Leak Actor';
    modifiedEntities: {
      LeakActor: {
        created: true;
        modified: false;
      };
    };
    parameters: torokuLeakActor.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.toroku-leak-actor';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'toroku-leak-actor';

    signatures: torokuLeakActor.Signatures;
  };
  apiName: 'torokuLeakActor';
  type: 'action';
  unsanitizedApiName: 'toroku-leak-actor';
  osdkMetadata: typeof $osdkMetadata;
}

export const torokuLeakActor: torokuLeakActor = {
  apiName: 'torokuLeakActor',
  type: 'action',
  unsanitizedApiName: 'toroku-leak-actor',
  osdkMetadata: $osdkMetadata,
};
