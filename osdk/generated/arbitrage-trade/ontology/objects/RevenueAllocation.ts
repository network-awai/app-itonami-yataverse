import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { DonationIntake } from './DonationIntake.js';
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

export namespace RevenueAllocation {
  export type PropertyKeys =
    | 'allocatedAt'
    | 'allocationId'
    | 'amount'
    | 'asset'
    | 'executionEnabled'
    | 'intakeId'
    | 'liveRail'
    | 'purpose'
    | 'receiptCid'
    | 'requiresOwner'
    | 'status';

  export interface Links {
    readonly intake: $SingleLinkAccessor<DonationIntake>;
  }

  export interface Props {
    /**
     *   display name: 'AllocatedAt'
     */
    readonly allocatedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'AllocationId'
     */
    readonly allocationId: $PropType['string'];
    /**
     *   display name: 'Amount'
     */
    readonly amount: $PropType['double'] | undefined;
    /**
     *   display name: 'Asset'
     */
    readonly asset: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'IntakeId'
     */
    readonly intakeId: $PropType['string'] | undefined;
    /**
     *   display name: 'LiveRail'
     */
    readonly liveRail: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Purpose'
     */
    readonly purpose: $PropType['string'] | undefined;
    /**
     *   display name: 'ReceiptCid'
     */
    readonly receiptCid: $PropType['string'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Status'
     */
    readonly status: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<RevenueAllocation, RevenueAllocation.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof RevenueAllocation.Props = keyof RevenueAllocation.Props,
  > = $Osdk.Instance<RevenueAllocation, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof RevenueAllocation.Props = keyof RevenueAllocation.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface RevenueAllocation extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'RevenueAllocation';
  primaryKeyApiName: 'allocationId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: RevenueAllocation.ObjectSet;
    props: RevenueAllocation.Props;
    linksType: RevenueAllocation.Links;
    strictProps: RevenueAllocation.StrictProps;
    requiredProps: 'allocationId';
    apiName: 'RevenueAllocation';
    description: 'ADR 0033 allocation of a donation receipt to running cost or relief pool. Intake total must equal allocation total for a net-zero check.';
    displayName: 'Revenue Allocation';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      intake: $ObjectMetadata.Link<DonationIntake, false>;
    };
    pluralDisplayName: 'Revenue Allocations';
    primaryKeyApiName: 'allocationId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'AllocatedAt'
       */
      allocatedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'AllocationId'
       */
      allocationId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Amount'
       */
      amount: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'Asset'
       */
      asset: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'IntakeId'
       */
      intakeId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'LiveRail'
       */
      liveRail: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Purpose'
       */
      purpose: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ReceiptCid'
       */
      receiptCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Status'
       */
      status: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.RevenueAllocation';
    status: 'ACTIVE';
    titleProperty: 'allocationId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const RevenueAllocation = {
  type: 'object',
  apiName: 'RevenueAllocation',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'allocationId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.RevenueAllocation',
  },
} satisfies RevenueAllocation & { internalDoNotUseMetadata: { rid: string } } as RevenueAllocation;
