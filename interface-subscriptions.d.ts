/**
 * Wrap an OSDK client or hydration function to resolve short interface property
 * names against its metadata before subscribing. Preserves the SDK's types.
 * Pass the returned client to your application instead of the original.
 */
export declare function withInterfaceSubscriptions<T extends (...args: never[]) => unknown>(client: T): T;

export interface InterfaceSchema {
  interfaceTypes: Record<string, {
    apiName: string;
    rid?: string;
    allPropertiesV2?: object;
    allProperties?: object;
    properties?: object;
  }>;
}

/**
 * Check existing generated interface keys before projection, filtering,
 * aggregation or subscription. Includes withInterfaceSubscriptions behavior.
 * Pass canonical fullMetadata for the same ontology and branch and rebuild
 * the wrapper when it changes. Use the returned client for all set builders.
 */
export declare function withCheckedInterfaces<T extends (...args: never[]) => unknown>(
  client: T, metadata: InterfaceSchema,
): T;
