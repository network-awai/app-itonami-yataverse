// AWAI-4640: fail-closed public Range URL validation (mirrored in engine).
export function isPublicHttpsRangeUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (h === '::1' || h === '[::1]' || h === '0.0.0.0' || h === '169.254.169.254') return false;
    return true;
  } catch { return false; }
}
