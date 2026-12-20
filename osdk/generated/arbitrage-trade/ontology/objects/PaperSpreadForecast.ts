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

export namespace PaperSpreadForecast {
  export type PropertyKeys =
    | 'asset'
    | 'assumptions'
    | 'comparableKnownCount'
    | 'comparableRatio'
    | 'evidenceRefs'
    | 'execution'
    | 'executionEnabled'
    | 'feeAssumptionBps'
    | 'forecastKind'
    | 'forecastLabel'
    | 'freshKnownCount'
    | 'freshRatio'
    | 'inputsDigest'
    | 'netSpreadBps'
    | 'observationCount'
    | 'observedDurationSeconds'
    | 'paperForecastId'
    | 'persistenceEstimate'
    | 'persistenceHorizonSeconds'
    | 'requiresOwner'
    | 'schemaVersion'
    | 'signalCount'
    | 'signalId'
    | 'slippageAssumptionBps'
    | 'tradeDesignId'
    | 'venuePair';

  export type Links = {};

  export interface Props {
    /**
     *   display name: 'Asset'
     */
    readonly asset: $PropType['string'] | undefined;
    /**
     *   display name: 'Assumptions'
     */
    readonly assumptions: $PropType['string'] | undefined;
    /**
     *   display name: 'ComparableKnownCount'
     */
    readonly comparableKnownCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'ComparableRatio'
     */
    readonly comparableRatio: $PropType['double'] | undefined;
    /**
     *   display name: 'EvidenceRefs'
     */
    readonly evidenceRefs: $PropType['string'] | undefined;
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
     *   display name: 'ForecastKind'
     */
    readonly forecastKind: $PropType['string'] | undefined;
    /**
     *   display name: 'ForecastLabel'
     */
    readonly forecastLabel: $PropType['string'] | undefined;
    /**
     *   display name: 'FreshKnownCount'
     */
    readonly freshKnownCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'FreshRatio'
     */
    readonly freshRatio: $PropType['double'] | undefined;
    /**
     *   display name: 'InputsDigest'
     */
    readonly inputsDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'NetSpreadBps'
     */
    readonly netSpreadBps: $PropType['double'] | undefined;
    /**
     *   display name: 'ObservationCount'
     */
    readonly observationCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'ObservedDurationSeconds'
     */
    readonly observedDurationSeconds: $PropType['integer'] | undefined;
    /**
     *   display name: 'PaperForecastId'
     */
    readonly paperForecastId: $PropType['string'];
    /**
     *   display name: 'PersistenceEstimate'
     */
    readonly persistenceEstimate: $PropType['double'] | undefined;
    /**
     *   display name: 'PersistenceHorizonSeconds'
     */
    readonly persistenceHorizonSeconds: $PropType['integer'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'SchemaVersion'
     */
    readonly schemaVersion: $PropType['string'] | undefined;
    /**
     *   display name: 'SignalCount'
     */
    readonly signalCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'SignalId'
     */
    readonly signalId: $PropType['string'] | undefined;
    /**
     *   display name: 'SlippageAssumptionBps'
     */
    readonly slippageAssumptionBps: $PropType['double'] | undefined;
    /**
     *   display name: 'TradeDesignId'
     */
    readonly tradeDesignId: $PropType['string'] | undefined;
    /**
     *   display name: 'VenuePair'
     */
    readonly venuePair: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<PaperSpreadForecast, PaperSpreadForecast.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof PaperSpreadForecast.Props = keyof PaperSpreadForecast.Props,
  > = $Osdk.Instance<PaperSpreadForecast, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof PaperSpreadForecast.Props = keyof PaperSpreadForecast.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface PaperSpreadForecast extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'PaperSpreadForecast';
  primaryKeyApiName: 'paperForecastId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: PaperSpreadForecast.ObjectSet;
    props: PaperSpreadForecast.Props;
    linksType: PaperSpreadForecast.Links;
    strictProps: PaperSpreadForecast.StrictProps;
    requiredProps: 'paperForecastId';
    apiName: 'PaperSpreadForecast';
    description: 'Paper-only persistence estimate from observed spread duration, observation count and signal count. It is an estimation, not a market-price prediction or expected profit, and execution remains none.';
    displayName: 'Paper Spread Forecast';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {};
    pluralDisplayName: 'Paper Spread Forecasts';
    primaryKeyApiName: 'paperForecastId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'Asset'
       */
      asset: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Assumptions'
       */
      assumptions: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ComparableKnownCount'
       */
      comparableKnownCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'ComparableRatio'
       */
      comparableRatio: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'EvidenceRefs'
       */
      evidenceRefs: $PropertyDef<'string', 'nullable', 'single'>;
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
       *   display name: 'ForecastKind'
       */
      forecastKind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ForecastLabel'
       */
      forecastLabel: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'FreshKnownCount'
       */
      freshKnownCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'FreshRatio'
       */
      freshRatio: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'InputsDigest'
       */
      inputsDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'NetSpreadBps'
       */
      netSpreadBps: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'ObservationCount'
       */
      observationCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'ObservedDurationSeconds'
       */
      observedDurationSeconds: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'PaperForecastId'
       */
      paperForecastId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'PersistenceEstimate'
       */
      persistenceEstimate: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'PersistenceHorizonSeconds'
       */
      persistenceHorizonSeconds: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'SchemaVersion'
       */
      schemaVersion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SignalCount'
       */
      signalCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'SignalId'
       */
      signalId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SlippageAssumptionBps'
       */
      slippageAssumptionBps: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'TradeDesignId'
       */
      tradeDesignId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'VenuePair'
       */
      venuePair: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.PaperSpreadForecast';
    status: 'ACTIVE';
    titleProperty: 'paperForecastId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const PaperSpreadForecast = {
  type: 'object',
  apiName: 'PaperSpreadForecast',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'paperForecastId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.PaperSpreadForecast',
  },
} satisfies PaperSpreadForecast & { internalDoNotUseMetadata: { rid: string } } as PaperSpreadForecast;
