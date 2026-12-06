// Loopback Foundry Ontology API v2 server for the official @osdk/client.
//
// Binds 127.0.0.1 only, checks the Host header (DNS-rebinding guard) and a
// bearer token on every request and WebSocket upgrade. The token lives in
// memory only; it is never logged or written.
//
// Browser access (React / Tauri WebView UIs built on @osdk/react): only the
// origins in isAllowedOrigin() (./cors.mts) get CORS headers. A preflight (OPTIONS) is
// answered without the bearer token, but still behind the Host check. A
// request or WebSocket upgrade that carries any other Origin is refused, so a
// token that leaked into a page on another origin cannot be used from it.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { projectResident, type ActionTypeModel, type OntologyModel, type ResidentActionMode } from './model.mts';
import { OntologyStore, StoreError, pkKey, type Change, type PrimaryKey, type Row } from './store.mts';
import { aggregate, evaluateObjectSet, findLink, linksFrom, objectRid, order, page, traverse, type EvalContext, type Hit } from './query.mts';
import { operations, planEdits, validateAction } from './actions.mts';
import { syntheticRows } from './seed.mts';
import { CORS_ALLOW_HEADERS, CORS_ALLOW_METHODS, isAllowedOrigin } from './cors.mts';
import { fullMetadata, linkTypeSide, objectTypeV2, ontologyV2, wireObject } from './object-wire.mts';

type Json = Record<string, any>;

export interface OsdkServerOptions {
  models: OntologyModel[];
  token: string;
  dataDir?: string;
  port?: number;
  /** Seed an ontology with synthetic rows when its data directory has no snapshot. */
  seed?: boolean;
  /**
   * `resident` (the launchd service on 8788, one shared bearer token) serves
   * each model that carries a resident profile only as far as that profile
   * allows: unlisted object types and actions are 404, a `validate-only`
   * action refuses every apply except VALIDATE_ONLY, and applyBatch is
   * refused. Models without a profile are served in full, as before.
   * `full` (default; stage and test servers on synthetic data) ignores profiles.
   */
  profile?: 'resident' | 'full';
  log?: (entry: Json) => void;
}

export interface OsdkServer {
  url: string;
  port: number;
  stores: Map<string, OntologyStore>;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 1024 * 1024;
const LOOPBACK = '127.0.0.1';
const API = '/api/v2/';

class HttpError extends StoreError {}

const digest = (value: string) => createHash('sha256').update(value).digest();

function tokenMatches(expected: Buffer, presented: string | undefined): boolean {
  if (!presented) return false;
  return timingSafeEqual(expected, digest(presented));
}

function bearer(request: IncomingMessage): string | undefined {
  const header = request.headers.authorization;
  const match = typeof header === 'string' ? /^Bearer (\S+)$/.exec(header) : null;
  return match?.[1];
}

function corsHeaders(origin: string | undefined): Record<string, string> {
  const headers: Record<string, string> = { vary: 'Origin' };
  if (origin !== undefined && isAllowedOrigin(origin)) headers['access-control-allow-origin'] = origin;
  return headers;
}

function hostAllowed(request: IncomingMessage, port: number): boolean {
  const host = request.headers.host;
  return host === `${LOOPBACK}:${port}` || host === `localhost:${port}`;
}

async function readJson(request: IncomingMessage): Promise<Json> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
    chunks.push(chunk as Buffer);
  }
  if (!size) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    return value;
  } catch {
    throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
}

// ---------------------------------------------------------------- wire shapes

function actionTypeV2(model: OntologyModel, action: ActionTypeModel): Json {
  return {
    apiName: action.apiName,
    displayName: action.displayName,
    ...(action.description ? { description: action.description } : {}),
    status: 'ACTIVE',
    parameters: Object.fromEntries(Object.entries(action.parameters).map(([name, param]) => [name, {
      dataType: param.dataType,
      required: param.required,
      ...(param.displayName ? { displayName: param.displayName } : {}),
      ...(param.description ? { description: param.description } : {}),
    }])),
    rid: `ri.actions.yataverse.action-type.${model.id}.${action.apiName}`,
    operations: operations(action),
  };
}

function selection(model: OntologyModel, types: Iterable<string>, body: Json): string[] | undefined {
  const names = [
    ...(Array.isArray(body.select) ? body.select : []),
    ...(Array.isArray(body.selectV2) ? body.selectV2.map((entry: Json) => entry.type === 'property' ? entry.apiName : entry.propertyIdentifier?.apiName) : []),
  ].filter((name): name is string => typeof name === 'string');
  if (!names.length) return undefined;
  for (const typeName of types) {
    const type = model.objectTypes[typeName];
    for (const name of names) {
      if (!type.properties[name]) throw new HttpError(400, 'INVALID_ARGUMENT', 'PropertiesNotFound', { objectType: typeName, properties: [name] });
    }
  }
  return names;
}

function queryList(url: URL, name: string): string[] {
  return url.searchParams.getAll(name).flatMap((value) => value.split(',')).filter(Boolean);
}

function orderByFromQuery(url: URL): Json | undefined {
  const raw = url.searchParams.get('orderBy');
  if (!raw) return undefined;
  return {
    fields: raw.split(',').map((part) => {
      const [field, direction] = part.replace(/^properties\./, '').split(':');
      return { field, direction: direction ?? 'asc' };
    }),
  };
}

// ---------------------------------------------------------------- server

export async function startOsdkServer(options: OsdkServerOptions): Promise<OsdkServer> {
  if (!options.token || options.token.length < 32) throw new Error('a bearer token of at least 32 characters is required');
  const expected = digest(options.token);
  const log = options.log ?? (() => {});
  const stores = new Map<string, OntologyStore>();
  for (const model of options.models) {
    const store = new OntologyStore(model, options.dataDir);
    if (!store.load()) {
      if (options.seed !== false) store.replaceAll(syntheticRows(model));
      else store.snapshot(); // an empty store still gets objects.json, so it can be backed up
    }
    stores.set(model.id, store);
  }
  const temporary = new Map<string, Json>();

  // What each store serves. The store itself keeps the full model, so rows of
  // object types a profile hides stay on disk untouched.
  interface View { model: OntologyModel; modes?: Record<string, ResidentActionMode> }
  const views = new Map<OntologyStore, View>();
  for (const store of stores.values()) {
    const profile = options.profile === 'resident' ? store.model.resident : undefined;
    views.set(store, profile ? { model: projectResident(store.model, profile), modes: profile.actions } : { model: store.model });
  }
  const viewOf = (store: OntologyStore) => views.get(store)!;
  const typeIn = (view: View, store: OntologyStore, name: string) => {
    if (!view.model.objectTypes[name]) throw new HttpError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: name });
    return store.type(name);
  };
  /** Refuse an object set that names an object type or link the profile hides (before evaluating it). */
  const guardObjectSet = (view: View, objectSet: unknown) => {
    if (!view.modes) return;
    const visit = (node: unknown, depth: number) => {
      if (depth > 64 || !node || typeof node !== 'object') return;
      if (Array.isArray(node)) { for (const item of node) visit(item, depth + 1); return; }
      const record = node as Json;
      if (typeof record.objectType === 'string' && !view.model.objectTypes[record.objectType]) {
        throw new HttpError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: record.objectType });
      }
      if (record.type === 'searchAround' && typeof record.link === 'string' && !view.model.links.some((link) => link.apiName === record.link)) {
        throw new HttpError(404, 'NOT_FOUND', 'LinkTypeNotFound', { linkType: record.link });
      }
      if (record.type === 'static' || record.type === 'reference') {
        // Static sets name objects by RID and saved sets are opaque; neither is served under a profile.
        throw new HttpError(404, 'NOT_FOUND', 'ObjectSetNotFound', { type: record.type });
      }
      for (const value of Object.values(record)) visit(value, depth + 1);
    };
    visit(objectSet, 0);
  };
  const evaluate = (store: OntologyStore, objectSet: Json) => {
    const view = viewOf(store);
    guardObjectSet(view, objectSet);
    const result = evaluateObjectSet(objectSet, ctxFor(store));
    if (view.modes) {
      for (const type of result.types) typeIn(view, store, type);
    }
    return result;
  };

  const resolveStore = (name: string): OntologyStore => {
    for (const store of stores.values()) {
      if (store.model.apiName === name || store.model.rid === name) return store;
      if (store.model.aliases?.some((alias) => alias === name || `ri.ontology.yataverse.ontology.${alias}` === name)) return store;
    }
    throw new HttpError(404, 'NOT_FOUND', 'OntologyNotFound', { ontology: name });
  };

  const ctxFor = (store: OntologyStore): EvalContext => ({ store, temporary });

  const loadObjects = (store: OntologyStore, body: Json, multi: boolean, pathKey: string): Json => {
    const view = viewOf(store).model;
    const { types, hits } = evaluate(store, body.objectSet);
    const select = selection(view, types, body);
    const sorted = order(hits, view, body.orderBy);
    const context = [pathKey, body.objectSet, body.orderBy ?? null, select ?? null, body.pageSize ?? null, store.model.id];
    const result = page(sorted, body.pageSize, body.pageToken, context);
    const excludeRid = body.excludeRid === true;
    const out: Json = {
      data: result.data.map((hit) => wireObject(view, hit.type, hit.row, select, excludeRid)),
      totalCount: String(sorted.length),
    };
    if (result.nextPageToken) out.nextPageToken = result.nextPageToken;
    if (multi) {
      out.interfaceToObjectTypeMappings = {};
      out.interfaceToObjectTypeMappingsV2 = {};
    }
    return out;
  };

  const listFromHits = (store: OntologyStore, hits: Hit[], url: URL, typeNames: string[]) => {
    const view = viewOf(store).model;
    const select = queryList(url, 'select');
    if (select.length) selection(view, typeNames, { select });
    const orderBy = orderByFromQuery(url);
    const sorted = order(hits, view, orderBy);
    const context = [url.pathname, select, orderBy ?? null, url.searchParams.get('pageSize'), store.model.id];
    const result = page(sorted, url.searchParams.get('pageSize') ?? undefined, url.searchParams.get('pageToken') ?? undefined, context);
    const excludeRid = url.searchParams.get('excludeRid') === 'true';
    const out: Json = { data: result.data.map((hit) => wireObject(view, hit.type, hit.row, select, excludeRid)), totalCount: String(sorted.length) };
    if (result.nextPageToken) out.nextPageToken = result.nextPageToken;
    return out;
  };

  const editsResponse = (changes: Change[], returnEdits: string | undefined): Json | undefined => {
    if (!returnEdits || returnEdits === 'NONE') return undefined;
    const edits = changes.map((change) => ({
      type: change.before === undefined ? 'addObject' : change.after === undefined ? 'deleteObject' : 'modifyObject',
      primaryKey: change.primaryKey,
      objectType: change.objectType,
    }));
    return {
      type: 'edits',
      edits,
      addedObjectCount: edits.filter((edit) => edit.type === 'addObject').length,
      modifiedObjectsCount: edits.filter((edit) => edit.type === 'modifyObject').length,
      deletedObjectsCount: edits.filter((edit) => edit.type === 'deleteObject').length,
      addedLinksCount: 0,
      deletedLinksCount: 0,
    };
  };

  async function route(request: IncomingMessage, url: URL): Promise<[number, Json]> {
    for (const name of ['branch', 'transactionId', 'scenarioRid']) {
      if (url.searchParams.get(name)) throw new HttpError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: name });
    }
    const parts = url.pathname.slice(API.length).split('/').map((part) => {
      try { return decodeURIComponent(part); } catch { throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidPath'); }
    });
    const method = request.method ?? 'GET';
    if (parts[0] !== 'ontologies') throw new HttpError(404, 'NOT_FOUND', 'RouteNotFound');
    if (parts.length === 1 || (parts.length === 2 && parts[1] === '')) {
      if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      return [200, { data: [...stores.values()].map((store) => ontologyV2(viewOf(store).model)) }];
    }
    const store = resolveStore(parts[1]);
    const view = viewOf(store);
    const model = view.model;
    const [, , collection, a, b, c, d] = parts;
    const get = method === 'GET';
    const post = method === 'POST';
    const pagedList = (items: Json[]) => {
      const result = page(items, url.searchParams.get('pageSize') ?? undefined, url.searchParams.get('pageToken') ?? undefined, [url.pathname, url.searchParams.get('pageSize')]);
      return [200, result] as [number, Json];
    };

    if (collection === undefined && get) return [200, ontologyV2(model)];
    if (collection === 'fullMetadata' && get && a === undefined) {
      return [200, {
        ontology: ontologyV2(model),
        objectTypes: Object.fromEntries(Object.values(model.objectTypes).map((type) => [type.apiName, fullMetadata(model, type)])),
        actionTypes: Object.fromEntries(Object.values(model.actionTypes).map((action) => [action.apiName, actionTypeV2(model, action)])),
        queryTypes: {}, interfaceTypes: {}, sharedPropertyTypes: {}, valueTypes: {},
      }];
    }
    if (collection === 'objectTypes' && get) {
      if (a === undefined) return pagedList(Object.values(model.objectTypes).map((type) => objectTypeV2(model, type)));
      const type = typeIn(view, store, a);
      if (b === undefined) return [200, objectTypeV2(model, type)];
      if (b === 'fullMetadata' && c === undefined) return [200, fullMetadata(model, type)];
      if (b === 'outgoingLinkTypes') {
        if (c === undefined) return pagedList(linksFrom(model, type.apiName).map((link) => linkTypeSide(model, link)));
        if (d === undefined) return [200, linkTypeSide(model, findLink(model, type.apiName, c))];
      }
    }
    if (collection === 'actionTypes' && get) {
      if (a === undefined) return pagedList(Object.values(model.actionTypes).map((action) => actionTypeV2(model, action)));
      if (a === 'byRid' && b !== undefined && c === undefined) {
        const action = Object.values(model.actionTypes).find((item) => actionTypeV2(model, item).rid === b);
        if (!action) throw new HttpError(404, 'NOT_FOUND', 'ActionTypeNotFound', { actionTypeRid: b });
        return [200, actionTypeV2(model, action)];
      }
      if (b === undefined) {
        const action = model.actionTypes[a];
        if (!action) throw new HttpError(404, 'NOT_FOUND', 'ActionTypeNotFound', { actionType: a });
        return [200, actionTypeV2(model, action)];
      }
    }
    if ((collection === 'interfaceTypes' || collection === 'queryTypes' || collection === 'valueTypes') && get && a === undefined) {
      return [200, { data: [] }];
    }
    if (collection === 'objects' && a !== undefined) {
      const type = typeIn(view, store, a);
      if (post && c === undefined && b === 'search') {
        const body = await readJson(request);
        const objectSet = body.where ? { type: 'filter', objectSet: { type: 'base', objectType: a }, where: body.where } : { type: 'base', objectType: a };
        return [200, loadObjects(store, { ...body, objectSet }, false, url.pathname)];
      }
      if (post && c === undefined && b === 'aggregate') {
        const body = await readJson(request);
        const objectSet = body.where ? { type: 'filter', objectSet: { type: 'base', objectType: a }, where: body.where } : { type: 'base', objectType: a };
        return [200, aggregate(evaluate(store, objectSet).hits, model, body)];
      }
      if (post && c === undefined && b === 'count') return [200, { count: store.all(a).length }];
      if (get && b === undefined) return [200, listFromHits(store, store.all(a).map((row) => ({ type: a, row })), url, [a])];
      if (get && b !== undefined) {
        const row = store.get(a, store.primaryKey(a, b));
        if (!row) throw new HttpError(404, 'NOT_FOUND', 'ObjectNotFound', { objectType: a, primaryKey: b });
        if (c === undefined) {
          const select = queryList(url, 'select');
          if (select.length) selection(model, [a], { select });
          return [200, wireObject(model, a, row, select, url.searchParams.get('excludeRid') === 'true')];
        }
        if (c === 'links' && d !== undefined) {
          const link = findLink(model, type.apiName, d);
          const targets = traverse(store, link, row).map((target) => ({ type: link.targetType, row: target }));
          const e = parts[7];
          if (e === undefined) return [200, listFromHits(store, targets, url, [link.targetType])];
          const wanted = pkKey(store.primaryKey(link.targetType, e));
          const pkName = model.objectTypes[link.targetType].primaryKey;
          const hit = targets.find((item) => pkKey(item.row[pkName]) === wanted);
          if (!hit) throw new HttpError(404, 'NOT_FOUND', 'LinkedObjectNotFound', { linkType: d, primaryKey: e });
          return [200, wireObject(model, hit.type, hit.row, queryList(url, 'select'), false)];
        }
      }
    }
    if (collection === 'objectSets' && post && b === undefined) {
      const body = await readJson(request);
      switch (a) {
        case 'loadObjects': return [200, loadObjects(store, body, false, url.pathname)];
        case 'loadObjectsMultipleObjectTypes': case 'loadObjectsOrInterfaces':
          return [200, loadObjects(store, body, true, url.pathname)];
        case 'aggregate': return [200, aggregate(evaluate(store, body.objectSet).hits, model, body)];
        case 'createTemporary': {
          evaluate(store, body.objectSet); // validate now
          const rid = `ri.object-set.yataverse.temporary.${randomUUID()}`;
          temporary.set(rid, body.objectSet);
          if (temporary.size > 10_000) temporary.delete(temporary.keys().next().value!);
          return [200, { objectSetRid: rid }];
        }
        case 'loadLinks': {
          const { hits } = evaluate(store, body.objectSet);
          const names: string[] = body.links ?? [];
          const data = hits.map((hit) => ({
            sourceObject: { __apiName: hit.type, __primaryKey: hit.row[model.objectTypes[hit.type].primaryKey], __rid: objectRid(model, hit.type, hit.row[model.objectTypes[hit.type].primaryKey] as PrimaryKey) },
            links: names.flatMap((name) => {
              const link = findLink(model, hit.type, name);
              return traverse(store, link, hit.row).map((row) => {
                const pk = row[model.objectTypes[link.targetType].primaryKey] as PrimaryKey;
                return { linkType: name, targetObject: { __apiName: link.targetType, __primaryKey: pk, __rid: objectRid(model, link.targetType, pk) } };
              });
            }),
          }));
          return [200, page(data, body.pageSize, body.pageToken, [url.pathname, body.objectSet, names, body.pageSize ?? null])];
        }
      }
    }
    if (collection === 'actions' && post && a !== undefined && (b === 'apply' || b === 'applyBatch') && c === undefined) {
      const action = model.actionTypes[a];
      if (!action) throw new HttpError(404, 'NOT_FOUND', 'ActionTypeNotFound', { actionType: a });
      const body = await readJson(request);
      const mode = view.modes?.[a];
      if (mode === 'validate-only' && (b === 'applyBatch' || body.options?.mode !== 'VALIDATE_ONLY')) {
        // Refused before validation, so nothing is planned or written.
        throw new HttpError(400, 'INVALID_ARGUMENT', 'ActionNotPermitted', {
          actionType: a,
          profile: 'resident',
          allowed: 'VALIDATE_ONLY',
          reason: b === 'applyBatch' ? 'applyBatch is not served by the resident profile' : 'this action is validate-only on the resident server',
        });
      }
      if (b === 'apply') {
        const { validation, values } = validateAction(store, action, body.parameters ?? {});
        // A value outside a closed oneOf set is refused with 400 when the
        // caller asked to execute (Spec Gap #3); VALIDATE_ONLY still answers
        // 200 INVALID so ActionForm can show the issue. Nothing is written.
        if (body.options?.mode !== 'VALIDATE_ONLY' && Object.values(validation.parameters).some((p) => p.evaluatedConstraints.some((c) => c.type === 'oneOf'))) {
          throw new HttpError(400, 'INVALID_ARGUMENT', 'ActionValidationFailed', { actionType: a, validation });
        }
        if (validation.result === 'INVALID' || body.options?.mode === 'VALIDATE_ONLY') return [200, { validation }];
        const changes = store.commit(planEdits(store, action, values));
        const edits = editsResponse(changes, body.options?.returnEdits);
        return [200, { validation, ...(edits ? { edits } : {}) }];
      }
      const requests: Json[] = Array.isArray(body.requests) ? body.requests : [];
      if (!requests.length || requests.length > 20) throw new HttpError(400, 'INVALID_ARGUMENT', 'InvalidBatchSize');
      const planned = requests.flatMap((item, index) => {
        const { validation, values } = validateAction(store, action, item.parameters ?? {});
        if (validation.result === 'INVALID') throw new HttpError(400, 'INVALID_ARGUMENT', 'ActionValidationFailed', { actionType: a, requestIndex: index, validation });
        return planEdits(store, action, values);
      });
      const changes = store.commit(planned);
      const edits = editsResponse(changes, body.options?.returnEdits);
      return [200, edits ? { edits } : {}];
    }
    throw new HttpError(get || post ? 404 : 405, get || post ? 'NOT_FOUND' : 'METHOD_NOT_ALLOWED', get || post ? 'RouteNotFound' : 'MethodNotAllowed');
  }

  let port = 0;
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const started = Date.now();
    let status = 500;
    let pathname = '';
    const origin = typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
    const cors = corsHeaders(origin);
    const send = (code: number, body: Json) => {
      status = code;
      const text = JSON.stringify(body);
      response.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...cors });
      response.end(text);
    };
    try {
      const url = new URL(request.url ?? '/', `http://${LOOPBACK}:${port}`);
      pathname = url.pathname;
      if (!hostAllowed(request, port)) { send(421, { errorCode: 'PERMISSION_DENIED', errorName: 'HostNotAllowed', parameters: {} }); return; }
      if (origin !== undefined && !isAllowedOrigin(origin)) { send(403, { errorCode: 'PERMISSION_DENIED', errorName: 'OriginNotAllowed', parameters: {} }); return; }
      if (request.method === 'OPTIONS') {
        // CORS preflight: no bearer token is sent or required. Only allowed
        // origins reach this point; without an Origin it is not a preflight.
        if (origin === undefined) { send(405, { errorCode: 'METHOD_NOT_ALLOWED', errorName: 'MethodNotAllowed', parameters: {} }); return; }
        status = 204;
        const headers: Record<string, string> = {
          ...cors,
          vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
          'access-control-allow-methods': CORS_ALLOW_METHODS,
          'access-control-allow-headers': CORS_ALLOW_HEADERS,
          'access-control-max-age': '600',
          'cache-control': 'no-store',
        };
        // Chrome Private Network Access: the allowed origins are themselves
        // local, but answer the opt-in when a WebView asks for it.
        if (request.headers['access-control-request-private-network'] === 'true') headers['access-control-allow-private-network'] = 'true';
        response.writeHead(204, headers);
        response.end();
        return;
      }
      if (url.pathname === '/healthz' && request.method === 'GET') {
        send(200, { ok: true, ontologies: [...stores.values()].map((store) => ({ apiName: store.model.apiName, objects: store.count(), version: store.version })) });
        return;
      }
      if (!tokenMatches(expected, bearer(request))) { send(401, { errorCode: 'UNAUTHORIZED', errorName: 'MissingCredentials', parameters: {} }); return; }
      if (!url.pathname.startsWith(API)) { send(404, { errorCode: 'NOT_FOUND', errorName: 'RouteNotFound', parameters: {} }); return; }
      const [code, body] = await route(request, url);
      send(code, body);
    } catch (error) {
      if (error instanceof StoreError) {
        send(error.status, { errorCode: error.errorCode, errorName: error.errorName, errorInstanceId: randomUUID(), parameters: error.parameters });
      } else {
        send(500, { errorCode: 'INTERNAL', errorName: 'Internal', errorInstanceId: randomUUID(), parameters: {} });
        log({ level: 'error', message: (error as Error)?.message ?? String(error) });
      }
    } finally {
      log({ method: request.method, path: pathname, status, ms: Date.now() - started });
    }
  });

  // ------------------------------------------------------------ subscriptions
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_BODY_BYTES,
    handleProtocols: (protocols) => {
      for (const protocol of protocols) if (protocol.startsWith('Bearer-')) return protocol;
      return false;
    },
  });

  interface Subscription { id: string; store: OntologyStore; objectSet: Json; propertySet: string[]; members: Map<string, Hit> }
  const sockets = new Map<WebSocket, Map<string, Subscription>>();

  const memberKey = (store: OntologyStore, hit: Hit) => `${hit.type}\0${pkKey(hit.row[store.model.objectTypes[hit.type].primaryKey])}`;
  const membership = (sub: Subscription) => new Map(evaluateObjectSet(sub.objectSet, ctxFor(sub.store)).hits.map((hit) => [memberKey(sub.store, hit), hit]));

  const unsubscribeStore = new Map<OntologyStore, () => void>();
  for (const store of stores.values()) {
    unsubscribeStore.set(store, store.onChange((changes) => {
      for (const [socket, subs] of sockets) {
        for (const sub of subs.values()) {
          if (sub.store !== store) continue;
          let next: Map<string, Hit>;
          try { next = membership(sub); } catch { continue; }
          const updates: Json[] = [];
          for (const change of changes) {
            const key = `${change.objectType}\0${pkKey(change.primaryKey)}`;
            const now = next.get(key);
            if (now) {
              updates.push({ type: 'object', state: 'ADDED_OR_UPDATED', object: wireObject(store.model, now.type, now.row, sub.propertySet.length ? sub.propertySet : undefined, false) });
            } else if (sub.members.has(key)) {
              const before = sub.members.get(key)!;
              updates.push({ type: 'object', state: 'REMOVED', object: wireObject(store.model, before.type, before.row, [store.model.objectTypes[before.type].primaryKey], false) });
            }
          }
          sub.members = next;
          if (updates.length && socket.readyState === 1) socket.send(JSON.stringify({ type: 'objectSetChanged', id: sub.id, updates }));
        }
      }
    }));
  }

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', `http://${LOOPBACK}:${port}`);
    const match = /^\/api\/v2\/ontologySubscriptions\/ontologies\/([^/]+)\/streamSubscriptions$/.exec(url.pathname);
    const protocols = String(request.headers['sec-websocket-protocol'] ?? '').split(',').map((item) => item.trim());
    const presented = bearer(request) ?? protocols.find((item) => item.startsWith('Bearer-'))?.slice('Bearer-'.length);
    let store: OntologyStore | undefined;
    try { store = match ? resolveStore(decodeURIComponent(match[1])) : undefined; } catch { store = undefined; }
    const reject = (code: number, reason: string) => {
      log({ method: 'WS', path: url.pathname, status: code });
      socket.end(`HTTP/1.1 ${code} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    if (!hostAllowed(request, port)) return reject(421, 'Misdirected Request');
    // Browsers send Origin on every WebSocket handshake and CORS does not apply
    // to it, so the allowlist is enforced here directly.
    const origin = request.headers.origin;
    if (origin !== undefined && !isAllowedOrigin(origin)) return reject(403, 'Forbidden');
    if (!tokenMatches(expected, presented)) return reject(401, 'Unauthorized');
    if (!store) return reject(404, 'Not Found');
    wss.handleUpgrade(request, socket, head, (ws) => {
      log({ method: 'WS', path: url.pathname, status: 101 });
      const subs = new Map<string, Subscription>();
      sockets.set(ws, subs);
      ws.on('close', () => sockets.delete(ws));
      ws.on('message', (data) => {
        let message: Json;
        try { message = JSON.parse(String(data)); } catch { ws.close(1003, 'invalid json'); return; }
        if (!Array.isArray(message.requests)) return;
        // Each subscribe message carries the connection's complete subscription set.
        subs.clear();
        const responses = message.requests.map((item: Json) => {
          try {
            const sub: Subscription = { id: randomUUID(), store: store!, objectSet: item.objectSet, propertySet: Array.isArray(item.propertySet) ? item.propertySet : [], members: new Map() };
            sub.members = new Map(evaluate(sub.store, sub.objectSet).hits.map((hit) => [memberKey(sub.store, hit), hit]));
            subs.set(sub.id, sub);
            return { type: 'success', id: sub.id };
          } catch (error) {
            const e = error as StoreError;
            return { type: 'error', errors: [{ errorCode: e.errorCode ?? 'INVALID_ARGUMENT', errorName: e.errorName ?? 'InvalidSubscription', parameters: e.parameters ?? {} }] };
          }
        });
        ws.send(JSON.stringify({ type: 'subscribeResponses', id: message.id, responses }));
      });
    });
  });

  server.listen(options.port ?? 0, LOOPBACK);
  await once(server, 'listening');
  port = (server.address() as AddressInfo).port;
  return {
    url: `http://${LOOPBACK}:${port}/`,
    port,
    stores,
    async close() {
      for (const unsubscribe of unsubscribeStore.values()) unsubscribe();
      for (const ws of sockets.keys()) ws.terminate();
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      for (const store of stores.values()) if (store.dir) store.snapshot();
    },
  };
}
