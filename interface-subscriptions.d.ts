/**
 * Wrap an OSDK client or hydration function to resolve short interface property
 * names against its metadata before subscribing. Preserves the SDK's types.
 * Pass the returned client to your application instead of the original.
 */
export declare function withInterfaceSubscriptions<T extends (...args: never[]) => unknown>(client: T): T;
