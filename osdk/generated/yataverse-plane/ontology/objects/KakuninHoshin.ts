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

export namespace KakuninHoshin {
  export type PropertyKeys =
    | 'eikyoHani'
    | 'gaibuSoshin'
    | 'handanRiyu'
    | 'hoshinId'
    | 'kagyakuSei'
    | 'kakuninTier'
    | 'kojinJoho'
    | 'sosaApiName';

  export type Links = {};

  export interface Props {
    /**
     *   display name: 'EikyoHani'
     */
    readonly eikyoHani: $PropType['string'] | undefined;
    /**
     *   display name: 'GaibuSoshin'
     */
    readonly gaibuSoshin: $PropType['boolean'] | undefined;
    /**
     *   display name: 'HandanRiyu'
     */
    readonly handanRiyu: $PropType['string'] | undefined;
    /**
     *   display name: 'HoshinId'
     */
    readonly hoshinId: $PropType['string'];
    /**
     *   display name: 'KagyakuSei'
     */
    readonly kagyakuSei: $PropType['boolean'] | undefined;
    /**
     *   display name: 'KakuninTier'
     */
    readonly kakuninTier: $PropType['string'] | undefined;
    /**
     *   display name: 'KojinJoho'
     */
    readonly kojinJoho: $PropType['boolean'] | undefined;
    /**
     *   display name: 'SosaApiName'
     */
    readonly sosaApiName: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<KakuninHoshin, KakuninHoshin.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof KakuninHoshin.Props = keyof KakuninHoshin.Props,
  > = $Osdk.Instance<KakuninHoshin, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof KakuninHoshin.Props = keyof KakuninHoshin.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface KakuninHoshin extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'KakuninHoshin';
  primaryKeyApiName: 'hoshinId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: KakuninHoshin.ObjectSet;
    props: KakuninHoshin.Props;
    linksType: KakuninHoshin.Links;
    strictProps: KakuninHoshin.StrictProps;
    requiredProps: 'hoshinId';
    apiName: 'KakuninHoshin';
    description: 'Deterministic fail-closed confirmation policy evaluation ledger entry.';
    displayName: 'Kakunin Hoshin';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {};
    pluralDisplayName: 'Kakunin Hoshin';
    primaryKeyApiName: 'hoshinId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'EikyoHani'
       */
      eikyoHani: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'GaibuSoshin'
       */
      gaibuSoshin: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'HandanRiyu'
       */
      handanRiyu: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'HoshinId'
       */
      hoshinId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'KagyakuSei'
       */
      kagyakuSei: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'KakuninTier'
       */
      kakuninTier: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'KojinJoho'
       */
      kojinJoho: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'SosaApiName'
       */
      sosaApiName: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.KakuninHoshin';
    status: 'ACTIVE';
    titleProperty: 'sosaApiName';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const KakuninHoshin = {
  type: 'object',
  apiName: 'KakuninHoshin',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'hoshinId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.KakuninHoshin',
  },
} satisfies KakuninHoshin & { internalDoNotUseMetadata: { rid: string } } as KakuninHoshin;
