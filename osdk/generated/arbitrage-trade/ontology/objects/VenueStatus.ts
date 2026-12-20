import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { PriceObservation } from './PriceObservation.js';
import type { TradeDesign } from './TradeDesign.js';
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

export namespace VenueStatus {
  export type PropertyKeys =
    | 'chainId'
    | 'collateral'
    | 'consensus'
    | 'dataLoaded'
    | 'endpoint'
    | 'height'
    | 'readAt'
    | 'singleSequencer'
    | 'stateRoot'
    | 'unbackedCollateral'
    | 'venueId'
    | 'warningsJson';

  export interface Links {
    readonly observations: PriceObservation.ObjectSet;
    readonly tradeDesigns: TradeDesign.ObjectSet;
  }

  export interface Props {
    /**
     *   display name: 'Chain ID'
     */
    readonly chainId: $PropType['string'] | undefined;
    /**
     *   display name: 'Collateral'
     */
    readonly collateral: $PropType['string'] | undefined;
    /**
     *   display name: 'Consensus'
     */
    readonly consensus: $PropType['string'] | undefined;
    /**
     *   display name: 'Data Loaded'
     */
    readonly dataLoaded: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Endpoint'
     */
    readonly endpoint: $PropType['string'] | undefined;
    /**
     *   display name: 'Height'
     */
    readonly height: $PropType['integer'] | undefined;
    /**
     *   display name: 'Last Read'
     */
    readonly readAt: $PropType['string'] | undefined;
    /**
     *   display name: 'Single Sequencer'
     */
    readonly singleSequencer: $PropType['boolean'] | undefined;
    /**
     *   display name: 'State Root'
     */
    readonly stateRoot: $PropType['string'] | undefined;
    /**
     *   display name: 'Unbacked Collateral'
     */
    readonly unbackedCollateral: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Venue ID'
     */
    readonly venueId: $PropType['string'];
    /**
     *   display name: 'Warnings'
     */
    readonly warningsJson: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<VenueStatus, VenueStatus.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof VenueStatus.Props = keyof VenueStatus.Props,
  > = $Osdk.Instance<VenueStatus, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof VenueStatus.Props = keyof VenueStatus.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface VenueStatus extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'VenueStatus';
  primaryKeyApiName: 'venueId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: VenueStatus.ObjectSet;
    props: VenueStatus.Props;
    linksType: VenueStatus.Links;
    strictProps: VenueStatus.StrictProps;
    requiredProps: 'venueId';
    apiName: 'VenueStatus';
    description: undefined;
    displayName: 'Venue Status';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      observations: $ObjectMetadata.Link<PriceObservation, true>;
      tradeDesigns: $ObjectMetadata.Link<TradeDesign, true>;
    };
    pluralDisplayName: 'Venue Statuses';
    primaryKeyApiName: 'venueId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'Chain ID'
       */
      chainId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Collateral'
       */
      collateral: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Consensus'
       */
      consensus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Data Loaded'
       */
      dataLoaded: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Endpoint'
       */
      endpoint: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Height'
       */
      height: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'Last Read'
       */
      readAt: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Single Sequencer'
       */
      singleSequencer: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'State Root'
       */
      stateRoot: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Unbacked Collateral'
       */
      unbackedCollateral: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Venue ID'
       */
      venueId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Warnings'
       */
      warningsJson: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.VenueStatus';
    status: 'ACTIVE';
    titleProperty: 'chainId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const VenueStatus = {
  type: 'object',
  apiName: 'VenueStatus',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'venueId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.VenueStatus',
  },
} satisfies VenueStatus & { internalDoNotUseMetadata: { rid: string } } as VenueStatus;
