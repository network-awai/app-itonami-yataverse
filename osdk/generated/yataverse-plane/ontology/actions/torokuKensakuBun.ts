import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace torokuKensakuBun {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    bunId: {
      description: undefined;
      displayName: 'BunId';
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
    hyodai: {
      description: undefined;
      displayName: 'Hyodai';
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
    keiroKind: {
      description: undefined;
      displayName: 'KeiroKind';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    saigoGyoSu: {
      description: undefined;
      displayName: 'SaigoGyoSu';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    sqlBun: {
      description: undefined;
      displayName: 'SqlBun';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Save a read-only allowlisted Yataverse Ontology SQL query to KensakuBun.
   */
  export interface Params {
    readonly bunId?: ActionParam.PrimitiveType<'string'> | null;

    readonly danmenId?: ActionParam.PrimitiveType<'string'> | null;

    readonly hyodai?: ActionParam.PrimitiveType<'string'> | null;

    readonly jikkoJikoku?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly keiroKind: ActionParam.PrimitiveType<'string'>;

    readonly saigoGyoSu?: ActionParam.PrimitiveType<'integer'> | null;

    readonly sqlBun?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Save a read-only allowlisted Yataverse Ontology SQL query to KensakuBun.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: torokuKensakuBun.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<torokuKensakuBun.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Save a read-only allowlisted Yataverse Ontology SQL query to KensakuBun.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [bunId]
 * @param {ActionParam.PrimitiveType<"string">} [danmenId]
 * @param {ActionParam.PrimitiveType<"string">} [hyodai]
 * @param {ActionParam.PrimitiveType<"timestamp">} [jikkoJikoku]
 * @param {ActionParam.PrimitiveType<"string">} keiroKind
 * @param {ActionParam.PrimitiveType<"integer">} [saigoGyoSu]
 * @param {ActionParam.PrimitiveType<"string">} [sqlBun]
 */
export interface torokuKensakuBun extends ActionDefinition<torokuKensakuBun.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'torokuKensakuBun';
    description: 'Save a read-only allowlisted Yataverse Ontology SQL query to KensakuBun.';
    displayName: 'Toroku Kensaku Bun';
    modifiedEntities: {
      KensakuBun: {
        created: true;
        modified: false;
      };
    };
    parameters: torokuKensakuBun.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.toroku-kensaku-bun';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'toroku-kensaku-bun';

    signatures: torokuKensakuBun.Signatures;
  };
  apiName: 'torokuKensakuBun';
  type: 'action';
  unsanitizedApiName: 'toroku-kensaku-bun';
  osdkMetadata: typeof $osdkMetadata;
}

export const torokuKensakuBun: torokuKensakuBun = {
  apiName: 'torokuKensakuBun',
  type: 'action',
  unsanitizedApiName: 'toroku-kensaku-bun',
  osdkMetadata: $osdkMetadata,
};
