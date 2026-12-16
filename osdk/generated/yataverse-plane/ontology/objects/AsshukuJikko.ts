import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { KirokuDanmen } from './KirokuDanmen.js';
import type { AsshukuHoshin } from './AsshukuHoshin.js';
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

export namespace AsshukuJikko {
  export type PropertyKeys =
    | 'b2BackedOnly'
    | 'branchName'
    | 'casStatus'
    | 'compressionRatioBps'
    | 'danmenId'
    | 'expectedHeadCid'
    | 'fullTextBytesHeld'
    | 'hoshinId'
    | 'inputBytes'
    | 'jikkoId'
    | 'jikkoJikoku'
    | 'jikkoMode'
    | 'mergedDeltaCount'
    | 'outputBytes'
    | 'piiExcluded'
    | 'r2Used'
    | 'resultBasePackCid'
    | 'resultHeadCid';

  export interface Links {
    readonly danmen: $SingleLinkAccessor<KirokuDanmen>;
    readonly hoshin: $SingleLinkAccessor<AsshukuHoshin>;
  }

  export interface Props {
    /**
     *   display name: 'B2BackedOnly'
     */
    readonly b2BackedOnly: $PropType['boolean'] | undefined;
    /**
     *   display name: 'BranchName'
     */
    readonly branchName: $PropType['string'] | undefined;
    /**
     *   display name: 'CasStatus'
     */
    readonly casStatus: $PropType['string'] | undefined;
    /**
     *   display name: 'CompressionRatioBps'
     */
    readonly compressionRatioBps: $PropType['integer'] | undefined;
    /**
     *   display name: 'DanmenId'
     */
    readonly danmenId: $PropType['string'] | undefined;
    /**
     *   display name: 'ExpectedHeadCid'
     */
    readonly expectedHeadCid: $PropType['string'] | undefined;
    /**
     *   display name: 'FullTextBytesHeld'
     */
    readonly fullTextBytesHeld: $PropType['integer'] | undefined;
    /**
     *   display name: 'HoshinId'
     */
    readonly hoshinId: $PropType['string'] | undefined;
    /**
     *   display name: 'InputBytes'
     */
    readonly inputBytes: $PropType['integer'] | undefined;
    /**
     *   display name: 'JikkoId'
     */
    readonly jikkoId: $PropType['string'];
    /**
     *   display name: 'JikkoJikoku'
     */
    readonly jikkoJikoku: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'JikkoMode'
     */
    readonly jikkoMode: $PropType['string'] | undefined;
    /**
     *   display name: 'MergedDeltaCount'
     */
    readonly mergedDeltaCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'OutputBytes'
     */
    readonly outputBytes: $PropType['integer'] | undefined;
    /**
     *   display name: 'PiiExcluded'
     */
    readonly piiExcluded: $PropType['boolean'] | undefined;
    /**
     *   display name: 'R2Used'
     */
    readonly r2Used: $PropType['boolean'] | undefined;
    /**
     *   display name: 'ResultBasePackCid'
     */
    readonly resultBasePackCid: $PropType['string'] | undefined;
    /**
     *   display name: 'ResultHeadCid'
     */
    readonly resultHeadCid: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<AsshukuJikko, AsshukuJikko.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof AsshukuJikko.Props = keyof AsshukuJikko.Props,
  > = $Osdk.Instance<AsshukuJikko, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof AsshukuJikko.Props = keyof AsshukuJikko.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface AsshukuJikko extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'AsshukuJikko';
  primaryKeyApiName: 'jikkoId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: AsshukuJikko.ObjectSet;
    props: AsshukuJikko.Props;
    linksType: AsshukuJikko.Links;
    strictProps: AsshukuJikko.StrictProps;
    requiredProps: 'jikkoId';
    apiName: 'AsshukuJikko';
    description: 'Compaction / auto-pack execution job and HeadCAS receipt (VALIDATE_ONLY -> VALIDATE_AND_EXECUTE).';
    displayName: 'Asshuku Jikko';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      danmen: $ObjectMetadata.Link<KirokuDanmen, false>;
      hoshin: $ObjectMetadata.Link<AsshukuHoshin, false>;
    };
    pluralDisplayName: 'Asshuku Jikko';
    primaryKeyApiName: 'jikkoId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'B2BackedOnly'
       */
      b2BackedOnly: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'BranchName'
       */
      branchName: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CasStatus'
       */
      casStatus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'CompressionRatioBps'
       */
      compressionRatioBps: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'DanmenId'
       */
      danmenId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExpectedHeadCid'
       */
      expectedHeadCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'FullTextBytesHeld'
       */
      fullTextBytesHeld: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'HoshinId'
       */
      hoshinId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'InputBytes'
       */
      inputBytes: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'JikkoId'
       */
      jikkoId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'JikkoJikoku'
       */
      jikkoJikoku: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'JikkoMode'
       */
      jikkoMode: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'MergedDeltaCount'
       */
      mergedDeltaCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'OutputBytes'
       */
      outputBytes: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'PiiExcluded'
       */
      piiExcluded: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'R2Used'
       */
      r2Used: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'ResultBasePackCid'
       */
      resultBasePackCid: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ResultHeadCid'
       */
      resultHeadCid: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.AsshukuJikko';
    status: 'ACTIVE';
    titleProperty: 'jikkoId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const AsshukuJikko = {
  type: 'object',
  apiName: 'AsshukuJikko',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'jikkoId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.AsshukuJikko',
  },
} satisfies AsshukuJikko & { internalDoNotUseMetadata: { rid: string } } as AsshukuJikko;
