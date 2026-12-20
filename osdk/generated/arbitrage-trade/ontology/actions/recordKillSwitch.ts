import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace recordKillSwitch {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    changedAt: {
      description: undefined;
      displayName: 'ChangedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    changedBy: {
      description: undefined;
      displayName: 'ChangedBy';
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
    reason: {
      description: undefined;
      displayName: 'Reason';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    scope: {
      description: undefined;
      displayName: 'Scope';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    state: {
      description: undefined;
      displayName: 'State';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * Record a Phase B kill switch state. Engaged (off) is the default. Releasing it requires an owner decision and remains outside agent automation.
   */
  export interface Params {
    readonly changedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly changedBy?: ActionParam.PrimitiveType<'string'> | null;

    readonly killSwitchId?: ActionParam.PrimitiveType<'string'> | null;

    readonly reason?: ActionParam.PrimitiveType<'string'> | null;

    readonly scope?: ActionParam.PrimitiveType<'string'> | null;

    readonly state: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a Phase B kill switch state. Engaged (off) is the default. Releasing it requires an owner decision and remains outside agent automation.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: recordKillSwitch.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<recordKillSwitch.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a Phase B kill switch state. Engaged (off) is the default. Releasing it requires an owner decision and remains outside agent automation.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"timestamp">} [changedAt]
 * @param {ActionParam.PrimitiveType<"string">} [changedBy]
 * @param {ActionParam.PrimitiveType<"string">} [killSwitchId]
 * @param {ActionParam.PrimitiveType<"string">} [reason]
 * @param {ActionParam.PrimitiveType<"string">} [scope]
 * @param {ActionParam.PrimitiveType<"string">} state
 */
export interface recordKillSwitch extends ActionDefinition<recordKillSwitch.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'recordKillSwitch';
    description: 'Record a Phase B kill switch state. Engaged (off) is the default. Releasing it requires an owner decision and remains outside agent automation.';
    displayName: 'Record Kill Switch';
    modifiedEntities: {
      KillSwitch: {
        created: true;
        modified: false;
      };
    };
    parameters: recordKillSwitch.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.record-kill-switch';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'record-kill-switch';

    signatures: recordKillSwitch.Signatures;
  };
  apiName: 'recordKillSwitch';
  type: 'action';
  unsanitizedApiName: 'record-kill-switch';
  osdkMetadata: typeof $osdkMetadata;
}

export const recordKillSwitch: recordKillSwitch = {
  apiName: 'recordKillSwitch',
  type: 'action',
  unsanitizedApiName: 'record-kill-switch',
  osdkMetadata: $osdkMetadata,
};
