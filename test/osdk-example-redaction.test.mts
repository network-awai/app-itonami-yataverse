// Item 898 (Decision msg_b58ac3705033): the OSDK example data that the Worker bundles and serves on
// the android ontology routes carries no internal host names, build-host CPU details, OTA feed URLs
// or descriptions of where signing keys are held. Linear and GitHub links stay.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
// The examples imported by worker/src/foundry-android-module.mts (directly or indirectly).
const BUNDLED = [
  'examples/android-module-control/launcher-demo.mts',
  'examples/android-module-control/model.json',
  'examples/android-module-control/integration-qa.mts',
  'examples/android-module-control/products.mts',
  'examples/android-module-control/qemu-mac-spdx-packages.json',
  'examples/android-os/shipment.model.json',
  'examples/android-os/shipment-data.mts',
  'examples/android-os/product-efi-plan.mts',
  'examples/android-os/post-efi-ota-plan.mts',
  'examples/android-os/release-optimization.mts',
  'examples/android-os/release-operations.mts',
  'examples/android-os/ota-policy.mts',
  'examples/android-os/build-targets.mts',
  'examples/android-os/factory-install-policy.mts',
];
const FORBIDDEN = [
  [/21mbp/i, 'internal host name'],
  [/(?<![A-Za-z0-9])gad(?![A-Za-z0-9])/i, 'internal host name'],
  [/Ryzen AI/i, 'build-host CPU'],
  [/logical CPUs|論理 CPU/, 'build-host CPU'],
  [/ota\.awai\.network/, 'OTA feed URL'],
  [/1Password|Keychain|service account|保管庫|\bvault\b/i, 'signing key custody'],
];

test('bundled OSDK example data has no internal hosts, feed URLs or key custody details', () => {
  for (const file of BUNDLED) {
    const text = readFileSync(new URL(file, root), 'utf8');
    for (const [re, what] of FORBIDDEN) {
      const m = re.exec(text);
      assert.equal(m, null, `${file}: ${what} (${m?.[0]})`);
    }
  }
  // Tracker and source links are kept.
  assert.match(readFileSync(new URL('examples/android-os/ota-policy.mts', root), 'utf8'), /https:\/\/linear\.app\//);
  assert.match(readFileSync(new URL('examples/android-os/ota-policy.mts', root), 'utf8'), /https:\/\/github\.com\//);
});

test('the bundled list matches what foundry-android-module.mts imports', () => {
  const src = readFileSync(new URL('worker/src/foundry-android-module.mts', root), 'utf8');
  for (const m of src.matchAll(/from '\.\.\/\.\.\/(examples\/[^']+)'/g)) assert.ok(BUNDLED.includes(m[1]), m[1]);
});
