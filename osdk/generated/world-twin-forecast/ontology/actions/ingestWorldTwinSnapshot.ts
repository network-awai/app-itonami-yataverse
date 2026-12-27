import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace ingestWorldTwinSnapshot {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    domain: {
      description: undefined;
      displayName: 'Domain';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    epistemicStatus: {
      description: undefined;
      displayName: 'EpistemicStatus';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    fullTextBytesHeld: {
      description: undefined;
      displayName: 'FullTextBytesHeld';
      multiplicity: false;
      nullable: false;
      type: 'integer';
    };
    observedAt: {
      description: undefined;
      displayName: 'ObservedAt';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    piiExcluded: {
      description: undefined;
      displayName: 'PiiExcluded';
      multiplicity: false;
      nullable: false;
      type: 'boolean';
    };
    provenanceCid: {
      description: undefined;
      displayName: 'ProvenanceCid';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    rowCount: {
      description: undefined;
      displayName: 'RowCount';
      multiplicity: false;
      nullable: false;
      type: 'integer';
    };
    sha256Digest: {
      description: undefined;
      displayName: 'Sha256Digest';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    snapshotId: {
      description: undefined;
      displayName: 'SnapshotId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    sourceId: {
      description: undefined;
      displayName: 'SourceId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    sourceUrl: {
      description: undefined;
      displayName: 'SourceUrl';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    storageBackend: {
      description: undefined;
      displayName: 'StorageBackend';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    validFrom: {
      description: undefined;
      displayName: 'ValidFrom';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    validTo: {
      description: undefined;
      displayName: 'ValidTo';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
  };

  /**
   * VALIDATE_ONLY snapshot registration enforcing fullTextBytesHeld=0, piiExcluded=true, valid sha256Digest, and public HTTPS non-SSRF URLs.
   */
  export interface Params {
    readonly domain: ActionParam.PrimitiveType<'string'>;

    readonly epistemicStatus: ActionParam.PrimitiveType<'string'>;

    readonly fullTextBytesHeld: ActionParam.PrimitiveType<'integer'>;

    readonly observedAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly piiExcluded: ActionParam.PrimitiveType<'boolean'>;

    readonly provenanceCid: ActionParam.PrimitiveType<'string'>;

    readonly rowCount: ActionParam.PrimitiveType<'integer'>;

    readonly sha256Digest: ActionParam.PrimitiveType<'string'>;

    readonly snapshotId: ActionParam.PrimitiveType<'string'>;

    readonly sourceId: ActionParam.PrimitiveType<'string'>;

    readonly sourceUrl?: ActionParam.PrimitiveType<'string'> | null;

    readonly storageBackend: ActionParam.PrimitiveType<'string'>;

    readonly validFrom: ActionParam.PrimitiveType<'timestamp'>;

    readonly validTo?: ActionParam.PrimitiveType<'timestamp'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * VALIDATE_ONLY snapshot registration enforcing fullTextBytesHeld=0, piiExcluded=true, valid sha256Digest, and public HTTPS non-SSRF URLs.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: ingestWorldTwinSnapshot.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<ingestWorldTwinSnapshot.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * VALIDATE_ONLY snapshot registration enforcing fullTextBytesHeld=0, piiExcluded=true, valid sha256Digest, and public HTTPS non-SSRF URLs.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} domain
 * @param {ActionParam.PrimitiveType<"string">} epistemicStatus
 * @param {ActionParam.PrimitiveType<"integer">} fullTextBytesHeld
 * @param {ActionParam.PrimitiveType<"timestamp">} observedAt
 * @param {ActionParam.PrimitiveType<"boolean">} piiExcluded
 * @param {ActionParam.PrimitiveType<"string">} provenanceCid
 * @param {ActionParam.PrimitiveType<"integer">} rowCount
 * @param {ActionParam.PrimitiveType<"string">} sha256Digest
 * @param {ActionParam.PrimitiveType<"string">} snapshotId
 * @param {ActionParam.PrimitiveType<"string">} sourceId
 * @param {ActionParam.PrimitiveType<"string">} [sourceUrl]
 * @param {ActionParam.PrimitiveType<"string">} storageBackend
 * @param {ActionParam.PrimitiveType<"timestamp">} validFrom
 * @param {ActionParam.PrimitiveType<"timestamp">} [validTo]
 */
export interface ingestWorldTwinSnapshot extends ActionDefinition<ingestWorldTwinSnapshot.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'ingestWorldTwinSnapshot';
    description: 'VALIDATE_ONLY snapshot registration enforcing fullTextBytesHeld=0, piiExcluded=true, valid sha256Digest, and public HTTPS non-SSRF URLs.';
    displayName: 'Ingest World Twin Snapshot';
    modifiedEntities: {
      WorldTwinSnapshot: {
        created: true;
        modified: false;
      };
    };
    parameters: ingestWorldTwinSnapshot.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.world-twin-forecast.ingest-world-twin-snapshot';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'ingest-world-twin-snapshot';

    signatures: ingestWorldTwinSnapshot.Signatures;
  };
  apiName: 'ingestWorldTwinSnapshot';
  type: 'action';
  unsanitizedApiName: 'ingest-world-twin-snapshot';
  osdkMetadata: typeof $osdkMetadata;
}

export const ingestWorldTwinSnapshot: ingestWorldTwinSnapshot = {
  apiName: 'ingestWorldTwinSnapshot',
  type: 'action',
  unsanitizedApiName: 'ingest-world-twin-snapshot',
  osdkMetadata: $osdkMetadata,
};
