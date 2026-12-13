// Run from the application directory with @osdk/client installed. Keep this
// resolution order local to the SDK. Other packages may require their Node entry.
// Node 22.18+ and a type: module application:
//   node scripts/osdk/build-native-subscriptions.mts esm > subscriptions.js
//   node scripts/osdk/build-native-subscriptions.mts cjs > subscriptions.cjs
// This avoids the ws CONNECTING close exception on concurrent startup. It
// cannot repair an unhandled rejection in the SDK on a denied object upgrade.
import { build } from 'esbuild';

const [format, ...extra] = process.argv.slice(2);
if ((format !== 'esm' && format !== 'cjs') || extra.length) {
  throw new Error('Expected one output format (esm or cjs)');
}
const result = await build({
  stdin: {
    contents: format === 'esm'
      ? 'export { createClient } from "@osdk/client";'
      : 'exports.createClient = require("@osdk/client").createClient;',
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', target: 'node22.18', format,
  mainFields: ['browser', 'module', 'main'],
  metafile: true, write: false,
});
const inputs = Object.keys(result.metafile.inputs).map(path => path.replaceAll('\\', '/'));
if (!inputs.some(path => path.endsWith('/isomorphic-ws/browser.js')) ||
    inputs.some(path => path.endsWith('/isomorphic-ws/node.js') || path.includes('/node_modules/ws/'))) {
  throw new Error('Expected isomorphic-ws to select the native WebSocket. Check the installed SDK dependencies.');
}
process.stdout.write(result.outputFiles[0].contents);
