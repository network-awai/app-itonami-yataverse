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

export namespace WatchProbe {
  export type PropertyKeys = 'breaches' | 'leakCount' | 'probedAt' | 'sha16' | 'status';

  export type Links = {};

  export interface Props {
    /**
     *   display name: 'Breaches'
     */
    readonly breaches: $PropType['string'] | undefined;
    /**
     *   display name: 'LeakCount'
     */
    readonly leakCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'ProbedAt'
     */
    readonly probedAt: $PropType['string'] | undefined;
    /**
     *   display name: 'Sha16'
     */
    readonly sha16: $PropType['string'];
    /**
     *   display name: 'Status'
     */
    readonly status: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<WatchProbe, WatchProbe.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof WatchProbe.Props = keyof WatchProbe.Props,
  > = $Osdk.Instance<WatchProbe, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof WatchProbe.Props = keyof WatchProbe.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface WatchProbe extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'WatchProbe';
  primaryKeyApiName: 'sha16';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: WatchProbe.ObjectSet;
    props: WatchProbe.Props;
    linksType: WatchProbe.Links;
    strictProps: WatchProbe.StrictProps;
    requiredProps: 'sha16';
    apiName: 'WatchProbe';
    description: 'Per-address leak probe keyed by sha256(email)[:16]. Status is leaked, clean, or unknown; unknown is recorded when no probe key exists.';
    displayName: 'Watch Probe';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {};
    pluralDisplayName: 'Watch Probes';
    primaryKeyApiName: 'sha16';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'Breaches'
       */
      breaches: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'LeakCount'
       */
      leakCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'ProbedAt'
       */
      probedAt: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Sha16'
       */
      sha16: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Status'
       */
      status: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.WatchProbe';
    status: 'ACTIVE';
    titleProperty: 'sha16';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const WatchProbe = {
  type: 'object',
  apiName: 'WatchProbe',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'sha16',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.WatchProbe',
  },
} satisfies WatchProbe & { internalDoNotUseMetadata: { rid: string } } as WatchProbe;
