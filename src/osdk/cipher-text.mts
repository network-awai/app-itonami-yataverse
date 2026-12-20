const ciphertextPattern = /^CIPHER::(ri\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*\.cipher-channel\.[A-Za-z0-9_-]{1,160})::[^:\s]+::CIPHER$/;
export function validCipherChannel(value: unknown): value is string {
  return typeof value === 'string' && cipherChannel('CIPHER::' + value + '::x::CIPHER') === value;
}

const maxCiphertextLength = 128 * 1024;

export function cipherChannel(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > maxCiphertextLength) return undefined;
  const match = ciphertextPattern.exec(value);
  return match?.[0] === value ? match[1] : undefined;
}
