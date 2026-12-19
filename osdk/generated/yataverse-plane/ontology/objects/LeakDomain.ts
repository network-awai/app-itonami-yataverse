import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { LeakEvent } from './LeakEvent.js';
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

export namespace LeakDomain {
  export type PropertyKeys =
    'domain' | 'domainId' | 'eventCount' | 'firstBreachDate' | 'latestAddedDate' | 'sources' | 'surfaces';

  export interface Links {
    readonly leakEventIchiran: LeakEvent.ObjectSet;
  }

  export interface Props {
    /**
     *   display name: 'Domain'
     */
    readonly domain: $PropType['string'] | undefined;
    /**
     *   display name: 'DomainId'
     */
    readonly domainId: $PropType['string'];
    /**
     *   display name: 'EventCount'
     */
    readonly eventCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'FirstBreachDate'
     */
    readonly firstBreachDate: $PropType['string'] | undefined;
    /**
     *   display name: 'LatestAddedDate'
     */
    readonly latestAddedDate: $PropType['string'] | undefined;
    /**
     *   display name: 'Sources'
     */
    readonly sources: $PropType['string'] | undefined;
    /**
     *   display name: 'Surfaces'
     */
    readonly surfaces: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<LeakDomain, LeakDomain.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof LeakDomain.Props = keyof LeakDomain.Props,
  > = $Osdk.Instance<LeakDomain, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof LeakDomain.Props = keyof LeakDomain.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface LeakDomain extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'LeakDomain';
  primaryKeyApiName: 'domainId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: LeakDomain.ObjectSet;
    props: LeakDomain.Props;
    linksType: LeakDomain.Links;
    strictProps: LeakDomain.StrictProps;
    requiredProps: 'domainId';
    apiName: 'LeakDomain';
    description: 'Affected domain rollup across sources. Sources and surfaces are comma-joined summaries derived from LeakEvent records.';
    displayName: 'Leak Domain';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      leakEventIchiran: $ObjectMetadata.Link<LeakEvent, true>;
    };
    pluralDisplayName: 'Leak Domains';
    primaryKeyApiName: 'domainId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'Domain'
       */
      domain: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'DomainId'
       */
      domainId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'EventCount'
       */
      eventCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'FirstBreachDate'
       */
      firstBreachDate: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'LatestAddedDate'
       */
      latestAddedDate: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Sources'
       */
      sources: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Surfaces'
       */
      surfaces: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.LeakDomain';
    status: 'ACTIVE';
    titleProperty: 'domain';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const LeakDomain = {
  type: 'object',
  apiName: 'LeakDomain',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'domainId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.LeakDomain',
  },
} satisfies LeakDomain & { internalDoNotUseMetadata: { rid: string } } as LeakDomain;
