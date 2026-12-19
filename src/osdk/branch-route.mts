// Yataverse-only base URL for OSDK sockets. The link SDK does not use fetch
// or send a branch in its frame. Keep the selector local to this connection.
const branchName = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/;

export function branchPrefix(branch: string) {
  if (!branchName.test(branch)) throw new TypeError('Invalid branch selector');
  return 'branches/' + encodeURIComponent(branch) + '/';
}

export function subscriptionUrl(url: URL): URL {
  const route = /^\/branches\/([^/]+)(\/api\/v2\/ontologySubscriptions\/ontologies\/[^/]+\/(?:streamSubscriptions|linkTypeSubscriptions))$/.exec(url.pathname);
  if (!route) return url;
  let branch: string;
  try { branch = decodeURIComponent(route[1]); } catch { return url; }
  if (!branchName.test(branch)) return url;
  const canonical = new URL(url);
  canonical.pathname = route[2];
  // Both handlers reject duplicate selectors, including path plus query.
  canonical.searchParams.append('branch', branch);
  return canonical;
}
