import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { AsshukuHoshin } from '../objects/AsshukuHoshin.js';

export namespace koushinAsshukuHoshin {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    autoTriggerEnabled: {
      description: undefined;
      displayName: 'AutoTriggerEnabled';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    compressionMode: {
      description: undefined;
      displayName: 'CompressionMode';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    groupCommitMaxBatch: {
      description: undefined;
      displayName: 'GroupCommitMaxBatch';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    hyodai: {
      description: undefined;
      displayName: 'Hyodai';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    indexPartitionMaxBytes: {
      description: undefined;
      displayName: 'IndexPartitionMaxBytes';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    kiseiId: {
      description: undefined;
      displayName: 'KiseiId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    kokaStatus: {
      description: undefined;
      displayName: 'KokaStatus';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    koushinJikoku: {
      description: undefined;
      displayName: 'KoushinJikoku';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    l0EdgeCacheBytes: {
      description: undefined;
      displayName: 'L0EdgeCacheBytes';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    maxDeltaChainK: {
      description: undefined;
      displayName: 'MaxDeltaChainK';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    maxPackBytes: {
      description: undefined;
      displayName: 'MaxPackBytes';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    objectToModifyParameter: {
      description: undefined;
      displayName: 'Modify object';
      multiplicity: false;
      nullable: false;
      type: ActionMetadata.DataType.Object<AsshukuHoshin>;
    };
    singleZstdFrameRequired: {
      description: undefined;
      displayName: 'SingleZstdFrameRequired';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    storageBackend: {
      description: undefined;
      displayName: 'StorageBackend';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    taishoDomain: {
      description: undefined;
      displayName: 'TaishoDomain';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Update thresholds or lifecycle status on an existing AsshukuHoshin compaction policy.
   */
  export interface Params {
    readonly autoTriggerEnabled?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly compressionMode?: ActionParam.PrimitiveType<'string'> | null;

    readonly groupCommitMaxBatch?: ActionParam.PrimitiveType<'integer'> | null;

    readonly hyodai?: ActionParam.PrimitiveType<'string'> | null;

    readonly indexPartitionMaxBytes?: ActionParam.PrimitiveType<'integer'> | null;

    readonly kiseiId?: ActionParam.PrimitiveType<'string'> | null;

    readonly kokaStatus: ActionParam.PrimitiveType<'string'>;

    readonly koushinJikoku?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly l0EdgeCacheBytes?: ActionParam.PrimitiveType<'integer'> | null;

    readonly maxDeltaChainK?: ActionParam.PrimitiveType<'integer'> | null;

    readonly maxPackBytes?: ActionParam.PrimitiveType<'integer'> | null;

    readonly objectToModifyParameter: ActionParam.ObjectType<AsshukuHoshin>;

    readonly singleZstdFrameRequired?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly storageBackend?: ActionParam.PrimitiveType<'string'> | null;

    readonly taishoDomain?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Update thresholds or lifecycle status on an existing AsshukuHoshin compaction policy.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: koushinAsshukuHoshin.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<koushinAsshukuHoshin.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Update thresholds or lifecycle status on an existing AsshukuHoshin compaction policy.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"boolean">} [autoTriggerEnabled]
 * @param {ActionParam.PrimitiveType<"string">} [compressionMode]
 * @param {ActionParam.PrimitiveType<"integer">} [groupCommitMaxBatch]
 * @param {ActionParam.PrimitiveType<"string">} [hyodai]
 * @param {ActionParam.PrimitiveType<"integer">} [indexPartitionMaxBytes]
 * @param {ActionParam.PrimitiveType<"string">} [kiseiId]
 * @param {ActionParam.PrimitiveType<"string">} kokaStatus
 * @param {ActionParam.PrimitiveType<"timestamp">} [koushinJikoku]
 * @param {ActionParam.PrimitiveType<"integer">} [l0EdgeCacheBytes]
 * @param {ActionParam.PrimitiveType<"integer">} [maxDeltaChainK]
 * @param {ActionParam.PrimitiveType<"integer">} [maxPackBytes]
 * @param {ActionParam.ObjectType<AsshukuHoshin>} objectToModifyParameter
 * @param {ActionParam.PrimitiveType<"boolean">} [singleZstdFrameRequired]
 * @param {ActionParam.PrimitiveType<"string">} [storageBackend]
 * @param {ActionParam.PrimitiveType<"string">} [taishoDomain]
 */
export interface koushinAsshukuHoshin extends ActionDefinition<koushinAsshukuHoshin.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'koushinAsshukuHoshin';
    description: 'Update thresholds or lifecycle status on an existing AsshukuHoshin compaction policy.';
    displayName: 'Koushin Asshuku Hoshin';
    modifiedEntities: {
      AsshukuHoshin: {
        created: false;
        modified: true;
      };
    };
    parameters: koushinAsshukuHoshin.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.koushin-asshuku-hoshin';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'koushin-asshuku-hoshin';

    signatures: koushinAsshukuHoshin.Signatures;
  };
  apiName: 'koushinAsshukuHoshin';
  type: 'action';
  unsanitizedApiName: 'koushin-asshuku-hoshin';
  osdkMetadata: typeof $osdkMetadata;
}

export const koushinAsshukuHoshin: koushinAsshukuHoshin = {
  apiName: 'koushinAsshukuHoshin',
  type: 'action',
  unsanitizedApiName: 'koushin-asshuku-hoshin',
  osdkMetadata: $osdkMetadata,
};
