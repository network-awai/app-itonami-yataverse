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

export namespace MarketAnalysis {
  export type PropertyKeys =
    | 'analysisLabel'
    | 'asset'
    | 'avgDurationSeconds'
    | 'avgSpreadBps'
    | 'comparableKnownCount'
    | 'comparableRatio'
    | 'evidenceRefs'
    | 'execution'
    | 'executionEnabled'
    | 'freshKnownCount'
    | 'freshRatio'
    | 'marketAnalysisId'
    | 'maxDurationSeconds'
    | 'maxSpreadBps'
    | 'minDurationSeconds'
    | 'minSpreadBps'
    | 'observationCount'
    | 'requiresOwner'
    | 'schemaVersion'
    | 'signalCount'
    | 'venuePair';

  export type Links = {};

  export interface Props {
    /**
     *   display name: 'AnalysisLabel'
     */
    readonly analysisLabel: $PropType['string'] | undefined;
    /**
     *   display name: 'Asset'
     */
    readonly asset: $PropType['string'] | undefined;
    /**
     *   display name: 'AvgDurationSeconds'
     */
    readonly avgDurationSeconds: $PropType['double'] | undefined;
    /**
     *   display name: 'AvgSpreadBps'
     */
    readonly avgSpreadBps: $PropType['double'] | undefined;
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
     *   display name: 'FreshKnownCount'
     */
    readonly freshKnownCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'FreshRatio'
     */
    readonly freshRatio: $PropType['double'] | undefined;
    /**
     *   display name: 'MarketAnalysisId'
     */
    readonly marketAnalysisId: $PropType['string'];
    /**
     *   display name: 'MaxDurationSeconds'
     */
    readonly maxDurationSeconds: $PropType['integer'] | undefined;
    /**
     *   display name: 'MaxSpreadBps'
     */
    readonly maxSpreadBps: $PropType['double'] | undefined;
    /**
     *   display name: 'MinDurationSeconds'
     */
    readonly minDurationSeconds: $PropType['integer'] | undefined;
    /**
     *   display name: 'MinSpreadBps'
     */
    readonly minSpreadBps: $PropType['double'] | undefined;
    /**
     *   display name: 'ObservationCount'
     */
    readonly observationCount: $PropType['integer'] | undefined;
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
     *   display name: 'VenuePair'
     */
    readonly venuePair: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<MarketAnalysis, MarketAnalysis.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof MarketAnalysis.Props = keyof MarketAnalysis.Props,
  > = $Osdk.Instance<MarketAnalysis, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof MarketAnalysis.Props = keyof MarketAnalysis.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface MarketAnalysis extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'MarketAnalysis';
  primaryKeyApiName: 'marketAnalysisId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: MarketAnalysis.ObjectSet;
    props: MarketAnalysis.Props;
    linksType: MarketAnalysis.Links;
    strictProps: MarketAnalysis.StrictProps;
    requiredProps: 'marketAnalysisId';
    apiName: 'MarketAnalysis';
    description: 'Deterministic per venue-pair/asset analysis over observed signals and observations. It reports observed spread and duration metrics only, with no future-return prediction and no execution.';
    displayName: 'Market Analysis';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {};
    pluralDisplayName: 'Market Analyses';
    primaryKeyApiName: 'marketAnalysisId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'AnalysisLabel'
       */
      analysisLabel: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Asset'
       */
      asset: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'AvgDurationSeconds'
       */
      avgDurationSeconds: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'AvgSpreadBps'
       */
      avgSpreadBps: $PropertyDef<'double', 'nullable', 'single'>;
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
       *   display name: 'FreshKnownCount'
       */
      freshKnownCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'FreshRatio'
       */
      freshRatio: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'MarketAnalysisId'
       */
      marketAnalysisId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'MaxDurationSeconds'
       */
      maxDurationSeconds: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'MaxSpreadBps'
       */
      maxSpreadBps: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'MinDurationSeconds'
       */
      minDurationSeconds: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'MinSpreadBps'
       */
      minSpreadBps: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'ObservationCount'
       */
      observationCount: $PropertyDef<'integer', 'nullable', 'single'>;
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
       *   display name: 'VenuePair'
       */
      venuePair: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.MarketAnalysis';
    status: 'ACTIVE';
    titleProperty: 'marketAnalysisId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const MarketAnalysis = {
  type: 'object',
  apiName: 'MarketAnalysis',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'marketAnalysisId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.MarketAnalysis',
  },
} satisfies MarketAnalysis & { internalDoNotUseMetadata: { rid: string } } as MarketAnalysis;
