import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace torokuKirokuDanmen {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    basisCid: {
      description: undefined;
      displayName: 'BasisCid';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    danmenId: {
      description: undefined;
      displayName: 'DanmenId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    hokankoStatus: {
      description: undefined;
      displayName: 'HokankoStatus';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    hyodai: {
      description: undefined;
      displayName: 'Hyodai';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    jijitsuSu: {
      description: undefined;
      displayName: 'JijitsuSu';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    kakoShoyusha: {
      description: undefined;
      displayName: 'KakoShoyusha';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    quadSu: {
      description: undefined;
      displayName: 'QuadSu';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    shomeiKensho: {
      description: undefined;
      displayName: 'ShomeiKensho';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    sobaKind: {
      description: undefined;
      displayName: 'SobaKind';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    torokuJikoku: {
      description: undefined;
      displayName: 'TorokuJikoku';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
  };

  /**
   * Register a verified snapshot or snapshot/v2 pack in the KirokuDanmen ledger.
   */
  export interface Params {
    readonly basisCid?: ActionParam.PrimitiveType<'string'> | null;

    readonly danmenId?: ActionParam.PrimitiveType<'string'> | null;

    readonly hokankoStatus: ActionParam.PrimitiveType<'string'>;

    readonly hyodai?: ActionParam.PrimitiveType<'string'> | null;

    readonly jijitsuSu?: ActionParam.PrimitiveType<'integer'> | null;

    readonly kakoShoyusha?: ActionParam.PrimitiveType<'string'> | null;

    readonly quadSu?: ActionParam.PrimitiveType<'integer'> | null;

    readonly shomeiKensho?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly sobaKind: ActionParam.PrimitiveType<'string'>;

    readonly torokuJikoku?: ActionParam.PrimitiveType<'timestamp'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Register a verified snapshot or snapshot/v2 pack in the KirokuDanmen ledger.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: torokuKirokuDanmen.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<torokuKirokuDanmen.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Register a verified snapshot or snapshot/v2 pack in the KirokuDanmen ledger.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [basisCid]
 * @param {ActionParam.PrimitiveType<"string">} [danmenId]
 * @param {ActionParam.PrimitiveType<"string">} hokankoStatus
 * @param {ActionParam.PrimitiveType<"string">} [hyodai]
 * @param {ActionParam.PrimitiveType<"integer">} [jijitsuSu]
 * @param {ActionParam.PrimitiveType<"string">} [kakoShoyusha]
 * @param {ActionParam.PrimitiveType<"integer">} [quadSu]
 * @param {ActionParam.PrimitiveType<"boolean">} [shomeiKensho]
 * @param {ActionParam.PrimitiveType<"string">} sobaKind
 * @param {ActionParam.PrimitiveType<"timestamp">} [torokuJikoku]
 */
export interface torokuKirokuDanmen extends ActionDefinition<torokuKirokuDanmen.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'torokuKirokuDanmen';
    description: 'Register a verified snapshot or snapshot/v2 pack in the KirokuDanmen ledger.';
    displayName: 'Toroku Kiroku Danmen';
    modifiedEntities: {
      KirokuDanmen: {
        created: true;
        modified: false;
      };
    };
    parameters: torokuKirokuDanmen.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.toroku-kiroku-danmen';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'toroku-kiroku-danmen';

    signatures: torokuKirokuDanmen.Signatures;
  };
  apiName: 'torokuKirokuDanmen';
  type: 'action';
  unsanitizedApiName: 'toroku-kiroku-danmen';
  osdkMetadata: typeof $osdkMetadata;
}

export const torokuKirokuDanmen: torokuKirokuDanmen = {
  apiName: 'torokuKirokuDanmen',
  type: 'action',
  unsanitizedApiName: 'toroku-kiroku-danmen',
  osdkMetadata: $osdkMetadata,
};
