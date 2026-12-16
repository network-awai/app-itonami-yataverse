import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { AsshukuHoshin } from './AsshukuHoshin.js';
import type { KirokuDanmen } from './KirokuDanmen.js';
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

export namespace HozenKisei {
  export type PropertyKeys = 'danmenId' | 'kagiMode' | 'kanryoJikoku' | 'kiseiId' | 'kiseiKind' | 'kokaStatus';

  export interface Links {
    readonly asshukuHoshinIchiran: AsshukuHoshin.ObjectSet;
    readonly danmen: $SingleLinkAccessor<KirokuDanmen>;
  }

  export interface Props {
    /**
     *   display name: 'DanmenId'
     */
    readonly danmenId: $PropType['string'] | undefined;
    /**
     *   display name: 'KagiMode'
     */
    readonly kagiMode: $PropType['string'] | undefined;
    /**
     *   display name: 'KanryoJikoku'
     */
    readonly kanryoJikoku: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'KiseiId'
     */
    readonly kiseiId: $PropType['string'];
    /**
     *   display name: 'KiseiKind'
     */
    readonly kiseiKind: $PropType['string'] | undefined;
    /**
     *   display name: 'KokaStatus'
     */
    readonly kokaStatus: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<HozenKisei, HozenKisei.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof HozenKisei.Props = keyof HozenKisei.Props,
  > = $Osdk.Instance<HozenKisei, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof HozenKisei.Props = keyof HozenKisei.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface HozenKisei extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'HozenKisei';
  primaryKeyApiName: 'kiseiId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: HozenKisei.ObjectSet;
    props: HozenKisei.Props;
    linksType: HozenKisei.Links;
    strictProps: HozenKisei.StrictProps;
    requiredProps: 'kiseiId';
    apiName: 'HozenKisei';
    description: 'Retention and read-deny guard policy attached to a KirokuDanmen.';
    displayName: 'Hozen Kisei';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      asshukuHoshinIchiran: $ObjectMetadata.Link<AsshukuHoshin, true>;
      danmen: $ObjectMetadata.Link<KirokuDanmen, false>;
    };
    pluralDisplayName: 'Hozen Kisei';
    primaryKeyApiName: 'kiseiId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'DanmenId'
       */
      danmenId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'KagiMode'
       */
      kagiMode: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'KanryoJikoku'
       */
      kanryoJikoku: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'KiseiId'
       */
      kiseiId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'KiseiKind'
       */
      kiseiKind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'KokaStatus'
       */
      kokaStatus: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.HozenKisei';
    status: 'ACTIVE';
    titleProperty: 'kiseiKind';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const HozenKisei = {
  type: 'object',
  apiName: 'HozenKisei',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'kiseiId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.HozenKisei',
  },
} satisfies HozenKisei & { internalDoNotUseMetadata: { rid: string } } as HozenKisei;
