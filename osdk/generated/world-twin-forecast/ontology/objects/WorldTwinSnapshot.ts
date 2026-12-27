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

export namespace WorldTwinSnapshot {
  export type PropertyKeys =
    | 'domain'
    | 'epistemicStatus'
    | 'fullTextBytesHeld'
    | 'observedAt'
    | 'piiExcluded'
    | 'provenanceCid'
    | 'rowCount'
    | 'schemaVersion'
    | 'sha256Digest'
    | 'snapshotId'
    | 'sourceId'
    | 'sourceUrl'
    | 'storageBackend'
    | 'validFrom'
    | 'validTo';

  export interface Links {
    readonly forecasts: TwinForecastRecord.ObjectSet;
  }

  export interface Props {
    /**
     *   display name: 'Domain'
     */
    readonly domain: $PropType['string'] | undefined;
    /**
     *   display name: 'EpistemicStatus'
     */
    readonly epistemicStatus: $PropType['string'] | undefined;
    /**
     *   display name: 'FullTextBytesHeld'
     */
    readonly fullTextBytesHeld: $PropType['integer'] | undefined;
    /**
     *   display name: 'ObservedAt'
     */
    readonly observedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'PiiExcluded'
     */
    readonly piiExcluded: $PropType['boolean'] | undefined;
    /**
     *   display name: 'ProvenanceCid'
     */
    readonly provenanceCid: $PropType['string'] | undefined;
    /**
     *   display name: 'RowCount'
     */
    readonly rowCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'SchemaVersion'
     */
    readonly schemaVersion: $PropType['string'] | undefined;
    /**
     *   display name: 'Sha256Digest'
     */
    readonly sha256Digest: $PropType['string'] | undefined;
    /**
     *   display name: 'SnapshotId'
     */
    readonly snapshotId: $PropType['string'];
    /**
     *   display name: 'SourceId'
     */
    readonly sourceId: $PropType['string'] | undefined;
    /**
     *   display name: 'SourceUrl'
     */
    readonly sourceUrl: $PropType['string'] | undefined;
    /**
     *   display name: 'StorageBackend'
     */
    readonly storageBackend: $PropType['string'] | undefined;
    /**
     *   display name: 'ValidFrom'
     */
    readonly validFrom: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'ValidTo'
     */
    readonly validTo: $PropType['timestamp'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<WorldTwinSnapshot, WorldTwinSnapshot.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof WorldTwinSnapshot.Props = keyof WorldTwinSnapshot.Props,
  > = $Osdk.Instance<WorldTwinSnapshot, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof WorldTwinSnapshot.Props = keyof WorldTwinSnapshot.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface WorldTwinSnapshot extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'WorldTwinSnapshot';
  primaryKeyApiName: 'snapshotId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: WorldTwinSnapshot.ObjectSet;
    props: WorldTwinSnapshot.Props;
    linksType: WorldTwinSnapshot.Links;
    strictProps: WorldTwinSnapshot.StrictProps;
    requiredProps: 'snapshotId';
    apiName: 'WorldTwinSnapshot';
    description: 'Content-addressed world twin snapshot metadata (fullTextBytesHeld=0, piiExcluded=true, Backblaze B2 or local-fixture only).';
    displayName: 'World Twin Snapshot';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      forecasts: $ObjectMetadata.Link<TwinForecastRecord, true>;
    };
    pluralDisplayName: 'World Twin Snapshots';
    primaryKeyApiName: 'snapshotId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'Domain'
       */
      domain: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'EpistemicStatus'
       */
      epistemicStatus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'FullTextBytesHeld'
       */
      fullTextBytesHeld: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'ObservedAt'
       */
      observedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'PiiExcluded'
       */
      piiExcluded: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'ProvenanceCid'
       */
      provenanceCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RowCount'
       */
      rowCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'SchemaVersion'
       */
      schemaVersion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Sha256Digest'
       */
      sha256Digest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SnapshotId'
       */
      snapshotId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'SourceId'
       */
      sourceId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SourceUrl'
       */
      sourceUrl: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'StorageBackend'
       */
      storageBackend: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ValidFrom'
       */
      validFrom: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'ValidTo'
       */
      validTo: $PropertyDef<'timestamp', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.world-twin-forecast.WorldTwinSnapshot';
    status: 'ACTIVE';
    titleProperty: 'snapshotId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const WorldTwinSnapshot = {
  type: 'object',
  apiName: 'WorldTwinSnapshot',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'snapshotId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.world-twin-forecast.WorldTwinSnapshot',
  },
} satisfies WorldTwinSnapshot & { internalDoNotUseMetadata: { rid: string } } as WorldTwinSnapshot;
