/** Mirror the pinned Maker CLI's apiNamespace option. Persist its trailing dot. */
export function makerNamespace(value: unknown): string {
  if (typeof value !== 'string') throw new Error('apiNamespace must be a string');
  const prefix = value.endsWith('.') ? value : value + '.';
  if (prefix.length >= 1024 || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.$/.test(prefix)) {
    throw new Error('invalid Maker apiNamespace');
  }
  return prefix;
}
