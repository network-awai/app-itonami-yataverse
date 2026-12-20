import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace torokuLeakAlert {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    actionKind: {
      description: undefined;
      displayName: 'ActionKind';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    alertId: {
      description: undefined;
      displayName: 'AlertId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    createdAt: {
      description: undefined;
      displayName: 'CreatedAt';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    eventId: {
      description: undefined;
      displayName: 'EventId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    reason: {
      description: undefined;
      displayName: 'Reason';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    severity: {
      description: undefined;
      displayName: 'Severity';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    sha16: {
      description: undefined;
      displayName: 'Sha16';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Record a derived leak alert with severity and next response action.
   */
  export interface Params {
    readonly actionKind: ActionParam.PrimitiveType<'string'>;

    readonly alertId?: ActionParam.PrimitiveType<'string'> | null;

    readonly createdAt?: ActionParam.PrimitiveType<'string'> | null;

    readonly eventId?: ActionParam.PrimitiveType<'string'> | null;

    readonly reason?: ActionParam.PrimitiveType<'string'> | null;

    readonly severity: ActionParam.PrimitiveType<'string'>;

    readonly sha16?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a derived leak alert with severity and next response action.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: torokuLeakAlert.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<torokuLeakAlert.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a derived leak alert with severity and next response action.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} actionKind
 * @param {ActionParam.PrimitiveType<"string">} [alertId]
 * @param {ActionParam.PrimitiveType<"string">} [createdAt]
 * @param {ActionParam.PrimitiveType<"string">} [eventId]
 * @param {ActionParam.PrimitiveType<"string">} [reason]
 * @param {ActionParam.PrimitiveType<"string">} severity
 * @param {ActionParam.PrimitiveType<"string">} [sha16]
 */
export interface torokuLeakAlert extends ActionDefinition<torokuLeakAlert.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'torokuLeakAlert';
    description: 'Record a derived leak alert with severity and next response action.';
    displayName: 'Toroku Leak Alert';
    modifiedEntities: {
      LeakAlert: {
        created: true;
        modified: false;
      };
    };
    parameters: torokuLeakAlert.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.toroku-leak-alert';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'toroku-leak-alert';

    signatures: torokuLeakAlert.Signatures;
  };
  apiName: 'torokuLeakAlert';
  type: 'action';
  unsanitizedApiName: 'toroku-leak-alert';
  osdkMetadata: typeof $osdkMetadata;
}

export const torokuLeakAlert: torokuLeakAlert = {
  apiName: 'torokuLeakAlert',
  type: 'action',
  unsanitizedApiName: 'toroku-leak-alert',
  osdkMetadata: $osdkMetadata,
};
