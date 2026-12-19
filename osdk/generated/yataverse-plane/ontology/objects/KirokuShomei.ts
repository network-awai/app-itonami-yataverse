import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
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

export namespace KirokuShomei {
  export type PropertyKeys =
    'danmenId' | 'hakkoJikoku' | 'kagiEpoch' | 'kenshoKekka' | 'receiptCid' | 'shomeiId' | 'shomeiSha';

  export interface Links {
    readonly danmen: $SingleLinkAccessor<KirokuDanmen>;
  }

  export interface Props {
    /**
     *   display name: 'DanmenId'
     */
    readonly danmenId: $PropType['string'] | undefined;
    /**
     *   display name: 'HakkoJikoku'
     */
    readonly hakkoJikoku: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'KagiEpoch'
     */
    readonly kagiEpoch: $PropType['integer'] | undefined;
    /**
     *   display name: 'KenshoKekka'
     */
    readonly kenshoKekka: $PropType['string'] | undefined;
    /**
     *   display name: 'ReceiptCid'
     */
    readonly receiptCid: $PropType['string'] | undefined;
    /**
     *   display name: 'ShomeiId'
     */
    readonly shomeiId: $PropType['string'];
    /**
     *   display name: 'ShomeiSha'
     */
    readonly shomeiSha: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<KirokuShomei, KirokuShomei.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof KirokuShomei.Props = keyof KirokuShomei.Props,
  > = $Osdk.Instance<KirokuShomei, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof KirokuShomei.Props = keyof KirokuShomei.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface KirokuShomei extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'KirokuShomei';
  primaryKeyApiName: 'shomeiId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: KirokuShomei.ObjectSet;
    props: KirokuShomei.Props;
    linksType: KirokuShomei.Links;
    strictProps: KirokuShomei.StrictProps;
    requiredProps: 'shomeiId';
    apiName: 'KirokuShomei';
    description: 'Ed25519 storage receipt linked to a KirokuDanmen snapshot.';
    displayName: 'Kiroku Shomei';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      danmen: $ObjectMetadata.Link<KirokuDanmen, false>;
    };
    pluralDisplayName: 'Kiroku Shomei';
    primaryKeyApiName: 'shomeiId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'DanmenId'
       */
      danmenId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'HakkoJikoku'
       */
      hakkoJikoku: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'KagiEpoch'
       */
      kagiEpoch: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'KenshoKekka'
       */
      kenshoKekka: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ReceiptCid'
       */
      receiptCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ShomeiId'
       */
      shomeiId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'ShomeiSha'
       */
      shomeiSha: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.KirokuShomei';
    status: 'ACTIVE';
    titleProperty: 'receiptCid';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const KirokuShomei = {
  type: 'object',
  apiName: 'KirokuShomei',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'shomeiId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.KirokuShomei',
  },
} satisfies KirokuShomei & { internalDoNotUseMetadata: { rid: string } } as KirokuShomei;
