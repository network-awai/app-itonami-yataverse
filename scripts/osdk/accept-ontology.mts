// Accept an incoming @osdk/maker ontology into the loopback OSDK server
// (Yataverse item 543). See docs/osdk-ontology-acceptance.md.
//
//   pnpm osdk:accept stage --id <apiName> --git <owner/repo>@<sha>:<path/to/ontology.mts> \
//       --display-name <name> --description <text> [--api-namespace <ns>] [--update] \
//       [--resident '{"objectTypes":[],"actions":{"<action>":"validate-only"}}'] \
//       [--operation-map <path/to/operations.mts at the same commit>]
//   pnpm osdk:accept stage --id <apiName> --workspace <folder under ~/github/workspaces> \
//       --display-name <name> --description <text> [--prefix <p>] [--api-namespace <ns>] [--update]
//   pnpm osdk:accept smoke --id <apiName>            # in-process smoke of the committed model only
//   pnpm osdk:accept live  --id <apiName> [--port 8788] [--data-dir <dir>]
//
// stage   (task worktree only) reads the source read-only (git: `gh api` at the
//         pinned commit; workspace: the folder), checks the import closure and
//         the namespace, vendors the closure into ontology/vendor/<id>/,
//         registers it, compiles it, validates the IR and runs the in-process
//         smoke. Any failure after the first write puts registry.json, the
//         vendored folder and the model back as they were. The smoke has two
//         parts: (a) full, on a profile-free in-process server, and (b)
//         resident, on an in-process server started with profile 'resident'
//         when the entry has a "resident" profile. A new cloud-itonami entry
//         must have one (--resident).
// live    runs against the resident server once it serves <id>: backs up the
//         data directory, lists every object type and dry-runs every action
//         with $validateOnly (only the object types and actions of the
//         resident profile, when the entry has one; the hidden ones are only
//         read back as 404), then checks that nothing was written. It prints
//         the backup and the restore commands. It never stops, starts or
//         reloads the service.
//
// Reports go to .agent-output/accept/<id>/<command>-report.json and scratch
// data to .agent-output/accept/<id>/tmp (never the system temp folder). No
// token or row value is printed.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CLOUD_ITONAMI_ORG, checkNamespace, criteriaOnly, crossOntologyOverlaps, importClosure, operationMapEntries, parseAcceptanceCases, residentFindings, validateIr, type Finding } from '../../src/osdk/acceptance.mts';
import { isInterfaceLinkRule } from '../../src/osdk/interface-link-actions.mts';
import { interfaceScopes } from '../../src/osdk/interface-sets.mts';
import { traverse } from '../../src/osdk/query.mts';
import type { OntologyStore } from '../../src/osdk/store.mts';
import { makerNamespace } from '../../src/osdk/maker-namespace.mts';
import { backupStores } from '../../src/osdk/backup.mts';
import { actionInterfaceName, parseResidentProfile, projectResident, type OntologyModel, type ResidentProfile } from '../../src/osdk/model.mts';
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
    'api-namespace': { type: 'string' },
    update: { type: 'boolean', default: false },
    port: { type: 'string', default: process.env.YATAVERSE_OSDK_PORT ?? '8788' },
    'data-dir': { type: 'string', default: process.env.YATAVERSE_OSDK_DATA_DIR ?? DEFAULT_DATA_DIR },
    'backup-out': { type: 'string' },
    resident: { type: 'string' },
    'operation-map': { type: 'string' },
  },
});

const findings: Finding[] = [];
const report: Json = { command, id: opts.id, startedAt: new Date().toISOString(), client: `@osdk/client ${CLIENT_VERSION}`, findings };
const reportDir = () => path.join(root, '.agent-output', 'accept', opts.id ?? 'unknown');
/** Scratch folder inside the worktree (G8): never os.tmpdir(). */
const scratch = (prefix: string) => {
  const dir = path.join(reportDir(), 'tmp');
  mkdirSync(dir, { recursive: true });
  return mkdtempSync(path.join(dir, prefix));
};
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

interface Fetched { files: Map<string, Buffer>; entry: string; upstream: Json; label: string; folderIr?: Json; read: (file: string) => string | undefined; bytes: (file: string) => Buffer | undefined }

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
    read,
    bytes: (file: string) => (read(file) === undefined ? undefined : cache.get(file)),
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
    read,
    bytes: (file: string) => (read(file) === undefined ? undefined : readFileSync(path.join(base, file))),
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
    const interfaceName = actionInterfaceName(param.dataType);
    if (interfaceName) {
      // Maker's raw oneOf entries wrap an objectTypeId. Use the normalized
      // implementation names and only types actually listed in this view.
      const declaration = model.interfaces?.find(item => item.id === interfaceName);
      const creating = param.dataType.type === 'objectType';
      const type = declaration?.implementingTypes?.find(candidate => objects.has(candidate)
        && (creating || objects.get(candidate)!.length > 0)
        && (!param.allowedValues || param.allowedValues.includes(candidate)));
      if (!type) continue;
      if (creating) params[name] = type;
      else {
        const row = objects.get(type)![0];
        const ref = { objectTypeApiName: type, primaryKeyValue: row[model.objectTypes[type].primaryKey] };
        params[name] = param.dataType.type === 'array' ? [ref] : ref;
      }
      continue;
    }
    const value = allowed[name]?.length ? allowed[name][0] : sampleValue(param.dataType as Json, objects, model, `${unique}-${name}`);
    if (value !== undefined) params[name] = value;
  }
  return params;
}

// A successful no-op does not demonstrate persistence. Select a real
// transition on synthetic rows using the graph left by previous actions.
function sampleLinkChange(store: OntologyStore, name: string, params: Json) {
  const { model } = store;
  const action = model.actionTypes[name];
  const rule = action.rules[0];
  if (action.rules.length !== 1 || !isInterfaceLinkRule(rule)) return;
  const scope = interfaceScopes(model, model.interfaces ?? []).find(item => item.type.apiName === rule.interfaceType);
  const mappings = scope?.linkMappings.get(rule.interfaceLink);
  const target = action.parameters[rule.targetParameter];
  for (const [from, sides] of mappings ?? []) {
    const allowed = action.parameters[rule.sourceParameter].allowedValues;
    if (allowed && !allowed.includes(from)) continue;
    for (const link of sides) {
      const to = link.targetType;
      if ((target.allowedValues && !target.allowedValues.includes(to)) || sides.filter(side => side.targetType === to).length !== 1) continue;
      const key = model.objectTypes[to].primaryKey;
      for (const row of store.all(from)) {
        const present = new Set(traverse(store, link, row).map(peer => peer[key]));
        const peer = store.all(to).find(other => present.has(other[key]) === (rule.type === 'deleteInterfaceLink'));
        if (!peer) continue;
        params[rule.sourceParameter] = { objectTypeApiName: from, primaryKeyValue: row[model.objectTypes[from].primaryKey] };
        const ref = { objectTypeApiName: to, primaryKeyValue: peer[key] };
        params[rule.targetParameter] = target.dataType.type === 'array' ? [ref] : ref;
        return;
      }
    }
  }
}

/** The valid cases the source exports as acceptanceCases, from the compile scratch when present. */
function acceptanceCases(model: OntologyModel) {
  const file = path.join(root, '.agent-output', 'osdk-src', model.id, 'acceptance-cases.json');
  return existsSync(file) ? parseAcceptanceCases(JSON.parse(readFileSync(file, 'utf8')), model) : [];
}

/** Synthetic values cannot satisfy submission criteria; say so instead of refusing the ontology. */
function warnCriteria(actions: Json[], covered: Set<string>) {
  for (const { action, criteria } of actions) {
    if (criteria) findings.push({ level: 'warning', code: covered.has(action) ? 'smoke-criteria' : 'smoke-criteria-uncovered', message: `${action}: synthetic values do not meet its submission criteria (${criteria.join('; ')}); ${covered.has(action) ? 'covered by acceptanceCases' : 'no acceptance case commits it'}` });
  }
}

interface SmokeOptions { synthetic?: OntologyStore; model: OntologyModel; baseUrl: string; token: string; execute: boolean; count: () => Promise<Record<string, number>> }

async function smoke({ synthetic, model, baseUrl, token, execute, count }: SmokeOptions) {
  const client = createClient(baseUrl, model.rid, async () => token);
  const objects = new Map<string, Json[]>();
  const listed: Record<string, number> = {};
  for (const type of Object.keys(model.objectTypes)) {
    const page: Json = await client({ type: 'object', apiName: type } as any).fetchPage({ $pageSize: 100 });
    objects.set(type, page.data.map((row: Json) => ({ ...row })));
    listed[type] = page.data.length;
  }
  const allowed = allowedValues(model.id);
  const unique = randomBytes(4).toString('hex');
  const check = async (name: string, params: Json) => {
    const meta: Json = await (await fetch(new URL(`api/v2/ontologies/${model.rid}/actionTypes/${name}`, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`), { headers: { authorization: `Bearer ${token}` } })).json();
    const result: Json = { action: name, rid: meta.rid, params: Object.keys(params) };
    const before = await count();
    try {
      const dry: Json = await client({ type: 'action', apiName: name } as any).applyAction(params, { $validateOnly: true });
      result.validateOnly = dry?.result ?? 'VALID';
      if (dry?.result === 'INVALID') {
        result.invalid = Object.entries<Json>(dry.parameters ?? {}).filter(([, value]) => value.result === 'INVALID').map(([key, value]) => `${key}: ${(value.evaluatedConstraints ?? []).map((c: Json) => c.reason ?? c.type).join(', ')}`);
        const criteria = criteriaOnly(dry);
        if (criteria) result.criteria = criteria;
      }
    } catch (error) {
      result.validateOnly = `ERROR ${(error as Error).message.split('\n')[0].slice(0, 200)}`;
    }
    const after = await count();
    result.validateOnlyPersisted = JSON.stringify(before) !== JSON.stringify(after);
    result.rules = model.actionTypes[name].rules.length;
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
    return result;
  };
  const actions: Json[] = [];
  for (const name of Object.keys(model.actionTypes)) {
    const params = paramsFor(model, name, objects, allowed[name] ?? {}, `${unique}-${name}`);
    if (synthetic) sampleLinkChange(synthetic, name, params);
    actions.push(await check(name, params));
  }
  // In order, on the same store: a case may use an object an earlier case created.
  const cases: Json[] = [];
  if (execute) for (const item of acceptanceCases(model)) cases.push(await check(item.action, item.params));
  // An action with rules must commit its edits. An action without rules (a
  // preview) must return zero edits and leave the store as it was.
  const executed = (item: Json) => {
    if (typeof item.returnEdits !== 'object' || item.returnEdits.type !== 'edits') return false;
    if (item.rules > 0) return item.returnEditsPersisted === true;
    return item.returnEdits.added + item.returnEdits.modified + item.returnEdits.deleted === 0 && item.returnEditsPersisted === false;
  };
  const passed = (item: Json) => item.validateOnly === 'VALID' && !item.validateOnlyPersisted && (!execute || executed(item));
  // Criteria alone may refuse synthetic values. A given case has no such excuse.
  const ok = actions.every((item) => passed(item) || (execute && item.criteria && !item.validateOnlyPersisted)) && cases.every(passed);
  if (execute) warnCriteria(actions, new Set(cases.filter(passed).map((item) => item.action)));
  return { ok, listed, actions, ...(cases.length ? { cases } : {}) };
}

const storeCount = (model: OntologyModel, store: { all(type: string): Json[]; version: number }) => async () => {
  const out: Record<string, number> = {};
  for (const type of Object.keys(model.objectTypes)) out[type] = store.all(type).length;
  return { ...out, $version: store.version, $digest: sha256(JSON.stringify(Object.keys(model.objectTypes).map((type) => store.all(type)))) } as any;
};

/** (a) full smoke: a profile-free in-process server on synthetic rows. */
async function inProcessSmoke(model: OntologyModel) {
  const dataDir = scratch(`smoke-${model.id}-`);
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [model], token, dataDir, seed: true, port: 0, profile: 'full' });
  try {
    return await smoke({ model, synthetic: server.stores.get(model.id)!, baseUrl: server.url, token, execute: true, count: storeCount(model, server.stores.get(model.id)!) });
  } finally {
    await server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

const errorName = async (response: Response) => {
  try { return ((await response.json()) as Json).errorName as string | undefined; } catch { return undefined; }
};

/**
 * (b) resident smoke: the same model under its resident profile, in process
 * on synthetic rows. Each validate-only action must dry-run VALID, and its
 * $returnEdits, execute and applyBatch must be refused without changing the
 * store. Hidden object types and actions must be 404.
 */
async function residentSmoke(model: OntologyModel, profile: ResidentProfile) {
  const dataDir = scratch(`resident-smoke-${model.id}-`);
  const token = randomBytes(32).toString('hex');
  const server = await startOsdkServer({ models: [{ ...model, resident: profile }], token, dataDir, seed: true, port: 0, profile: 'resident' });
  const base = server.url;
  const api = (suffix: string) => new URL(`api/v2/ontologies/${model.rid}/${suffix}`, base);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const get = (suffix: string) => fetch(api(suffix), { headers });
  const post = (suffix: string, body: Json) => fetch(api(suffix), { method: 'POST', headers, body: JSON.stringify(body) });
  try {
    const store = server.stores.get(model.id)!;
    const count = storeCount(model, store);
    const view = projectResident(model, profile);
    const client = createClient(base, model.rid, async () => token);
    const objects = new Map<string, Json[]>();
    const listed: Record<string, number> = {};
    for (const type of Object.keys(view.objectTypes)) {
      const page: Json = await client({ type: 'object', apiName: type } as any).fetchPage({ $pageSize: 100 });
      objects.set(type, page.data.map((row: Json) => ({ ...row })));
      listed[type] = page.data.length;
    }
    const hiddenTypes: Json[] = [];
    for (const type of Object.keys(model.objectTypes).filter((name) => !view.objectTypes[name])) {
      const statuses = {
        metadata: (await get(`objectTypes/${type}`)).status,
        list: (await get(`objects/${type}`)).status,
        loadObjects: (await post('objectSets/loadObjects', { objectSet: { type: 'base', objectType: type } })).status,
      };
      hiddenTypes.push({ objectType: type, ...statuses, notFound: Object.values(statuses).every((code) => code === 404) });
    }
    const allowed = allowedValues(model.id);
    const unique = randomBytes(4).toString('hex');
    const hiddenActions: Json[] = [];
    for (const name of Object.keys(model.actionTypes).filter((item) => !view.actionTypes[item])) {
      const params = paramsFor(model, name, objects, allowed[name] ?? {}, `${unique}-${name}`);
      const statuses = {
        metadata: (await get(`actionTypes/${name}`)).status,
        validateOnly: (await post(`actions/${name}/apply`, { parameters: params, options: { mode: 'VALIDATE_ONLY' } })).status,
      };
      hiddenActions.push({ action: name, ...statuses, notFound: Object.values(statuses).every((code) => code === 404) });
    }
    const actions: Json[] = [];
    for (const [name, mode] of Object.entries(profile.actions)) {
      const params = paramsFor(model, name, objects, allowed[name] ?? {}, `${unique}-${name}`);
      const before = await count();
      const result: Json = { action: name, mode, params: Object.keys(params) };
      try {
        const dry: Json = await client({ type: 'action', apiName: name } as any).applyAction(params, { $validateOnly: true });
        result.validateOnly = dry?.result ?? 'VALID';
        const criteria = criteriaOnly(dry);
        if (criteria) result.criteria = criteria;
      } catch (error) {
        result.validateOnly = `ERROR ${(error as Error).message.split('\n')[0].slice(0, 200)}`;
      }
      try {
        await client({ type: 'action', apiName: name } as any).applyAction(params, { $returnEdits: true });
        result.returnEdits = 'ACCEPTED';
      } catch (error) {
        result.returnEdits = `refused: ${(error as Json).errorName ?? (error as Error).message.split('\n')[0].slice(0, 120)}`;
      }
      const execute = await post(`actions/${name}/apply`, { parameters: params, options: { mode: 'VALIDATE_AND_EXECUTE' } });
      result.execute = { status: execute.status, errorName: await errorName(execute) };
      const batch = await post(`actions/${name}/applyBatch`, { requests: [{ parameters: params }] });
      result.applyBatch = { status: batch.status, errorName: await errorName(batch) };
      const after = await count();
      result.nonValidateRefused = result.returnEdits !== 'ACCEPTED' && result.execute.status === 400 && result.execute.errorName === 'ActionNotPermitted';
      result.batchRefused = result.applyBatch.status === 400 && result.applyBatch.errorName === 'ActionNotPermitted';
      result.storeUnchanged = JSON.stringify(before) === JSON.stringify(after);
      result.before = { objects: Object.entries(before).filter(([key]) => !key.startsWith('$')).reduce((sum, [, n]) => sum + (n as number), 0), version: before.$version };
      result.after = { objects: Object.entries(after).filter(([key]) => !key.startsWith('$')).reduce((sum, [, n]) => sum + (n as number), 0), version: after.$version };
      actions.push(result);
    }
    const ok = actions.every((item) => (item.validateOnly === 'VALID' || item.criteria) && item.nonValidateRefused && item.batchRefused && item.storeUnchanged)
      && hiddenTypes.every((item) => item.notFound) && hiddenActions.every((item) => item.notFound);
    return { ok, profile: 'resident', listed, actions, hidden: { objectTypes: hiddenTypes, actions: hiddenActions } };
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
  const residentCheckout = residentCheckouts().find((item) => path.resolve(item.checkout) === root);
  if (residentCheckout) throw new Refused(`${root} is the resident server's checkout (${residentCheckout.plist}); stage in a task worktree`);
  const registryText = readFileSync(registryFile, 'utf8');
  const registryDoc = JSON.parse(registryText);
  const registry = parseRegistry(registryDoc);
  const existing = registry.find((entry) => entry.id === id);
  const apiNamespace = opts['api-namespace'] === undefined ? existing?.apiNamespace : makerNamespace(opts['api-namespace']);
  if (existing && existing.apiNamespace !== apiNamespace) throw new Refused('cannot change the registered Maker apiNamespace');
  if (apiNamespace) report.apiNamespace = apiNamespace;
  if (!opts['display-name'] && !existing) throw new Refused('--display-name and --description are required for a new ontology');

  let resident: ResidentProfile | undefined;
  try {
    resident = opts.resident !== undefined ? parseResidentProfile(JSON.parse(opts.resident), '--resident') : existing?.resident;
  } catch (error) {
    throw new Refused((error as Error).message);
  }

  const fetched = opts.git ? fetchGit(opts.git) : fetchWorkspace(opts.workspace!);
  const upstream = opts.git ? { repo: fetched.upstream.repo, path: fetched.upstream.path } : { workspace: opts.workspace! };
  findings.push(...checkNamespace({ id, upstream, registry, update: opts.update, prefix: opts.prefix }));
  // A new cloud-itonami entry must say what the shared-bearer resident server may serve.
  if (!existing && !resident && opts.git && fetched.upstream.repo.split('/')[0] === CLOUD_ITONAMI_ORG) {
    findings.push({ level: 'error', code: 'resident-required', message: `a new ${CLOUD_ITONAMI_ORG} entry needs a resident profile: --resident '{"objectTypes":[...],"actions":{"<action>":"validate-only"}}'` });
  }
  report.source = { ...fetched.upstream, files: Object.fromEntries([...fetched.files].map(([file, bytes]) => [file, sha256(bytes)])) };
  report.residentProfile = resident ?? null;
  if (opts['operation-map']) {
    const mapPath = path.posix.normalize(opts['operation-map']);
    const bytes = fetched.bytes(mapPath);
    if (!bytes) findings.push({ level: 'error', code: 'operation-map-missing', message: `${mapPath} is not present at the pinned revision` });
    else report.operationMap = { path: mapPath, sha256: sha256(bytes), entries: operationMapEntries(bytes.toString('utf8')) };
  }
  refuseOnErrors('source and namespace');

  // ---- write (rolled back on any later failure)
  const vendored = existing?.vendored ?? `ontology/vendor/${id}`;
  const vendorDir = path.join(root, vendored);
  const modelFile = path.join(root, 'src', 'osdk', 'fixtures', `${id}.model.json`);
  const backupDir = scratch('stage-backup-');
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
      ...(apiNamespace ? { apiNamespace } : {}),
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
      ...(apiNamespace ? { apiNamespace } : {}),
      source: fetched.label,
      vendored,
      ...(fetched.entry !== 'ontology.mts' ? { entry: fetched.entry } : {}),
      ...(opts.git ? { upstream: { repo: fetched.upstream.repo, commit: fetched.upstream.commit, path: fetched.upstream.path } } : {}),
      ...(existing?.aliases?.length ? { aliases: existing.aliases } : {}),
      ...(resident ? { resident } : {}),
      displayName: opts['display-name'] ?? existing!.displayName,
      description: opts.description ?? existing!.description,
    };
    const list: Json[] = registryDoc.ontologies;
    const index = list.findIndex((item) => item.id === id);
    if (index >= 0) list[index] = entry; else list.push(entry);
    parseRegistry(registryDoc);
    writeFileSync(registryFile, JSON.stringify(registryDoc, null, 2) + '\n');

    execFileSync(process.execPath, [...process.execArgv, path.join(root, 'scripts', 'osdk', 'compile-ontologies.mts'), id], { stdio: ['ignore', 'inherit', 'inherit'] });
    const irText = readFileSync(path.join(root, '.agent-output', 'osdk-src', id, 'ontology.ir.json'), 'utf8');
    const ir = JSON.parse(irText);
    report.irSha256 = sha256(irText);
    const checked = validateIr(ir, id, apiNamespace);
    findings.push(...checked.findings);
    if (fetched.folderIr) {
      const same = JSON.stringify(fetched.folderIr.ontology) === JSON.stringify(ir.ontology);
      report.folderIrMatch = same;
      if (!same) findings.push({ level: 'warning', code: 'folder-ir-drift', message: 'the ontology.json committed next to the source differs from what maker compiles now' });
    } else report.folderIrMatch = null;
    refuseOnErrors('IR validation');

    const modelText = readFileSync(modelFile, 'utf8');
    report.modelSha256 = sha256(modelText);
    const model: OntologyModel = JSON.parse(modelText);
    if (resident) findings.push(...residentFindings(model, resident));
    if (report.operationMap) {
      for (const item of report.operationMap.entries as Json[]) {
        item.inModel = !!model.actionTypes[item.action];
        item.inResident = !!resident && item.action in resident.actions;
        if (!item.inModel) findings.push({ level: 'error', code: 'operation-map-unknown-action', message: `${report.operationMap.path}: ${item.operation} maps to ${item.action}, which the ontology does not define` });
        if (item.mode === 'validate-only' && resident?.actions[item.action] !== 'validate-only') {
          findings.push({ level: 'warning', code: 'operation-map-resident', message: `${item.operation} -> ${item.action} is validate-only upstream but not in the resident profile` });
        }
      }
    }
    refuseOnErrors('resident profile');
    const others = registry.filter((item) => item.id !== id && existsSync(path.join(root, 'src', 'osdk', 'fixtures', `${item.id}.model.json`)))
      .map((item) => JSON.parse(readFileSync(path.join(root, 'src', 'osdk', 'fixtures', `${item.id}.model.json`), 'utf8')) as OntologyModel);
    findings.push(...crossOntologyOverlaps(model, others));
    report.ontology = summarize(model);
    report.smoke = await inProcessSmoke(model);
    if (!report.smoke.ok) findings.push({ level: 'error', code: 'smoke', message: 'in-process smoke failed; see smoke.actions' });
    report.residentSmoke = resident ? await residentSmoke(model, resident) : null;
    if (report.residentSmoke && !report.residentSmoke.ok) findings.push({ level: 'error', code: 'resident-smoke', message: 'resident-profile smoke failed; see residentSmoke' });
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
  const resident = parseRegistry(JSON.parse(readFileSync(registryFile, 'utf8'))).find((entry) => entry.id === id)?.resident;
  report.ontology = summarize(model);
  report.residentProfile = resident ?? null;
  report.smoke = await inProcessSmoke(model);
  if (!report.smoke.ok) findings.push({ level: 'error', code: 'smoke', message: 'in-process smoke failed; see smoke.actions' });
  report.residentSmoke = resident ? await residentSmoke(model, resident) : null;
  if (report.residentSmoke && !report.residentSmoke.ok) findings.push({ level: 'error', code: 'resident-smoke', message: 'resident-profile smoke failed; see residentSmoke' });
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
  const fullModel: OntologyModel = JSON.parse(readFileSync(file, 'utf8'));
  const resident = parseRegistry(JSON.parse(readFileSync(registryFile, 'utf8'))).find((entry) => entry.id === id)?.resident;
  // Under a resident profile, only its object types are listed and only its actions are dry-run.
  const model = resident ? projectResident(fullModel, resident) : fullModel;
  report.ontology = summarize(fullModel);
  report.residentProfile = resident ?? null;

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
  if (resident) {
    // Read-only: the hidden names must be 404. Nothing is applied to them.
    const get = (suffix: string) => fetch(`${base}/api/v2/ontologies/${fullModel.rid}/${suffix}`, { headers: { authorization: `Bearer ${token}` } });
    report.hidden = {
      objectTypes: await Promise.all(Object.keys(fullModel.objectTypes).filter((name) => !model.objectTypes[name]).map(async (name) => ({ objectType: name, status: (await get(`objectTypes/${name}`)).status }))),
      actions: await Promise.all(Object.keys(fullModel.actionTypes).filter((name) => !model.actionTypes[name]).map(async (name) => ({ action: name, status: (await get(`actionTypes/${name}`)).status }))),
    };
    for (const item of [...report.hidden.objectTypes, ...report.hidden.actions] as Json[]) {
      if (item.status !== 404) findings.push({ level: 'error', code: 'live-resident-profile', message: `${item.objectType ?? item.action} is outside the resident profile but answered ${item.status}; is the service running with --profile resident at a commit that has the profile?` });
    }
  }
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
