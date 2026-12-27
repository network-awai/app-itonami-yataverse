import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { TwinForecastRecord } from './TwinForecastRecord.js';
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

export namespace TwinOutcomeObservation {
  export type PropertyKeys =
    | 'forecastId'
    | 'observedAt'
    | 'outcomeId'
    | 'realizedValue'
    | 'result'
    | 'schemaVersion'
    | 'scoredBy'
    | 'seedReplaced'
    | 'sourceDigest'
    | 'sourceRef';

  export interface Links {
    readonly forecast: $SingleLinkAccessor<TwinForecastRecord>;
  }

  export interface Props {
    /**
     *   display name: 'ForecastId'
     */
    readonly forecastId: $PropType['string'] | undefined;
    /**
     *   display name: 'ObservedAt'
     */
    readonly observedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'OutcomeId'
     */
    readonly outcomeId: $PropType['string'];
    /**
     *   display name: 'RealizedValue'
     */
    readonly realizedValue: $PropType['double'] | undefined;
    /**
     *   display name: 'Result'
     */
    readonly result: $PropType['string'] | undefined;
    /**
     *   display name: 'SchemaVersion'
     */
    readonly schemaVersion: $PropType['string'] | undefined;
    /**
     *   display name: 'ScoredBy'
     */
    readonly scoredBy: $PropType['string'] | undefined;
    /**
     *   display name: 'SeedReplaced'
     */
    readonly seedReplaced: $PropType['boolean'] | undefined;
    /**
     *   display name: 'SourceDigest'
     */
    readonly sourceDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'SourceRef'
     */
    readonly sourceRef: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<TwinOutcomeObservation, TwinOutcomeObservation.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TwinOutcomeObservation.Props = keyof TwinOutcomeObservation.Props,
  > = $Osdk.Instance<TwinOutcomeObservation, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TwinOutcomeObservation.Props = keyof TwinOutcomeObservation.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface TwinOutcomeObservation extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'TwinOutcomeObservation';
  primaryKeyApiName: 'outcomeId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: TwinOutcomeObservation.ObjectSet;
    props: TwinOutcomeObservation.Props;
    linksType: TwinOutcomeObservation.Links;
    strictProps: TwinOutcomeObservation.StrictProps;
    requiredProps: 'outcomeId';
    apiName: 'TwinOutcomeObservation';
    description: 'Append-only immutable outcome observation distinguishing person: human scoring from observer: automated verifiable feed observations. seedReplaced is always false.';
    displayName: 'Twin Outcome Observation';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      forecast: $ObjectMetadata.Link<TwinForecastRecord, false>;
    };
    pluralDisplayName: 'Twin Outcome Observations';
    primaryKeyApiName: 'outcomeId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ForecastId'
       */
      forecastId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ObservedAt'
       */
      observedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'OutcomeId'
       */
      outcomeId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'RealizedValue'
       */
      realizedValue: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'Result'
       */
      result: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SchemaVersion'
       */
      schemaVersion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ScoredBy'
       */
      scoredBy: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SeedReplaced'
       */
      seedReplaced: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'SourceDigest'
       */
      sourceDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SourceRef'
       */
      sourceRef: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.world-twin-forecast.TwinOutcomeObservation';
    status: 'ACTIVE';
    titleProperty: 'outcomeId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const TwinOutcomeObservation = {
  type: 'object',
  apiName: 'TwinOutcomeObservation',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'outcomeId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.world-twin-forecast.TwinOutcomeObservation',
  },
} satisfies TwinOutcomeObservation & { internalDoNotUseMetadata: { rid: string } } as TwinOutcomeObservation;
