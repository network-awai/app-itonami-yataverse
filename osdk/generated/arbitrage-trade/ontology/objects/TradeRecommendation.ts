import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { RecommendationScorecard } from './RecommendationScorecard.js';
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

export namespace TradeRecommendation {
  export type PropertyKeys =
    | 'chosenOption'
    | 'evidenceRefs'
    | 'execution'
    | 'executionEnabled'
    | 'grantsAuthority'
    | 'inputsDigest'
    | 'ownerDecisionRequired'
    | 'ownerReason'
    | 'rationale'
    | 'recommendationId'
    | 'recommendationLabel'
    | 'requiresOwner'
    | 'schemaVersion'
    | 'scorecardId'
    | 'signalId'
    | 'suggestion'
    | 'totalScore'
    | 'tradeDesignId';

  export interface Links {
    readonly scorecard: $SingleLinkAccessor<RecommendationScorecard>;
  }

  export interface Props {
    /**
     *   display name: 'ChosenOption'
     */
    readonly chosenOption: $PropType['string'] | undefined;
    /**
     *   display name: 'EvidenceRefs'
     */
    readonly evidenceRefs: $PropType['string'] | undefined;
    /**
     *   display name: 'Execution'
     */
    readonly execution: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'GrantsAuthority'
     */
    readonly grantsAuthority: $PropType['boolean'] | undefined;
    /**
     *   display name: 'InputsDigest'
     */
    readonly inputsDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'OwnerDecisionRequired'
     */
    readonly ownerDecisionRequired: $PropType['boolean'] | undefined;
    /**
     *   display name: 'OwnerReason'
     */
    readonly ownerReason: $PropType['string'] | undefined;
    /**
     *   display name: 'Rationale'
     */
    readonly rationale: $PropType['string'] | undefined;
    /**
     *   display name: 'RecommendationId'
     */
    readonly recommendationId: $PropType['string'];
    /**
     *   display name: 'RecommendationLabel'
     */
    readonly recommendationLabel: $PropType['string'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'SchemaVersion'
     */
    readonly schemaVersion: $PropType['string'] | undefined;
    /**
     *   display name: 'ScorecardId'
     */
    readonly scorecardId: $PropType['string'] | undefined;
    /**
     *   display name: 'SignalId'
     */
    readonly signalId: $PropType['string'] | undefined;
    /**
     *   display name: 'Suggestion'
     */
    readonly suggestion: $PropType['string'] | undefined;
    /**
     *   display name: 'TotalScore'
     */
    readonly totalScore: $PropType['double'] | undefined;
    /**
     *   display name: 'TradeDesignId'
     */
    readonly tradeDesignId: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<TradeRecommendation, TradeRecommendation.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TradeRecommendation.Props = keyof TradeRecommendation.Props,
  > = $Osdk.Instance<TradeRecommendation, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof TradeRecommendation.Props = keyof TradeRecommendation.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface TradeRecommendation extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'TradeRecommendation';
  primaryKeyApiName: 'recommendationId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: TradeRecommendation.ObjectSet;
    props: TradeRecommendation.Props;
    linksType: TradeRecommendation.Links;
    strictProps: TradeRecommendation.StrictProps;
    requiredProps: 'recommendationId';
    apiName: 'TradeRecommendation';
    description: 'Read-only suggestion for owner/design review. It carries a RecommendationScorecard, is labelled estimation, requires owner review and never authorizes trade execution.';
    displayName: 'Trade Recommendation Suggest';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      scorecard: $ObjectMetadata.Link<RecommendationScorecard, false>;
    };
    pluralDisplayName: 'Trade Recommendation Suggests';
    primaryKeyApiName: 'recommendationId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ChosenOption'
       */
      chosenOption: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'EvidenceRefs'
       */
      evidenceRefs: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Execution'
       */
      execution: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'GrantsAuthority'
       */
      grantsAuthority: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'InputsDigest'
       */
      inputsDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'OwnerDecisionRequired'
       */
      ownerDecisionRequired: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'OwnerReason'
       */
      ownerReason: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Rationale'
       */
      rationale: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RecommendationId'
       */
      recommendationId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'RecommendationLabel'
       */
      recommendationLabel: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'SchemaVersion'
       */
      schemaVersion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ScorecardId'
       */
      scorecardId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'SignalId'
       */
      signalId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Suggestion'
       */
      suggestion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'TotalScore'
       */
      totalScore: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'TradeDesignId'
       */
      tradeDesignId: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.TradeRecommendation';
    status: 'ACTIVE';
    titleProperty: 'recommendationId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const TradeRecommendation = {
  type: 'object',
  apiName: 'TradeRecommendation',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'recommendationId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.TradeRecommendation',
  },
} satisfies TradeRecommendation & { internalDoNotUseMetadata: { rid: string } } as TradeRecommendation;
