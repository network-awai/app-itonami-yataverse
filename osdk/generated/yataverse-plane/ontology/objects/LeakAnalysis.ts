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

export namespace LeakAnalysis {
  export type PropertyKeys =
    | 'actorHints'
    | 'analysisId'
    | 'domains'
    | 'hasEmails'
    | 'hasPasswords'
    | 'kind'
    | 'model'
    | 'path'
    | 'promptSha256'
    | 'severity'
    | 'summary';

  export type Links = {};

  export interface Props {
    /**
     *   display name: 'ActorHints'
     */
    readonly actorHints: $PropType['string'] | undefined;
    /**
     *   display name: 'AnalysisId'
     */
    readonly analysisId: $PropType['string'];
    /**
     *   display name: 'Domains'
     */
    readonly domains: $PropType['string'] | undefined;
    /**
     *   display name: 'HasEmails'
     */
    readonly hasEmails: $PropType['boolean'] | undefined;
    /**
     *   display name: 'HasPasswords'
     */
    readonly hasPasswords: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Kind'
     */
    readonly kind: $PropType['string'] | undefined;
    /**
     *   display name: 'Model'
     */
    readonly model: $PropType['string'] | undefined;
    /**
     *   display name: 'Path'
     */
    readonly path: $PropType['string'] | undefined;
    /**
     *   display name: 'PromptSha256'
     */
    readonly promptSha256: $PropType['string'] | undefined;
    /**
     *   display name: 'Severity'
     */
    readonly severity: $PropType['string'] | undefined;
    /**
     *   display name: 'Summary'
     */
    readonly summary: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<LeakAnalysis, LeakAnalysis.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof LeakAnalysis.Props = keyof LeakAnalysis.Props,
  > = $Osdk.Instance<LeakAnalysis, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof LeakAnalysis.Props = keyof LeakAnalysis.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface LeakAnalysis extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'LeakAnalysis';
  primaryKeyApiName: 'analysisId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: LeakAnalysis.ObjectSet;
    props: LeakAnalysis.Props;
    linksType: LeakAnalysis.Links;
    strictProps: LeakAnalysis.StrictProps;
    requiredProps: 'analysisId';
    apiName: 'LeakAnalysis';
    description: 'Murakumo worker analysis of one decompressed torrent member. Stored as a claim with prompt hash; deterministic rules still decide alerts.';
    displayName: 'Leak Analysis';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {};
    pluralDisplayName: 'Leak Analyses';
    primaryKeyApiName: 'analysisId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ActorHints'
       */
      actorHints: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'AnalysisId'
       */
      analysisId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Domains'
       */
      domains: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'HasEmails'
       */
      hasEmails: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'HasPasswords'
       */
      hasPasswords: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Kind'
       */
      kind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Model'
       */
      model: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Path'
       */
      path: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'PromptSha256'
       */
      promptSha256: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Severity'
       */
      severity: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Summary'
       */
      summary: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.LeakAnalysis';
    status: 'ACTIVE';
    titleProperty: 'path';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const LeakAnalysis = {
  type: 'object',
  apiName: 'LeakAnalysis',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'analysisId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.LeakAnalysis',
  },
} satisfies LeakAnalysis & { internalDoNotUseMetadata: { rid: string } } as LeakAnalysis;
