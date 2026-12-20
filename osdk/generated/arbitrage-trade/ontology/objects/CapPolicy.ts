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

export namespace CapPolicy {
  export type PropertyKeys =
    | 'capPolicyId'
    | 'currency'
    | 'dailyLimit'
    | 'effectiveFrom'
    | 'evidenceRef'
    | 'executionEnabled'
    | 'perTradeLimit'
    | 'requiresOwner'
    | 'reviewedAt'
    | 'status'
    | 'totalExposureLimit';

  export interface Links {
    readonly activationRequests: ActivationRequest.ObjectSet;
  }

  export interface Props {
    /**
     *   display name: 'CapPolicyId'
     */
    readonly capPolicyId: $PropType['string'];
    /**
     *   display name: 'Currency'
     */
    readonly currency: $PropType['string'] | undefined;
    /**
     *   display name: 'DailyLimit'
     */
    readonly dailyLimit: $PropType['double'] | undefined;
    /**
     *   display name: 'EffectiveFrom'
     */
    readonly effectiveFrom: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'EvidenceRef'
     */
    readonly evidenceRef: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'PerTradeLimit'
     */
    readonly perTradeLimit: $PropType['double'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'ReviewedAt'
     */
    readonly reviewedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'Status'
     */
    readonly status: $PropType['string'] | undefined;
    /**
     *   display name: 'TotalExposureLimit'
     */
    readonly totalExposureLimit: $PropType['double'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<CapPolicy, CapPolicy.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof CapPolicy.Props = keyof CapPolicy.Props,
  > = $Osdk.Instance<CapPolicy, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof CapPolicy.Props = keyof CapPolicy.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface CapPolicy extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'CapPolicy';
  primaryKeyApiName: 'capPolicyId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: CapPolicy.ObjectSet;
    props: CapPolicy.Props;
    linksType: CapPolicy.Links;
    strictProps: CapPolicy.StrictProps;
    requiredProps: 'capPolicyId';
    apiName: 'CapPolicy';
    description: 'Phase B exposure limits. perTrade, daily and total exposure limits are governed values; null or non-positive limits stay unknown and never permit execution.';
    displayName: 'Cap Policy';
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
    pluralDisplayName: 'Cap Policies';
    primaryKeyApiName: 'capPolicyId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'CapPolicyId'
       */
      capPolicyId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Currency'
       */
      currency: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'DailyLimit'
       */
      dailyLimit: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'EffectiveFrom'
       */
      effectiveFrom: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'EvidenceRef'
       */
      evidenceRef: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'PerTradeLimit'
       */
      perTradeLimit: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'ReviewedAt'
       */
      reviewedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'Status'
       */
      status: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'TotalExposureLimit'
       */
      totalExposureLimit: $PropertyDef<'double', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.CapPolicy';
    status: 'ACTIVE';
    titleProperty: 'capPolicyId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const CapPolicy = {
  type: 'object',
  apiName: 'CapPolicy',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'capPolicyId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.CapPolicy',
  },
} satisfies CapPolicy & { internalDoNotUseMetadata: { rid: string } } as CapPolicy;
