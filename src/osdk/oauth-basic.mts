/** RFC 6749 client password authentication form-encodes each credential before joining. */
export function createOAuthBasicAuthorization(clientId: string, clientSecret: string): string {
  const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
  return 'Basic ' + btoa(encode(clientId) + ':' + encode(clientSecret));
}
