import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { ActivationRequest } from './ActivationRequest.js';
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

export namespace KillSwitch {
  export type PropertyKeys =
    'changedAt' | 'changedBy' | 'executionEnabled' | 'killSwitchId' | 'reason' | 'requiresOwner' | 'scope' | 'state';

  export interface Links {
    readonly activationRequests: ActivationRequest.ObjectSet;
  }

  export interface Props {
    /**
     *   display name: 'ChangedAt'
     */
    readonly changedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'ChangedBy'
     */
    readonly changedBy: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'KillSwitchId'
     */
    readonly killSwitchId: $PropType['string'];
    /**
     *   display name: 'Reason'
     */
    readonly reason: $PropType['string'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Scope'
     */
    readonly scope: $PropType['string'] | undefined;
    /**
     *   display name: 'State'
     */
    readonly state: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<KillSwitch, KillSwitch.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof KillSwitch.Props = keyof KillSwitch.Props,
  > = $Osdk.Instance<KillSwitch, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof KillSwitch.Props = keyof KillSwitch.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface KillSwitch extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'KillSwitch';
  primaryKeyApiName: 'killSwitchId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: KillSwitch.ObjectSet;
    props: KillSwitch.Props;
    linksType: KillSwitch.Links;
    strictProps: KillSwitch.StrictProps;
    requiredProps: 'killSwitchId';
    apiName: 'KillSwitch';
    description: 'Phase B kill switch state. Default is engaged (execution off). Only the owner can release it; engagement halts new orders.';
    displayName: 'Kill Switch';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      activationRequests: $ObjectMetadata.Link<ActivationRequest, true>;
    };
    pluralDisplayName: 'Kill Switches';
    primaryKeyApiName: 'killSwitchId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ChangedAt'
       */
      changedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'ChangedBy'
       */
      changedBy: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'KillSwitchId'
       */
      killSwitchId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Reason'
       */
      reason: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Scope'
       */
      scope: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'State'
       */
      state: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.KillSwitch';
    status: 'ACTIVE';
    titleProperty: 'killSwitchId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const KillSwitch = {
  type: 'object',
  apiName: 'KillSwitch',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'killSwitchId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.KillSwitch',
  },
} satisfies KillSwitch & { internalDoNotUseMetadata: { rid: string } } as KillSwitch;
