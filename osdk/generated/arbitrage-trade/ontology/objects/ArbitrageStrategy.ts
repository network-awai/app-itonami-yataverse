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

export namespace ArbitrageStrategy {
  export type PropertyKeys =
    | 'clearHurdleCount'
    | 'dataAvailability'
    | 'evidenceRef'
    | 'execution'
    | 'executionEnabled'
    | 'feeAssumptionBps'
    | 'hurdleBps'
    | 'knownFrictionModel'
    | 'missingEvidenceFields'
    | 'observedEpisodeCount'
    | 'paperCostEvidenceRef'
    | 'paperCostScore'
    | 'requiredDataKinds'
    | 'requiresOwner'
    | 'schemaVersion'
    | 'slippageAssumptionBps'
    | 'strategyClass'
    | 'strategyId'
    | 'title';

  export type Links = {};

  export interface Props {
    /**
     *   display name: 'ClearHurdleCount'
     */
    readonly clearHurdleCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'DataAvailability'
     */
    readonly dataAvailability: $PropType['string'] | undefined;
    /**
     *   display name: 'EvidenceRef'
     */
    readonly evidenceRef: $PropType['string'] | undefined;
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
     *   display name: 'HurdleBps'
     */
    readonly hurdleBps: $PropType['double'] | undefined;
    /**
     *   display name: 'KnownFrictionModel'
     */
    readonly knownFrictionModel: $PropType['string'] | undefined;
    /**
     *   display name: 'MissingEvidenceFields'
     */
    readonly missingEvidenceFields: $PropType['string'] | undefined;
    /**
     *   display name: 'ObservedEpisodeCount'
     */
    readonly observedEpisodeCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'PaperCostEvidenceRef'
     */
    readonly paperCostEvidenceRef: $PropType['string'] | undefined;
    /**
     *   display name: 'PaperCostScore'
     */
    readonly paperCostScore: $PropType['double'] | undefined;
    /**
     *   display name: 'RequiredDataKinds'
     */
    readonly requiredDataKinds: $PropType['string'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'SchemaVersion'
     */
    readonly schemaVersion: $PropType['string'] | undefined;
    /**
     *   display name: 'SlippageAssumptionBps'
     */
    readonly slippageAssumptionBps: $PropType['double'] | undefined;
    /**
     *   display name: 'StrategyClass'
     */
    readonly strategyClass: $PropType['string'] | undefined;
    /**
     *   display name: 'StrategyId'
     */
    readonly strategyId: $PropType['string'];
    /**
     *   display name: 'Title'
     */
    readonly title: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<ArbitrageStrategy, ArbitrageStrategy.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof ArbitrageStrategy.Props = keyof ArbitrageStrategy.Props,
  > = $Osdk.Instance<ArbitrageStrategy, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof ArbitrageStrategy.Props = keyof ArbitrageStrategy.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface ArbitrageStrategy extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'ArbitrageStrategy';
  primaryKeyApiName: 'strategyId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: ArbitrageStrategy.ObjectSet;
    props: ArbitrageStrategy.Props;
    linksType: ArbitrageStrategy.Links;
    strictProps: ArbitrageStrategy.StrictProps;
    requiredProps: 'strategyId';
    apiName: 'ArbitrageStrategy';
    description: 'Registered paper-stage arbitrage strategy hypothesis. It records strategy class, required data kinds, data availability, known friction model and missing evidence. Execution stays none and requiresOwner stays true; registration never authorizes trading.';
    displayName: 'Arbitrage Strategy';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {};
    pluralDisplayName: 'Arbitrage Strategies';
    primaryKeyApiName: 'strategyId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ClearHurdleCount'
       */
      clearHurdleCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'DataAvailability'
       */
      dataAvailability: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'EvidenceRef'
       */
      evidenceRef: $PropertyDef<'string', 'nullable', 'single'>;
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
       *   display name: 'HurdleBps'
       */
      hurdleBps: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'KnownFrictionModel'
       */
      knownFrictionModel: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'MissingEvidenceFields'
       */
      missingEvidenceFields: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ObservedEpisodeCount'
       */
      observedEpisodeCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'PaperCostEvidenceRef'
       */
      paperCostEvidenceRef: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'PaperCostScore'
       */
      paperCostScore: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'RequiredDataKinds'
       */
      requiredDataKinds: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'SchemaVersion'
       */
      schemaVersion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SlippageAssumptionBps'
       */
      slippageAssumptionBps: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'StrategyClass'
       */
      strategyClass: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'StrategyId'
       */
      strategyId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Title'
       */
      title: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.ArbitrageStrategy';
    status: 'ACTIVE';
    titleProperty: 'title';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const ArbitrageStrategy = {
  type: 'object',
  apiName: 'ArbitrageStrategy',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'strategyId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.ArbitrageStrategy',
  },
} satisfies ArbitrageStrategy & { internalDoNotUseMetadata: { rid: string } } as ArbitrageStrategy;
