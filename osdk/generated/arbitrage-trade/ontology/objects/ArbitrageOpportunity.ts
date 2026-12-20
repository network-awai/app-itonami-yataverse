import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { PriceObservation } from './PriceObservation.js';
import type { ArbitrageSignal } from './ArbitrageSignal.js';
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

export namespace ArbitrageOpportunity {
  export type PropertyKeys =
    | 'complianceFrameworks'
    | 'createdAt'
    | 'estimatedAffectedPopulation'
    | 'evidenceRefs'
    | 'executionEnabled'
    | 'generatedAt'
    | 'kind'
    | 'opportunityId'
    | 'requiresOwner'
    | 'scope'
    | 'severity'
    | 'status'
    | 'title'
    | 'topicCategory';

  export interface Links {
    readonly observations: PriceObservation.ObjectSet;
    readonly signals: ArbitrageSignal.ObjectSet;
  }

  export interface Props {
    /**
     *   display name: 'ComplianceFrameworks'
     */
    readonly complianceFrameworks: $PropType['string'] | undefined;
    /**
     *   display name: 'CreatedAt'
     */
    readonly createdAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'EstimatedAffectedPopulation'
     */
    readonly estimatedAffectedPopulation: $PropType['integer'] | undefined;
    /**
     *   display name: 'EvidenceRefs'
     */
    readonly evidenceRefs: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'GeneratedAt'
     */
    readonly generatedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'Kind'
     */
    readonly kind: $PropType['string'] | undefined;
    /**
     *   display name: 'OpportunityId'
     */
    readonly opportunityId: $PropType['string'];
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Scope'
     */
    readonly scope: $PropType['string'] | undefined;
    /**
     *   display name: 'Severity'
     */
    readonly severity: $PropType['string'] | undefined;
    /**
     *   display name: 'Status'
     */
    readonly status: $PropType['string'] | undefined;
    /**
     *   display name: 'Title'
     */
    readonly title: $PropType['string'] | undefined;
    /**
     *   display name: 'TopicCategory'
     */
    readonly topicCategory: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<ArbitrageOpportunity, ArbitrageOpportunity.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof ArbitrageOpportunity.Props = keyof ArbitrageOpportunity.Props,
  > = $Osdk.Instance<ArbitrageOpportunity, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof ArbitrageOpportunity.Props = keyof ArbitrageOpportunity.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface ArbitrageOpportunity extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'ArbitrageOpportunity';
  primaryKeyApiName: 'opportunityId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: ArbitrageOpportunity.ObjectSet;
    props: ArbitrageOpportunity.Props;
    linksType: ArbitrageOpportunity.Links;
    strictProps: ArbitrageOpportunity.StrictProps;
    requiredProps: 'opportunityId';
    apiName: 'ArbitrageOpportunity';
    description: 'Observed or proposed price or non-financial asymmetry. Phase A records a design proposal only; it never grants execution.';
    displayName: 'Arbitrage Opportunity';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      observations: $ObjectMetadata.Link<PriceObservation, true>;
      signals: $ObjectMetadata.Link<ArbitrageSignal, true>;
    };
    pluralDisplayName: 'Arbitrage Opportunities';
    primaryKeyApiName: 'opportunityId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ComplianceFrameworks'
       */
      complianceFrameworks: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CreatedAt'
       */
      createdAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'EstimatedAffectedPopulation'
       */
      estimatedAffectedPopulation: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'EvidenceRefs'
       */
      evidenceRefs: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'GeneratedAt'
       */
      generatedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'Kind'
       */
      kind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'OpportunityId'
       */
      opportunityId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Scope'
       */
      scope: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Severity'
       */
      severity: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Status'
       */
      status: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Title'
       */
      title: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'TopicCategory'
       */
      topicCategory: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.ArbitrageOpportunity';
    status: 'ACTIVE';
    titleProperty: 'title';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const ArbitrageOpportunity = {
  type: 'object',
  apiName: 'ArbitrageOpportunity',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'opportunityId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.ArbitrageOpportunity',
  },
} satisfies ArbitrageOpportunity & { internalDoNotUseMetadata: { rid: string } } as ArbitrageOpportunity;
