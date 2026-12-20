import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace registerAllowlistEntry {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    addedAt: {
      description: undefined;
      displayName: 'AddedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    allowlistEntryId: {
      description: undefined;
      displayName: 'AllowlistEntryId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    asset: {
      description: undefined;
      displayName: 'Asset';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    evidenceRef: {
      description: undefined;
      displayName: 'EvidenceRef';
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
    status: {
      description: undefined;
      displayName: 'Status';
      multiplicity: false;
      nullable: false;
      type: 'string';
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
   * Record a Phase B venue or asset allowlist entry. Only active entries are usable; adding or removing entries stays with the owner and execution stays disabled.
   */
  export interface Params {
    readonly addedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly allowlistEntryId?: ActionParam.PrimitiveType<'string'> | null;

    readonly asset?: ActionParam.PrimitiveType<'string'> | null;

    readonly evidenceRef?: ActionParam.PrimitiveType<'string'> | null;

    readonly kind: ActionParam.PrimitiveType<'string'>;

    readonly status: ActionParam.PrimitiveType<'string'>;

    readonly venueId?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a Phase B venue or asset allowlist entry. Only active entries are usable; adding or removing entries stays with the owner and execution stays disabled.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: registerAllowlistEntry.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<registerAllowlistEntry.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a Phase B venue or asset allowlist entry. Only active entries are usable; adding or removing entries stays with the owner and execution stays disabled.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"timestamp">} [addedAt]
 * @param {ActionParam.PrimitiveType<"string">} [allowlistEntryId]
 * @param {ActionParam.PrimitiveType<"string">} [asset]
 * @param {ActionParam.PrimitiveType<"string">} [evidenceRef]
 * @param {ActionParam.PrimitiveType<"string">} kind
 * @param {ActionParam.PrimitiveType<"string">} status
 * @param {ActionParam.PrimitiveType<"string">} [venueId]
 */
export interface registerAllowlistEntry extends ActionDefinition<registerAllowlistEntry.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'registerAllowlistEntry';
    description: 'Record a Phase B venue or asset allowlist entry. Only active entries are usable; adding or removing entries stays with the owner and execution stays disabled.';
    displayName: 'Register Allowlist Entry';
    modifiedEntities: {
      AllowlistEntry: {
        created: true;
        modified: false;
      };
    };
    parameters: registerAllowlistEntry.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.register-allowlist-entry';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'register-allowlist-entry';

    signatures: registerAllowlistEntry.Signatures;
  };
  apiName: 'registerAllowlistEntry';
  type: 'action';
  unsanitizedApiName: 'register-allowlist-entry';
  osdkMetadata: typeof $osdkMetadata;
}

export const registerAllowlistEntry: registerAllowlistEntry = {
  apiName: 'registerAllowlistEntry',
  type: 'action',
  unsanitizedApiName: 'register-allowlist-entry',
  osdkMetadata: $osdkMetadata,
};
