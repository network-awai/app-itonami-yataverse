import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace torokuLeakEvent {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    actorId: {
      description: undefined;
      displayName: 'ActorId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    addedDate: {
      description: undefined;
      displayName: 'AddedDate';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    attribution: {
      description: undefined;
      displayName: 'Attribution';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    breachDate: {
      description: undefined;
      displayName: 'BreachDate';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    claimedCount: {
      description: undefined;
      displayName: 'ClaimedCount';
      multiplicity: false;
      nullable: true;
      type: 'integer';
    };
    danmenId: {
      description: undefined;
      displayName: 'DanmenId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    dataClasses: {
      description: undefined;
      displayName: 'DataClasses';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    discovered: {
      description: undefined;
      displayName: 'Discovered';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    domain: {
      description: undefined;
      displayName: 'Domain';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    domainId: {
      description: undefined;
      displayName: 'DomainId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    emailLeaked: {
      description: undefined;
      displayName: 'EmailLeaked';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    eventId: {
      description: undefined;
      displayName: 'EventId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    evidence: {
      description: undefined;
      displayName: 'Evidence';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    firstSeenAt: {
      description: undefined;
      displayName: 'FirstSeenAt';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    isClaim: {
      description: undefined;
      displayName: 'IsClaim';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    malware: {
      description: undefined;
      displayName: 'Malware';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    name: {
      description: undefined;
      displayName: 'Name';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    passwordLeaked: {
      description: undefined;
      displayName: 'PasswordLeaked';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    sensitive: {
      description: undefined;
      displayName: 'Sensitive';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    source: {
      description: undefined;
      displayName: 'Source';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    stealerLog: {
      description: undefined;
      displayName: 'StealerLog';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
    surface: {
      description: undefined;
      displayName: 'Surface';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    url: {
      description: undefined;
      displayName: 'Url';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    verified: {
      description: undefined;
      displayName: 'Verified';
      multiplicity: false;
      nullable: true;
      type: 'boolean';
    };
  };

  /**
   * Register a normalized leak event in the monitoring ledger.
   */
  export interface Params {
    readonly actorId?: ActionParam.PrimitiveType<'string'> | null;

    readonly addedDate?: ActionParam.PrimitiveType<'string'> | null;

    readonly attribution?: ActionParam.PrimitiveType<'string'> | null;

    readonly breachDate?: ActionParam.PrimitiveType<'string'> | null;

    readonly claimedCount?: ActionParam.PrimitiveType<'integer'> | null;

    readonly danmenId?: ActionParam.PrimitiveType<'string'> | null;

    readonly dataClasses?: ActionParam.PrimitiveType<'string'> | null;

    readonly discovered?: ActionParam.PrimitiveType<'string'> | null;

    readonly domain?: ActionParam.PrimitiveType<'string'> | null;

    readonly domainId?: ActionParam.PrimitiveType<'string'> | null;

    readonly emailLeaked?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly eventId?: ActionParam.PrimitiveType<'string'> | null;

    readonly evidence?: ActionParam.PrimitiveType<'string'> | null;

    readonly firstSeenAt?: ActionParam.PrimitiveType<'string'> | null;

    readonly isClaim?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly malware?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly name?: ActionParam.PrimitiveType<'string'> | null;

    readonly passwordLeaked?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly sensitive?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly source: ActionParam.PrimitiveType<'string'>;

    readonly stealerLog?: ActionParam.PrimitiveType<'boolean'> | null;

    readonly surface: ActionParam.PrimitiveType<'string'>;

    readonly url?: ActionParam.PrimitiveType<'string'> | null;

    readonly verified?: ActionParam.PrimitiveType<'boolean'> | null;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Register a normalized leak event in the monitoring ledger.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: torokuLeakEvent.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<torokuLeakEvent.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Register a normalized leak event in the monitoring ledger.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [actorId]
 * @param {ActionParam.PrimitiveType<"string">} [addedDate]
 * @param {ActionParam.PrimitiveType<"string">} [attribution]
 * @param {ActionParam.PrimitiveType<"string">} [breachDate]
 * @param {ActionParam.PrimitiveType<"integer">} [claimedCount]
 * @param {ActionParam.PrimitiveType<"string">} [danmenId]
 * @param {ActionParam.PrimitiveType<"string">} [dataClasses]
 * @param {ActionParam.PrimitiveType<"string">} [discovered]
 * @param {ActionParam.PrimitiveType<"string">} [domain]
 * @param {ActionParam.PrimitiveType<"string">} [domainId]
 * @param {ActionParam.PrimitiveType<"boolean">} [emailLeaked]
 * @param {ActionParam.PrimitiveType<"string">} [eventId]
 * @param {ActionParam.PrimitiveType<"string">} [evidence]
 * @param {ActionParam.PrimitiveType<"string">} [firstSeenAt]
 * @param {ActionParam.PrimitiveType<"boolean">} [isClaim]
 * @param {ActionParam.PrimitiveType<"boolean">} [malware]
 * @param {ActionParam.PrimitiveType<"string">} [name]
 * @param {ActionParam.PrimitiveType<"boolean">} [passwordLeaked]
 * @param {ActionParam.PrimitiveType<"boolean">} [sensitive]
 * @param {ActionParam.PrimitiveType<"string">} source
 * @param {ActionParam.PrimitiveType<"boolean">} [stealerLog]
 * @param {ActionParam.PrimitiveType<"string">} surface
 * @param {ActionParam.PrimitiveType<"string">} [url]
 * @param {ActionParam.PrimitiveType<"boolean">} [verified]
 */
export interface torokuLeakEvent extends ActionDefinition<torokuLeakEvent.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'torokuLeakEvent';
    description: 'Register a normalized leak event in the monitoring ledger.';
    displayName: 'Toroku Leak Event';
    modifiedEntities: {
      LeakEvent: {
        created: true;
        modified: false;
      };
    };
    parameters: torokuLeakEvent.ParamsDefinition;
    rid: 'ri.actions.yataverse.action-type.yataverse-plane.toroku-leak-event';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'toroku-leak-event';

    signatures: torokuLeakEvent.Signatures;
  };
  apiName: 'torokuLeakEvent';
  type: 'action';
  unsanitizedApiName: 'toroku-leak-event';
  osdkMetadata: typeof $osdkMetadata;
}

export const torokuLeakEvent: torokuLeakEvent = {
  apiName: 'torokuLeakEvent',
  type: 'action',
  unsanitizedApiName: 'toroku-leak-event',
  osdkMetadata: $osdkMetadata,
};
