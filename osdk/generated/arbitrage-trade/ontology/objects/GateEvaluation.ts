import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { ActivationRequest } from './ActivationRequest.js';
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

export namespace GateEvaluation {
  export type PropertyKeys =
    | 'activationRequestId'
    | 'evidenceDigest'
    | 'evidenceRef'
    | 'executionEnabled'
    | 'expiresAt'
    | 'gate'
    | 'gateEvaluationId'
    | 'note'
    | 'observedAt'
    | 'requiresOwner'
    | 'schemaVersion'
    | 'status';

  export interface Links {
    readonly activationRequest: $SingleLinkAccessor<ActivationRequest>;
  }

  export interface Props {
    /**
     *   display name: 'ActivationRequestId'
     */
    readonly activationRequestId: $PropType['string'] | undefined;
    /**
     *   display name: 'EvidenceDigest'
     */
    readonly evidenceDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'EvidenceRef'
     */
    readonly evidenceRef: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'ExpiresAt'
     */
    readonly expiresAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'Gate'
     */
    readonly gate: $PropType['string'] | undefined;
    /**
     *   display name: 'GateEvaluationId'
     */
    readonly gateEvaluationId: $PropType['string'];
    /**
     *   display name: 'Note'
     */
    readonly note: $PropType['string'] | undefined;
    /**
     *   display name: 'ObservedAt'
     */
    readonly observedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'SchemaVersion'
     */
    readonly schemaVersion: $PropType['string'] | undefined;
    /**
     *   display name: 'Status'
     */
    readonly status: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<GateEvaluation, GateEvaluation.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof GateEvaluation.Props = keyof GateEvaluation.Props,
  > = $Osdk.Instance<GateEvaluation, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof GateEvaluation.Props = keyof GateEvaluation.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface GateEvaluation extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'GateEvaluation';
  primaryKeyApiName: 'gateEvaluationId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: GateEvaluation.ObjectSet;
    props: GateEvaluation.Props;
    linksType: GateEvaluation.Links;
    strictProps: GateEvaluation.StrictProps;
    requiredProps: 'gateEvaluationId';
    apiName: 'GateEvaluation';
    description: 'Read-only evaluation result of one ADR 0033 / ADR 0057 gate. Missing or unknown evidence is not-ready, never ready. A ready result is an input for an owner decision, not execution permission.';
    displayName: 'Gate Evaluation';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      activationRequest: $ObjectMetadata.Link<ActivationRequest, false>;
    };
    pluralDisplayName: 'Gate Evaluations';
    primaryKeyApiName: 'gateEvaluationId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ActivationRequestId'
       */
      activationRequestId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'EvidenceDigest'
       */
      evidenceDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'EvidenceRef'
       */
      evidenceRef: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'ExpiresAt'
       */
      expiresAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'Gate'
       */
      gate: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'GateEvaluationId'
       */
      gateEvaluationId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Note'
       */
      note: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ObservedAt'
       */
      observedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'SchemaVersion'
       */
      schemaVersion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Status'
       */
      status: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.GateEvaluation';
    status: 'ACTIVE';
    titleProperty: 'gateEvaluationId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const GateEvaluation = {
  type: 'object',
  apiName: 'GateEvaluation',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'gateEvaluationId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.GateEvaluation',
  },
} satisfies GateEvaluation & { internalDoNotUseMetadata: { rid: string } } as GateEvaluation;
