import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { RevenueAllocation } from './RevenueAllocation.js';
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

export namespace DonationIntake {
  export type PropertyKeys =
    | 'amount'
    | 'asset'
    | 'executionEnabled'
    | 'intakeId'
    | 'liveRail'
    | 'payerRef'
    | 'receiptCid'
    | 'receivedAt'
    | 'requiresOwner'
    | 'status';

  export interface Links {
    readonly allocations: RevenueAllocation.ObjectSet;
  }

  export interface Props {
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
    readonly intakeId: $PropType['string'];
    /**
     *   display name: 'LiveRail'
     */
    readonly liveRail: $PropType['boolean'] | undefined;
    /**
     *   display name: 'PayerRef'
     */
    readonly payerRef: $PropType['string'] | undefined;
    /**
     *   display name: 'ReceiptCid'
     */
    readonly receiptCid: $PropType['string'] | undefined;
    /**
     *   display name: 'ReceivedAt'
     */
    readonly receivedAt: $PropType['timestamp'] | undefined;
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

  export interface ObjectSet extends $ObjectSet<DonationIntake, DonationIntake.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof DonationIntake.Props = keyof DonationIntake.Props,
  > = $Osdk.Instance<DonationIntake, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof DonationIntake.Props = keyof DonationIntake.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface DonationIntake extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'DonationIntake';
  primaryKeyApiName: 'intakeId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: DonationIntake.ObjectSet;
    props: DonationIntake.Props;
    linksType: DonationIntake.Links;
    strictProps: DonationIntake.StrictProps;
    requiredProps: 'intakeId';
    apiName: 'DonationIntake';
    description: 'ADR 0033 donation receipt reference. It records an intake and public receipt CID; it does not bind a wallet, sign, or move money.';
    displayName: 'Donation Intake';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      allocations: $ObjectMetadata.Link<RevenueAllocation, true>;
    };
    pluralDisplayName: 'Donation Intakes';
    primaryKeyApiName: 'intakeId';
    primaryKeyType: 'string';
    properties: {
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
      intakeId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'LiveRail'
       */
      liveRail: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'PayerRef'
       */
      payerRef: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ReceiptCid'
       */
      receiptCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ReceivedAt'
       */
      receivedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Status'
       */
      status: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.DonationIntake';
    status: 'ACTIVE';
    titleProperty: 'intakeId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const DonationIntake = {
  type: 'object',
  apiName: 'DonationIntake',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'intakeId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.DonationIntake',
  },
} satisfies DonationIntake & { internalDoNotUseMetadata: { rid: string } } as DonationIntake;
