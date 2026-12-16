import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace torokuTenchiSakuinBunkatsu {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    archiveBytes: {
      description: undefined;
      displayName: 'ArchiveBytes';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    bunkatsuId: {
      description: undefined;
      displayName: 'BunkatsuId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    entitiesCoveredCount: {
      description: undefined;
      displayName: 'EntitiesCoveredCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    hoshinId: {
      description: undefined;
      displayName: 'HoshinId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    kenshoStatus: {
      description: undefined;
      displayName: 'KenshoStatus';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    keyCount: {
      description: undefined;
      displayName: 'KeyCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    keyPrefixScope: {
      description: undefined;
      displayName: 'KeyPrefixScope';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    maxRangeReads: {
      description: undefined;
      displayName: 'MaxRangeReads';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    sakuinPackCid: {
      description: undefined;
      displayName: 'SakuinPackCid';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    sakuinRootCid: {
      description: undefined;
      displayName: 'SakuinRootCid';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    shardsCoveredCount: {
      description: undefined;
      displayName: 'ShardsCoveredCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    torokuJikoku: {
      description: undefined;
      displayName: 'TorokuJikoku';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
  };

  /**
   * Register a verified partitioned inverted index shard descriptor stored on Backblaze B2.
   */
  export interface Params {
    readonly archiveBytes?: ActionParam.PrimitiveType<'integer'> | null;

    readonly bunkatsuId?: ActionParam.PrimitiveType<'string'> | null;

    readonly entitiesCoveredCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly hoshinId?: ActionParam.PrimitiveType<'string'> | null;

    readonly kenshoStatus: ActionParam.PrimitiveType<'string'>;

    readonly keyCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly keyPrefixScope?: ActionParam.PrimitiveType<'string'> | null;

    readonly maxRangeReads?: ActionParam.PrimitiveType<'integer'> | null;

    readonly sakuinPackCid?: ActionParam.PrimitiveType<'string'> | null;

    readonly sakuinRootCid?: ActionParam.PrimitiveType<'string'> | null;

    readonly shardsCoveredCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly torokuJikoku?: ActionParam.PrimitiveType<'timestamp'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Register a verified partitioned inverted index shard descriptor stored on Backblaze B2.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: torokuTenchiSakuinBunkatsu.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<torokuTenchiSakuinBunkatsu.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Register a verified partitioned inverted index shard descriptor stored on Backblaze B2.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"integer">} [archiveBytes]
 * @param {ActionParam.PrimitiveType<"string">} [bunkatsuId]
 * @param {ActionParam.PrimitiveType<"integer">} [entitiesCoveredCount]
 * @param {ActionParam.PrimitiveType<"string">} [hoshinId]
 * @param {ActionParam.PrimitiveType<"string">} kenshoStatus
 * @param {ActionParam.PrimitiveType<"integer">} [keyCount]
 * @param {ActionParam.PrimitiveType<"string">} [keyPrefixScope]
 * @param {ActionParam.PrimitiveType<"integer">} [maxRangeReads]
 * @param {ActionParam.PrimitiveType<"string">} [sakuinPackCid]
 * @param {ActionParam.PrimitiveType<"string">} [sakuinRootCid]
 * @param {ActionParam.PrimitiveType<"integer">} [shardsCoveredCount]
 * @param {ActionParam.PrimitiveType<"timestamp">} [torokuJikoku]
 */
export interface torokuTenchiSakuinBunkatsu extends ActionDefinition<torokuTenchiSakuinBunkatsu.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'torokuTenchiSakuinBunkatsu';
    description: 'Register a verified partitioned inverted index shard descriptor stored on Backblaze B2.';
    displayName: 'Toroku Tenchi Sakuin Bunkatsu';
    modifiedEntities: {
      TenchiSakuinBunkatsu: {
        created: true;
        modified: false;
      };
    };
    parameters: torokuTenchiSakuinBunkatsu.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.toroku-tenchi-sakuin-bunkatsu';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'toroku-tenchi-sakuin-bunkatsu';

    signatures: torokuTenchiSakuinBunkatsu.Signatures;
  };
  apiName: 'torokuTenchiSakuinBunkatsu';
  type: 'action';
  unsanitizedApiName: 'toroku-tenchi-sakuin-bunkatsu';
  osdkMetadata: typeof $osdkMetadata;
}

export const torokuTenchiSakuinBunkatsu: torokuTenchiSakuinBunkatsu = {
  apiName: 'torokuTenchiSakuinBunkatsu',
  type: 'action',
  unsanitizedApiName: 'toroku-tenchi-sakuin-bunkatsu',
  osdkMetadata: $osdkMetadata,
};
