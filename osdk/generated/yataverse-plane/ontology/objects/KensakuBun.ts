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

export namespace KensakuBun {
  export type PropertyKeys = 'bunId' | 'danmenId' | 'hyodai' | 'jikkoJikoku' | 'keiroKind' | 'saigoGyoSu' | 'sqlBun';

  export interface Links {
    readonly danmen: $SingleLinkAccessor<KirokuDanmen>;
  }

  export interface Props {
    /**
     *   display name: 'BunId'
     */
    readonly bunId: $PropType['string'];
    /**
     *   display name: 'DanmenId'
     */
    readonly danmenId: $PropType['string'] | undefined;
    /**
     *   display name: 'Hyodai'
     */
    readonly hyodai: $PropType['string'] | undefined;
    /**
     *   display name: 'JikkoJikoku'
     */
    readonly jikkoJikoku: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'KeiroKind'
     */
    readonly keiroKind: $PropType['string'] | undefined;
    /**
     *   display name: 'SaigoGyoSu'
     */
    readonly saigoGyoSu: $PropType['integer'] | undefined;
    /**
     *   display name: 'SqlBun'
     */
    readonly sqlBun: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<KensakuBun, KensakuBun.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof KensakuBun.Props = keyof KensakuBun.Props,
  > = $Osdk.Instance<KensakuBun, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof KensakuBun.Props = keyof KensakuBun.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface KensakuBun extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'KensakuBun';
  primaryKeyApiName: 'bunId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: KensakuBun.ObjectSet;
    props: KensakuBun.Props;
    linksType: KensakuBun.Links;
    strictProps: KensakuBun.StrictProps;
    requiredProps: 'bunId';
    apiName: 'KensakuBun';
    description: 'Saved read-only Yataverse Ontology SQL query specification.';
    displayName: 'Kensaku Bun';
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
    pluralDisplayName: 'Kensaku Bun';
    primaryKeyApiName: 'bunId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'BunId'
       */
      bunId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'DanmenId'
       */
      danmenId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Hyodai'
       */
      hyodai: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'JikkoJikoku'
       */
      jikkoJikoku: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'KeiroKind'
       */
      keiroKind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SaigoGyoSu'
       */
      saigoGyoSu: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'SqlBun'
       */
      sqlBun: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.KensakuBun';
    status: 'ACTIVE';
    titleProperty: 'hyodai';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const KensakuBun = {
  type: 'object',
  apiName: 'KensakuBun',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'bunId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.KensakuBun',
  },
} satisfies KensakuBun & { internalDoNotUseMetadata: { rid: string } } as KensakuBun;
