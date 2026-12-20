// Item 898: a deploy without the AGENT_ID_LEDGER binding (release branch with no durable_objects or
// migrations). Every agent ID route must stay closed (404, or 401 for a write that names the
// AgentSIWE scheme) and none may throw into a 500, whatever the AGENT_ID_* vars and secrets say.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NOW, fakeStore, dataKeys } from './worker-fixtures.mts';
import { handle } from '../worker/src/index.mts';
import { rawCid } from '../src/cid.mts';
import { blockResource } from '../src/cacao.mts';
import { agentIdentityConfig, erasureServiceOpen, ERASE_RESOURCE, DISCLOSE_RESOURCE } from '../worker/src/agent-identity.mts';
import { AGENT_ENV, OPERATOR_TOKEN, wallet, authFor } from './agent-identity-fixtures.mts';

const RAW = 'application/vnd.ipld.raw';
const ID = 'a'.repeat(32);

// The flag on with every value and secret set, but no binding; and the same with the flag off.
const ENVS = {
  'flag on, no binding': AGENT_ENV(undefined, { AGENT_ID_METRICS_TOKEN_SHA256: crypto.createHash('sha256').update(OPERATOR_TOKEN).digest('hex') }),
  'flag off, no binding': AGENT_ENV(undefined, { AGENT_IDENTITY_EVAL: undefined }),
};

for (const [name, env] of Object.entries(ENVS)) {
  test(`no AGENT_ID_LEDGER binding (${name}): the agent ID path is closed and never 500`, async () => {
    delete env.AGENT_ID_LEDGER;
    assert.equal(agentIdentityConfig(env), null);
    assert.equal(erasureServiceOpen(env), false);
    const s = fakeStore(); const deps = { fetchImpl: s.fetchImpl, now: NOW };
    const key = wallet(); const op = { authorization: `Bearer ${OPERATOR_TOKEN}` };
    const b = crypto.randomBytes(64); const cid = rawCid(b);
    const baseline = (await handle(new Request('https://yataverse.com/no-such-path'), env, deps)).status;
    assert.equal(baseline, 404);
    const routes = [
      ['nonce', new Request('https://yataverse.com/agent-id/nonce')],
      ['metrics', new Request('https://yataverse.com/agent-id/metrics', { headers: op })],
      ['erase request', new Request('https://yataverse.com/agent-id/requests?action=erase', { method: 'POST',
        headers: { authorization: authFor(key, ERASE_RESOURCE, 'x'.repeat(24)) } })],
      ['disclose request', new Request('https://yataverse.com/agent-id/requests?action=disclose', { method: 'POST',
        headers: { authorization: authFor(key, DISCLOSE_RESOURCE, 'x'.repeat(24)) } })],
      ['erasure status', new Request(`https://yataverse.com/agent-id/requests/${ID}`)],
      ['operator pending list', new Request('https://yataverse.com/agent-id/erasures', { headers: op })],
      ['operator complete', new Request(`https://yataverse.com/agent-id/erasures/${ID}/complete`, { method: 'POST', headers: op, body: '{}' })],
    ];
    for (const [label, req] of routes) {
      const r = await handle(req, env, deps);
      assert.equal(r.status, 404, `${label}: ${r.status}`);
    }
    // A block write with the AgentSIWE scheme is an unknown scheme: 401, nothing stored.
    const w = await handle(new Request(`https://yataverse.com/ipfs/${cid}`, { method: 'PUT', body: b,
      headers: { 'content-type': RAW, authorization: authFor(key, blockResource(cid), 'x'.repeat(24)) } }), env, deps);
    assert.equal(w.status, 401);
    assert.equal((await w.json()).error, 'unauthorized');
    assert.deepEqual(dataKeys(s), []);
  });
}
