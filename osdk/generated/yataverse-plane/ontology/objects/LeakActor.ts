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

export namespace LeakActor {
  export type PropertyKeys =
    | 'actorId'
    | 'darkEventCount'
    | 'displayName'
    | 'eventCount'
    | 'firstSeenAt'
    | 'kind'
    | 'lastSeenAt'
    | 'primarySource';

  export interface Links {
    readonly leakEventIchiran: LeakEvent.ObjectSet;
  }

  export interface Props {
    /**
     *   display name: 'ActorId'
     */
    readonly actorId: $PropType['string'];
    /**
     *   display name: 'DarkEventCount'
     */
    readonly darkEventCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'DisplayName'
     */
    readonly displayName: $PropType['string'] | undefined;
    /**
     *   display name: 'EventCount'
     */
    readonly eventCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'FirstSeenAt'
     */
    readonly firstSeenAt: $PropType['string'] | undefined;
    /**
     *   display name: 'Kind'
     */
    readonly kind: $PropType['string'] | undefined;
    /**
     *   display name: 'LastSeenAt'
     */
    readonly lastSeenAt: $PropType['string'] | undefined;
    /**
     *   display name: 'PrimarySource'
     */
    readonly primarySource: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<LeakActor, LeakActor.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof LeakActor.Props = keyof LeakActor.Props,
  > = $Osdk.Instance<LeakActor, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof LeakActor.Props = keyof LeakActor.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface LeakActor extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'LeakActor';
  primaryKeyApiName: 'actorId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: LeakActor.ObjectSet;
    props: LeakActor.Props;
    linksType: LeakActor.Links;
    strictProps: LeakActor.StrictProps;
    requiredProps: 'actorId';
    apiName: 'LeakActor';
    description: 'Attribution-derived actor (ransomware group or attributed threat actor). Display names are kept exactly as published, including email-like handles and real addresses, for ontology linking (2026-12-20 owner directive).';
    displayName: 'Leak Actor';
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
    pluralDisplayName: 'Leak Actors';
    primaryKeyApiName: 'actorId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ActorId'
       */
      actorId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'DarkEventCount'
       */
      darkEventCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'DisplayName'
       */
      displayName: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'EventCount'
       */
      eventCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'FirstSeenAt'
       */
      firstSeenAt: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Kind'
       */
      kind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'LastSeenAt'
       */
      lastSeenAt: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'PrimarySource'
       */
      primarySource: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.LeakActor';
    status: 'ACTIVE';
    titleProperty: 'displayName';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const LeakActor = {
  type: 'object',
  apiName: 'LeakActor',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'actorId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.LeakActor',
  },
} satisfies LeakActor & { internalDoNotUseMetadata: { rid: string } } as LeakActor;
