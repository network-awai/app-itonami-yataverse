import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace recordDonationIntake {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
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
    payerRef: {
      description: undefined;
      displayName: 'PayerRef';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    receiptCid: {
      description: undefined;
      displayName: 'ReceiptCid';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    receivedAt: {
      description: undefined;
      displayName: 'ReceivedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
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
   * ADR 0033 design-layer record of a donation receipt. No wallet, signing key, or live rail is bound.
   */
  export interface Params {
    readonly amount?: ActionParam.PrimitiveType<'double'> | null;

    readonly asset?: ActionParam.PrimitiveType<'string'> | null;

    readonly intakeId?: ActionParam.PrimitiveType<'string'> | null;

    readonly payerRef?: ActionParam.PrimitiveType<'string'> | null;

    readonly receiptCid?: ActionParam.PrimitiveType<'string'> | null;

    readonly receivedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly status: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * ADR 0033 design-layer record of a donation receipt. No wallet, signing key, or live rail is bound.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: recordDonationIntake.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<recordDonationIntake.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * ADR 0033 design-layer record of a donation receipt. No wallet, signing key, or live rail is bound.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"double">} [amount]
 * @param {ActionParam.PrimitiveType<"string">} [asset]
 * @param {ActionParam.PrimitiveType<"string">} [intakeId]
 * @param {ActionParam.PrimitiveType<"string">} [payerRef]
 * @param {ActionParam.PrimitiveType<"string">} [receiptCid]
 * @param {ActionParam.PrimitiveType<"timestamp">} [receivedAt]
 * @param {ActionParam.PrimitiveType<"string">} status
 */
export interface recordDonationIntake extends ActionDefinition<recordDonationIntake.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'recordDonationIntake';
    description: 'ADR 0033 design-layer record of a donation receipt. No wallet, signing key, or live rail is bound.';
    displayName: 'Record Donation Intake';
    modifiedEntities: {
      DonationIntake: {
        created: true;
        modified: false;
      };
    };
    parameters: recordDonationIntake.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.record-donation-intake';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'record-donation-intake';

    signatures: recordDonationIntake.Signatures;
  };
  apiName: 'recordDonationIntake';
  type: 'action';
  unsanitizedApiName: 'record-donation-intake';
  osdkMetadata: typeof $osdkMetadata;
}

export const recordDonationIntake: recordDonationIntake = {
  apiName: 'recordDonationIntake',
  type: 'action',
  unsanitizedApiName: 'record-donation-intake',
  osdkMetadata: $osdkMetadata,
};
