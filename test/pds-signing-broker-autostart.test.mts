import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { APPROVED, LABEL, brokerArgs, brokersIn, plist, windowProgram } from '../scripts/pds-signing-broker-autostart.mts';

test('the broker starts with exactly what the owner approved', () => {
  assert.equal(brokerArgs('scripts/pds-signing-broker.mts').join(' '), 'scripts/pds-signing-broker.mts run --pds https://pds.yataverse.com --key-ref yataverse-pds-prod --dids did:web:pds.yataverse.com,did:web:gishi.pds.yataverse.com,did:web:honne.pds.yataverse.com,did:web:dokushinjutsu.pds.yataverse.com,did:web:hyoka.pds.yataverse.com,did:web:chikyukukan.pds.yataverse.com,did:web:angoshisan.pds.yataverse.com,did:web:mangaka.pds.yataverse.com --approve prompt');
  assert.ok(Object.isFrozen(APPROVED) && Object.isFrozen(APPROVED.dids));
});
test('launchd only opens the window, once per login, and holds no settings of the broker', () => {
  const p = plist('/Users/x');
  assert.match(p, /<key>RunAtLoad<\/key><true\/>/); assert.ok(!p.includes('KeepAlive')); assert.ok(p.includes(LABEL));
  assert.match(p, /autostart\.mts<\/string><string>start<\/string><\/array>/);
  for (const text of [p, windowProgram('broker')]) assert.doesNotMatch(text, /--approve|auto-test|key-ref|did:web/);
});
test('a running broker is recognised however it was started, and a mention of it is not', () => {
  const run = 'pds-signing-broker.mts run --pds https://pds.yataverse.com';
  assert.deepEqual(brokersIn(`51229 node scripts/${run}\n7 /opt/homebrew/bin/node /Users/x/.local/share/a b/scripts/${run}\n8 node --no-warnings scripts/${run}\n`), [51229, 7, 8]);
  assert.deepEqual(brokersIn(`9 zsh -c pgrep -f "${run}"\n10 vim scripts/pds-signing-broker.mts\n11 node scripts/pds-signing-broker.mts key show x\n12 node scripts/pds-signing-broker-autostart.mts start\n`), []);
  assert.deepEqual(brokersIn(''), []);
});
test('nothing in the starter answers the approval question', () => {
  const src = readFileSync(new URL('../scripts/pds-signing-broker-autostart.mts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /auto-test|stdin\.(?:write|push)|do script|osascript|\byes\b/);
});
