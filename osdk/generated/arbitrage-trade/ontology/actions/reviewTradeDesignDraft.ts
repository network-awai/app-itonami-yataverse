import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { TradeDesign } from '../objects/TradeDesign.js';

export namespace reviewTradeDesignDraft {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    objectToModifyParameter: {
      description: undefined;
      displayName: 'Modify object';
      multiplicity: false;
      nullable: false;
      type: ActionMetadata.DataType.Object<TradeDesign>;
    };
    reviewedAt: {
      description: undefined;
      displayName: 'ReviewedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    reviewNote: {
      description: undefined;
      displayName: 'ReviewNote';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    state: {
      description: undefined;
      displayName: 'State';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * Record review of a design-only draft. Review never activates execution and never clears the owner gate.
   */
  export interface Params {
    readonly objectToModifyParameter: ActionParam.ObjectType<TradeDesign>;

    readonly reviewedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly reviewNote?: ActionParam.PrimitiveType<'string'> | null;

    readonly state: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record review of a design-only draft. Review never activates execution and never clears the owner gate.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: reviewTradeDesignDraft.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<reviewTradeDesignDraft.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record review of a design-only draft. Review never activates execution and never clears the owner gate.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.ObjectType<TradeDesign>} objectToModifyParameter
 * @param {ActionParam.PrimitiveType<"timestamp">} [reviewedAt]
 * @param {ActionParam.PrimitiveType<"string">} [reviewNote]
 * @param {ActionParam.PrimitiveType<"string">} state
 */
export interface reviewTradeDesignDraft extends ActionDefinition<reviewTradeDesignDraft.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'reviewTradeDesignDraft';
    description: 'Record review of a design-only draft. Review never activates execution and never clears the owner gate.';
    displayName: 'Review Trade Design Draft';
    modifiedEntities: {
      TradeDesign: {
        created: false;
        modified: true;
      };
    };
    parameters: reviewTradeDesignDraft.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.review-trade-design-draft';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'review-trade-design-draft';

    signatures: reviewTradeDesignDraft.Signatures;
  };
  apiName: 'reviewTradeDesignDraft';
  type: 'action';
  unsanitizedApiName: 'review-trade-design-draft';
  osdkMetadata: typeof $osdkMetadata;
}

export const reviewTradeDesignDraft: reviewTradeDesignDraft = {
  apiName: 'reviewTradeDesignDraft',
  type: 'action',
  unsanitizedApiName: 'review-trade-design-draft',
  osdkMetadata: $osdkMetadata,
};
