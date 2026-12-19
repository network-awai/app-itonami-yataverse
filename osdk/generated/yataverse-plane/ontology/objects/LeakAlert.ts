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

export namespace LeakAlert {
  export type PropertyKeys = 'actionKind' | 'alertId' | 'createdAt' | 'eventId' | 'reason' | 'severity' | 'sha16';

  export type Links = {};

  export interface Props {
    /**
     *   display name: 'ActionKind'
     */
    readonly actionKind: $PropType['string'] | undefined;
    /**
     *   display name: 'AlertId'
     */
    readonly alertId: $PropType['string'];
    /**
     *   display name: 'CreatedAt'
     */
    readonly createdAt: $PropType['string'] | undefined;
    /**
     *   display name: 'EventId'
     */
    readonly eventId: $PropType['string'] | undefined;
    /**
     *   display name: 'Reason'
     */
    readonly reason: $PropType['string'] | undefined;
    /**
     *   display name: 'Severity'
     */
    readonly severity: $PropType['string'] | undefined;
    /**
     *   display name: 'Sha16'
     */
    readonly sha16: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<LeakAlert, LeakAlert.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof LeakAlert.Props = keyof LeakAlert.Props,
  > = $Osdk.Instance<LeakAlert, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof LeakAlert.Props = keyof LeakAlert.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface LeakAlert extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'LeakAlert';
  primaryKeyApiName: 'alertId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: LeakAlert.ObjectSet;
    props: LeakAlert.Props;
    linksType: LeakAlert.Links;
    strictProps: LeakAlert.StrictProps;
    requiredProps: 'alertId';
    apiName: 'LeakAlert';
    description: 'Derived response alert joining a watchlist hit to its leak event, with severity and next action. No raw address is stored.';
    displayName: 'Leak Alert';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {};
    pluralDisplayName: 'Leak Alerts';
    primaryKeyApiName: 'alertId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ActionKind'
       */
      actionKind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'AlertId'
       */
      alertId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'CreatedAt'
       */
      createdAt: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'EventId'
       */
      eventId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Reason'
       */
      reason: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Severity'
       */
      severity: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Sha16'
       */
      sha16: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.LeakAlert';
    status: 'ACTIVE';
    titleProperty: 'alertId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const LeakAlert = {
  type: 'object',
  apiName: 'LeakAlert',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'alertId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.LeakAlert',
  },
} satisfies LeakAlert & { internalDoNotUseMetadata: { rid: string } } as LeakAlert;
