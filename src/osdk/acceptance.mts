// Acceptance checks for an incoming @osdk/maker ontology (Yataverse item 543).
//
// cloud-itonami apps (itonami-lib, app-itonami-browser, ...) bring their own
// ontology.mts. Before the loopback server serves one, it is vendored as a
// byte-for-byte copy of its relative-import closure, compiled with the pinned
// maker, and checked here: the import closure, the maker IR shape against what
// the server implements, the apiName / namespace rules, and collisions with
// the ontologies already registered. Pure functions; the CLI is
// scripts/osdk/accept-ontology.mts.
import path from 'node:path';
import { fromMakerIr, projectResident, type OntologyModel, type ResidentProfile } from './model.mts';
import { makerNamespace } from './maker-namespace.mts';
import type { RegistryEntry } from './sources.mts';

type Json = Record<string, any>;

export interface Finding {
  level: 'error' | 'warning';
  code: string;
  message: string;
}

// ---------------------------------------------------------------- imports

/** Bare specifiers an ontology definition may import. Anything else (node:fs, network clients, ...) is refused. */
export const ALLOWED_BARE_IMPORTS = new Set(['@osdk/maker']);
const SOURCE_FILE = /\.(m?ts|m?js|cts|cjs)$/;

/** Static module specifiers of a TS/JS source, plus whether it has a non-literal dynamic import. */
export function moduleSpecifiers(text: string): { specifiers: string[]; dynamicNonLiteral: boolean } {
  // Drop comments so commented-out imports do not count.
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  // Mask string and template literal bodies first, so data such as
  // ["browser.plugin.import", "import-browser-plugin"] is not read as an
  // import statement; a masked literal keeps its quotes and an index.
  const literals: string[] = [];
  const masked = code.replace(/(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g, (_, quote: string, body: string) => {
    literals.push(body);
    return `${quote}\u0000${literals.length - 1}${quote}`;
  });
  const specifiers = new Set<string>();
  // (?<![.\w$]) skips member names such as plugin.import or x.require.
  for (const pattern of [
    /(?<![.\w$])(?:import|export)\s+(?:type\s+)?[^'";]*?\bfrom\s*(['"])\u0000(\d+)\1/g,
    /(?<![.\w$])import\s*(['"])\u0000(\d+)\1/g,
    /(?<![.\w$])import\s*\(\s*(['"])\u0000(\d+)\1\s*\)/g,
    /(?<![.\w$])require\s*\(\s*(['"])\u0000(\d+)\1\s*\)/g,
  ]) {
    for (const match of masked.matchAll(pattern)) specifiers.add(literals[Number(match[2])]);
  }
  const dynamicNonLiteral = /(?<![.\w$])import\s*\(\s*[^'"\s)]/.test(masked) || /(?<![.\w$])require\s*\(\s*[^'"\s)]/.test(masked);
  return { specifiers: [...specifiers], dynamicNonLiteral };
}

/**
 * The relative-import closure of `entry` (a POSIX path inside the source tree),
 * resolved against `exists`. A `.js` specifier falls back to the `.ts`/`.mts`
 * file TypeScript would map it to. Errors name each refused import.
 */
export function importClosure(entry: string, read: (file: string) => string | undefined): { files: string[]; findings: Finding[] } {
  const findings: Finding[] = [];
  const files: string[] = [];
  const queue = [path.posix.normalize(entry)];
  const seen = new Set<string>();
  while (queue.length) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = read(file);
    if (text === undefined) {
      findings.push({ level: 'error', code: 'import-missing', message: `${file} is imported but not present at the pinned revision` });
      continue;
    }
    files.push(file);
    const { specifiers, dynamicNonLiteral } = moduleSpecifiers(text);
    if (dynamicNonLiteral) findings.push({ level: 'error', code: 'import-dynamic', message: `${file} has a non-literal dynamic import or require` });
    for (const spec of specifiers) {
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
        if (target.startsWith('../') || path.posix.isAbsolute(target)) {
          findings.push({ level: 'error', code: 'import-escapes', message: `${file} imports ${spec}, outside the repository` });
          continue;
        }
        const candidates = [target];
        if (/\.m?js$/.test(target)) candidates.push(target.replace(/\.js$/, '.ts').replace(/\.mjs$/, '.mts'));
        const found = candidates.find((candidate) => read(candidate) !== undefined);
        if (!found) {
          findings.push({ level: 'error', code: 'import-missing', message: `${file} imports ${spec}, which is not present at the pinned revision` });
          continue;
        }
        if (!SOURCE_FILE.test(found)) {
          findings.push({ level: 'error', code: 'import-kind', message: `${file} imports ${spec}; only .ts/.mts/.js/.mjs modules are accepted` });
          continue;
        }
        queue.push(found);
      } else if (!ALLOWED_BARE_IMPORTS.has(spec)) {
        findings.push({ level: 'error', code: 'import-bare', message: `${file} imports ${spec}; an ontology definition may import only ${[...ALLOWED_BARE_IMPORTS].join(', ')} and relative modules` });
      }
    }
  }
  return { files: files.sort(), findings };
}

// ---------------------------------------------------------------- naming

const ONTOLOGY_ID = /^[a-z][a-z0-9-]{0,62}$/;
const OBJECT_API_NAME = /^[A-Z][A-Za-z0-9]{0,99}$/;
const ACTION_API_NAME = /^[a-z][a-z0-9-]{0,99}$/;
const PROPERTY_API_NAME = /^[a-z][A-Za-z0-9]{0,99}$/;

/**
 * Namespace rule for cloud-itonami sources: the ontology apiName is the
 * repository name without a leading `app-`, and it starts with `itonami-`
 * (cloud-itonami/app-itonami-browser -> itonami-browser,
 * cloud-itonami/itonami-lib -> itonami-lib).
 */
export const CLOUD_ITONAMI_ORG = 'cloud-itonami';
export const CLOUD_ITONAMI_PREFIX = 'itonami-';
export function expectedNamespace(repo: string): string | undefined {
  const [owner, name] = repo.split('/');
  if (owner !== CLOUD_ITONAMI_ORG || !name) return undefined;
  return name.replace(/^app-/, '');
}

export interface NamespaceInput {
  id: string;
  /** owner/name for a git upstream, or the workspace folder. */
  upstream: { repo: string; path: string } | { workspace: string };
  registry: RegistryEntry[];
  /** True when the id is already registered and this run refreshes it. */
  update?: boolean;
  /** Required prefix for the id; cloud-itonami sources always use itonami-. */
  prefix?: string;
}

export function checkNamespace(input: NamespaceInput): Finding[] {
  const findings: Finding[] = [];
  const { id, registry } = input;
  if (!ONTOLOGY_ID.test(id)) findings.push({ level: 'error', code: 'id-format', message: `ontology apiName ${JSON.stringify(id)} must match ${ONTOLOGY_ID}` });
  const prefix = 'repo' in input.upstream && input.upstream.repo.startsWith(`${CLOUD_ITONAMI_ORG}/`) ? CLOUD_ITONAMI_PREFIX : input.prefix;
  if (prefix && !id.startsWith(prefix)) findings.push({ level: 'error', code: 'namespace-prefix', message: `ontology apiName ${id} must start with ${prefix}` });
  if ('repo' in input.upstream) {
    const expected = expectedNamespace(input.upstream.repo);
    if (expected && expected !== id) findings.push({ level: 'error', code: 'namespace-mismatch', message: `${input.upstream.repo} maps to ontology apiName ${expected}, not ${id}` });
  }
  const aliased = registry.find((entry) => entry.aliases?.includes(id));
  if (aliased) findings.push({ level: 'error', code: 'id-collision', message: `ontology apiName ${id} is an alias of ${aliased.id}` });
  const existing = registry.find((entry) => entry.id === id);
  if (existing && !input.update) findings.push({ level: 'error', code: 'id-collision', message: `ontology apiName ${id} is already registered (source ${existing.source}); pass --update to refresh it` });
  const sameUpstream = registry.filter((entry) => entry.id !== id && ('repo' in input.upstream
    ? entry.upstream?.repo === input.upstream.repo && entry.upstream?.path === input.upstream.path
    : entry.source === input.upstream.workspace));
  for (const entry of sameUpstream) {
    findings.push({ level: 'error', code: 'source-collision', message: `the same source is already served as ${entry.id}; one source must have one apiName, or its rows split across two stores` });
  }
  if (existing && input.update) {
    const sameKind = 'repo' in input.upstream ? existing.upstream?.repo === input.upstream.repo : existing.source === input.upstream.workspace;
    if (!sameKind) findings.push({ level: 'error', code: 'id-collision', message: `--update of ${id} must keep its source (${existing.upstream?.repo ?? existing.source})` });
  }
  return findings;
}

// ---------------------------------------------------------------- IR

export const SUPPORTED_SCALARS = new Set(['string', 'integer', 'short', 'byte', 'long', 'double', 'float', 'decimal', 'boolean', 'timestamp', 'date']);

function scalarOf(type: Json): string | undefined {
  if (!type || typeof type !== 'object') return undefined;
  switch (type.type) {
    case 'array': return scalarOf(type.array?.subtype ?? type.array?.subType ?? { type: 'string' });
    case 'stringList': return 'string';
    case 'integerList': return 'integer';
    case 'doubleList': return 'double';
    case 'booleanList': return 'boolean';
    case 'timestampList': return 'timestamp';
    case 'objectTypeReference':
    case 'interfaceReference':
    case 'interfaceReferenceList':
    case 'objectReference':
    case 'objectReferenceList': return 'object';
    default: return type.type;
  }
}

/**
 * Validate a maker IR document (the `ontology.json` maker writes) against the
 * shape and features the loopback server implements. Returns the compiled
 * model when the IR converts.
 */
export function validateIr(ir: unknown, id: string, apiNamespace?: string): { findings: Finding[]; model?: OntologyModel } {
  const findings: Finding[] = [];
  const error = (code: string, message: string) => findings.push({ level: 'error', code, message });
  const warn = (code: string, message: string) => findings.push({ level: 'warning', code, message });
  // Validate only the local name after an explicitly bound prefix. A qualified
  // name from a different namespace must never pass by its last segment.
  const prefix = apiNamespace === undefined ? '' : makerNamespace(apiNamespace);
  const local = (name: string) => name.startsWith(prefix) ? name.slice(prefix.length) : '';
  const expected = prefix ? 'begin with ' + prefix + ' followed by a local name in' : 'be';
  const ontology = (ir as Json)?.ontology;
  if (!ontology || typeof ontology !== 'object') {
    error('ir-shape', 'IR has no "ontology" object');
    return { findings };
  }
  const objectTypes = ontology.objectTypes ?? {};
  const actionTypes = ontology.actionTypes ?? {};
  if (typeof objectTypes !== 'object' || typeof actionTypes !== 'object') error('ir-shape', 'ontology.objectTypes and ontology.actionTypes must be objects');
  if (!Object.keys(objectTypes).length) error('ir-empty', 'the ontology defines no object types');
  for (const unsupported of ['valueTypes']) {
    const value = ontology[unsupported] ?? (ir as Json)[unsupported];
    const count = Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.keys(value).filter((key) => {
      const inner = value[key];
      return !(inner && typeof inner === 'object' && !Array.isArray(inner) && !Object.keys(inner).length) && !(Array.isArray(inner) && !inner.length);
    }).length : 0;
    if (count) warn('ir-unsupported', `${unsupported} (${count}) are not served by the loopback server`);
  }

  for (const [apiName, block] of Object.entries<Json>(objectTypes)) {
    const ot = block?.objectType;
    if (!ot) { error('ir-shape', `object type ${apiName} has no objectType block`); continue; }
    if (ot.apiName !== apiName) error('ir-shape', `object type key ${apiName} differs from its apiName ${ot.apiName}`);
    if (!OBJECT_API_NAME.test(local(apiName))) error('object-api-name', `object type ${apiName} must ${expected} UpperCamelCase (${OBJECT_API_NAME})`);
    const props: Record<string, Json> = ot.propertyTypes ?? {};
    const pk = ot.primaryKeys?.[0];
    if (!pk || !props[pk]) error('primary-key', `object type ${apiName} has no primary key property`);
    if ((ot.primaryKeys ?? []).length > 1) error('primary-key', `object type ${apiName} has a composite primary key`);
    if (ot.titlePropertyTypeRid && !props[ot.titlePropertyTypeRid]) error('title-property', `object type ${apiName} title property ${ot.titlePropertyTypeRid} is not a property`);
    for (const [prop, def] of Object.entries<Json>(props)) {
      if (!PROPERTY_API_NAME.test(prop)) error('property-api-name', `${apiName}.${prop} must be lowerCamelCase`);
      const scalar = scalarOf(def?.type);
      if (!scalar || !SUPPORTED_SCALARS.has(scalar)) error('property-type', `${apiName}.${prop} has type ${JSON.stringify(def?.type?.type)}, which the server does not store`);
    }
  }

  const declared: Array<{ apiName: string; param: string; kind: string }> = [];
  for (const [apiName, block] of Object.entries<Json>(actionTypes)) {
    const at = block?.actionType;
    if (!at?.metadata) { error('ir-shape', `action ${apiName} has no actionType.metadata`); continue; }
    if (prefix && at.metadata.apiName !== apiName) error('ir-shape', `action key ${apiName} differs from its apiName ${at.metadata.apiName}`);
    if (!ACTION_API_NAME.test(local(apiName))) error('action-api-name', `action ${apiName} must ${expected} kebab-case (${ACTION_API_NAME})`);
    for (const [param, def] of Object.entries<Json>(at.metadata.parameters ?? {})) {
      const scalar = scalarOf(def?.type);
      if (!scalar || (scalar !== 'object' && !SUPPORTED_SCALARS.has(scalar))) error('parameter-type', `${apiName}.${param} has type ${JSON.stringify(def?.type?.type)}, which the server cannot validate`);
      const constraint = at.actionTypeLogic?.validation?.parameterValidations?.[param]?.defaultValidation?.validation?.allowedValues;
      // text/boolean/range/objectQuery with an empty body are maker's unconstrained defaults.
      const body = constraint?.[constraint?.type]?.[constraint?.type] ?? constraint?.[constraint?.type];
      const constrained = constraint?.type === 'oneOf' || (body && typeof body === 'object' && Object.keys(body).length > 0);
      if (constrained && !(def.type?.type === 'objectTypeReference' && constraint.type === 'objectTypeReference')) declared.push({ apiName, param, kind: constraint.type });
    }
    for (const rule of at.actionTypeLogic?.logic?.rules ?? []) {
      const body = rule?.[rule?.type] ?? {};
      for (const [prop, value] of Object.entries<Json>(body.propertyValues ?? {})) {
        if (value?.type && !['parameterId', 'staticValue', 'uniqueIdentifier', 'currentTime', 'currentUser'].includes(value.type)) {
          warn('rule-value', `${apiName} sets ${prop} from ${value.type}, which the server does not evaluate`);
        }
      }
    }
  }

  let model: OntologyModel | undefined;
  try {
    model = fromMakerIr(ir as Json, { id, displayName: id, description: id });
    const imported = new Set(model.interfaces?.map(iface => iface.id));
    for (const name of Object.keys(ontology.interfaceTypes ?? {})) {
      if (!imported.has(name)) warn('ir-unsupported', `interface ${name} has no supported local implementation`);
    }
    for (const { apiName, param, kind } of declared) {
      const p = model.actionTypes[apiName]?.parameters[param];
      if (!p?.constraint && !p?.allowedValues && !p?.suggestedValues) {
        warn('parameter-allowed-values', apiName + '.' + param + ' declares unsupported allowedValues (' + kind + ')');
      }
    }
  } catch (reason) {
    error('ir-convert', `the server cannot load this IR: ${(reason as Error).message}`);
  }
  return { findings, model };
}

/** Object type and action apiNames that other registered ontologies also use. Separate RIDs keep them apart; a client that merges SDKs would not. */
export function crossOntologyOverlaps(model: OntologyModel, others: OntologyModel[]): Finding[] {
  const findings: Finding[] = [];
  for (const other of others) {
    if (other.id === model.id) continue;
    const types = Object.keys(model.objectTypes).filter((name) => other.objectTypes[name]);
    const actions = Object.keys(model.actionTypes).filter((name) => other.actionTypes[name]);
    if (types.length) findings.push({ level: 'warning', code: 'apiname-overlap', message: `object types ${types.join(', ')} also exist in ${other.id}` });
    if (actions.length) findings.push({ level: 'warning', code: 'apiname-overlap', message: `actions ${actions.join(', ')} also exist in ${other.id}` });
  }
  return findings;
}

// ---------------------------------------------------------------- resident profile

/**
 * Checks of a registry resident profile against the compiled model
 * (Yataverse item 757): every name must exist, and a validate-only action
 * should not take an object reference to an object type the profile hides
 * (its dry run would reveal whether such an object exists).
 */
export function residentFindings(model: OntologyModel, profile: ResidentProfile): Finding[] {
  const findings: Finding[] = [];
  try {
    projectResident(model, profile);
  } catch (error) {
    findings.push({ level: 'error', code: 'resident-profile', message: (error as Error).message });
    return findings;
  }
  const visible = new Set(profile.objectTypes);
  for (const name of Object.keys(profile.actions)) {
    for (const [param, def] of Object.entries(model.actionTypes[name].parameters)) {
      const dataType = def.dataType as Json;
      const target = dataType.type === 'object' ? dataType.objectTypeApiName : dataType.subType?.type === 'object' ? dataType.subType.objectTypeApiName : undefined;
      if (typeof target === 'string' && !visible.has(target)) {
        findings.push({ level: 'warning', code: 'resident-hidden-reference', message: `${name}.${param} references ${target}, which the resident profile hides; a dry run still resolves it against the store` });
      }
    }
  }
  return findings;
}

/**
 * Entries of an upstream operation map (for example Torihiki's
 * app/osdk/operations.mts): `<operation key>: { actionApiName: "...", effect: "...", mode: "..." }`.
 * Read as text, never executed. The key is kept as written (a computed key
 * such as [previewOp] stays `previewOp`).
 */
export function operationMapEntries(text: string): Array<{ operation: string; action: string; effect?: string; mode?: string }> {
  const out: Array<{ operation: string; action: string; effect?: string; mode?: string }> = [];
  const pattern = /(\[[^\]]+\]|"[^"]+"|'[^']+'|[A-Za-z_$][\w$.-]*)\s*:\s*\{([^{}]*\bactionApiName\s*:\s*["']([^"']+)["'][^{}]*)\}/g;
  for (const match of text.matchAll(pattern)) {
    const body = match[2];
    const field = (name: string) => new RegExp(`\\b${name}\\s*:\\s*["']([^"']+)["']`).exec(body)?.[1];
    const operation = match[1].replace(/^\[|\]$/g, '').replace(/^["']|["']$/g, '');
    out.push({ operation, action: match[3], ...(field('effect') ? { effect: field('effect') } : {}), ...(field('mode') ? { mode: field('mode') } : {}) });
  }
  return out;
}

export interface AcceptanceCase { action: string; params: Record<string, unknown> }

/** Checks a source's exported acceptanceCases (AWAI-4331): each names an action of the model and gives its parameters. */
export function parseAcceptanceCases(value: unknown, model: Pick<OntologyModel, 'actionTypes'>): AcceptanceCase[] {
  if (!Array.isArray(value)) throw new Error('acceptanceCases must be an array of { action, params }');
  return value.map((item, index) => {
    const { action, params } = (item ?? {}) as Partial<AcceptanceCase>;
    if (typeof action !== 'string' || !Object.hasOwn(model.actionTypes, action)) throw new Error(`acceptanceCases[${index}]: ${String(action)} is not an action of this ontology`);
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error(`acceptanceCases[${index}] (${action}): params must be an object`);
    return { action, params };
  });
}

/**
 * The failed submission criteria of a validation that is INVALID for no other
 * reason, or undefined. A bad parameter is a fault of the ontology or of the
 * smoke, and criteria next to it do not excuse it.
 */
export function criteriaOnly(validation: { result?: string; parameters?: Record<string, { result?: string }>; submissionCriteria?: Array<{ result?: string; configuredFailureMessage?: string }> } | undefined): string[] | undefined {
  if (validation?.result !== 'INVALID') return undefined;
  if (Object.values(validation.parameters ?? {}).some((item) => item.result !== 'VALID')) return undefined;
  const failed = (validation.submissionCriteria ?? []).filter((item) => item.result === 'INVALID');
  return failed.length ? failed.map((item) => item.configuredFailureMessage ?? 'submission criterion') : undefined;
}
