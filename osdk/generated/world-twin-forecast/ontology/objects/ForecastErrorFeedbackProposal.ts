import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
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

export namespace ForecastErrorFeedbackProposal {
  export type PropertyKeys =
    | 'brierScore'
    | 'calibrationBiasJson'
    | 'executionEnabled'
    | 'generatedAt'
    | 'grantsAuthority'
    | 'inputsDigest'
    | 'meanError'
    | 'missCount'
    | 'openCount'
    | 'proposalId'
    | 'proposalOnly'
    | 'recommendedAction'
    | 'requiresOwner'
    | 'schemaVersion'
    | 'scope'
    | 'scoredCount'
    | 'snapshotDigest';

  export type Links = {};

  export interface Props {
    /**
     *   display name: 'BrierScore'
     */
    readonly brierScore: $PropType['double'] | undefined;
    /**
     *   display name: 'CalibrationBiasJson'
     */
    readonly calibrationBiasJson: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'GeneratedAt'
     */
    readonly generatedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'GrantsAuthority'
     */
    readonly grantsAuthority: $PropType['boolean'] | undefined;
    /**
     *   display name: 'InputsDigest'
     */
    readonly inputsDigest: $PropType['string'] | undefined;
    /**
     *   display name: 'MeanError'
     */
    readonly meanError: $PropType['double'] | undefined;
    /**
     *   display name: 'MissCount'
     */
    readonly missCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'OpenCount'
     */
    readonly openCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'ProposalId'
     */
    readonly proposalId: $PropType['string'];
    /**
     *   display name: 'ProposalOnly'
     */
    readonly proposalOnly: $PropType['boolean'] | undefined;
    /**
     *   display name: 'RecommendedAction'
     */
    readonly recommendedAction: $PropType['string'] | undefined;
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
     *   display name: 'ScoredCount'
     */
    readonly scoredCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'SnapshotDigest'
     */
    readonly snapshotDigest: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<
    ForecastErrorFeedbackProposal,
    ForecastErrorFeedbackProposal.ObjectSet
  > {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof ForecastErrorFeedbackProposal.Props = keyof ForecastErrorFeedbackProposal.Props,
  > = $Osdk.Instance<ForecastErrorFeedbackProposal, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof ForecastErrorFeedbackProposal.Props = keyof ForecastErrorFeedbackProposal.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface ForecastErrorFeedbackProposal extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'ForecastErrorFeedbackProposal';
  primaryKeyApiName: 'proposalId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: ForecastErrorFeedbackProposal.ObjectSet;
    props: ForecastErrorFeedbackProposal.Props;
    linksType: ForecastErrorFeedbackProposal.Links;
    strictProps: ForecastErrorFeedbackProposal.StrictProps;
    requiredProps: 'proposalId';
    apiName: 'ForecastErrorFeedbackProposal';
    description: 'Append-only negative-feedback proposal computed from Brier score and 5-band calibration bias. Always proposalOnly=true, grantsAuthority=false, executionEnabled=false, requiresOwner=true.';
    displayName: 'Forecast Error Feedback Proposal';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {};
    pluralDisplayName: 'Forecast Error Feedback Proposals';
    primaryKeyApiName: 'proposalId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'BrierScore'
       */
      brierScore: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'CalibrationBiasJson'
       */
      calibrationBiasJson: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'GeneratedAt'
       */
      generatedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'GrantsAuthority'
       */
      grantsAuthority: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'InputsDigest'
       */
      inputsDigest: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'MeanError'
       */
      meanError: $PropertyDef<'double', 'nullable', 'single'>;
      /**
       *   display name: 'MissCount'
       */
      missCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'OpenCount'
       */
      openCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'ProposalId'
       */
      proposalId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'ProposalOnly'
       */
      proposalOnly: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'RecommendedAction'
       */
      recommendedAction: $PropertyDef<'string', 'nullable', 'single'>;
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
       *   display name: 'ScoredCount'
       */
      scoredCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'SnapshotDigest'
       */
      snapshotDigest: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.world-twin-forecast.ForecastErrorFeedbackProposal';
    status: 'ACTIVE';
    titleProperty: 'proposalId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const ForecastErrorFeedbackProposal = {
  type: 'object',
  apiName: 'ForecastErrorFeedbackProposal',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'proposalId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.world-twin-forecast.ForecastErrorFeedbackProposal',
  },
} satisfies ForecastErrorFeedbackProposal & {
  internalDoNotUseMetadata: { rid: string };
} as ForecastErrorFeedbackProposal;
