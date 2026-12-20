import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace registerArbitrageOpportunity {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    createdAt: {
      description: undefined;
      displayName: 'CreatedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    estimatedAffectedPopulation: {
      description: undefined;
      displayName: 'EstimatedAffectedPopulation';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    evidenceRefs: {
      description: undefined;
      displayName: 'EvidenceRefs';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    generatedAt: {
      description: undefined;
      displayName: 'GeneratedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    kind: {
      description: undefined;
      displayName: 'Kind';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    opportunityId: {
      description: undefined;
      displayName: 'OpportunityId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    scope: {
      description: undefined;
      displayName: 'Scope';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    severity: {
      description: undefined;
      displayName: 'Severity';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    status: {
      description: undefined;
      displayName: 'Status';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    title: {
      description: undefined;
      displayName: 'Title';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    topicCategory: {
      description: undefined;
      displayName: 'TopicCategory';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Design-layer VALIDATE_ONLY record of an observed or proposed opportunity. No trade execution is authorized.
   */
  export interface Params {
    readonly createdAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly estimatedAffectedPopulation?: ActionParam.PrimitiveType<'integer'> | null;

    readonly evidenceRefs?: ActionParam.PrimitiveType<'string'> | null;

    readonly generatedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly kind: ActionParam.PrimitiveType<'string'>;

    readonly opportunityId?: ActionParam.PrimitiveType<'string'> | null;

    readonly scope?: ActionParam.PrimitiveType<'string'> | null;

    readonly severity: ActionParam.PrimitiveType<'string'>;

    readonly status: ActionParam.PrimitiveType<'string'>;

    readonly title?: ActionParam.PrimitiveType<'string'> | null;

    readonly topicCategory?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Design-layer VALIDATE_ONLY record of an observed or proposed opportunity. No trade execution is authorized.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: registerArbitrageOpportunity.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<registerArbitrageOpportunity.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Design-layer VALIDATE_ONLY record of an observed or proposed opportunity. No trade execution is authorized.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"timestamp">} [createdAt]
 * @param {ActionParam.PrimitiveType<"integer">} [estimatedAffectedPopulation]
 * @param {ActionParam.PrimitiveType<"string">} [evidenceRefs]
 * @param {ActionParam.PrimitiveType<"timestamp">} [generatedAt]
 * @param {ActionParam.PrimitiveType<"string">} kind
 * @param {ActionParam.PrimitiveType<"string">} [opportunityId]
 * @param {ActionParam.PrimitiveType<"string">} [scope]
 * @param {ActionParam.PrimitiveType<"string">} severity
 * @param {ActionParam.PrimitiveType<"string">} status
 * @param {ActionParam.PrimitiveType<"string">} [title]
 * @param {ActionParam.PrimitiveType<"string">} [topicCategory]
 */
export interface registerArbitrageOpportunity extends ActionDefinition<registerArbitrageOpportunity.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'registerArbitrageOpportunity';
    description: 'Design-layer VALIDATE_ONLY record of an observed or proposed opportunity. No trade execution is authorized.';
    displayName: 'Register Arbitrage Opportunity';
    modifiedEntities: {
      ArbitrageOpportunity: {
        created: true;
        modified: false;
      };
    };
    parameters: registerArbitrageOpportunity.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.register-arbitrage-opportunity';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'register-arbitrage-opportunity';

    signatures: registerArbitrageOpportunity.Signatures;
  };
  apiName: 'registerArbitrageOpportunity';
  type: 'action';
  unsanitizedApiName: 'register-arbitrage-opportunity';
  osdkMetadata: typeof $osdkMetadata;
}

export const registerArbitrageOpportunity: registerArbitrageOpportunity = {
  apiName: 'registerArbitrageOpportunity',
  type: 'action',
  unsanitizedApiName: 'register-arbitrage-opportunity',
  osdkMetadata: $osdkMetadata,
};
