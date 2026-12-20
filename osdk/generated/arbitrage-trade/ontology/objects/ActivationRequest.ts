import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { CapPolicy } from './CapPolicy.js';
import type { GateEvaluation } from './GateEvaluation.js';
import type { KillSwitch } from './KillSwitch.js';
import type {
  PropertyKeys as $PropertyKeys,
  ObjectTypeDefinition as $ObjectTypeDefinition,
  ObjectMetadata as $ObjectMetadata,
} from '@osdk/client';
import type {
  ObjectSet as $ObjectSet,
  Osdk as $Osdk,
  OsdkObject as $OsdkObject,
  PropertyValueWireToClient as $PropType,
  SingleLinkAccessor as $SingleLinkAccessor,
} from '@osdk/client';

export namespace ActivationRequest {
  export type PropertyKeys =
    | 'activationRequestId'
    | 'adrApprovalDigest'
    | 'adrApprovalRef'
    | 'asset'
    | 'capPolicyId'
    | 'createdAt'
    | 'execution'
    | 'executionEnabled'
    | 'killSwitchId'
    | 'legalReviewDigest'
    | 'legalReviewRef'
    | 'requestedBy'
    | 'requiresOwner'
    | 's3GateReceiptDigest'
    | 's3GateReceiptRef'
    | 'status'
    | 'venueId';

  export interface Links {
    readonly capPolicy: $SingleLinkAccessor<CapPolicy>;
    readonly gateEvaluations: GateEvaluation.ObjectSet;
    readonly killSwitch: $SingleLinkAccessor<KillSwitch>;
  }

  export interface Props {
    /**
     *   display name: 'ActivationRequestId'
     */
    readonly activationRequestId: $PropType['string'];
    /**
     *   display name: 'AdrApprovalDigest'
     */
    readonly adrApprovalDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'AdrApprovalRef'
     */
    readonly adrApprovalRef: $PropType['string'] | undefined;
    /**
     *   display name: 'Asset'
     */
    readonly asset: $PropType['string'] | undefined;
    /**
     *   display name: 'CapPolicyId'
     */
    readonly capPolicyId: $PropType['string'] | undefined;
    /**
     *   display name: 'CreatedAt'
     */
    readonly createdAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'Execution'
     */
    readonly execution: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'KillSwitchId'
     */
    readonly killSwitchId: $PropType['string'] | undefined;
    /**
     *   display name: 'LegalReviewDigest'
     */
    readonly legalReviewDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'LegalReviewRef'
     */
    readonly legalReviewRef: $PropType['string'] | undefined;
    /**
     *   display name: 'RequestedBy'
     */
    readonly requestedBy: $PropType['string'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'S3GateReceiptDigest'
     */
    readonly s3GateReceiptDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'S3GateReceiptRef'
     */
    readonly s3GateReceiptRef: $PropType['string'] | undefined;
    /**
     *   display name: 'Status'
     */
    readonly status: $PropType['string'] | undefined;
    /**
     *   display name: 'VenueId'
     */
    readonly venueId: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<ActivationRequest, ActivationRequest.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof ActivationRequest.Props = keyof ActivationRequest.Props,
  > = $Osdk.Instance<ActivationRequest, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof ActivationRequest.Props = keyof ActivationRequest.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface ActivationRequest extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'ActivationRequest';
  primaryKeyApiName: 'activationRequestId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: ActivationRequest.ObjectSet;
    props: ActivationRequest.Props;
    linksType: ActivationRequest.Links;
    strictProps: ActivationRequest.StrictProps;
    requiredProps: 'activationRequestId';
    apiName: 'ActivationRequest';
    description: 'Request to evaluate Phase B activation. It records evidence references only. requiresOwner is always true and executionEnabled is always false; a request never activates execution.';
    displayName: 'Activation Request';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      capPolicy: $ObjectMetadata.Link<CapPolicy, false>;
      gateEvaluations: $ObjectMetadata.Link<GateEvaluation, true>;
      killSwitch: $ObjectMetadata.Link<KillSwitch, false>;
    };
    pluralDisplayName: 'Activation Requests';
    primaryKeyApiName: 'activationRequestId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ActivationRequestId'
       */
      activationRequestId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'AdrApprovalDigest'
       */
      adrApprovalDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'AdrApprovalRef'
       */
      adrApprovalRef: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Asset'
       */
      asset: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CapPolicyId'
       */
      capPolicyId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CreatedAt'
       */
      createdAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'Execution'
       */
      execution: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'KillSwitchId'
       */
      killSwitchId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'LegalReviewDigest'
       */
      legalReviewDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'LegalReviewRef'
       */
      legalReviewRef: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RequestedBy'
       */
      requestedBy: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'S3GateReceiptDigest'
       */
      s3GateReceiptDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'S3GateReceiptRef'
       */
      s3GateReceiptRef: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Status'
       */
      status: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'VenueId'
       */
      venueId: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.ActivationRequest';
    status: 'ACTIVE';
    titleProperty: 'activationRequestId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const ActivationRequest = {
  type: 'object',
  apiName: 'ActivationRequest',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'activationRequestId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.ActivationRequest',
  },
} satisfies ActivationRequest & { internalDoNotUseMetadata: { rid: string } } as ActivationRequest;
