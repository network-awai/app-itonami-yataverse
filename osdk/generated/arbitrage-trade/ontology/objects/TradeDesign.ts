import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { Market } from './Market.js';
import type { RecommendationScorecard } from './RecommendationScorecard.js';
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

export namespace TradeDesign {
  export type PropertyKeys =
    | 'asset'
    | 'complianceFrameworks'
    | 'costEvidenceRef'
    | 'costPerformanceScore'
    | 'createdAt'
    | 'execution'
    | 'executionEnabled'
    | 'feeAssumptionBps'
    | 'killSwitch'
    | 'limitPrice'
    | 'marketId'
    | 'maxNotional'
    | 'quantity'
    | 'requiresOwner'
    | 'reviewedAt'
    | 'reviewNote'
    | 'side'
    | 'signalId'
    | 'slippageAssumptionBps'
    | 'state'
    | 'tradeDesignId'
    | 'venue'
    | 'venueId';

  export interface Links {
    readonly market: $SingleLinkAccessor<Market>;
    readonly scorecards: RecommendationScorecard.ObjectSet;
    readonly signal: $SingleLinkAccessor<ArbitrageSignal>;
    readonly venue: $SingleLinkAccessor<VenueStatus>;
  }

  export interface Props {
    /**
     *   display name: 'Asset'
     */
    readonly asset: $PropType['string'] | undefined;
    /**
     *   display name: 'ComplianceFrameworks'
     */
    readonly complianceFrameworks: $PropType['string'] | undefined;
    /**
     *   display name: 'CostEvidenceRef'
     */
    readonly costEvidenceRef: $PropType['string'] | undefined;
    /**
     *   display name: 'CostPerformanceScore'
     */
    readonly costPerformanceScore: $PropType['double'] | undefined;
    /**
     *   display name: 'CreatedAt'
     */
    readonly createdAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'Execution'
     */
    readonly execution: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'FeeAssumptionBps'
     */
    readonly feeAssumptionBps: $PropType['double'] | undefined;
    /**
     *   display name: 'KillSwitch'
     */
    readonly killSwitch: $PropType['boolean'] | undefined;
    /**
     *   display name: 'LimitPrice'
     */
    readonly limitPrice: $PropType['double'] | undefined;
    /**
     *   display name: 'MarketId'
     */
    readonly marketId: $PropType['string'] | undefined;
    /**
     *   display name: 'MaxNotional'
     */
    readonly maxNotional: $PropType['double'] | undefined;
    /**
     *   display name: 'Quantity'
     */
    readonly quantity: $PropType['double'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'ReviewedAt'
     */
    readonly reviewedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'ReviewNote'
     */
    readonly reviewNote: $PropType['string'] | undefined;
    /**
     *   display name: 'Side'
     */
    readonly side: $PropType['string'] | undefined;
    /**
     *   display name: 'SignalId'
     */
    readonly signalId: $PropType['string'] | undefined;
    /**
     *   display name: 'SlippageAssumptionBps'
     */
    readonly slippageAssumptionBps: $PropType['double'] | undefined;
    /**
     *   display name: 'State'
     */
    readonly state: $PropType['string'] | undefined;
    /**
     *   display name: 'TradeDesignId'
     */
    readonly tradeDesignId: $PropType['string'];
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

  export interface ObjectSet extends $ObjectSet<TradeDesign, TradeDesign.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TradeDesign.Props = keyof TradeDesign.Props,
  > = $Osdk.Instance<TradeDesign, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TradeDesign.Props = keyof TradeDesign.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface TradeDesign extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'TradeDesign';
  primaryKeyApiName: 'tradeDesignId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: TradeDesign.ObjectSet;
    props: TradeDesign.Props;
    linksType: TradeDesign.Links;
    strictProps: TradeDesign.StrictProps;
    requiredProps: 'tradeDesignId';
    apiName: 'TradeDesign';
    description: 'Design-only draft linked to a signal and Torihiki market reference. It records limits, fee assumptions and review state, with no submit or execution path. Live activation requiresOwner and remains disabled.';
    displayName: 'Trade Design';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      market: $ObjectMetadata.Link<Market, false>;
      scorecards: $ObjectMetadata.Link<RecommendationScorecard, true>;
      signal: $ObjectMetadata.Link<ArbitrageSignal, false>;
      venue: $ObjectMetadata.Link<VenueStatus, false>;
    };
    pluralDisplayName: 'Trade Designs';
    primaryKeyApiName: 'tradeDesignId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'Asset'
       */
      asset: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ComplianceFrameworks'
       */
      complianceFrameworks: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CostEvidenceRef'
       */
      costEvidenceRef: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CostPerformanceScore'
       */
      costPerformanceScore: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'CreatedAt'
       */
      createdAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'Execution'
       */
      execution: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'FeeAssumptionBps'
       */
      feeAssumptionBps: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'KillSwitch'
       */
      killSwitch: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'LimitPrice'
       */
      limitPrice: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'MarketId'
       */
      marketId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'MaxNotional'
       */
      maxNotional: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'Quantity'
       */
      quantity: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'ReviewedAt'
       */
      reviewedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'ReviewNote'
       */
      reviewNote: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Side'
       */
      side: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SignalId'
       */
      signalId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SlippageAssumptionBps'
       */
      slippageAssumptionBps: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'State'
       */
      state: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'TradeDesignId'
       */
      tradeDesignId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Venue'
       */
      venue: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'VenueId'
       */
      venueId: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.TradeDesign';
    status: 'ACTIVE';
    titleProperty: 'tradeDesignId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const TradeDesign = {
  type: 'object',
  apiName: 'TradeDesign',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'tradeDesignId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.TradeDesign',
  },
} satisfies TradeDesign & { internalDoNotUseMetadata: { rid: string } } as TradeDesign;
