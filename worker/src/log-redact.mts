// What the Worker may write to Workers Logs (docs/log-privacy.md, item 864).
//
// Workers Logs keeps every console.* line and every uncaught exception of every request
// (head_sampling_rate 1). Personal data must not reach it: no write token, Authorization value,
// CACAO, payment signature, DID, wallet address, CID or URL. The Worker's own lines are fixed
// shapes (logWrite in index.mts); this module cleans the one free-text part, an error message,
// before it is logged.

const RULES = [
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, '<url>'],                       // URLs (B2 object keys, facilitator, PDS)
  [/\b(?:bearer|basic|cacao|dpop)\s+[^\s"',]+/gi, '<credential>'],         // Authorization values
  [/\bdid:[a-z0-9]+:[^\s"',]+/gi, '<did>'],                                // DIDs, did:pkh accounts included
  [/\b0x[0-9a-f]{40,}\b/gi, '<hex>'],                                      // wallet addresses, tx hashes, digests
  [/\b(?:bafy|bafk|Qm)[a-z0-9]{20,}\b/gi, '<cid>'],                         // CIDs (v1 base32, v0 base58)
  [/\b[0-9a-f]{32,}\b/gi, '<hex>'],                                        // request ids, sha256 digests
  [/[A-Za-z0-9+/_-]{40,}={0,2}/g, '<opaque>'],                             // base64 / JWT segments / tokens
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>'],                                // IPv4
  [/\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b/gi, '<ip>'],                  // IPv6 (simple forms)
];

/** An error message with identifiers and credentials replaced, at most `max` characters. */
export function redactForLog(text, max = 300) {
  let s = String(text ?? '').slice(0, 4096);
  for (const [re, to] of RULES) s = s.replace(re, to);
  return s.slice(0, max);
}

// The messages that say something about the Worker and nothing about a request: the codes this code
// throws (`policy-write-failed-503`) and the fixed beginnings of runtime messages. Any other message
// can quote what a person sent (`Unexpected token 'd', "dear diary" is not valid JSON`), and no list
// of patterns finds that, so only its length is logged (AWAI-2964).
const CODE = /^[a-z][a-z0-9]{0,30}(?:-[a-z0-9]{1,30}){1,8}$/;
const RUNTIME = ['Network connection lost', 'fetch failed', 'internal error', 'Too many subrequests',
  'Unexpected token', 'Unexpected end of JSON input', 'Expected property name', 'Invalid URL',
  'Cannot read properties of undefined', 'Cannot read properties of null', 'Cannot destructure property'];

/** What may be logged of an error message. */
export function messageForLog(message) {
  const s = String(message ?? '');
  if (s === '' || (CODE.test(s) && redactForLog(s) === s)) return s;
  return RUNTIME.find((known) => s.startsWith(known)) ?? `<message withheld: ${s.length} characters>`;
}

/** The one line logged for an error: its name and what may be said of its message. */
export function errorLogFields(e) {
  const name = /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(String(e?.name ?? '')) ? String(e.name) : 'Error';
  return [name, messageForLog(e?.message)];
}
