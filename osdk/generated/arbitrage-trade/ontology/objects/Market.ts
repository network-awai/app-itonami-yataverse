import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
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

export namespace Market {
  export type PropertyKeys =
    | 'dataLoaded'
    | 'fundingRate'
    | 'lastPrice'
    | 'marketId'
    | 'markPrice'
    | 'maxLeverage'
    | 'openInterest'
    | 'oraclePrice'
    | 'oraclePublishers'
    | 'oracleStale'
    | 'readAt'
    | 'spread'
    | 'symbol'
    | 'venueId';

  export interface Links {
    readonly tradeDesigns: TradeDesign.ObjectSet;
  }

  export interface Props {
    /**
     *   display name: 'Data Loaded'
     */
    readonly dataLoaded: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Funding Rate'
     */
    readonly fundingRate: $PropType['integer'] | undefined;
    /**
     *   display name: 'Last Trade'
     */
    readonly lastPrice: $PropType['integer'] | undefined;
    /**
     *   display name: 'Market ID'
     */
    readonly marketId: $PropType['string'];
    /**
     *   display name: 'Mark Price'
     */
    readonly markPrice: $PropType['integer'] | undefined;
    /**
     *   display name: 'Max Leverage'
     */
    readonly maxLeverage: $PropType['integer'] | undefined;
    /**
     *   display name: 'Open Interest'
     */
    readonly openInterest: $PropType['integer'] | undefined;
    /**
     *   display name: 'Oracle Price'
     */
    readonly oraclePrice: $PropType['integer'] | undefined;
    /**
     *   display name: 'Oracle Publishers'
     */
    readonly oraclePublishers: $PropType['integer'] | undefined;
    /**
     *   display name: 'Oracle Stale'
     */
    readonly oracleStale: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Last Read'
     */
    readonly readAt: $PropType['string'] | undefined;
    /**
     *   display name: 'Spread'
     */
    readonly spread: $PropType['integer'] | undefined;
    /**
     *   display name: 'Symbol'
     */
    readonly symbol: $PropType['string'] | undefined;
    /**
     *   display name: 'Venue ID'
     */
    readonly venueId: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<Market, Market.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof Market.Props = keyof Market.Props,
  > = $Osdk.Instance<Market, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof Market.Props = keyof Market.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface Market extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'Market';
  primaryKeyApiName: 'marketId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: Market.ObjectSet;
    props: Market.Props;
    linksType: Market.Links;
    strictProps: Market.StrictProps;
    requiredProps: 'marketId';
    apiName: 'Market';
    description: undefined;
    displayName: 'Market';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      tradeDesigns: $ObjectMetadata.Link<TradeDesign, true>;
    };
    pluralDisplayName: 'Markets';
    primaryKeyApiName: 'marketId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'Data Loaded'
       */
      dataLoaded: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Funding Rate'
       */
      fundingRate: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'Last Trade'
       */
      lastPrice: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'Market ID'
       */
      marketId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Mark Price'
       */
      markPrice: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'Max Leverage'
       */
      maxLeverage: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'Open Interest'
       */
      openInterest: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'Oracle Price'
       */
      oraclePrice: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'Oracle Publishers'
       */
      oraclePublishers: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'Oracle Stale'
       */
      oracleStale: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Last Read'
       */
      readAt: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Spread'
       */
      spread: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'Symbol'
       */
      symbol: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Venue ID'
       */
      venueId: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.Market';
    status: 'ACTIVE';
    titleProperty: 'symbol';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const Market = {
  type: 'object',
  apiName: 'Market',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'marketId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.Market',
  },
} satisfies Market & { internalDoNotUseMetadata: { rid: string } } as Market;
