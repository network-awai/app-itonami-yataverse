import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace torokuLeakAnalysis {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    actorHints: {
      description: undefined;
      displayName: 'ActorHints';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    analysisId: {
      description: undefined;
      displayName: 'AnalysisId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    domains: {
      description: undefined;
      displayName: 'Domains';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    hasEmails: {
      description: undefined;
      displayName: 'HasEmails';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    hasPasswords: {
      description: undefined;
      displayName: 'HasPasswords';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    kind: {
      description: undefined;
      displayName: 'Kind';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    model: {
      description: undefined;
      displayName: 'Model';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    path: {
      description: undefined;
      displayName: 'Path';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    promptSha256: {
      description: undefined;
      displayName: 'PromptSha256';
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
    summary: {
      description: undefined;
      displayName: 'Summary';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Record a Murakumo ontology analysis claim for one decompressed member.
   */
  export interface Params {
    readonly actorHints?: ActionParam.PrimitiveType<'string'> | null;

    readonly analysisId?: ActionParam.PrimitiveType<'string'> | null;

    readonly domains?: ActionParam.PrimitiveType<'string'> | null;

    readonly hasEmails?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly hasPasswords?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly kind?: ActionParam.PrimitiveType<'string'> | null;

    readonly model?: ActionParam.PrimitiveType<'string'> | null;

    readonly path?: ActionParam.PrimitiveType<'string'> | null;

    readonly promptSha256?: ActionParam.PrimitiveType<'string'> | null;

    readonly severity: ActionParam.PrimitiveType<'string'>;

    readonly summary?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a Murakumo ontology analysis claim for one decompressed member.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: torokuLeakAnalysis.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<torokuLeakAnalysis.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a Murakumo ontology analysis claim for one decompressed member.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [actorHints]
 * @param {ActionParam.PrimitiveType<"string">} [analysisId]
 * @param {ActionParam.PrimitiveType<"string">} [domains]
 * @param {ActionParam.PrimitiveType<"boolean">} [hasEmails]
 * @param {ActionParam.PrimitiveType<"boolean">} [hasPasswords]
 * @param {ActionParam.PrimitiveType<"string">} [kind]
 * @param {ActionParam.PrimitiveType<"string">} [model]
 * @param {ActionParam.PrimitiveType<"string">} [path]
 * @param {ActionParam.PrimitiveType<"string">} [promptSha256]
 * @param {ActionParam.PrimitiveType<"string">} severity
 * @param {ActionParam.PrimitiveType<"string">} [summary]
 */
export interface torokuLeakAnalysis extends ActionDefinition<torokuLeakAnalysis.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'torokuLeakAnalysis';
    description: 'Record a Murakumo ontology analysis claim for one decompressed member.';
    displayName: 'Toroku Leak Analysis';
    modifiedEntities: {
      LeakAnalysis: {
        created: true;
        modified: false;
      };
    };
    parameters: torokuLeakAnalysis.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.toroku-leak-analysis';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'toroku-leak-analysis';

    signatures: torokuLeakAnalysis.Signatures;
  };
  apiName: 'torokuLeakAnalysis';
  type: 'action';
  unsanitizedApiName: 'toroku-leak-analysis';
  osdkMetadata: typeof $osdkMetadata;
}

export const torokuLeakAnalysis: torokuLeakAnalysis = {
  apiName: 'torokuLeakAnalysis',
  type: 'action',
  unsanitizedApiName: 'toroku-leak-analysis',
  osdkMetadata: $osdkMetadata,
};
