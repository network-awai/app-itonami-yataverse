import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { websiteRows } from './website-storage.mts';
import { websiteStateLimit } from './website-versions.mts';
import { DatabaseSync } from 'node:sqlite';
import { parseCid } from '../cid.mts';
import { isDatasetBranch, isDatasetRid, isDatasetTransactionRid, maxDatasetInputs } from '../foundry-dataset-reference.mts';
import { savedSqlRetentionMs, type SavedSqlExecutionOutcome, type SavedSqlScope } from './saved-sql-execution-state.mts';
import {
  canceledExecution, executionRetentionMs, executionRunMs, maximumExecutionResultBytes, maximumRunningExecutions,
  timedOutExecution, type FunctionExecutionIdentity, type FunctionExecutionOutcome,
} from './function-execution-state.mts';

const maxRequestBytes = maximumExecutionResultBytes + 8 * 1024;
const routes = new Set(['submit', 'status', 'finish', 'cancel', 'restrictedStatus', 'restrictedCancel']);
const keyPattern = /^[A-Za-z0-9_-]{43}$/;
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

type Job = {
  identity: string;
  deadline: number;
  outcome: string | null;
};
type RequestBody = {
  owner: string;
  id?: string;
  identity?: FunctionExecutionIdentity;
  functionRids?: string[];
  outcome?: FunctionExecutionOutcome;
  scope?: SavedSqlScope;
  sqlOutcome?: SavedSqlExecutionOutcome;
  revision?: string | null;
  envelope?: string;
};

async function bodyOf(request: IncomingMessage, limit = maxRequestBytes): Promise<RequestBody | undefined> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) return undefined;
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { return undefined; }
}

function checkOutcome(value: FunctionExecutionOutcome | undefined): value is FunctionExecutionOutcome {
  return (value?.type === 'succeeded' && Object.hasOwn(value, 'value'))
    || (value?.type === 'failed' && Number.isInteger(value.status) && value.status >= 400 && value.status <= 599
      && typeof value.errorName === 'string' && typeof value.errorCode === 'string'
      && value.parameters !== null && typeof value.parameters === 'object' && !Array.isArray(value.parameters));
}

function checkSqlScope(scope: SavedSqlScope | undefined): scope is SavedSqlScope {
  return Boolean(scope && typeof scope.basisCid === 'string' && scope.basisCid.length <= 128 && parseCid(scope.basisCid)
    && Object.keys(scope).every(key => ['basisCid', 'accessViewRevision', 'accessViewBranch', 'datasetInputs'].includes(key))
    && (scope.datasetInputs === undefined || (Array.isArray(scope.datasetInputs)
      && scope.datasetInputs.length <= maxDatasetInputs && scope.datasetInputs.every(input => input
        && Object.keys(input).every(key => ['rid', 'branch', 'version', 'binding', 'source'].includes(key))
        && isDatasetRid(input.rid) && isDatasetBranch(input.branch) && typeof input.binding === 'string'
        && /^[a-f0-9]{64}$/.test(input.binding) && (input.source === undefined || input.source === 'csv' || input.source === 'parquet' || input.source === 'avro') && (input.version === undefined || isDatasetTransactionRid(input.version)))))
    && (scope.accessViewRevision === undefined || (typeof scope.accessViewRevision === 'string' && scope.accessViewRevision.length <= 128))
    && (scope.accessViewBranch === undefined || (typeof scope.accessViewBranch === 'string' && scope.accessViewBranch.length <= 256)));
}

function checkSqlOutcome(outcome: SavedSqlExecutionOutcome | undefined): outcome is SavedSqlExecutionOutcome {
  if (outcome?.type === 'succeeded') return Object.keys(outcome).length === 1;
  return outcome?.type === 'failed' && typeof outcome.errorMessage === 'string'
    && outcome.errorMessage.length <= 128 && Object.keys(outcome).length === 2;
}

/** A trusted protocol service. Bind loopback and expose it only through the node's HTTPS ingress. */
export async function startFunctionExecutionCoordinator(options: { directory: string; key: string; port?: number }) {
  if (!keyPattern.test(options.key)) throw new Error('Expected a 32-byte base64url execution coordinator key');
  if (options.port === 8788) throw new Error('The execution coordinator requires a separate port');
  const storeDirectory = join(options.directory, 'function-executions');
  mkdirSync(storeDirectory, { recursive: true, mode: 0o700 });
  if (statSync(storeDirectory).mode & 0o077) throw new Error('Execution storage requires a private directory');
  const database = new DatabaseSync(join(storeDirectory, 'state.sqlite'));
  database.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
  database.exec(
    'CREATE TABLE IF NOT EXISTS function_executions ('
    + 'id TEXT PRIMARY KEY, owner TEXT NOT NULL, identity TEXT NOT NULL, deadline INTEGER NOT NULL, expires INTEGER NOT NULL, outcome TEXT);'
    + 'CREATE INDEX IF NOT EXISTS function_executions_owner ON function_executions(owner, deadline);'
    + 'CREATE INDEX IF NOT EXISTS function_executions_expiry ON function_executions(expires);',
  );
  const expire = database.prepare('DELETE FROM function_executions WHERE expires <= ?');
  const running = database.prepare('SELECT COUNT(*) AS count FROM function_executions WHERE owner=? AND deadline>? AND outcome IS NULL');
  const insert = database.prepare('INSERT INTO function_executions(id, owner, identity, deadline, expires) VALUES (?, ?, ?, ?, ?)');
  const select = database.prepare('SELECT identity, deadline, outcome FROM function_executions WHERE id=? AND owner=? AND expires>?');
  const databaseNow = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";
  const complete = database.prepare(
    'UPDATE function_executions SET outcome=?, expires=' + databaseNow + '+?'
    + ' WHERE id=? AND owner=? AND deadline>' + databaseNow + ' AND outcome IS NULL',
  );

  database.exec('CREATE TABLE IF NOT EXISTS aip_studio_state (owner TEXT PRIMARY KEY, revision TEXT NOT NULL, envelope TEXT NOT NULL, expires INTEGER NOT NULL)');
  const studioGet = database.prepare('SELECT revision, envelope FROM aip_studio_state WHERE owner=? AND expires>?');
  const studioInsert = database.prepare(
    'INSERT INTO aip_studio_state(owner, revision, envelope, expires) VALUES (?, ?, ?, ?) '
    + 'ON CONFLICT(owner) DO UPDATE SET revision=excluded.revision, envelope=excluded.envelope, expires=excluded.expires WHERE expires<=?',
  );
  const studioUpdate = database.prepare('UPDATE aip_studio_state SET revision=?, envelope=?, expires=? WHERE owner=? AND revision=? AND expires>?');
  const websites = websiteRows(database);
  const websiteEnvelopeLimit = 4 * Math.ceil(websiteStateLimit / 3) + 1024;
  const studioExpire = database.prepare('DELETE FROM aip_studio_state WHERE expires<=?');
  const expected = Buffer.from('Bearer ' + options.key);
  const server = createServer(async (request, response) => {
    function reply(status: number, value: unknown) {
      response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify(value));
    }
    const route = request.url?.split('/').at(-1) ?? '';
    const sql = request.url === '/v1/saved-sql-executions/' + route;
    const restricted = route === 'restrictedStatus' || route === 'restrictedCancel';
    const studio = request.url === '/v1/aip-studio-sessions/' + route && (route === 'get' || route === 'save');
    const website = request.url === '/v1/website-revisions/' + route && (route === 'get' || route === 'save');
    if (!website && !studio && (!routes.has(route) || (sql && restricted) || (!sql && request.url !== '/v1/function-executions/' + route))) {
      return reply(404, {});
    }
    if (request.method !== 'POST') return reply(405, {});
    const authorization = Buffer.from(request.headers.authorization ?? '');
    if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) return reply(401, {});
    try {
      const body = await bodyOf(request, website && route === 'save' ? websiteEnvelopeLimit + 1024 : maxRequestBytes);
      if (typeof body?.owner !== 'string' || !body.owner || body.owner.length > 4096) return reply(400, {});
      if (website) {
        if (!/^[a-f0-9]{64}$/.test(body.owner)) return reply(400, {});
        if (route === 'get') return reply(200, websites.get(body.owner) ?? null);
        if (typeof body.envelope !== 'string' || !body.envelope || body.envelope.length > websiteEnvelopeLimit
          || (body.revision !== null && (typeof body.revision !== 'string' || !idPattern.test(body.revision)))) return reply(400, {});
        return reply(200, { saved: websites.save(body.owner, body.revision, body.envelope) });
      }
      if (studio) {
        const owner = createHmac('sha256', options.key).update('\0aip-studio\0' + body.owner).digest('hex');
        const now = Date.now();
        if (route === 'get') return reply(200, studioGet.get(owner, now) ?? null);
        if (typeof body.envelope !== 'string' || !body.envelope || body.envelope.length > maxRequestBytes - 8192
            || (body.revision !== null && (typeof body.revision !== 'string' || !idPattern.test(body.revision)))) {
          return reply(400, {});
        }
        const revision = randomUUID();
        const expiresAt = now + 48 * 60 * 60 * 1000;
        const saved = body.revision === null
          ? studioInsert.run(owner, revision, body.envelope, expiresAt, now)
          : studioUpdate.run(revision, body.envelope, expiresAt, owner, body.revision, now);
        return reply(200, { saved: Number(saved.changes) === 1 });
      }
      const owner = createHmac('sha256', options.key).update(sql ? '\0saved-sql\0' + body.owner : body.owner).digest('hex');
      const retention = sql ? savedSqlRetentionMs : executionRetentionMs;
      const now = Date.now();
      if (route === 'submit') {
        if (sql) {
          if (!checkSqlScope(body.scope)) return reply(400, {});
        } else if (typeof body.identity?.functionRid !== 'string' || !body.identity.functionRid || body.identity.functionRid.length > 256
          || typeof body.identity.functionVersion !== 'string' || !body.identity.functionVersion
          || body.identity.functionVersion.length > 128) return reply(400, {});
        const id = randomUUID();
        const deadline = now + executionRunMs;
        database.exec('BEGIN IMMEDIATE');
        try {
          expire.run(now);
          if (Number(running.get(owner, now)?.count) >= maximumRunningExecutions) {
            database.exec('ROLLBACK');
            return reply(429, {});
          }
          insert.run(id, owner, JSON.stringify(sql ? body.scope : body.identity), deadline, deadline + retention);
          database.exec('COMMIT');
        } catch (error) {
          database.exec('ROLLBACK');
          throw error;
        }
        return reply(200, { type: 'submitted', executionId: id });
      }

      const id = body.id;
      if (typeof id !== 'string' || !idPattern.test(id)) return reply(404, {});
      let job = select.get(id, owner, now) as Job | undefined;
      if (!job) return reply(404, {});
      const identity = JSON.parse(job.identity);
      if (restricted && (!Array.isArray(body.functionRids) || !body.functionRids.includes(identity.functionRid))) return reply(404, {});
      if (job.outcome === null && job.deadline > now && route !== 'status' && route !== 'restrictedStatus') {
        let outcome;
        if (sql) {
          if (route === 'cancel') outcome = { type: 'canceled' };
          else {
            if (!checkSqlOutcome(body.sqlOutcome)) return reply(400, {});
            outcome = body.sqlOutcome;
          }
        } else {
          outcome = route === 'cancel' || route === 'restrictedCancel' ? canceledExecution(identity) : body.outcome;
          if (!checkOutcome(outcome)) return reply(400, {});
        }
        complete.run(JSON.stringify(outcome), retention, id, owner);
        job = select.get(id, owner, now) as Job | undefined;
        if (!job) return reply(404, {});
      }
      const currentTime = Date.now();
      const outcome = job.outcome !== null ? JSON.parse(job.outcome)
        : job.deadline > currentTime ? { type: 'running' }
          : sql ? { type: 'failed', errorMessage: 'SQL query execution timed out' } : timedOutExecution(identity);
      return reply(200, sql ? { scope: identity, outcome } : outcome);
    } catch {
      return reply(503, {});
    }
  });
  try {
    server.listen(options.port ?? 0, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    database.close();
    throw error;
  }
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Execution coordinator did not bind a TCP port');
  const cleanup = setInterval(() => {
    try { expire.run(Date.now()); studioExpire.run(Date.now()); }
    catch { /* A subsequent interval or submission can retry cleanup. */ }
  }, 60_000).unref();
  let closing: Promise<void> | undefined;
  function close() {
    return closing ??= new Promise<void>((resolve, reject) => {
      clearInterval(cleanup);
      server.close(error => {
        database.close();
        if (error) reject(error);
        else resolve();
      });
    });
  }
  return { url: 'http://127.0.0.1:' + address.port, close };
}
