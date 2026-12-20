import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { AsshukuJikko } from './AsshukuJikko.js';
import type { HozenKisei } from './HozenKisei.js';
import type { TenchiSakuinBunkatsu } from './TenchiSakuinBunkatsu.js';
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

export namespace AsshukuHoshin {
  export type PropertyKeys =
    | 'autoTriggerEnabled'
    | 'compressionMode'
    | 'groupCommitMaxBatch'
    | 'hoshinId'
    | 'hyodai'
    | 'indexPartitionMaxBytes'
    | 'kiseiId'
    | 'kokaStatus'
    | 'koushinJikoku'
    | 'l0EdgeCacheBytes'
    | 'maxDeltaChainK'
    | 'maxPackBytes'
    | 'singleZstdFrameRequired'
    | 'storageBackend'
    | 'taishoDomain';

  export interface Links {
    readonly jikkoIchiran: AsshukuJikko.ObjectSet;
    readonly kisei: $SingleLinkAccessor<HozenKisei>;
    readonly sakuinIchiran: TenchiSakuinBunkatsu.ObjectSet;
  }

  export interface Props {
    /**
     *   display name: 'AutoTriggerEnabled'
     */
    readonly autoTriggerEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'CompressionMode'
     */
    readonly compressionMode: $PropType['string'] | undefined;
    /**
     *   display name: 'GroupCommitMaxBatch'
     */
    readonly groupCommitMaxBatch: $PropType['integer'] | undefined;
    /**
     *   display name: 'HoshinId'
     */
    readonly hoshinId: $PropType['string'];
    /**
     *   display name: 'Hyodai'
     */
    readonly hyodai: $PropType['string'] | undefined;
    /**
     *   display name: 'IndexPartitionMaxBytes'
     */
    readonly indexPartitionMaxBytes: $PropType['integer'] | undefined;
    /**
     *   display name: 'KiseiId'
     */
    readonly kiseiId: $PropType['string'] | undefined;
    /**
     *   display name: 'KokaStatus'
     */
    readonly kokaStatus: $PropType['string'] | undefined;
    /**
     *   display name: 'KoushinJikoku'
     */
    readonly koushinJikoku: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'L0EdgeCacheBytes'
     */
    readonly l0EdgeCacheBytes: $PropType['integer'] | undefined;
    /**
     *   display name: 'MaxDeltaChainK'
     */
    readonly maxDeltaChainK: $PropType['integer'] | undefined;
    /**
     *   display name: 'MaxPackBytes'
     */
    readonly maxPackBytes: $PropType['integer'] | undefined;
    /**
     *   display name: 'SingleZstdFrameRequired'
     */
    readonly singleZstdFrameRequired: $PropType['boolean'] | undefined;
    /**
     *   display name: 'StorageBackend'
     */
    readonly storageBackend: $PropType['string'] | undefined;
    /**
     *   display name: 'TaishoDomain'
     */
    readonly taishoDomain: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<AsshukuHoshin, AsshukuHoshin.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof AsshukuHoshin.Props = keyof AsshukuHoshin.Props,
  > = $Osdk.Instance<AsshukuHoshin, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof AsshukuHoshin.Props = keyof AsshukuHoshin.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface AsshukuHoshin extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'AsshukuHoshin';
  primaryKeyApiName: 'hoshinId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: AsshukuHoshin.ObjectSet;
    props: AsshukuHoshin.Props;
    linksType: AsshukuHoshin.Links;
    strictProps: AsshukuHoshin.StrictProps;
    requiredProps: 'hoshinId';
    apiName: 'AsshukuHoshin';
    description: 'Auto-pack and tiered compaction policy for snapshot/v2 branches on Backblaze B2 (K <= 16, 0 DO).';
    displayName: 'Asshuku Hoshin';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      jikkoIchiran: $ObjectMetadata.Link<AsshukuJikko, true>;
      kisei: $ObjectMetadata.Link<HozenKisei, false>;
      sakuinIchiran: $ObjectMetadata.Link<TenchiSakuinBunkatsu, true>;
    };
    pluralDisplayName: 'Asshuku Hoshin';
    primaryKeyApiName: 'hoshinId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'AutoTriggerEnabled'
       */
      autoTriggerEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'CompressionMode'
       */
      compressionMode: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'GroupCommitMaxBatch'
       */
      groupCommitMaxBatch: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'HoshinId'
       */
      hoshinId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Hyodai'
       */
      hyodai: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'IndexPartitionMaxBytes'
       */
      indexPartitionMaxBytes: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'KiseiId'
       */
      kiseiId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'KokaStatus'
       */
      kokaStatus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'KoushinJikoku'
       */
      koushinJikoku: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'L0EdgeCacheBytes'
       */
      l0EdgeCacheBytes: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'MaxDeltaChainK'
       */
      maxDeltaChainK: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'MaxPackBytes'
       */
      maxPackBytes: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'SingleZstdFrameRequired'
       */
      singleZstdFrameRequired: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'StorageBackend'
       */
      storageBackend: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'TaishoDomain'
       */
      taishoDomain: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.AsshukuHoshin';
    status: 'ACTIVE';
    titleProperty: 'hyodai';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const AsshukuHoshin = {
  type: 'object',
  apiName: 'AsshukuHoshin',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'hoshinId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.AsshukuHoshin',
  },
} satisfies AsshukuHoshin & { internalDoNotUseMetadata: { rid: string } } as AsshukuHoshin;
