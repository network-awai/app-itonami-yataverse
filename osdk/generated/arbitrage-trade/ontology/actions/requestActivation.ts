import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace requestActivation {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    activationRequestId: {
      description: undefined;
      displayName: 'ActivationRequestId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    adrApprovalDigest: {
      description: undefined;
      displayName: 'AdrApprovalDigest';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    adrApprovalRef: {
      description: undefined;
      displayName: 'AdrApprovalRef';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    asset: {
      description: undefined;
      displayName: 'Asset';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    capPolicyId: {
      description: undefined;
      displayName: 'CapPolicyId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    createdAt: {
      description: undefined;
      displayName: 'CreatedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    killSwitchId: {
      description: undefined;
      displayName: 'KillSwitchId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    legalReviewDigest: {
      description: undefined;
      displayName: 'LegalReviewDigest';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    legalReviewRef: {
      description: undefined;
      displayName: 'LegalReviewRef';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    requestedBy: {
      description: undefined;
      displayName: 'RequestedBy';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    s3GateReceiptDigest: {
      description: undefined;
      displayName: 'S3GateReceiptDigest';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    s3GateReceiptRef: {
      description: undefined;
      displayName: 'S3GateReceiptRef';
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
    venueId: {
      description: undefined;
      displayName: 'VenueId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
  };

  /**
   * Record an owner-gated Phase B activation request with ADR approval, S3 gate receipt and legal review references. The action never enables execution; execution stays none and executionEnabled stays false.
   */
  export interface Params {
    readonly activationRequestId?: ActionParam.PrimitiveType<'string'> | null;

    readonly adrApprovalDigest?: ActionParam.PrimitiveType<'string'> | null;

    readonly adrApprovalRef?: ActionParam.PrimitiveType<'string'> | null;

    readonly asset?: ActionParam.PrimitiveType<'string'> | null;

    readonly capPolicyId?: ActionParam.PrimitiveType<'string'> | null;

    readonly createdAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly killSwitchId?: ActionParam.PrimitiveType<'string'> | null;

    readonly legalReviewDigest?: ActionParam.PrimitiveType<'string'> | null;

    readonly legalReviewRef?: ActionParam.PrimitiveType<'string'> | null;

    readonly requestedBy?: ActionParam.PrimitiveType<'string'> | null;

    readonly s3GateReceiptDigest?: ActionParam.PrimitiveType<'string'> | null;

    readonly s3GateReceiptRef?: ActionParam.PrimitiveType<'string'> | null;

    readonly status: ActionParam.PrimitiveType<'string'>;

    readonly venueId?: ActionParam.PrimitiveType<'string'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Record an owner-gated Phase B activation request with ADR approval, S3 gate receipt and legal review references. The action never enables execution; execution stays none and executionEnabled stays false.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: requestActivation.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<requestActivation.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Record an owner-gated Phase B activation request with ADR approval, S3 gate receipt and legal review references. The action never enables execution; execution stays none and executionEnabled stays false.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [activationRequestId]
 * @param {ActionParam.PrimitiveType<"string">} [adrApprovalDigest]
 * @param {ActionParam.PrimitiveType<"string">} [adrApprovalRef]
 * @param {ActionParam.PrimitiveType<"string">} [asset]
 * @param {ActionParam.PrimitiveType<"string">} [capPolicyId]
 * @param {ActionParam.PrimitiveType<"timestamp">} [createdAt]
 * @param {ActionParam.PrimitiveType<"string">} [killSwitchId]
 * @param {ActionParam.PrimitiveType<"string">} [legalReviewDigest]
 * @param {ActionParam.PrimitiveType<"string">} [legalReviewRef]
 * @param {ActionParam.PrimitiveType<"string">} [requestedBy]
 * @param {ActionParam.PrimitiveType<"string">} [s3GateReceiptDigest]
 * @param {ActionParam.PrimitiveType<"string">} [s3GateReceiptRef]
 * @param {ActionParam.PrimitiveType<"string">} status
 * @param {ActionParam.PrimitiveType<"string">} [venueId]
 */
export interface requestActivation extends ActionDefinition<requestActivation.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'requestActivation';
    description: 'Record an owner-gated Phase B activation request with ADR approval, S3 gate receipt and legal review references. The action never enables execution; execution stays none and executionEnabled stays false.';
    displayName: 'Request Activation';
    modifiedEntities: {
      ActivationRequest: {
        created: true;
        modified: false;
      };
    };
    parameters: requestActivation.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.arbitrage-trade.request-activation';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'request-activation';

    signatures: requestActivation.Signatures;
  };
  apiName: 'requestActivation';
  type: 'action';
  unsanitizedApiName: 'request-activation';
  osdkMetadata: typeof $osdkMetadata;
}

export const requestActivation: requestActivation = {
  apiName: 'requestActivation',
  type: 'action',
  unsanitizedApiName: 'request-activation',
  osdkMetadata: $osdkMetadata,
};
