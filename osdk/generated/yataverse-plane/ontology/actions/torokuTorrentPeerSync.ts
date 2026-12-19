import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace torokuTorrentPeerSync {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    blockCount: {
      description: undefined;
      displayName: 'BlockCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    chunkBytes: {
      description: undefined;
      displayName: 'ChunkBytes';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    executorKind: {
      description: undefined;
      displayName: 'ExecutorKind';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    homeIpExposedToOrigin: {
      description: undefined;
      displayName: 'HomeIpExposedToOrigin';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    infoHash: {
      description: undefined;
      displayName: 'InfoHash';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    jikkoJikoku: {
      description: undefined;
      displayName: 'JikkoJikoku';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    localPayloadTransit: {
      description: undefined;
      displayName: 'LocalPayloadTransit';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    magnet: {
      description: undefined;
      displayName: 'Magnet';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    manifestCid: {
      description: undefined;
      displayName: 'ManifestCid';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    pinTarget: {
      description: undefined;
      displayName: 'PinTarget';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    r2Used: {
      description: undefined;
      displayName: 'R2Used';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    selectedFiles: {
      description: undefined;
      displayName: 'SelectedFiles';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    syncId: {
      description: undefined;
      displayName: 'SyncId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    syncStatus: {
      description: undefined;
      displayName: 'SyncStatus';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    totalBytes: {
      description: undefined;
      displayName: 'TotalBytes';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
  };

  /**
   * Record a Container webseed sync and its B2 pin result without plaintext or secret material.
   */
  export interface Params {
    readonly blockCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly chunkBytes?: ActionParam.PrimitiveType<'integer'> | null;

    readonly executorKind: ActionParam.PrimitiveType<'string'>;

    readonly homeIpExposedToOrigin?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly infoHash?: ActionParam.PrimitiveType<'string'> | null;

    readonly jikkoJikoku?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly localPayloadTransit?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly magnet?: ActionParam.PrimitiveType<'string'> | null;

    readonly manifestCid?: ActionParam.PrimitiveType<'string'> | null;

    readonly pinTarget: ActionParam.PrimitiveType<'string'>;

    readonly r2Used?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly selectedFiles?: ActionParam.PrimitiveType<'string'> | null;

    readonly syncId?: ActionParam.PrimitiveType<'string'> | null;

    readonly syncStatus: ActionParam.PrimitiveType<'string'>;

    readonly totalBytes?: ActionParam.PrimitiveType<'integer'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a Container webseed sync and its B2 pin result without plaintext or secret material.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: torokuTorrentPeerSync.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<torokuTorrentPeerSync.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a Container webseed sync and its B2 pin result without plaintext or secret material.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"integer">} [blockCount]
 * @param {ActionParam.PrimitiveType<"integer">} [chunkBytes]
 * @param {ActionParam.PrimitiveType<"string">} executorKind
 * @param {ActionParam.PrimitiveType<"boolean">} [homeIpExposedToOrigin]
 * @param {ActionParam.PrimitiveType<"string">} [infoHash]
 * @param {ActionParam.PrimitiveType<"timestamp">} [jikkoJikoku]
 * @param {ActionParam.PrimitiveType<"boolean">} [localPayloadTransit]
 * @param {ActionParam.PrimitiveType<"string">} [magnet]
 * @param {ActionParam.PrimitiveType<"string">} [manifestCid]
 * @param {ActionParam.PrimitiveType<"string">} pinTarget
 * @param {ActionParam.PrimitiveType<"boolean">} [r2Used]
 * @param {ActionParam.PrimitiveType<"string">} [selectedFiles]
 * @param {ActionParam.PrimitiveType<"string">} [syncId]
 * @param {ActionParam.PrimitiveType<"string">} syncStatus
 * @param {ActionParam.PrimitiveType<"integer">} [totalBytes]
 */
export interface torokuTorrentPeerSync extends ActionDefinition<torokuTorrentPeerSync.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'torokuTorrentPeerSync';
    description: 'Record a Container webseed sync and its B2 pin result without plaintext or secret material.';
    displayName: 'Toroku Torrent Peer Sync';
    modifiedEntities: {
      TorrentPeerSync: {
        created: true;
        modified: false;
      };
    };
    parameters: torokuTorrentPeerSync.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.toroku-torrent-peer-sync';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'toroku-torrent-peer-sync';

    signatures: torokuTorrentPeerSync.Signatures;
  };
  apiName: 'torokuTorrentPeerSync';
  type: 'action';
  unsanitizedApiName: 'toroku-torrent-peer-sync';
  osdkMetadata: typeof $osdkMetadata;
}

export const torokuTorrentPeerSync: torokuTorrentPeerSync = {
  apiName: 'torokuTorrentPeerSync',
  type: 'action',
  unsanitizedApiName: 'toroku-torrent-peer-sync',
  osdkMetadata: $osdkMetadata,
};
