import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace freezeTwinForecast {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    createdAt: {
      description: undefined;
      displayName: 'CreatedAt';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    falsifiersJson: {
      description: undefined;
      displayName: 'FalsifiersJson';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    forecastId: {
      description: undefined;
      displayName: 'ForecastId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    horizonDays: {
      description: undefined;
      displayName: 'HorizonDays';
      multiplicity: false;
      nullable: false;
      type: 'integer';
    };
    lowerBound: {
      description: undefined;
      displayName: 'LowerBound';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    modelKind: {
      description: undefined;
      displayName: 'ModelKind';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    predictedProbability: {
      description: undefined;
      displayName: 'PredictedProbability';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    predictedValue: {
      description: undefined;
      displayName: 'PredictedValue';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    premisesJson: {
      description: undefined;
      displayName: 'PremisesJson';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    question: {
      description: undefined;
      displayName: 'Question';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    runId: {
      description: undefined;
      displayName: 'RunId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    seedDigest: {
      description: undefined;
      displayName: 'SeedDigest';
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
    upperBound: {
      description: undefined;
      displayName: 'UpperBound';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
  };

  /**
   * VALIDATE_ONLY append-only creation of a frozen forecast. Rejects duplicate forecastId, empty falsifiers, missing runId/snapshotId, and frozen=false overrides.
   */
  export interface Params {
    readonly createdAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly falsifiersJson: ActionParam.PrimitiveType<'string'>;

    readonly forecastId: ActionParam.PrimitiveType<'string'>;

    readonly horizonDays: ActionParam.PrimitiveType<'integer'>;

    readonly lowerBound?: ActionParam.PrimitiveType<'double'> | null;

    readonly modelKind: ActionParam.PrimitiveType<'string'>;

    readonly predictedProbability?: ActionParam.PrimitiveType<'double'> | null;

    readonly predictedValue?: ActionParam.PrimitiveType<'double'> | null;

    readonly premisesJson: ActionParam.PrimitiveType<'string'>;

    readonly question: ActionParam.PrimitiveType<'string'>;

    readonly runId: ActionParam.PrimitiveType<'string'>;

    readonly seedDigest: ActionParam.PrimitiveType<'string'>;

    readonly snapshotId: ActionParam.PrimitiveType<'string'>;

    readonly upperBound?: ActionParam.PrimitiveType<'double'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * VALIDATE_ONLY append-only creation of a frozen forecast. Rejects duplicate forecastId, empty falsifiers, missing runId/snapshotId, and frozen=false overrides.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: freezeTwinForecast.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<freezeTwinForecast.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * VALIDATE_ONLY append-only creation of a frozen forecast. Rejects duplicate forecastId, empty falsifiers, missing runId/snapshotId, and frozen=false overrides.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"timestamp">} createdAt
 * @param {ActionParam.PrimitiveType<"string">} falsifiersJson
 * @param {ActionParam.PrimitiveType<"string">} forecastId
 * @param {ActionParam.PrimitiveType<"integer">} horizonDays
 * @param {ActionParam.PrimitiveType<"double">} [lowerBound]
 * @param {ActionParam.PrimitiveType<"string">} modelKind
 * @param {ActionParam.PrimitiveType<"double">} [predictedProbability]
 * @param {ActionParam.PrimitiveType<"double">} [predictedValue]
 * @param {ActionParam.PrimitiveType<"string">} premisesJson
 * @param {ActionParam.PrimitiveType<"string">} question
 * @param {ActionParam.PrimitiveType<"string">} runId
 * @param {ActionParam.PrimitiveType<"string">} seedDigest
 * @param {ActionParam.PrimitiveType<"string">} snapshotId
 * @param {ActionParam.PrimitiveType<"double">} [upperBound]
 */
export interface freezeTwinForecast extends ActionDefinition<freezeTwinForecast.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'freezeTwinForecast';
    description: 'VALIDATE_ONLY append-only creation of a frozen forecast. Rejects duplicate forecastId, empty falsifiers, missing runId/snapshotId, and frozen=false overrides.';
    displayName: 'Freeze Twin Forecast';
    modifiedEntities: {
      TwinForecastRecord: {
        created: true;
        modified: false;
      };
    };
    parameters: freezeTwinForecast.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.world-twin-forecast.freeze-twin-forecast';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'freeze-twin-forecast';

    signatures: freezeTwinForecast.Signatures;
  };
  apiName: 'freezeTwinForecast';
  type: 'action';
  unsanitizedApiName: 'freeze-twin-forecast';
  osdkMetadata: typeof $osdkMetadata;
}

export const freezeTwinForecast: freezeTwinForecast = {
  apiName: 'freezeTwinForecast',
  type: 'action',
  unsanitizedApiName: 'freeze-twin-forecast',
  osdkMetadata: $osdkMetadata,
};
