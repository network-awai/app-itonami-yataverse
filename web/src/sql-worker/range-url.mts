import { isPrivateOrLoopbackHost } from '../../../src/private-host.mts';

// AWAI-4640: fail-closed public Range URL validation, for the page; the engine checks again and throws.
export function isPublicHttpsRangeUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !isPrivateOrLoopbackHost(u.hostname);
  } catch { return false; }
}
