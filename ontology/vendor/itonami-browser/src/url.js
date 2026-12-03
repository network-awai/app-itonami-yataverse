// What the URL bar does with an input (network-awai-apex ADR 0049 D2). Shared by the shell and
// the tests; the Kotlin PagesPlugin repeats the scheme rule, so neither side trusts the other.
//
// - https URL: opened as is.
// - http URL: upgraded to https (no cleartext pages).
// - any other scheme (javascript:, file:, data:, intent:, content: …): refused.
// - a bare host such as "example.com/path": opened as https.
// - anything else is a search. Search goes to Kumade's on-device index (AWAI-3536); there is no
//   external search engine by default, so until then the shell only says so.
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i;
const HTTP_URL = /^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::[0-9]{1,5})?(?=[/?#]|$)/i;

/** The explicit page URL boundary shared with PagesPlugin.pageUrl. */
export function pageUrl(raw) {
  const input = typeof raw === "string" ? raw.trim() : "";
  if (!HTTP_URL.test(input) || /[\\\u0000-\u0020\u007f]/.test(input)) return null;
  try {
    const url = new URL(input);
    url.protocol = "https:";
    return url.href;
  } catch { return null; }
}

export function classifyInput(text) {
  const input = String(text ?? "").trim();
  if (!input) return { kind: "empty" };
  const scheme = input.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (scheme && !((HOST.test(scheme) || scheme === "localhost") && /^\d+(?:[/?#]|$)/.test(input.slice(scheme.length + 1)))) {
    if (scheme !== "http" && scheme !== "https") return { kind: "blocked", reason: `${scheme}: is not opened` };
    const url = pageUrl(input);
    return url ? { kind: "url", url } : { kind: "blocked", reason: "not a valid URL" };
  }
  if (!/\s/.test(input)) {
    const url = pageUrl(`https://${input}`);
    if (url) {
      const { hostname } = new URL(url);
      if (HOST.test(hostname) || hostname === "localhost") return { kind: "url", url };
    }
  }
  return { kind: "search", query: input };
}

/** Text for the URL bar: the URL without "https://" and a lone trailing slash. */
export function displayUrl(url) {
  return String(url ?? "").replace(/^https:\/\//, "").replace(/^([^/]+)\/$/, "$1");
}
