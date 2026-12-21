import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { RecommendationGateEvidence } from './RecommendationGateEvidence.js';
import type { TradeRecommendation } from './TradeRecommendation.js';
import type { TradeDesign } from './TradeDesign.js';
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

export namespace RecommendationScorecard {
  export type PropertyKeys =
    | 'chosenOption'
    | 'criteria'
    | 'criteriaJson'
    | 'criteriaSetId'
    | 'criteriaVersion'
    | 'criterionEvidenceJson'
    | 'decisionStatus'
    | 'evidenceRefs'
    | 'execution'
    | 'executionEnabled'
    | 'gateStateEvidence'
    | 'grantsAuthority'
    | 'inputsDigest'
    | 'optionsConsidered'
    | 'optionTotalsJson'
    | 'ownerDecisionRequired'
    | 'ownerReason'
    | 'question'
    | 'requiresOwner'
    | 'schemaVersion'
    | 'scope'
    | 'scopeType'
    | 'scoreBreakdownJson'
    | 'scorecardId'
    | 'signalId'
    | 'totalScore'
    | 'tradeDesignId'
    | 'weightsDigest'
    | 'weightsVersion';

  export interface Links {
    readonly gateEvidence: RecommendationGateEvidence.ObjectSet;
    readonly recommendations: TradeRecommendation.ObjectSet;
    readonly tradeDesign: $SingleLinkAccessor<TradeDesign>;
  }

  export interface Props {
    /**
     *   display name: 'ChosenOption'
     */
    readonly chosenOption: $PropType['string'] | undefined;
    /**
     *   display name: 'Criteria'
     */
    readonly criteria: $PropType['string'] | undefined;
    /**
     *   display name: 'CriteriaJson'
     */
    readonly criteriaJson: $PropType['string'] | undefined;
    /**
     *   display name: 'CriteriaSetId'
     */
    readonly criteriaSetId: $PropType['string'] | undefined;
    /**
     *   display name: 'CriteriaVersion'
     */
    readonly criteriaVersion: $PropType['string'] | undefined;
    /**
     *   display name: 'CriterionEvidenceJson'
     */
    readonly criterionEvidenceJson: $PropType['string'] | undefined;
    /**
     *   display name: 'DecisionStatus'
     */
    readonly decisionStatus: $PropType['string'] | undefined;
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
     *   display name: 'GateStateEvidence'
     */
    readonly gateStateEvidence: $PropType['string'] | undefined;
    /**
     *   display name: 'GrantsAuthority'
     */
    readonly grantsAuthority: $PropType['boolean'] | undefined;
    /**
     *   display name: 'InputsDigest'
     */
    readonly inputsDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'OptionsConsidered'
     */
    readonly optionsConsidered: $PropType['string'] | undefined;
    /**
     *   display name: 'OptionTotalsJson'
     */
    readonly optionTotalsJson: $PropType['string'] | undefined;
    /**
     *   display name: 'OwnerDecisionRequired'
     */
    readonly ownerDecisionRequired: $PropType['boolean'] | undefined;
    /**
     *   display name: 'OwnerReason'
     */
    readonly ownerReason: $PropType['string'] | undefined;
    /**
     *   display name: 'Question'
     */
    readonly question: $PropType['string'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'SchemaVersion'
     */
    readonly schemaVersion: $PropType['string'] | undefined;
    /**
     *   display name: 'Scope'
     */
    readonly scope: $PropType['string'] | undefined;
    /**
     *   display name: 'ScopeType'
     */
    readonly scopeType: $PropType['string'] | undefined;
    /**
     *   display name: 'ScoreBreakdownJson'
     */
    readonly scoreBreakdownJson: $PropType['string'] | undefined;
    /**
     *   display name: 'ScorecardId'
     */
    readonly scorecardId: $PropType['string'];
    /**
     *   display name: 'SignalId'
     */
    readonly signalId: $PropType['string'] | undefined;
    /**
     *   display name: 'TotalScore'
     */
    readonly totalScore: $PropType['double'] | undefined;
    /**
     *   display name: 'TradeDesignId'
     */
    readonly tradeDesignId: $PropType['string'] | undefined;
    /**
     *   display name: 'WeightsDigest'
     */
    readonly weightsDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'WeightsVersion'
     */
    readonly weightsVersion: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<RecommendationScorecard, RecommendationScorecard.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof RecommendationScorecard.Props = keyof RecommendationScorecard.Props,
  > = $Osdk.Instance<RecommendationScorecard, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof RecommendationScorecard.Props = keyof RecommendationScorecard.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface RecommendationScorecard extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'RecommendationScorecard';
  primaryKeyApiName: 'scorecardId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: RecommendationScorecard.ObjectSet;
    props: RecommendationScorecard.Props;
    linksType: RecommendationScorecard.Links;
    strictProps: RecommendationScorecard.StrictProps;
    requiredProps: 'scorecardId';
    apiName: 'RecommendationScorecard';
    description: 'DesignDecision-shaped ontology scorecard for an arbitrage design suggestion. Weights come from canonical policy and never from the deciding agent; a score is assessment-only and never grants authority.';
    displayName: 'Recommendation Scorecard';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      gateEvidence: $ObjectMetadata.Link<RecommendationGateEvidence, true>;
      recommendations: $ObjectMetadata.Link<TradeRecommendation, true>;
      tradeDesign: $ObjectMetadata.Link<TradeDesign, false>;
    };
    pluralDisplayName: 'Recommendation Scorecards';
    primaryKeyApiName: 'scorecardId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ChosenOption'
       */
      chosenOption: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Criteria'
       */
      criteria: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CriteriaJson'
       */
      criteriaJson: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CriteriaSetId'
       */
      criteriaSetId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CriteriaVersion'
       */
      criteriaVersion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CriterionEvidenceJson'
       */
      criterionEvidenceJson: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'DecisionStatus'
       */
      decisionStatus: $PropertyDef<'string', 'nullable', 'single'>;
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
       *   display name: 'GateStateEvidence'
       */
      gateStateEvidence: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'GrantsAuthority'
       */
      grantsAuthority: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'InputsDigest'
       */
      inputsDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'OptionsConsidered'
       */
      optionsConsidered: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'OptionTotalsJson'
       */
      optionTotalsJson: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'OwnerDecisionRequired'
       */
      ownerDecisionRequired: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'OwnerReason'
       */
      ownerReason: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Question'
       */
      question: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'SchemaVersion'
       */
      schemaVersion: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Scope'
       */
      scope: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ScopeType'
       */
      scopeType: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ScoreBreakdownJson'
       */
      scoreBreakdownJson: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ScorecardId'
       */
      scorecardId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'SignalId'
       */
      signalId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'TotalScore'
       */
      totalScore: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'TradeDesignId'
       */
      tradeDesignId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'WeightsDigest'
       */
      weightsDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'WeightsVersion'
       */
      weightsVersion: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.RecommendationScorecard';
    status: 'ACTIVE';
    titleProperty: 'scorecardId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const RecommendationScorecard = {
  type: 'object',
  apiName: 'RecommendationScorecard',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'scorecardId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.RecommendationScorecard',
  },
} satisfies RecommendationScorecard & { internalDoNotUseMetadata: { rid: string } } as RecommendationScorecard;
