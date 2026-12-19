import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace jikkoAsshukuPack {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    b2BackedOnly: {
      description: undefined;
      displayName: 'B2BackedOnly';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    branchName: {
      description: undefined;
      displayName: 'BranchName';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    casStatus: {
      description: undefined;
      displayName: 'CasStatus';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    compressionRatioBps: {
      description: undefined;
      displayName: 'CompressionRatioBps';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    danmenId: {
      description: undefined;
      displayName: 'DanmenId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    expectedHeadCid: {
      description: undefined;
      displayName: 'ExpectedHeadCid';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    fullTextBytesHeld: {
      description: undefined;
      displayName: 'FullTextBytesHeld';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    hoshinId: {
      description: undefined;
      displayName: 'HoshinId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    inputBytes: {
      description: undefined;
      displayName: 'InputBytes';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    jikkoId: {
      description: undefined;
      displayName: 'JikkoId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    jikkoJikoku: {
      description: undefined;
      displayName: 'JikkoJikoku';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    jikkoMode: {
      description: undefined;
      displayName: 'JikkoMode';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    mergedDeltaCount: {
      description: undefined;
      displayName: 'MergedDeltaCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    outputBytes: {
      description: undefined;
      displayName: 'OutputBytes';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    piiExcluded: {
      description: undefined;
      displayName: 'PiiExcluded';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    r2Used: {
      description: undefined;
      displayName: 'R2Used';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    resultBasePackCid: {
      description: undefined;
      displayName: 'ResultBasePackCid';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    resultHeadCid: {
      description: undefined;
      displayName: 'ResultHeadCid';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Record a VALIDATE_ONLY plan or VALIDATE_AND_EXECUTE HeadCAS compaction receipt in AsshukuJikko.
   */
  export interface Params {
    readonly b2BackedOnly?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly branchName?: ActionParam.PrimitiveType<'string'> | null;

    readonly casStatus: ActionParam.PrimitiveType<'string'>;

    readonly compressionRatioBps?: ActionParam.PrimitiveType<'integer'> | null;

    readonly danmenId?: ActionParam.PrimitiveType<'string'> | null;

    readonly expectedHeadCid?: ActionParam.PrimitiveType<'string'> | null;

    readonly fullTextBytesHeld?: ActionParam.PrimitiveType<'integer'> | null;

    readonly hoshinId?: ActionParam.PrimitiveType<'string'> | null;

    readonly inputBytes?: ActionParam.PrimitiveType<'integer'> | null;

    readonly jikkoId?: ActionParam.PrimitiveType<'string'> | null;

    readonly jikkoJikoku?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly jikkoMode: ActionParam.PrimitiveType<'string'>;

    readonly mergedDeltaCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly outputBytes?: ActionParam.PrimitiveType<'integer'> | null;

    readonly piiExcluded?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly r2Used?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly resultBasePackCid?: ActionParam.PrimitiveType<'string'> | null;

    readonly resultHeadCid?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record a VALIDATE_ONLY plan or VALIDATE_AND_EXECUTE HeadCAS compaction receipt in AsshukuJikko.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: jikkoAsshukuPack.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<jikkoAsshukuPack.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record a VALIDATE_ONLY plan or VALIDATE_AND_EXECUTE HeadCAS compaction receipt in AsshukuJikko.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"boolean">} [b2BackedOnly]
 * @param {ActionParam.PrimitiveType<"string">} [branchName]
 * @param {ActionParam.PrimitiveType<"string">} casStatus
 * @param {ActionParam.PrimitiveType<"integer">} [compressionRatioBps]
 * @param {ActionParam.PrimitiveType<"string">} [danmenId]
 * @param {ActionParam.PrimitiveType<"string">} [expectedHeadCid]
 * @param {ActionParam.PrimitiveType<"integer">} [fullTextBytesHeld]
 * @param {ActionParam.PrimitiveType<"string">} [hoshinId]
 * @param {ActionParam.PrimitiveType<"integer">} [inputBytes]
 * @param {ActionParam.PrimitiveType<"string">} [jikkoId]
 * @param {ActionParam.PrimitiveType<"timestamp">} [jikkoJikoku]
 * @param {ActionParam.PrimitiveType<"string">} jikkoMode
 * @param {ActionParam.PrimitiveType<"integer">} [mergedDeltaCount]
 * @param {ActionParam.PrimitiveType<"integer">} [outputBytes]
 * @param {ActionParam.PrimitiveType<"boolean">} [piiExcluded]
 * @param {ActionParam.PrimitiveType<"boolean">} [r2Used]
 * @param {ActionParam.PrimitiveType<"string">} [resultBasePackCid]
 * @param {ActionParam.PrimitiveType<"string">} [resultHeadCid]
 */
export interface jikkoAsshukuPack extends ActionDefinition<jikkoAsshukuPack.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'jikkoAsshukuPack';
    description: 'Record a VALIDATE_ONLY plan or VALIDATE_AND_EXECUTE HeadCAS compaction receipt in AsshukuJikko.';
    displayName: 'Jikko Asshuku Pack';
    modifiedEntities: {
      AsshukuJikko: {
        created: true;
        modified: false;
      };
    };
    parameters: jikkoAsshukuPack.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.jikko-asshuku-pack';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'jikko-asshuku-pack';

    signatures: jikkoAsshukuPack.Signatures;
  };
  apiName: 'jikkoAsshukuPack';
  type: 'action';
  unsanitizedApiName: 'jikko-asshuku-pack';
  osdkMetadata: typeof $osdkMetadata;
}

export const jikkoAsshukuPack: jikkoAsshukuPack = {
  apiName: 'jikkoAsshukuPack',
  type: 'action',
  unsanitizedApiName: 'jikko-asshuku-pack',
  osdkMetadata: $osdkMetadata,
};
