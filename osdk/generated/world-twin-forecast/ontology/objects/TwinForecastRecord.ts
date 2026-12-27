import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { TwinOutcomeObservation } from './TwinOutcomeObservation.js';
import type { WorldTwinSnapshot } from './WorldTwinSnapshot.js';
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

export namespace TwinForecastRecord {
  export type PropertyKeys =
    | 'createdAt'
    | 'falsifiersJson'
    | 'forecastId'
    | 'frozen'
    | 'horizonDays'
    | 'lowerBound'
    | 'modelKind'
    | 'predictedProbability'
    | 'predictedValue'
    | 'premisesJson'
    | 'question'
    | 'runId'
    | 'schemaVersion'
    | 'seedDigest'
    | 'snapshotId'
    | 'upperBound';

  export interface Links {
    readonly outcomes: TwinOutcomeObservation.ObjectSet;
    readonly snapshot: $SingleLinkAccessor<WorldTwinSnapshot>;
  }

  export interface Props {
    /**
     *   display name: 'CreatedAt'
     */
    readonly createdAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'FalsifiersJson'
     */
    readonly falsifiersJson: $PropType['string'] | undefined;
    /**
     *   display name: 'ForecastId'
     */
    readonly forecastId: $PropType['string'];
    /**
     *   display name: 'Frozen'
     */
    readonly frozen: $PropType['boolean'] | undefined;
    /**
     *   display name: 'HorizonDays'
     */
    readonly horizonDays: $PropType['integer'] | undefined;
    /**
     *   display name: 'LowerBound'
     */
    readonly lowerBound: $PropType['double'] | undefined;
    /**
     *   display name: 'ModelKind'
     */
    readonly modelKind: $PropType['string'] | undefined;
    /**
     *   display name: 'PredictedProbability'
     */
    readonly predictedProbability: $PropType['double'] | undefined;
    /**
     *   display name: 'PredictedValue'
     */
    readonly predictedValue: $PropType['double'] | undefined;
    /**
     *   display name: 'PremisesJson'
     */
    readonly premisesJson: $PropType['string'] | undefined;
    /**
     *   display name: 'Question'
     */
    readonly question: $PropType['string'] | undefined;
    /**
     *   display name: 'RunId'
     */
    readonly runId: $PropType['string'] | undefined;
    /**
     *   display name: 'SchemaVersion'
     */
    readonly schemaVersion: $PropType['string'] | undefined;
    /**
     *   display name: 'SeedDigest'
     */
    readonly seedDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'SnapshotId'
     */
    readonly snapshotId: $PropType['string'] | undefined;
    /**
     *   display name: 'UpperBound'
     */
    readonly upperBound: $PropType['double'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<TwinForecastRecord, TwinForecastRecord.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TwinForecastRecord.Props = keyof TwinForecastRecord.Props,
  > = $Osdk.Instance<TwinForecastRecord, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TwinForecastRecord.Props = keyof TwinForecastRecord.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface TwinForecastRecord extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'TwinForecastRecord';
  primaryKeyApiName: 'forecastId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: TwinForecastRecord.ObjectSet;
    props: TwinForecastRecord.Props;
    linksType: TwinForecastRecord.Links;
    strictProps: TwinForecastRecord.StrictProps;
    requiredProps: 'forecastId';
    apiName: 'TwinForecastRecord';
    description: 'Append-only immutable frozen forecast bound to a snapshot, run, falsifiers array, premises and seed digest.';
    displayName: 'Twin Forecast Record';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      outcomes: $ObjectMetadata.Link<TwinOutcomeObservation, true>;
      snapshot: $ObjectMetadata.Link<WorldTwinSnapshot, false>;
    };
    pluralDisplayName: 'Twin Forecast Records';
    primaryKeyApiName: 'forecastId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'CreatedAt'
       */
      createdAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'FalsifiersJson'
       */
      falsifiersJson: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ForecastId'
       */
      forecastId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Frozen'
       */
      frozen: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'HorizonDays'
       */
      horizonDays: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'LowerBound'
       */
      lowerBound: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'ModelKind'
       */
      modelKind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'PredictedProbability'
       */
      predictedProbability: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'PredictedValue'
       */
      predictedValue: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'PremisesJson'
       */
      premisesJson: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Question'
       */
      question: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RunId'
       */
      runId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SchemaVersion'
       */
      schemaVersion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SeedDigest'
       */
      seedDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SnapshotId'
       */
      snapshotId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'UpperBound'
       */
      upperBound: $PropertyDef<'double', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.world-twin-forecast.TwinForecastRecord';
    status: 'ACTIVE';
    titleProperty: 'forecastId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const TwinForecastRecord = {
  type: 'object',
  apiName: 'TwinForecastRecord',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'forecastId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.world-twin-forecast.TwinForecastRecord',
  },
} satisfies TwinForecastRecord & { internalDoNotUseMetadata: { rid: string } } as TwinForecastRecord;
