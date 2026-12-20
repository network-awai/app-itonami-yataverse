import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace allocateRevenue {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    allocatedAt: {
      description: undefined;
      displayName: 'AllocatedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    allocationId: {
      description: undefined;
      displayName: 'AllocationId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    amount: {
      description: undefined;
      displayName: 'Amount';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    asset: {
      description: undefined;
      displayName: 'Asset';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    intakeId: {
      description: undefined;
      displayName: 'IntakeId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    purpose: {
      description: undefined;
      displayName: 'Purpose';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    receiptCid: {
      description: undefined;
      displayName: 'ReceiptCid';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    status: {
      description: undefined;
      displayName: 'Status';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * ADR 0033 design-layer allocation of a donation receipt to running cost or relief pool. No live money movement.
   */
  export interface Params {
    readonly allocatedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly allocationId?: ActionParam.PrimitiveType<'string'> | null;

    readonly amount?: ActionParam.PrimitiveType<'double'> | null;

    readonly asset?: ActionParam.PrimitiveType<'string'> | null;

    readonly intakeId?: ActionParam.PrimitiveType<'string'> | null;

    readonly purpose: ActionParam.PrimitiveType<'string'>;

    readonly receiptCid?: ActionParam.PrimitiveType<'string'> | null;

    readonly status: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * ADR 0033 design-layer allocation of a donation receipt to running cost or relief pool. No live money movement.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: allocateRevenue.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<allocateRevenue.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * ADR 0033 design-layer allocation of a donation receipt to running cost or relief pool. No live money movement.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"timestamp">} [allocatedAt]
 * @param {ActionParam.PrimitiveType<"string">} [allocationId]
 * @param {ActionParam.PrimitiveType<"double">} [amount]
 * @param {ActionParam.PrimitiveType<"string">} [asset]
 * @param {ActionParam.PrimitiveType<"string">} [intakeId]
 * @param {ActionParam.PrimitiveType<"string">} purpose
 * @param {ActionParam.PrimitiveType<"string">} [receiptCid]
 * @param {ActionParam.PrimitiveType<"string">} status
 */
export interface allocateRevenue extends ActionDefinition<allocateRevenue.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'allocateRevenue';
    description: 'ADR 0033 design-layer allocation of a donation receipt to running cost or relief pool. No live money movement.';
    displayName: 'Allocate Revenue';
    modifiedEntities: {
      RevenueAllocation: {
        created: true;
        modified: false;
      };
    };
    parameters: allocateRevenue.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.allocate-revenue';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'allocate-revenue';

    signatures: allocateRevenue.Signatures;
  };
  apiName: 'allocateRevenue';
  type: 'action';
  unsanitizedApiName: 'allocate-revenue';
  osdkMetadata: typeof $osdkMetadata;
}

export const allocateRevenue: allocateRevenue = {
  apiName: 'allocateRevenue',
  type: 'action',
  unsanitizedApiName: 'allocate-revenue',
  osdkMetadata: $osdkMetadata,
};
