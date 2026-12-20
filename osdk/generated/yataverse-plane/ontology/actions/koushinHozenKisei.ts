import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { HozenKisei } from '../objects/HozenKisei.js';

export namespace koushinHozenKisei {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    danmenId: {
      description: undefined;
      displayName: 'DanmenId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    kagiMode: {
      description: undefined;
      displayName: 'KagiMode';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    kanryoJikoku: {
      description: undefined;
      displayName: 'KanryoJikoku';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    kiseiKind: {
      description: undefined;
      displayName: 'KiseiKind';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    kokaStatus: {
      description: undefined;
      displayName: 'KokaStatus';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    objectToModifyParameter: {
      description: undefined;
      displayName: 'Modify object';
      multiplicity: false;
      nullable: false;
      type: ActionMetadata.DataType.Object<HozenKisei>;
    };
  };

  /**
   * Update the lifecycle status or mode on an existing HozenKisei policy record.
   */
  export interface Params {
    readonly danmenId?: ActionParam.PrimitiveType<'string'> | null;

    readonly kagiMode?: ActionParam.PrimitiveType<'string'> | null;

    readonly kanryoJikoku?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly kiseiKind?: ActionParam.PrimitiveType<'string'> | null;

    readonly kokaStatus: ActionParam.PrimitiveType<'string'>;

    readonly objectToModifyParameter: ActionParam.ObjectType<HozenKisei>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Update the lifecycle status or mode on an existing HozenKisei policy record.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: koushinHozenKisei.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<koushinHozenKisei.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Update the lifecycle status or mode on an existing HozenKisei policy record.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [danmenId]
 * @param {ActionParam.PrimitiveType<"string">} [kagiMode]
 * @param {ActionParam.PrimitiveType<"timestamp">} [kanryoJikoku]
 * @param {ActionParam.PrimitiveType<"string">} [kiseiKind]
 * @param {ActionParam.PrimitiveType<"string">} kokaStatus
 * @param {ActionParam.ObjectType<HozenKisei>} objectToModifyParameter
 */
export interface koushinHozenKisei extends ActionDefinition<koushinHozenKisei.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'koushinHozenKisei';
    description: 'Update the lifecycle status or mode on an existing HozenKisei policy record.';
    displayName: 'Koushin Hozen Kisei';
    modifiedEntities: {
      HozenKisei: {
        created: false;
        modified: true;
      };
    };
    parameters: koushinHozenKisei.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.koushin-hozen-kisei';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'koushin-hozen-kisei';

    signatures: koushinHozenKisei.Signatures;
  };
  apiName: 'koushinHozenKisei';
  type: 'action';
  unsanitizedApiName: 'koushin-hozen-kisei';
  osdkMetadata: typeof $osdkMetadata;
}

export const koushinHozenKisei: koushinHozenKisei = {
  apiName: 'koushinHozenKisei',
  type: 'action',
  unsanitizedApiName: 'koushin-hozen-kisei',
  osdkMetadata: $osdkMetadata,
};
