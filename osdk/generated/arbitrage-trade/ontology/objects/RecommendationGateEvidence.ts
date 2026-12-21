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

export namespace RecommendationGateEvidence {
  export type PropertyKeys =
    | 'asset'
    | 'assetAllowlisted'
    | 'capPolicyId'
    | 'capStatus'
    | 'dailyLimit'
    | 'evidenceId'
    | 'execution'
    | 'executionEnabled'
    | 'gateSummary'
    | 'killSwitchId'
    | 'killSwitchState'
    | 'perTradeLimit'
    | 'requiresOwner'
    | 'scorecardId'
    | 'totalExposureLimit'
    | 'venueAllowlisted'
    | 'venueId';

  export interface Links {
    readonly scorecard: $SingleLinkAccessor<RecommendationScorecard>;
  }

  export interface Props {
    /**
     *   display name: 'Asset'
     */
    readonly asset: $PropType['string'] | undefined;
    /**
     *   display name: 'AssetAllowlisted'
     */
    readonly assetAllowlisted: $PropType['boolean'] | undefined;
    /**
     *   display name: 'CapPolicyId'
     */
    readonly capPolicyId: $PropType['string'] | undefined;
    /**
     *   display name: 'CapStatus'
     */
    readonly capStatus: $PropType['string'] | undefined;
    /**
     *   display name: 'DailyLimit'
     */
    readonly dailyLimit: $PropType['double'] | undefined;
    /**
     *   display name: 'EvidenceId'
     */
    readonly evidenceId: $PropType['string'];
    /**
     *   display name: 'Execution'
     */
    readonly execution: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'GateSummary'
     */
    readonly gateSummary: $PropType['string'] | undefined;
    /**
     *   display name: 'KillSwitchId'
     */
    readonly killSwitchId: $PropType['string'] | undefined;
    /**
     *   display name: 'KillSwitchState'
     */
    readonly killSwitchState: $PropType['string'] | undefined;
    /**
     *   display name: 'PerTradeLimit'
     */
    readonly perTradeLimit: $PropType['double'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'ScorecardId'
     */
    readonly scorecardId: $PropType['string'] | undefined;
    /**
     *   display name: 'TotalExposureLimit'
     */
    readonly totalExposureLimit: $PropType['double'] | undefined;
    /**
     *   display name: 'VenueAllowlisted'
     */
    readonly venueAllowlisted: $PropType['boolean'] | undefined;
    /**
     *   display name: 'VenueId'
     */
    readonly venueId: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<RecommendationGateEvidence, RecommendationGateEvidence.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof RecommendationGateEvidence.Props = keyof RecommendationGateEvidence.Props,
  > = $Osdk.Instance<RecommendationGateEvidence, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof RecommendationGateEvidence.Props = keyof RecommendationGateEvidence.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface RecommendationGateEvidence extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'RecommendationGateEvidence';
  primaryKeyApiName: 'evidenceId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: RecommendationGateEvidence.ObjectSet;
    props: RecommendationGateEvidence.Props;
    linksType: RecommendationGateEvidence.Links;
    strictProps: RecommendationGateEvidence.StrictProps;
    requiredProps: 'evidenceId';
    apiName: 'RecommendationGateEvidence';
    description: 'Read-only snapshot of Phase B cap, allowlist and kill-switch evidence attached to a scorecard. It never changes or lifts a gate.';
    displayName: 'Recommendation Gate Evidence';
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
    pluralDisplayName: 'Recommendation Gate Evidence';
    primaryKeyApiName: 'evidenceId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'Asset'
       */
      asset: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'AssetAllowlisted'
       */
      assetAllowlisted: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'CapPolicyId'
       */
      capPolicyId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CapStatus'
       */
      capStatus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'DailyLimit'
       */
      dailyLimit: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'EvidenceId'
       */
      evidenceId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Execution'
       */
      execution: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'GateSummary'
       */
      gateSummary: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'KillSwitchId'
       */
      killSwitchId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'KillSwitchState'
       */
      killSwitchState: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'PerTradeLimit'
       */
      perTradeLimit: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'ScorecardId'
       */
      scorecardId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'TotalExposureLimit'
       */
      totalExposureLimit: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'VenueAllowlisted'
       */
      venueAllowlisted: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'VenueId'
       */
      venueId: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.RecommendationGateEvidence';
    status: 'ACTIVE';
    titleProperty: 'evidenceId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const RecommendationGateEvidence = {
  type: 'object',
  apiName: 'RecommendationGateEvidence',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'evidenceId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.RecommendationGateEvidence',
  },
} satisfies RecommendationGateEvidence & { internalDoNotUseMetadata: { rid: string } } as RecommendationGateEvidence;
