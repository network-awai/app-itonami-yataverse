import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { AsshukuJikko } from './AsshukuJikko.js';
import type { KensakuBun } from './KensakuBun.js';
import type { HozenKisei } from './HozenKisei.js';
import type { LeakEvent } from './LeakEvent.js';
import type { KirokuShomei } from './KirokuShomei.js';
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

export namespace KirokuDanmen {
  export type PropertyKeys =
    | 'basisCid'
    | 'danmenId'
    | 'hokankoStatus'
    | 'hyodai'
    | 'jijitsuSu'
    | 'kakoShoyusha'
    | 'quadSu'
    | 'shomeiKensho'
    | 'sobaKind'
    | 'torokuJikoku';

  export interface Links {
    readonly asshukuIchiran: AsshukuJikko.ObjectSet;
    readonly kensakuIchiran: KensakuBun.ObjectSet;
    readonly kiseiIchiran: HozenKisei.ObjectSet;
    readonly leakEventIchiran: LeakEvent.ObjectSet;
    readonly shomeiIchiran: KirokuShomei.ObjectSet;
  }

  export interface Props {
    /**
     *   display name: 'BasisCid'
     */
    readonly basisCid: $PropType['string'] | undefined;
    /**
     *   display name: 'DanmenId'
     */
    readonly danmenId: $PropType['string'];
    /**
     *   display name: 'HokankoStatus'
     */
    readonly hokankoStatus: $PropType['string'] | undefined;
    /**
     *   display name: 'Hyodai'
     */
    readonly hyodai: $PropType['string'] | undefined;
    /**
     *   display name: 'JijitsuSu'
     */
    readonly jijitsuSu: $PropType['integer'] | undefined;
    /**
     *   display name: 'KakoShoyusha'
     */
    readonly kakoShoyusha: $PropType['string'] | undefined;
    /**
     *   display name: 'QuadSu'
     */
    readonly quadSu: $PropType['integer'] | undefined;
    /**
     *   display name: 'ShomeiKensho'
     */
    readonly shomeiKensho: $PropType['boolean'] | undefined;
    /**
     *   display name: 'SobaKind'
     */
    readonly sobaKind: $PropType['string'] | undefined;
    /**
     *   display name: 'TorokuJikoku'
     */
    readonly torokuJikoku: $PropType['timestamp'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<KirokuDanmen, KirokuDanmen.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof KirokuDanmen.Props = keyof KirokuDanmen.Props,
  > = $Osdk.Instance<KirokuDanmen, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof KirokuDanmen.Props = keyof KirokuDanmen.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface KirokuDanmen extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'KirokuDanmen';
  primaryKeyApiName: 'danmenId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: KirokuDanmen.ObjectSet;
    props: KirokuDanmen.Props;
    linksType: KirokuDanmen.Links;
    strictProps: KirokuDanmen.StrictProps;
    requiredProps: 'danmenId';
    apiName: 'KirokuDanmen';
    description: 'Verified Yataverse ontology snapshot or snapshot/v2 pack record.';
    displayName: 'Kiroku Danmen';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      asshukuIchiran: $ObjectMetadata.Link<AsshukuJikko, true>;
      kensakuIchiran: $ObjectMetadata.Link<KensakuBun, true>;
      kiseiIchiran: $ObjectMetadata.Link<HozenKisei, true>;
      leakEventIchiran: $ObjectMetadata.Link<LeakEvent, true>;
      shomeiIchiran: $ObjectMetadata.Link<KirokuShomei, true>;
    };
    pluralDisplayName: 'Kiroku Danmen';
    primaryKeyApiName: 'danmenId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'BasisCid'
       */
      basisCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'DanmenId'
       */
      danmenId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'HokankoStatus'
       */
      hokankoStatus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Hyodai'
       */
      hyodai: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'JijitsuSu'
       */
      jijitsuSu: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'KakoShoyusha'
       */
      kakoShoyusha: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'QuadSu'
       */
      quadSu: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'ShomeiKensho'
       */
      shomeiKensho: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'SobaKind'
       */
      sobaKind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'TorokuJikoku'
       */
      torokuJikoku: $PropertyDef<'timestamp', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.KirokuDanmen';
    status: 'ACTIVE';
    titleProperty: 'hyodai';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const KirokuDanmen = {
  type: 'object',
  apiName: 'KirokuDanmen',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'danmenId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.KirokuDanmen',
  },
} satisfies KirokuDanmen & { internalDoNotUseMetadata: { rid: string } } as KirokuDanmen;
