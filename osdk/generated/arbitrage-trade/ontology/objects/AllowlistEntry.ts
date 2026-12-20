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

export namespace AllowlistEntry {
  export type PropertyKeys =
    | 'addedAt'
    | 'allowlistEntryId'
    | 'asset'
    | 'evidenceRef'
    | 'executionEnabled'
    | 'kind'
    | 'requiresOwner'
    | 'status'
    | 'venueId';

  export type Links = {};

  export interface Props {
    /**
     *   display name: 'AddedAt'
     */
    readonly addedAt: $PropType['timestamp'] | undefined;
    /**
     *   display name: 'AllowlistEntryId'
     */
    readonly allowlistEntryId: $PropType['string'];
    /**
     *   display name: 'Asset'
     */
    readonly asset: $PropType['string'] | undefined;
    /**
     *   display name: 'EvidenceRef'
     */
    readonly evidenceRef: $PropType['string'] | undefined;
    /**
     *   display name: 'ExecutionEnabled'
     */
    readonly executionEnabled: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Kind'
     */
    readonly kind: $PropType['string'] | undefined;
    /**
     *   display name: 'RequiresOwner'
     */
    readonly requiresOwner: $PropType['boolean'] | undefined;
    /**
     *   display name: 'Status'
     */
    readonly status: $PropType['string'] | undefined;
    /**
     *   display name: 'VenueId'
     */
    readonly venueId: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<AllowlistEntry, AllowlistEntry.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof AllowlistEntry.Props = keyof AllowlistEntry.Props,
  > = $Osdk.Instance<AllowlistEntry, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof AllowlistEntry.Props = keyof AllowlistEntry.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface AllowlistEntry extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'AllowlistEntry';
  primaryKeyApiName: 'allowlistEntryId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: AllowlistEntry.ObjectSet;
    props: AllowlistEntry.Props;
    linksType: AllowlistEntry.Links;
    strictProps: AllowlistEntry.StrictProps;
    requiredProps: 'allowlistEntryId';
    apiName: 'AllowlistEntry';
    description: 'Phase B venue or asset allowlist entry. Only entries with kind venue or asset and status active are usable; unknown venues or assets are denied.';
    displayName: 'Allowlist Entry';
    icon: {
      type: 'blueprint';
      name: 'cube';
      color: '#2D72D2';
    };
    implements: [];
    interfaceMap: {};
    inverseInterfaceMap: {};
    links: {};
    pluralDisplayName: 'Allowlist Entries';
    primaryKeyApiName: 'allowlistEntryId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   display name: 'AddedAt'
       */
      addedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   display name: 'AllowlistEntryId'
       */
      allowlistEntryId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   display name: 'Asset'
       */
      asset: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'EvidenceRef'
       */
      evidenceRef: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'ExecutionEnabled'
       */
      executionEnabled: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Kind'
       */
      kind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'RequiresOwner'
       */
      requiresOwner: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   display name: 'Status'
       */
      status: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   display name: 'VenueId'
       */
      venueId: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.AllowlistEntry';
    status: 'ACTIVE';
    titleProperty: 'allowlistEntryId';
    type: 'object';
    visibility: 'NORMAL';
  };
}

export const AllowlistEntry = {
  type: 'object',
  apiName: 'AllowlistEntry',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'allowlistEntryId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.ontology.yataverse.object-type.arbitrage-trade.AllowlistEntry',
  },
} satisfies AllowlistEntry & { internalDoNotUseMetadata: { rid: string } } as AllowlistEntry;
