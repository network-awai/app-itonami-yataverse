import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace kakuninHoshinKiroku {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    eikyoHani: {
      description: undefined;
      displayName: 'EikyoHani';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    gaibuSoshin: {
      description: undefined;
      displayName: 'GaibuSoshin';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    handanRiyu: {
      description: undefined;
      displayName: 'HandanRiyu';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    hoshinId: {
      description: undefined;
      displayName: 'HoshinId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    kagyakuSei: {
      description: undefined;
      displayName: 'KagyakuSei';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    kakuninTier: {
      description: undefined;
      displayName: 'KakuninTier';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    kojinJoho: {
      description: undefined;
      displayName: 'KojinJoho';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    sosaApiName: {
      description: undefined;
      displayName: 'SosaApiName';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Record an evaluated deterministic ConfirmationPolicy decision.
   */
  export interface Params {
    readonly eikyoHani?: ActionParam.PrimitiveType<'string'> | null;

    readonly gaibuSoshin?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly handanRiyu?: ActionParam.PrimitiveType<'string'> | null;

    readonly hoshinId?: ActionParam.PrimitiveType<'string'> | null;

    readonly kagyakuSei?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly kakuninTier: ActionParam.PrimitiveType<'string'>;

    readonly kojinJoho?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly sosaApiName?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record an evaluated deterministic ConfirmationPolicy decision.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: kakuninHoshinKiroku.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<kakuninHoshinKiroku.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record an evaluated deterministic ConfirmationPolicy decision.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [eikyoHani]
 * @param {ActionParam.PrimitiveType<"boolean">} [gaibuSoshin]
 * @param {ActionParam.PrimitiveType<"string">} [handanRiyu]
 * @param {ActionParam.PrimitiveType<"string">} [hoshinId]
 * @param {ActionParam.PrimitiveType<"boolean">} [kagyakuSei]
 * @param {ActionParam.PrimitiveType<"string">} kakuninTier
 * @param {ActionParam.PrimitiveType<"boolean">} [kojinJoho]
 * @param {ActionParam.PrimitiveType<"string">} [sosaApiName]
 */
export interface kakuninHoshinKiroku extends ActionDefinition<kakuninHoshinKiroku.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'kakuninHoshinKiroku';
    description: 'Record an evaluated deterministic ConfirmationPolicy decision.';
    displayName: 'Kakunin Hoshin Kiroku';
    modifiedEntities: {
      KakuninHoshin: {
        created: true;
        modified: false;
      };
    };
    parameters: kakuninHoshinKiroku.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.kakunin-hoshin-kiroku';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'kakunin-hoshin-kiroku';

    signatures: kakuninHoshinKiroku.Signatures;
  };
  apiName: 'kakuninHoshinKiroku';
  type: 'action';
  unsanitizedApiName: 'kakunin-hoshin-kiroku';
  osdkMetadata: typeof $osdkMetadata;
}

export const kakuninHoshinKiroku: kakuninHoshinKiroku = {
  apiName: 'kakuninHoshinKiroku',
  type: 'action',
  unsanitizedApiName: 'kakunin-hoshin-kiroku',
  osdkMetadata: $osdkMetadata,
};
