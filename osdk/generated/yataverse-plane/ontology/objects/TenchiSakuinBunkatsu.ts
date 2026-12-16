import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { AsshukuHoshin } from './AsshukuHoshin.js';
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

export namespace TenchiSakuinBunkatsu {
  export type PropertyKeys =
    | 'archiveBytes'
    | 'bunkatsuId'
    | 'entitiesCoveredCount'
    | 'hoshinId'
    | 'kenshoStatus'
    | 'keyCount'
    | 'keyPrefixScope'
    | 'maxRangeReads'
    | 'sakuinPackCid'
    | 'sakuinRootCid'
    | 'shardsCoveredCount'
    | 'torokuJikoku';

  export interface Links {
    readonly hoshin: $SingleLinkAccessor<AsshukuHoshin>;
  }

  export interface Props {
    /**
     *   display name: 'ArchiveBytes'
     */
    readonly archiveBytes: $PropType['integer'] | undefined;
    /**
     *   display name: 'BunkatsuId'
     */
    readonly bunkatsuId: $PropType['string'];
    /**
     *   display name: 'EntitiesCoveredCount'
     */
    readonly entitiesCoveredCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'HoshinId'
     */
    readonly hoshinId: $PropType['string'] | undefined;
    /**
     *   display name: 'KenshoStatus'
     */
    readonly kenshoStatus: $PropType['string'] | undefined;
    /**
     *   display name: 'KeyCount'
     */
    readonly keyCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'KeyPrefixScope'
     */
    readonly keyPrefixScope: $PropType['string'] | undefined;
    /**
     *   display name: 'MaxRangeReads'
     */
    readonly maxRangeReads: $PropType['integer'] | undefined;
    /**
     *   display name: 'SakuinPackCid'
     */
    readonly sakuinPackCid: $PropType['string'] | undefined;
    /**
     *   display name: 'SakuinRootCid'
     */
    readonly sakuinRootCid: $PropType['string'] | undefined;
    /**
     *   display name: 'ShardsCoveredCount'
     */
    readonly shardsCoveredCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'TorokuJikoku'
     */
    readonly torokuJikoku: $PropType['timestamp'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<TenchiSakuinBunkatsu, TenchiSakuinBunkatsu.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TenchiSakuinBunkatsu.Props = keyof TenchiSakuinBunkatsu.Props,
  > = $Osdk.Instance<TenchiSakuinBunkatsu, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TenchiSakuinBunkatsu.Props = keyof TenchiSakuinBunkatsu.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface TenchiSakuinBunkatsu extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'TenchiSakuinBunkatsu';
  primaryKeyApiName: 'bunkatsuId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: TenchiSakuinBunkatsu.ObjectSet;
    props: TenchiSakuinBunkatsu.Props;
    linksType: TenchiSakuinBunkatsu.Links;
    strictProps: TenchiSakuinBunkatsu.StrictProps;
    requiredProps: 'bunkatsuId';
    apiName: 'TenchiSakuinBunkatsu';
    description: 'Partitioned Backblaze B2 inverted index shard descriptor (<= 2 Range reads per partition).';
    displayName: 'Tenchi Sakuin Bunkatsu';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      hoshin: $ObjectMetadata.Link<AsshukuHoshin, false>;
    };
    pluralDisplayName: 'Tenchi Sakuin Bunkatsu';
    primaryKeyApiName: 'bunkatsuId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ArchiveBytes'
       */
      archiveBytes: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'BunkatsuId'
       */
      bunkatsuId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'EntitiesCoveredCount'
       */
      entitiesCoveredCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'HoshinId'
       */
      hoshinId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'KenshoStatus'
       */
      kenshoStatus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'KeyCount'
       */
      keyCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'KeyPrefixScope'
       */
      keyPrefixScope: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'MaxRangeReads'
       */
      maxRangeReads: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'SakuinPackCid'
       */
      sakuinPackCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SakuinRootCid'
       */
      sakuinRootCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ShardsCoveredCount'
       */
      shardsCoveredCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'TorokuJikoku'
       */
      torokuJikoku: $PropertyDef<'timestamp', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.TenchiSakuinBunkatsu';
    status: 'ACTIVE';
    titleProperty: 'keyPrefixScope';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const TenchiSakuinBunkatsu = {
  type: 'object',
  apiName: 'TenchiSakuinBunkatsu',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'bunkatsuId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.TenchiSakuinBunkatsu',
  },
} satisfies TenchiSakuinBunkatsu & { internalDoNotUseMetadata: { rid: string } } as TenchiSakuinBunkatsu;
