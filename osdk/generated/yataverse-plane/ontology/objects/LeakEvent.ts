import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { LeakActor } from './LeakActor.js';
import type { KirokuDanmen } from './KirokuDanmen.js';
import type { LeakDomain } from './LeakDomain.js';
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

export namespace LeakEvent {
  export type PropertyKeys =
    | 'actorId'
    | 'addedDate'
    | 'attribution'
    | 'breachDate'
    | 'claimedCount'
    | 'danmenId'
    | 'dataClasses'
    | 'discovered'
    | 'domain'
    | 'domainId'
    | 'emailLeaked'
    | 'eventId'
    | 'evidence'
    | 'firstSeenAt'
    | 'isClaim'
    | 'malware'
    | 'name'
    | 'passwordLeaked'
    | 'sensitive'
    | 'source'
    | 'stealerLog'
    | 'surface'
    | 'url'
    | 'verified';

  export interface Links {
    readonly actor: $SingleLinkAccessor<LeakActor>;
    readonly danmen: $SingleLinkAccessor<KirokuDanmen>;
    readonly domain: $SingleLinkAccessor<LeakDomain>;
  }

  export interface Props {
    /**
     *   display name: 'ActorId'
     */
    readonly actorId: $PropType['string'] | undefined;
    /**
     *   display name: 'AddedDate'
     */
    readonly addedDate: $PropType['string'] | undefined;
    /**
     *   display name: 'Attribution'
     */
    readonly attribution: $PropType['string'] | undefined;
    /**
     *   display name: 'BreachDate'
     */
    readonly breachDate: $PropType['string'] | undefined;
    /**
     *   display name: 'ClaimedCount'
     */
    readonly claimedCount: $PropType['integer'] | undefined;
    /**
     *   display name: 'DanmenId'
     */
    readonly danmenId: $PropType['string'] | undefined;
    /**
     *   display name: 'DataClasses'
     */
    readonly dataClasses: $PropType['string'] | undefined;
    /**
     *   display name: 'Discovered'
     */
    readonly discovered: $PropType['string'] | undefined;
    /**
     *   display name: 'Domain'
     */
    readonly domain: $PropType['string'] | undefined;
    /**
     *   display name: 'DomainId'
     */
    readonly domainId: $PropType['string'] | undefined;
    /**
     *   display name: 'EmailLeaked'
     */
    readonly emailLeaked: $PropType['boolean'] | undefined;
    /**
     *   display name: 'EventId'
     */
    readonly eventId: $PropType['string'];
    /**
     *   display name: 'Evidence'
     */
    readonly evidence: $PropType['string'] | undefined;
    /**
     *   display name: 'FirstSeenAt'
     */
    readonly firstSeenAt: $PropType['string'] | undefined;
    /**
     *   display name: 'IsClaim'
     */
    readonly isClaim: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Malware'
     */
    readonly malware: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Name'
     */
    readonly name: $PropType['string'] | undefined;
    /**
     *   display name: 'PasswordLeaked'
     */
    readonly passwordLeaked: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Sensitive'
     */
    readonly sensitive: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Source'
     */
    readonly source: $PropType['string'] | undefined;
    /**
     *   display name: 'StealerLog'
     */
    readonly stealerLog: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Surface'
     */
    readonly surface: $PropType['string'] | undefined;
    /**
     *   display name: 'Url'
     */
    readonly url: $PropType['string'] | undefined;
    /**
     *   display name: 'Verified'
     */
    readonly verified: $PropType['boolean'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<LeakEvent, LeakEvent.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof LeakEvent.Props = keyof LeakEvent.Props,
  > = $Osdk.Instance<LeakEvent, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof LeakEvent.Props = keyof LeakEvent.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface LeakEvent extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'LeakEvent';
  primaryKeyApiName: 'eventId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: LeakEvent.ObjectSet;
    props: LeakEvent.Props;
    linksType: LeakEvent.Links;
    strictProps: LeakEvent.StrictProps;
    requiredProps: 'eventId';
    apiName: 'LeakEvent';
    description: 'Normalized breach or darkweb leak event from HIBP, XposedOrNot, ransomware.live or darkfield. Counts from criminal claims stay claims.';
    displayName: 'Leak Event';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {
      actor: $ObjectMetadata.Link<LeakActor, false>;
      danmen: $ObjectMetadata.Link<KirokuDanmen, false>;
      domain: $ObjectMetadata.Link<LeakDomain, false>;
    };
    pluralDisplayName: 'Leak Events';
    primaryKeyApiName: 'eventId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'ActorId'
       */
      actorId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'AddedDate'
       */
      addedDate: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Attribution'
       */
      attribution: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'BreachDate'
       */
      breachDate: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ClaimedCount'
       */
      claimedCount: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   display name: 'DanmenId'
       */
      danmenId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'DataClasses'
       */
      dataClasses: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Discovered'
       */
      discovered: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Domain'
       */
      domain: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'DomainId'
       */
      domainId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'EmailLeaked'
       */
      emailLeaked: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'EventId'
       */
      eventId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Evidence'
       */
      evidence: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'FirstSeenAt'
       */
      firstSeenAt: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'IsClaim'
       */
      isClaim: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Malware'
       */
      malware: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Name'
       */
      name: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'PasswordLeaked'
       */
      passwordLeaked: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Sensitive'
       */
      sensitive: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Source'
       */
      source: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'StealerLog'
       */
      stealerLog: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Surface'
       */
      surface: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Url'
       */
      url: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'Verified'
       */
      verified: $PropertyDef<'boolean', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.LeakEvent';
    status: 'ACTIVE';
    titleProperty: 'name';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const LeakEvent = {
  type: 'object',
  apiName: 'LeakEvent',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'eventId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.yataverse-plane.LeakEvent',
  },
} satisfies LeakEvent & { internalDoNotUseMetadata: { rid: string } } as LeakEvent;
