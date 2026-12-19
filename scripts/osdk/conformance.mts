// Run the official-client conformance suite and write a report.
//
//   pnpm osdk:conformance                      # in-process, synthetic seed (+ delete probe)
//   pnpm osdk:conformance --resident [--port]  # the resident server; token from env or Keychain
//
// The resident server must run with --criteria-overlay test/osdk/criteria-overlay.json
// for the reject-criteria case. Reports go to docs/osdk-conformance*.{md,json}.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { withCriteriaOverlay } from '../../src/osdk/model.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { clientToken } from '../../src/osdk/token.mts';
import { OPERATIONS, runConformance, type CaseResult } from '../../test/osdk/conformance-cases.mts';
import { conformanceModels, loadOverlay } from '../../test/osdk/load.mts';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'), // pnpm 10 forwards a literal `--`
  options: {
    resident: { type: 'boolean', default: false },
    port: { type: 'string', default: process.env.YATAVERSE_OSDK_PORT ?? '8788' },
    out: { type: 'string' },
  },
});

const overlay = loadOverlay();
let results: CaseResult[];
let target: string;
const started = new Date().toISOString();
if (values.resident) {
  const port = Number(values.port);
  const baseUrl = `http://127.0.0.1:${port}/`;
  const health = await (await fetch(`${baseUrl}healthz`)).json() as { ontologies: Array<{ apiName: string; objects: number }> };
  const models = loadModels().map((model) => withCriteriaOverlay(model, overlay[model.id] as never));
  results = await runConformance({ baseUrl, token: clientToken(port), models, overlay, maxRowsPerType: 20000 });
  target = `resident ${baseUrl} (${health.ontologies.map((o) => `${o.apiName}: ${o.objects} objects`).join(', ')})`;
} else {
  const token = randomBytes(32).toString('base64url');
  const models = conformanceModels(overlay);
  const server = await startOsdkServer({ models, token });
  try {
    results = await runConformance({ baseUrl: server.url, token, models, overlay });
  } finally {
    await server.close();
  }
  target = 'in-process loopback server, synthetic seed (12 rows per type), no data directory';
}

const clientVersion = (() => {
  try {
    let dir = path.dirname(fileURLToPath(import.meta.resolve('@osdk/client')));
    for (let i = 0; i < 6; i++, dir = path.dirname(dir)) {
      try { const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')); if (pkg.name === '@osdk/client') return pkg.version; } catch { /* keep looking */ }
    }
  } catch { /* unresolved */ }
  return 'unknown';
})();

const ontologies = [...new Set(results.map((r) => r.ontology))];
const mark = (status?: string) => (status === 'pass' ? 'pass' : status === 'fail' ? '**FAIL**' : status === 'skip' ? 'n/a' : '');
const lines = [
  `# OSDK loopback conformance${values.resident ? ' (resident)' : ''}`,
  '',
  `- Client: official \`@osdk/client\` ${clientVersion} (\`createClient(baseUrl, ontologyRid, auth)\`), Node ${process.version}`,
  `- Target: ${target}`,
  `- Run at: ${started}`,
  `- Result: ${results.filter((r) => r.status === 'pass').length} pass, ${results.filter((r) => r.status === 'fail').length} fail, ${results.filter((r) => r.status === 'skip').length} n/a`,
  '',
  `| Ontology | ${OPERATIONS.join(' | ')} |`,
  `| --- | ${OPERATIONS.map(() => '---').join(' | ')} |`,
  ...ontologies.map((id) => `| ${id} | ${OPERATIONS.map((op) => mark(results.find((r) => r.ontology === id && r.operation === op)?.status)).join(' | ')} |`),
  '',
  '`n/a`: the ontology defines no action of that kind (see Spec-Gaps in docs/osdk-loopback-server.md).',
  '',
  '| Ontology | Operation | Status | Detail |',
  '| --- | --- | --- | --- |',
  ...results.map((r) => `| ${r.ontology} | ${r.operation} | ${r.status} | ${r.detail.replace(/\|/g, '\\|')} |`),
  '',
];
const base = values.out ?? path.join(root, 'docs', values.resident ? 'osdk-conformance-resident' : 'osdk-conformance');
writeFileSync(`${base}.md`, lines.join('\n'));
writeFileSync(`${base}.json`, JSON.stringify({ client: `@osdk/client@${clientVersion}`, node: process.version, target, startedAt: started, results: results.map(({ ms, ...rest }) => rest) }, null, 2) + '\n');
console.log(lines.slice(0, 13 + ontologies.length).join('\n'));
// The client keeps an idle subscription socket timer; do not wait for it.
process.exit(results.some((r) => r.status === 'fail') ? 1 : 0);
