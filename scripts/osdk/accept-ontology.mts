// Accept an incoming @osdk/maker ontology into the loopback OSDK server
// (Yataverse item 543). See docs/osdk-ontology-acceptance.md.
//
//   pnpm osdk:accept stage --id <apiName> --git <owner/repo>@<sha>:<path/to/ontology.mts> \
//       --display-name <name> --description <text> [--update]
//   pnpm osdk:accept stage --id <apiName> --workspace <folder under ~/github/workspaces> \
//       --display-name <name> --description <text> [--prefix <p>] [--update]
//   pnpm osdk:accept smoke --id <apiName>            # in-process smoke of the committed model only
//   pnpm osdk:accept live  --id <apiName> [--port 8788] [--data-dir <dir>]
//
// stage   (task worktree only) reads the source read-only (git: `gh api` at the
//         pinned commit; workspace: the folder), checks the import closure and
//         the namespace, vendors the closure into ontology/vendor/<id>/,
//         registers it, compiles it, validates the IR and runs the in-process
//         smoke. Any failure after the first write puts registry.json, the
//         vendored folder and the model back as they were.
// live    runs against the resident server once it serves <id>: backs up the
//         data directory, lists every object type and dry-runs every action
//         with $validateOnly, then checks that nothing was written. It prints
//         the backup and the restore commands. It never stops, starts or
//         reloads the service.
//
// Reports go to .agent-output/accept/<id>/<command>-report.json. No token or
// row value is printed.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkNamespace, crossOntologyOverlaps, importClosure, validateIr, type Finding } from '../../src/osdk/acceptance.mts';
import { backupStores } from '../../src/osdk/backup.mts';
import type { OntologyModel } from '../../src/osdk/model.mts';
import { DEFAULT_DATA_DIR } from '../../src/osdk/placement.mts';
import { residentCheckouts } from '../../src/osdk/resident.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { parseRegistry, WORKSPACES, type RegistryEntry } from '../../src/osdk/sources.mts';
import { clientToken } from '../../src/osdk/token.mts';
// The client version cloud-itonami apps pin (2.95.0), independent of the
// repository's own @osdk/client devDependency.
import { createClient } from 'osdk-client-295';

type Json = Record<string, any>;
const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const registryFile = path.join(root, 'src', 'osdk', 'registry.json');
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const CLIENT_VERSION = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.resolve('osdk-client-295'))), '..', '..', 'package.json'), 'utf8')).version as string;

const [command, ...rest] = process.argv.slice(2).filter((arg) => arg !== '--');
const { values: opts } = parseArgs({
  args: rest,
  options: {
    id: { type: 'string' },
    git: { type: 'string' },
    workspace: { type: 'string' },
    'display-name': { type: 'string' },
    description: { type: 'string' },
    prefix: { type: 'string' },
    update: { type: 'boolean', default: false },
    port: { type: 'string', default: process.env.YATAVERSE_OSDK_PORT ?? '8788' },
    'data-dir': { type: 'string', default: process.env.YATAVERSE_OSDK_DATA_DIR ?? DEFAULT_DATA_DIR },
    'backup-out': { type: 'string' },
  },
});

const findings: Finding[] = [];
const report: Json = { command, id: opts.id, startedAt: new Date().toISOString(), client: `@osdk/client ${CLIENT_VERSION}`, findings };
const reportDir = () => path.join(root, '.agent-output', 'accept', opts.id ?? 'unknown');
const writeReport = () => {
  mkdirSync(reportDir(), { recursive: true });
  const file = path.join(reportDir(), `${command}-report.json`);
  writeFileSync(file, JSON.stringify({ ...report, finishedAt: new Date().toISOString() }, null, 2) + '\n');
  return file;
};
class Refused extends Error {}
const refuseOnErrors = (stage: string) => {
  const errors = findings.filter((item) => item.level === 'error');
  if (errors.length) throw new Refused(`${stage}: ${errors.length} error(s)\n${errors.map((item) => `  [${item.code}] ${item.message}`).join('\n')}`);
};

// ---------------------------------------------------------------- source

interface Fetched { files: Map<string, Buffer>; entry: string; upstream: Json; label: string; folderIr?: Json }

function parseGitSpec(spec: string) {
  const match = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([0-9a-f]{40}):(.+)$/.exec(spec);
  if (!match) throw new Refused('--git must be <owner/repo>@<40-char commit sha>:<path>');
  return { repo: match[1], commit: match[2], path: path.posix.normalize(match[3]) };
}

function fetchGit(spec: string): Fetched {
  const { repo, commit, path: entry } = parseGitSpec(spec);
  // One tree listing at the commit, then each closure file by blob. Read-only.
  const tree: Json = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/git/trees/${commit}?recursive=1`], { encoding: 'utf8', maxBuffer: 64 << 20 }));
  if (tree.truncated) throw new Refused(`${repo}@${commit}: tree listing truncated`);
  const blobs = new Map<string, string>(tree.tree.filter((item: Json) => item.type === 'blob').map((item: Json) => [item.path, item.sha]));
  const cache = new Map<string, Buffer>();
  const read = (file: string) => {
    if (!blobs.has(file)) return undefined;
    if (!cache.has(file)) {
      const blob: Json = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/git/blobs/${blobs.get(file)}`], { encoding: 'utf8', maxBuffer: 64 << 20 }));
      cache.set(file, Buffer.from(blob.content, blob.encoding === 'base64' ? 'base64' : 'utf8'));
    }
    return cache.get(file)!.toString('utf8');
  };
  const closure = importClosure(entry, read);
  findings.push(...closure.findings);
  const folderIrPath = path.posix.join(path.posix.dirname(entry), 'ontology.json');
  const folderIr = read(folderIrPath);
  return {
    files: new Map(closure.files.map((file) => [file, cache.get(file)!])),
    entry,
    upstream: { kind: 'git', repo, commit, path: entry },
    label: `github.com/${repo}/${path.posix.dirname(entry)}`,
    ...(folderIr ? { folderIr: JSON.parse(folderIr) } : {}),
  };
}

function fetchWorkspace(folder: string): Fetched {
  if (folder.startsWith('/') || folder.split('/').includes('..')) throw new Refused('--workspace must be a folder under the workspaces root, without ..');
  const base = path.join(WORKSPACES, folder);
  const read = (file: string) => {
    const full = path.join(base, file);
    return existsSync(full) && !full.includes(`${path.sep}node_modules${path.sep}`) ? readFileSync(full, 'utf8') : undefined;
  };
  const closure = importClosure('ontology.mts', read);
  findings.push(...closure.findings);
  const folderIr = read('ontology.json');
  return {
    files: new Map(closure.files.map((file) => [file, readFileSync(path.join(base, file))])),
    entry: 'ontology.mts',
    upstream: { kind: 'workspace', folder },
    label: folder,
    ...(folderIr ? { folderIr: JSON.parse(folderIr) } : {}),
  };
}

// ---------------------------------------------------------------- smoke

/** Allowed values maker recorded for each action parameter, from the compile scratch IR when present. */
function allowedValues(id: string): Record<string, Record<string, unknown[]>> {
  const irPath = path.join(root, '.agent-output', 'osdk-src', id, 'ontology.ir.json');
  if (!existsSync(irPath)) return {};
  const ir = JSON.parse(readFileSync(irPath, 'utf8'));
  const out: Record<string, Record<string, unknown[]>> = {};
  for (const [action, block] of Object.entries<Json>(ir.ontology?.actionTypes ?? {})) {
    for (const [param, rule] of Object.entries<Json>(block.actionType?.actionTypeLogic?.validation?.parameterValidations ?? {})) {
      const allowed = rule?.defaultValidation?.validation?.allowedValues;
      const list = allowed?.oneOf?.oneOf?.labelledValues ?? allowed?.oneOf?.labelledValues;
      if (Array.isArray(list)) {
        (out[action] ??= {})[param] = list.map((item: Json) => {
          const value = item?.value ?? item;
          return value && typeof value === 'object' && value.type ? value[value.type] : value;
        });
      }
    }
  }
  return out;
}

function sampleValue(dataType: Json, objects: Map<string, Json[]>, model: OntologyModel, unique: string): unknown {
  switch (dataType.type) {
    case 'string': return `accept-${unique}`;
    case 'integer': case 'short': case 'byte': case 'long': return 1;
    case 'double': case 'float': case 'decimal': return 1.5;
    case 'boolean': return true;
    case 'timestamp': return new Date().toISOString();
    case 'date': return new Date().toISOString().slice(0, 10);
    case 'array': {
      const item = sampleValue(dataType.subType, objects, model, unique);
      return item === undefined ? [] : [item];
    }
    case 'object': {
      const type = dataType.objectTypeApiName;
      const row = objects.get(type)?.[0];
      return row ? row[model.objectTypes[type].primaryKey] : undefined;
    }
    default: return undefined;
  }
}

function paramsFor(model: OntologyModel, actionName: string, objects: Map<string, Json[]>, allowed: Record<string, unknown[]>, unique: string) {
  const action = model.actionTypes[actionName];
  const params: Json = {};
  for (const [name, param] of Object.entries(action.parameters)) {
    const value = allowed[name]?.length ? allowed[name][0] : sampleValue(param.dataType as Json, objects, model, `${unique}-${name}`);
    if (value !== undefined) params[name] = value;
  }
  return params;
}

interface SmokeOptions { model: OntologyModel; baseUrl: string; token: string; execute: boolean; count: () => Promise<Record<string, number>> }

async function smoke({ model, baseUrl, token, execute, count }: SmokeOptions) {
  const client = createClient(baseUrl, model.rid, async () => token);
  const objects = new Map<string, Json[]>();
  const listed: Record<string, number> = {};
  for (const type of Object.keys(model.objectTypes)) {
    const page: Json = await client({ type: 'object', apiName: type } as any).fetchPage({ $pageSize: 100 });
    objects.set(type, page.data.map((row: Json) => ({ ...row })));
    listed[type] = page.data.length;
  }
  const allowed = allowedValues(model.id);
  const actions: Json[] = [];
  const unique = randomBytes(4).toString('hex');
  for (const name of Object.keys(model.actionTypes)) {
    const params = paramsFor(model, name, objects, allowed[name] ?? {}, `${unique}-${name}`);
    const meta: Json = await (await fetch(new URL(`api/v2/ontologies/${model.rid}/actionTypes/${name}`, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`), { headers: { authorization: `Bearer ${token}` } })).json();
    const result: Json = { action: name, rid: meta.rid, params: Object.keys(params) };
    const before = await count();
    try {
      const dry: Json = await client({ type: 'action', apiName: name } as any).applyAction(params, { $validateOnly: true });
      result.validateOnly = dry?.result ?? 'VALID';
      if (dry?.result === 'INVALID') {
        result.invalid = Object.entries<Json>(dry.parameters ?? {}).filter(([, value]) => value.result === 'INVALID').map(([key, value]) => `${key}: ${(value.evaluatedConstraints ?? []).map((c: Json) => c.reason ?? c.type).join(', ')}`);
      }
    } catch (error) {
      result.validateOnly = `ERROR ${(error as Error).message.split('\n')[0].slice(0, 200)}`;
    }
    const after = await count();
    result.validateOnlyPersisted = JSON.stringify(before) !== JSON.stringify(after);
    if (execute && result.validateOnly === 'VALID') {
      try {
        const edits: Json = await client({ type: 'action', apiName: name } as any).applyAction(params, { $returnEdits: true });
        result.returnEdits = { type: edits?.type, added: edits?.addedObjects?.length ?? 0, modified: edits?.modifiedObjects?.length ?? 0, deleted: edits?.deletedObjectsCount ?? 0, editedObjectTypes: edits?.editedObjectTypes };
        const final = await count();
        result.returnEditsPersisted = JSON.stringify(after) !== JSON.stringify(final) || (result.returnEdits.modified > 0);
      } catch (error) {
        result.returnEdits = `ERROR ${(error as Error).message.split('\n')[0].slice(0, 200)}`;
      }
    }
    actions.push(result);
  }
  const ok = actions.every((item) => item.validateOnly === 'VALID' && !item.validateOnlyPersisted
    && (!execute || (typeof item.returnEdits === 'object' && item.returnEdits.type === 'edits' && item.returnEditsPersisted)));
  return { ok, listed, actions };
}

async function inProcessSmoke(model: OntologyModel) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), `osdk-accept-smoke-${model.id}-`));
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [model], token, dataDir, seed: true, port: 0 });
  try {
    const store = server.stores.get(model.id)!;
    const count = async () => {
      const out: Record<string, number> = {};
      for (const type of Object.keys(model.objectTypes)) out[type] = store.all(type).length;
      return { ...out, $version: store.version, $digest: sha256(JSON.stringify(Object.keys(model.objectTypes).map((type) => store.all(type)))) } as any;
    };
    return await smoke({ model, baseUrl: server.url, token, execute: true, count });
  } finally {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- stage

async function stage() {
  const id = opts.id;
  if (!id) throw new Refused('--id is required');
  if (!!opts.git === !!opts.workspace) throw new Refused('give exactly one of --git or --workspace');
  const resident = residentCheckouts().find((item) => path.resolve(item.checkout) === root);
  if (resident) throw new Refused(`${root} is the resident server's checkout (${resident.plist}); stage in a task worktree`);
  const registryText = readFileSync(registryFile, 'utf8');
  const registryDoc = JSON.parse(registryText);
  const registry = parseRegistry(registryDoc);
  const existing = registry.find((entry) => entry.id === id);
  if (!opts['display-name'] && !existing) throw new Refused('--display-name and --description are required for a new ontology');

  const fetched = opts.git ? fetchGit(opts.git) : fetchWorkspace(opts.workspace!);
  const upstream = opts.git ? { repo: fetched.upstream.repo, path: fetched.upstream.path } : { workspace: opts.workspace! };
  findings.push(...checkNamespace({ id, upstream, registry, update: opts.update, prefix: opts.prefix }));
  report.source = { ...fetched.upstream, files: Object.fromEntries([...fetched.files].map(([file, bytes]) => [file, sha256(bytes)])) };
  refuseOnErrors('source and namespace');

  // ---- write (rolled back on any later failure)
  const vendored = existing?.vendored ?? `ontology/vendor/${id}`;
  const vendorDir = path.join(root, vendored);
  const modelFile = path.join(root, 'src', 'osdk', 'fixtures', `${id}.model.json`);
  const backupDir = mkdtempSync(path.join(os.tmpdir(), `osdk-accept-${id}-`));
  const hadVendor = existsSync(vendorDir);
  const hadModel = existsSync(modelFile);
  if (hadVendor) cpSync(vendorDir, path.join(backupDir, 'vendor'), { recursive: true });
  if (hadModel) cpSync(modelFile, path.join(backupDir, 'model.json'));
  const rollback = () => {
    writeFileSync(registryFile, registryText);
    rmSync(vendorDir, { recursive: true, force: true });
    if (hadVendor) cpSync(path.join(backupDir, 'vendor'), vendorDir, { recursive: true });
    if (hadModel) cpSync(path.join(backupDir, 'model.json'), modelFile);
    else rmSync(modelFile, { force: true });
  };
  try {
    rmSync(vendorDir, { recursive: true, force: true });
    for (const [file, bytes] of fetched.files) {
      const to = path.join(vendorDir, file);
      mkdirSync(path.dirname(to), { recursive: true });
      writeFileSync(to, bytes);
    }
    writeFileSync(path.join(vendorDir, 'PROVENANCE.json'), JSON.stringify({
      id,
      ...(opts.git
        ? { upstream: { repo: fetched.upstream.repo, commit: fetched.upstream.commit, path: fetched.upstream.path } }
        : { upstream: `${opts.workspace}/ontology.mts`, upstreamRoot: 'YATAVERSE_OSDK_WORKSPACES (default ~/github/workspaces)' }),
      sha256: sha256(fetched.files.get(fetched.entry)!),
      files: report.source.files,
      acceptedAt: report.startedAt,
      note: 'Byte-for-byte copy of the maker entry and its relative-import closure. Do not edit here; re-run pnpm osdk:accept stage --update.',
    }, null, 2) + '\n');

    const entry: RegistryEntry = {
      id,
      source: fetched.label,
      vendored,
      ...(fetched.entry !== 'ontology.mts' ? { entry: fetched.entry } : {}),
      ...(opts.git ? { upstream: { repo: fetched.upstream.repo, commit: fetched.upstream.commit, path: fetched.upstream.path } } : {}),
      ...(existing?.aliases?.length ? { aliases: existing.aliases } : {}),
      displayName: opts['display-name'] ?? existing!.displayName,
      description: opts.description ?? existing!.description,
    };
    const list: Json[] = registryDoc.ontologies;
    const index = list.findIndex((item) => item.id === id);
    if (index >= 0) list[index] = entry; else list.push(entry);
    parseRegistry(registryDoc);
    writeFileSync(registryFile, JSON.stringify(registryDoc, null, 2) + '\n');

    execFileSync(process.execPath, [...process.execArgv, path.join(root, 'scripts', 'osdk', 'compile-ontologies.mts'), id], { stdio: ['ignore', 'inherit', 'inherit'] });
    const ir = JSON.parse(readFileSync(path.join(root, '.agent-output', 'osdk-src', id, 'ontology.ir.json'), 'utf8'));
    const checked = validateIr(ir, id);
    findings.push(...checked.findings);
    if (fetched.folderIr) {
      const same = JSON.stringify(fetched.folderIr.ontology) === JSON.stringify(ir.ontology);
      report.folderIrMatch = same;
      if (!same) findings.push({ level: 'warning', code: 'folder-ir-drift', message: 'the ontology.json committed next to the source differs from what maker compiles now' });
    } else report.folderIrMatch = null;
    refuseOnErrors('IR validation');

    const model: OntologyModel = JSON.parse(readFileSync(modelFile, 'utf8'));
    const others = registry.filter((item) => item.id !== id && existsSync(path.join(root, 'src', 'osdk', 'fixtures', `${item.id}.model.json`)))
      .map((item) => JSON.parse(readFileSync(path.join(root, 'src', 'osdk', 'fixtures', `${item.id}.model.json`), 'utf8')) as OntologyModel);
    findings.push(...crossOntologyOverlaps(model, others));
    report.ontology = summarize(model);
    report.smoke = await inProcessSmoke(model);
    if (!report.smoke.ok) findings.push({ level: 'error', code: 'smoke', message: 'in-process smoke failed; see smoke.actions' });
    refuseOnErrors('smoke');
  } catch (error) {
    rollback();
    report.rolledBack = true;
    throw error;
  } finally {
    rmSync(backupDir, { recursive: true, force: true });
  }
  report.next = [
    'pnpm test && pnpm osdk:compile:check',
    'commit ontology/vendor/<id>, src/osdk/registry.json and src/osdk/fixtures/<id>.model.json; open a PR',
    'after merge: move the resident checkout to the merged commit (ops/launchd/README.md), then pnpm osdk:accept live --id <id>',
  ].map((line) => line.replaceAll('<id>', id));
}

function summarize(model: OntologyModel) {
  return {
    apiName: model.apiName,
    rid: model.rid,
    objectTypes: Object.keys(model.objectTypes).length,
    links: model.links.length / 2,
    directedLinks: model.links.length,
    actions: Object.keys(model.actionTypes).map((name) => ({ apiName: name, rid: `ri.actions.yataverse.action-type.${model.id}.${name}` })),
    sourceSha256: model.source?.sha256,
  };
}

// ---------------------------------------------------------------- smoke (committed model)

async function smokeOnly() {
  const id = opts.id;
  if (!id) throw new Refused('--id is required');
  const file = path.join(root, 'src', 'osdk', 'fixtures', `${id}.model.json`);
  if (!existsSync(file)) throw new Refused(`${id} has no committed model`);
  const model: OntologyModel = JSON.parse(readFileSync(file, 'utf8'));
  report.ontology = summarize(model);
  report.smoke = await inProcessSmoke(model);
  if (!report.smoke.ok) findings.push({ level: 'error', code: 'smoke', message: 'in-process smoke failed; see smoke.actions' });
  refuseOnErrors('smoke');
}

// ---------------------------------------------------------------- live

async function live() {
  const id = opts.id;
  if (!id) throw new Refused('--id is required');
  const port = Number(opts.port);
  const base = `http://127.0.0.1:${port}`;
  const health = async () => (await (await fetch(`${base}/healthz`)).json()) as Json;
  const before = await health();
  const served = before.ontologies?.find((item: Json) => item.apiName === id);
  if (!served) throw new Refused(`${base} does not serve ${id} yet (it serves ${before.ontologies?.map((item: Json) => item.apiName).join(', ')}). Merge, move the resident checkout and reload first.`);
  const file = path.join(root, 'src', 'osdk', 'fixtures', `${id}.model.json`);
  const model: OntologyModel = JSON.parse(readFileSync(file, 'utf8'));
  report.ontology = summarize(model);

  // Back up every ontology the server holds, with the models of this checkout.
  const dataDir = path.resolve(opts['data-dir']!);
  const out = path.resolve(opts['backup-out'] ?? `${dataDir}-backups/${new Date().toISOString().replace(/[:.]/g, '-')}-accept-${id}`);
  const ids = before.ontologies.map((item: Json) => item.apiName as string);
  const models = ids.map((name: string) => JSON.parse(readFileSync(path.join(root, 'src', 'osdk', 'fixtures', `${name}.model.json`), 'utf8')) as OntologyModel);
  const manifest = backupStores(models, dataDir, out);
  report.backup = { dir: out, ontologies: Object.fromEntries(Object.entries(manifest.ontologies).map(([key, value]) => [key, { rows: value.rowCount, headSeq: value.headSeq, stateSha256: value.stateSha256 }])) };

  const token = clientToken(port);
  const count = async () => {
    const now = await health();
    const entry = now.ontologies.find((item: Json) => item.apiName === id);
    return { objects: entry?.objects, version: entry?.version } as any;
  };
  report.smoke = await smoke({ model, baseUrl: base, token, execute: false, count });
  const after = await health();
  report.unchanged = JSON.stringify(after.ontologies.find((item: Json) => item.apiName === id)) === JSON.stringify(served);
  if (!report.unchanged) findings.push({ level: 'error', code: 'live-write', message: `${id} changed during the read-only smoke` });
  // A dry run against an empty store cannot resolve object references; report it, do not fail on it.
  for (const action of report.smoke.actions as Json[]) {
    if (action.validateOnly !== 'VALID') findings.push({ level: action.validateOnlyPersisted ? 'error' : 'warning', code: 'live-validate-only', message: `${action.action}: ${action.validateOnly}${action.invalid ? ` (${action.invalid.join('; ')})` : ''}` });
    if (action.validateOnlyPersisted) findings.push({ level: 'error', code: 'live-write', message: `${action.action}: $validateOnly changed the store` });
  }
  const residents = residentCheckouts();
  report.rollback = {
    data: [
      `cd ${residents[0]?.checkout ?? '<resident checkout>'}`,
      'ops/launchd/osdk-resident.sh unload',
      `pnpm osdk:restore -- --from "${out}" --replace`,
      'ops/launchd/osdk-resident.sh load',
    ],
    registration: [
      'move the resident checkout back to the commit it ran before the switch (git -C <resident checkout> checkout --detach <previous sha>)',
      'ops/launchd/osdk-resident.sh unload && ops/launchd/osdk-resident.sh load',
    ],
  };
  refuseOnErrors('live smoke');
}

// ---------------------------------------------------------------- main

try {
  if (command === 'stage') await stage();
  else if (command === 'smoke') await smokeOnly();
  else if (command === 'live') await live();
  else throw new Refused('usage: accept-ontology.mts <stage|smoke|live> --id <apiName> [options]');
  report.result = 'accepted';
  const file = writeReport();
  console.log(JSON.stringify({ result: 'accepted', report: path.relative(root, file), ontology: report.ontology, smoke: report.smoke, backup: report.backup, warnings: findings.filter((item) => item.level === 'warning') }, null, 2));
} catch (error) {
  report.result = 'refused';
  report.error = (error as Error).message;
  const file = opts.id ? writeReport() : undefined;
  console.error(`osdk:accept ${command ?? ''}: ${(error as Error).message}${report.rolledBack ? '\n(worktree changes rolled back)' : ''}${file ? `\nreport: ${path.relative(root, file)}` : ''}`);
  process.exit(error instanceof Refused ? 2 : 1);
}
