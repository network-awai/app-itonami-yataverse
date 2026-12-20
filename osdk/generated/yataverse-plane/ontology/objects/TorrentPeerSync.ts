import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type {
  PropertyKeys as $PropertyKeys,
  ObjectTypeDefinition as $ObjectTypeDefinition,
  ObjectMetadata as $ObjectMetadata,
} from '@osdk/client';
import type {
  ObjectSet as $ObjectSet,
  Osdk as $Osdk,
  OsdkObject as $OsdkObject,
  PropertyValueWireToClient as $PropType,
  SingleLinkAccessor as $SingleLinkAccessor,
} from '@osdk/client';

export namespace TorrentPeerSync {
  export type PropertyKeys =
    | 'blockCount'
    | 'chunkBytes'
    | 'executorKind'
    | 'homeIpExposedToOrigin'
    | 'infoHash'
    | 'jikkoJikoku'
    | 'localPayloadTransit'
    | 'magnet'
    | 'manifestCid'
    | 'pinTarget'
    | 'r2Used'
    | 'selectedFiles'
    | 'syncId'
    | 'syncStatus'
    | 'totalBytes';

  export type Links = {};

  export interface Props {
    /**
     *   display name: 'BlockCount'
     */
    readonly blockCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'ChunkBytes'
     */
    readonly chunkBytes: $PropType['integer'] | undefined;
    /**
     *   display name: 'ExecutorKind'
     */
    readonly executorKind: $PropType['string'] | undefined;
    /**
     *   display name: 'HomeIpExposedToOrigin'
     */
    readonly homeIpExposedToOrigin: $PropType['boolean'] | undefined;
    /**
     *   display name: 'InfoHash'
     */
    readonly infoHash: $PropType['string'] | undefined;
    /**
     *   display name: 'JikkoJikoku'
     */
    readonly jikkoJikoku: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'LocalPayloadTransit'
     */
    readonly localPayloadTransit: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Magnet'
     */
    readonly magnet: $PropType['string'] | undefined;
    /**
     *   display name: 'ManifestCid'
     */
    readonly manifestCid: $PropType['string'] | undefined;
    /**
     *   display name: 'PinTarget'
     */
    readonly pinTarget: $PropType['string'] | undefined;
    /**
     *   display name: 'R2Used'
     */
    readonly r2Used: $PropType['boolean'] | undefined;
    /**
     *   display name: 'SelectedFiles'
     */
    readonly selectedFiles: $PropType['string'] | undefined;
    /**
     *   display name: 'SyncId'
     */
    readonly syncId: $PropType['string'];
    /**
     *   display name: 'SyncStatus'
     */
    readonly syncStatus: $PropType['string'] | undefined;
    /**
     *   display name: 'TotalBytes'
     */
    readonly totalBytes: $PropType['integer'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<TorrentPeerSync, TorrentPeerSync.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TorrentPeerSync.Props = keyof TorrentPeerSync.Props,
  > = $Osdk.Instance<TorrentPeerSync, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TorrentPeerSync.Props = keyof TorrentPeerSync.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface TorrentPeerSync extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'TorrentPeerSync';
  primaryKeyApiName: 'syncId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: TorrentPeerSync.ObjectSet;
    props: TorrentPeerSync.Props;
    linksType: TorrentPeerSync.Links;
    strictProps: TorrentPeerSync.StrictProps;
    requiredProps: 'syncId';
    apiName: 'TorrentPeerSync';
    description: 'Cloudflare Container webseed torrent sync record: infohash, manifest CID and pin target, with no plaintext or key material.';
    displayName: 'Torrent Peer Sync';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {};
    pluralDisplayName: 'Torrent Peer Syncs';
    primaryKeyApiName: 'syncId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'BlockCount'
       */
      blockCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'ChunkBytes'
       */
      chunkBytes: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutorKind'
       */
      executorKind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'HomeIpExposedToOrigin'
       */
      homeIpExposedToOrigin: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'InfoHash'
       */
      infoHash: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'JikkoJikoku'
       */
      jikkoJikoku: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'LocalPayloadTransit'
       */
      localPayloadTransit: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Magnet'
       */
      magnet: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ManifestCid'
       */
      manifestCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'PinTarget'
       */
      pinTarget: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'R2Used'
       */
      r2Used: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'SelectedFiles'
       */
      selectedFiles: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SyncId'
       */
      syncId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'SyncStatus'
       */
      syncStatus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'TotalBytes'
       */
      totalBytes: $PropertyDef<'integer', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.TorrentPeerSync';
    status: 'ACTIVE';
    titleProperty: 'infoHash';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const TorrentPeerSync = {
  type: 'object',
  apiName: 'TorrentPeerSync',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'syncId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.TorrentPeerSync',
  },
} satisfies TorrentPeerSync & { internalDoNotUseMetadata: { rid: string } } as TorrentPeerSync;
