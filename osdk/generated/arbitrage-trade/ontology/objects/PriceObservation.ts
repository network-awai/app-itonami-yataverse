import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { ArbitrageOpportunity } from './ArbitrageOpportunity.js';
import type { ArbitrageSignal } from './ArbitrageSignal.js';
import type { VenueStatus } from './VenueStatus.js';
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

export namespace PriceObservation {
  export type PropertyKeys =
    | 'ask'
    | 'asset'
    | 'bid'
    | 'comparable'
    | 'evidenceCid'
    | 'fetchedAt'
    | 'fresh'
    | 'last'
    | 'marketId'
    | 'mid'
    | 'observationId'
    | 'opportunityId'
    | 'schemaVersion'
    | 'signalId'
    | 'sourceUrl'
    | 'spot'
    | 'spreadBps'
    | 'unknownReason'
    | 'venue'
    | 'venueId';

  export interface Links {
    readonly opportunity: $SingleLinkAccessor<ArbitrageOpportunity>;
    readonly signal: $SingleLinkAccessor<ArbitrageSignal>;
    readonly venue: $SingleLinkAccessor<VenueStatus>;
  }

  export interface Props {
    /**
     *   display name: 'Ask'
     */
    readonly ask: $PropType['double'] | undefined;
    /**
     *   display name: 'Asset'
     */
    readonly asset: $PropType['string'] | undefined;
    /**
     *   display name: 'Bid'
     */
    readonly bid: $PropType['double'] | undefined;
    /**
     *   display name: 'Comparable'
     */
    readonly comparable: $PropType['boolean'] | undefined;
    /**
     *   display name: 'EvidenceCid'
     */
    readonly evidenceCid: $PropType['string'] | undefined;
    /**
     *   display name: 'FetchedAt'
     */
    readonly fetchedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'Fresh'
     */
    readonly fresh: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Last'
     */
    readonly last: $PropType['double'] | undefined;
    /**
     *   display name: 'MarketId'
     */
    readonly marketId: $PropType['string'] | undefined;
    /**
     *   display name: 'Mid'
     */
    readonly mid: $PropType['double'] | undefined;
    /**
     *   display name: 'ObservationId'
     */
    readonly observationId: $PropType['string'];
    /**
     *   display name: 'OpportunityId'
     */
    readonly opportunityId: $PropType['string'] | undefined;
    /**
     *   display name: 'SchemaVersion'
     */
    readonly schemaVersion: $PropType['string'] | undefined;
    /**
     *   display name: 'SignalId'
     */
    readonly signalId: $PropType['string'] | undefined;
    /**
     *   display name: 'SourceUrl'
     */
    readonly sourceUrl: $PropType['string'] | undefined;
    /**
     *   display name: 'Spot'
     */
    readonly spot: $PropType['double'] | undefined;
    /**
     *   display name: 'SpreadBps'
     */
    readonly spreadBps: $PropType['double'] | undefined;
    /**
     *   display name: 'UnknownReason'
     */
    readonly unknownReason: $PropType['string'] | undefined;
    /**
     *   display name: 'Venue'
     */
    readonly venue: $PropType['string'] | undefined;
    /**
     *   display name: 'VenueId'
     */
    readonly venueId: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<PriceObservation, PriceObservation.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof PriceObservation.Props = keyof PriceObservation.Props,
  > = $Osdk.Instance<PriceObservation, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof PriceObservation.Props = keyof PriceObservation.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface PriceObservation extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'PriceObservation';
  primaryKeyApiName: 'observationId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: PriceObservation.ObjectSet;
    props: PriceObservation.Props;
    linksType: PriceObservation.Links;
    strictProps: PriceObservation.StrictProps;
    requiredProps: 'observationId';
    apiName: 'PriceObservation';
    description: 'One observed venue/asset quote under awai-arb.price-observation.v1. Missing prices remain null and unknown values are never zero-filled.';
    displayName: 'Price Observation';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      opportunity: $ObjectMetadata.Link<ArbitrageOpportunity, false>;
      signal: $ObjectMetadata.Link<ArbitrageSignal, false>;
      venue: $ObjectMetadata.Link<VenueStatus, false>;
    };
    pluralDisplayName: 'Price Observations';
    primaryKeyApiName: 'observationId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'Ask'
       */
      ask: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'Asset'
       */
      asset: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Bid'
       */
      bid: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'Comparable'
       */
      comparable: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'EvidenceCid'
       */
      evidenceCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'FetchedAt'
       */
      fetchedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'Fresh'
       */
      fresh: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Last'
       */
      last: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'MarketId'
       */
      marketId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Mid'
       */
      mid: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'ObservationId'
       */
      observationId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'OpportunityId'
       */
      opportunityId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SchemaVersion'
       */
      schemaVersion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SignalId'
       */
      signalId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SourceUrl'
       */
      sourceUrl: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Spot'
       */
      spot: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'SpreadBps'
       */
      spreadBps: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'UnknownReason'
       */
      unknownReason: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Venue'
       */
      venue: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'VenueId'
       */
      venueId: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.PriceObservation';
    status: 'ACTIVE';
    titleProperty: 'observationId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const PriceObservation = {
  type: 'object',
  apiName: 'PriceObservation',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'observationId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.PriceObservation',
  },
} satisfies PriceObservation & { internalDoNotUseMetadata: { rid: string } } as PriceObservation;
