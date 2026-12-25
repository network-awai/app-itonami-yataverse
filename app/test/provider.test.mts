import assert from 'node:assert/strict';
import { createPublicKey, verify, webcrypto } from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
// @ts-expect-error browser source
import { NODE, canonicalJson, clock, didOf, makePair, minutes, ownerOf, payloadOf, signRange } from '../src/provider-range.js';
// @ts-expect-error browser source
import { messages } from '../src/i18n.js';

const read = (name: string): string => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
test('what the owner signs is what the node of network-awai-apex checks', async () => {
  // The first key of RFC 8032; its did:key is the one didKeyOf in network-awai-apex ontology/otehon/economy-units.mts gives.
  const x = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
  assert.equal(didOf(Uint8Array.from(Buffer.from(x, 'hex'))), 'did:key:z6MktwupdmLXVVqTzCw4i46r4uGyosGXRnR3XjN4Zq7oMMsw');
  const range = { ownerDid: 'o', nodeDid: 'n', issuedAt: '2026-12-25T00:00:00.000Z', diskBytes: 5, bandwidthBytes: 6, infer: false, hours: { to: 420, from: 1320, utcOffsetMinutes: 540 } };
  assert.equal(Buffer.from(payloadOf(range)).toString(), 'awai.supply.range.v1\n{"bandwidthBytes":6,"diskBytes":5,"hours":{"from":1320,"to":420,"utcOffsetMinutes":540},"infer":false,"issuedAt":"2026-12-25T00:00:00.000Z","nodeDid":"n","ownerDid":"o"}');
  const owner = await ownerOf(await makePair()), signed = await signRange(owner, range);
  const jwk = await webcrypto.subtle.exportKey('jwk', owner.pair.publicKey);
  assert.ok(verify(null, payloadOf(range), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signed.sigs[0].sig, 'base64url')));
  assert.equal(signed.sigs[0].did, owner.did);
  await assert.rejects(webcrypto.subtle.exportKey('pkcs8', owner.pair.privateKey), 'the key cannot be read out');
  assert.equal(canonicalJson({ b: [1, null], a: 'x' }), '{"a":"x","b":[1,null]}');
  assert.deepEqual([minutes('22:05'), clock(1325)], [1325, '22:05']);
});
test('the app reaches yataverse.com and one address of this computer, nothing else', () => {
  assert.equal(NODE, 'http://127.0.0.1:17431');
  const csp = JSON.parse(read('../src-tauri/tauri.conf.json')).app.security.csp as string;
  assert.deepEqual(/connect-src ([^;]+);/.exec(csp)![1]!.trim().split(/\s+/), ['https://yataverse.com', 'ipc:', 'http://ipc.localhost', NODE]);
});
test('every text of the screen exists in both languages', () => {
  const page = read('../src/provider.html'), script = read('../src/provider.js');
  const used = [...page.matchAll(/data-i18n="([^"]+)"/g), ...script.matchAll(/'(give\.[a-z.-]*[a-z])'/g)].map((m) => m[1]!);
  assert.ok(used.length > 30);
  for (const k of used) for (const lang of ['ja', 'en']) assert.ok(messages[lang][k], `${lang} ${k}`);
  const give = (lang: string): string[] => Object.keys(messages[lang]).filter((k) => k.startsWith('give.')).sort();
  assert.deepEqual(give('ja'), give('en'));
});
