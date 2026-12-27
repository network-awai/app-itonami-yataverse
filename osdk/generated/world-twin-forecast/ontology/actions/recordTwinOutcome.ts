import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace recordTwinOutcome {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    forecastId: {
      description: undefined;
      displayName: 'ForecastId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    observedAt: {
      description: undefined;
      displayName: 'ObservedAt';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    outcomeId: {
      description: undefined;
      displayName: 'OutcomeId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    realizedValue: {
      description: undefined;
      displayName: 'RealizedValue';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    result: {
      description: undefined;
      displayName: 'Result';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    scoredBy: {
      description: undefined;
      displayName: 'ScoredBy';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    seedReplaced: {
      description: undefined;
      displayName: 'SeedReplaced';
      multiplicity: false;
      nullable: false;
      type: 'boolean';
    };
    sourceDigest: {
      description: undefined;
      displayName: 'SourceDigest';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    sourceRef: {
      description: undefined;
      displayName: 'SourceRef';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * VALIDATE_ONLY append-only outcome observation. Rejects duplicate outcomeId, seedReplaced=true, invalid scorer prefixes, invalid results, and missing or unsafe sourceRef.
   */
  export interface Params {
    readonly forecastId: ActionParam.PrimitiveType<'string'>;

    readonly observedAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly outcomeId: ActionParam.PrimitiveType<'string'>;

    readonly realizedValue?: ActionParam.PrimitiveType<'double'> | null;

    readonly result: ActionParam.PrimitiveType<'string'>;

    readonly scoredBy: ActionParam.PrimitiveType<'string'>;

    readonly seedReplaced: ActionParam.PrimitiveType<'boolean'>;

    readonly sourceDigest: ActionParam.PrimitiveType<'string'>;

    readonly sourceRef: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * VALIDATE_ONLY append-only outcome observation. Rejects duplicate outcomeId, seedReplaced=true, invalid scorer prefixes, invalid results, and missing or unsafe sourceRef.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: recordTwinOutcome.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<recordTwinOutcome.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * VALIDATE_ONLY append-only outcome observation. Rejects duplicate outcomeId, seedReplaced=true, invalid scorer prefixes, invalid results, and missing or unsafe sourceRef.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} forecastId
 * @param {ActionParam.PrimitiveType<"timestamp">} observedAt
 * @param {ActionParam.PrimitiveType<"string">} outcomeId
 * @param {ActionParam.PrimitiveType<"double">} [realizedValue]
 * @param {ActionParam.PrimitiveType<"string">} result
 * @param {ActionParam.PrimitiveType<"string">} scoredBy
 * @param {ActionParam.PrimitiveType<"boolean">} seedReplaced
 * @param {ActionParam.PrimitiveType<"string">} sourceDigest
 * @param {ActionParam.PrimitiveType<"string">} sourceRef
 */
export interface recordTwinOutcome extends ActionDefinition<recordTwinOutcome.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'recordTwinOutcome';
    description: 'VALIDATE_ONLY append-only outcome observation. Rejects duplicate outcomeId, seedReplaced=true, invalid scorer prefixes, invalid results, and missing or unsafe sourceRef.';
    displayName: 'Record Twin Outcome';
    modifiedEntities: {
      TwinOutcomeObservation: {
        created: true;
        modified: false;
      };
    };
    parameters: recordTwinOutcome.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.world-twin-forecast.record-twin-outcome';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'record-twin-outcome';

    signatures: recordTwinOutcome.Signatures;
  };
  apiName: 'recordTwinOutcome';
  type: 'action';
  unsanitizedApiName: 'record-twin-outcome';
  osdkMetadata: typeof $osdkMetadata;
}

export const recordTwinOutcome: recordTwinOutcome = {
  apiName: 'recordTwinOutcome',
  type: 'action',
  unsanitizedApiName: 'record-twin-outcome',
  osdkMetadata: $osdkMetadata,
};
