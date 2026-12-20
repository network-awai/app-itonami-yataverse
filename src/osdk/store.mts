import type { ActionIdentity, HistoryBlock } from './edit-history.mts';
import { ActionKeys, type ActionClaim } from './action-idempotency.mts';
import { admitAction, finishAction, interruptActions, type ActionReceipt } from './action-receipts.mts';
import { cipherChannel } from './cipher-text.mts';
import { geotimeReference, isSeriesId } from './time-series.mts';
import { mediaReferenceFromWire } from './media-references.mts';
// Object store for one ontology: in-memory rows, persisted as a snapshot plus
// an append-only edit journal under <dataDir>/<ontologyId>/.
//
// Writes go through `commit`, which validates every edit before applying any
// of them, appends one journal line, then notifies subscribers. Files are
// plain JSON so the data directory may sit on exFAT (no links, no locks).
//
// Every commit gets a sequence number. The snapshot records the last sequence
// it contains and each journal line carries its own, so replay skips lines the
// snapshot already holds (a crash between the snapshot rename and the journal
// truncation) and a copy of the two files can be checked for consistency
// without stopping the server (see backup.mts).
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LinkPairs, type GraphEdit, type GraphPlan, type LinkPair, type PairEdit } from './link-pairs.mts';
import { ObjectRevisions } from './object-revisions.mts';
import { parseSqlTimestamp } from '../ontology-sql-datetime.mts';
import { castDecimal, decimalType } from '../ontology-sql-decimal.mts';
import { int64ToJson, parseInt64 } from '../ontology-sql-int64.mts';
import { makeSqlMap, sqlMapEntries } from '../ontology-sql-map.mts';
import { vectorDimension, vectorValues } from '../ontology-vector-types.mts';
import { validGeoProperty } from './geo-filters.mts';
import type { ObjectTypeModel, OntologyModel, WireDataType } from './model.mts';
import { attachmentCardinality, isAttachmentReference } from './attachment-values.mts';

export type Row = Record<string, unknown>;
export type Rows = Record<string, Row[]>;
export type PrimaryKey = string | number | boolean;

export type Edit =
  | { type: 'addObject'; objectType: string; row: Row }
  | { type: 'modifyObject'; objectType: string; primaryKey: PrimaryKey; values: Row }
  | { type: 'deleteObject'; objectType: string; primaryKey: PrimaryKey };

/** Read rows already staged by earlier rules in the same transaction. */
export type ReadStagedRow = (objectType: string, pk: PrimaryKey) => Row | undefined;
export type EditPlanner = (read: ReadStagedRow) => Iterable<Edit>;

export interface Change {
  objectType: string;
  primaryKey: PrimaryKey;
  before: Row | undefined;
  after: Row | undefined;
}

export class StoreError extends Error {
  status: number;
  errorCode: string;
  errorName: string;
  parameters: Record<string, unknown>;
  constructor(status: number, errorCode: string, errorName: string, parameters: Record<string, unknown> = {}) {
    super(errorName);
    this.status = status;
    this.errorCode = errorCode;
    this.errorName = errorName;
    this.parameters = parameters;
  }
}

const JOURNAL_COMPACT_LINES = 500;

/** Coerce a wire value to a property's data type; throws a message on mismatch. */
export function coerceValue(dataType: WireDataType, value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  switch (dataType.type) {
    case 'geopoint': case 'geohash': case 'geoshape': {
      const parsed = validGeoProperty(dataType.type, value);
      if (!parsed) throw new Error(`expected valid WGS 84 ${dataType.type} geometry`);
      return parsed;
    }
    case 'cipherText':
      if (!cipherChannel(value)) throw new Error('expected an encrypted CipherText value');
      return value;
    case 'numericTimeseries': case 'stringTimeseries': case 'sensorTimeseries':
      if (!isSeriesId(value)) throw new Error('expected a time series ID');
      return value;
    case 'geotimeSeriesReference': {
      const reference = geotimeReference(value);
      if (!reference) throw new Error('expected a geotime series reference');
      return reference;
    }
    case 'mediaReference': {
      const reference = mediaReferenceFromWire(value);
      if (!reference) throw new Error('expected a media reference');
      return reference;
    }
    case 'attachment':
      if (!isAttachmentReference(value)) throw new Error('expected an attachment reference');
      return { rid: value.rid };
    case 'string':
      if (typeof value !== 'string') throw new Error('expected a string');
      return value;
    case 'integer':
    case 'short':
    case 'byte':
      if (typeof value === 'string' && /^-?\d+$/.test(value)) value = Number(value);
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error(`expected ${dataType.type}`);
      if (dataType.type === 'integer' && (value > 2147483647 || value < -2147483648)) throw new Error('integer out of range');
      return value;
    case 'long': {
      const integer = parseInt64(value);
      if (integer === undefined) throw new Error('expected a signed 64-bit integer');
      return int64ToJson(integer);
    }
    case 'decimal':
      if (dataType.precision !== undefined) {
        const precision = dataType.precision;
        const scale = dataType.scale ?? 0;
        const type = typeof precision === 'number' && typeof scale === 'number' ? decimalType(precision, scale) : undefined;
        const decimal = type && castDecimal(value, type);
        if (!decimal) throw new Error('value does not fit the declared Decimal type');
        return decimal.toString();
      }
      // Bare OSDK decimal properties use the existing numeric wire representation.
    case 'double':
    case 'float':
      if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) value = Number(value);
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`expected ${dataType.type}`);
      return value;
    case 'boolean':
      if (typeof value !== 'boolean') throw new Error('expected a boolean');
      return value;
    case 'timestamp': {
      if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new Error('expected an ISO-8601 timestamp');
      return parseSqlTimestamp(value)?.toString() ?? new Date(value).toISOString();
    }
    case 'date':
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('expected a YYYY-MM-DD date');
      return value;
    case 'vector':
      if (!vectorDimension(dataType.dimension) || !vectorValues(value, dataType.dimension)) {
        throw new Error(`expected a finite vector of dimension ${String(dataType.dimension)}`);
      }
      return [...value];
    case 'array': {
      if (!Array.isArray(value)) throw new Error('expected an array');
      if (attachmentCardinality(dataType) === 'multiple' && !value.every(isAttachmentReference)) {
        throw new Error('expected an array of attachment references');
      }
      return value.map((item) => coerceValue(dataType.subType as WireDataType, item));
    }
    case 'map': {
      const keyType = dataType.keyType as WireDataType | undefined;
      const valueType = dataType.valueType as WireDataType | undefined;
      if (!keyType || !valueType) throw new Error('map key and value types must be declared');
      return makeSqlMap(Array.from(sqlMapEntries(value), ([key, item]) =>
        [keyType.type === 'long' ? parseInt64(key) : coerceValue(keyType, key), coerceValue(valueType, item)])).toJSON();
    }
    case 'struct': {
      if (typeof value !== 'object' || Array.isArray(value)) throw new Error('expected a struct object');
      const row = value as Row;
      const fields = dataType.structFieldTypes;
      if (!fields) throw new Error('struct fields must be declared');
      const keys = new Set(fields.map(field => field.apiName));
      if (Object.keys(value).some(key => !keys.has(key))) throw new Error('unknown struct field');
      return Object.fromEntries(fields.map(field => {
        const item = Object.hasOwn(row, field.apiName) ? row[field.apiName] : null;
        return [field.apiName, coerceValue(field.dataType, item) ?? null];
      }));
    }
    default:
      throw new Error(`unsupported data type ${dataType.type}`);
  }
}

export function pkKey(value: unknown): string {
  return JSON.stringify(value);
}

function applyChanges(rows: Map<string, Row>, pending: Map<string, Row | undefined>): void {
  for (const [key, row] of pending) {
    if (row) rows.set(key, row);
    else rows.delete(key);
  }
}

export class OntologyStore {
  readonly model: OntologyModel;
  readonly dir: string | undefined;
  #rows = new Map<string, Map<string, Row>>();
  #listeners = new Set<(changes: Change[], links: readonly PairEdit[]) => void>();
  #receipts: ActionReceipt[] = [];
  #history: HistoryBlock[] = [];

  get editHistory(): readonly HistoryBlock[] { return this.#history; }

  restoreHistory(blocks: HistoryBlock[] = []): void {
    if (!Array.isArray(blocks) || blocks.some(b => !b || typeof b.timestamp !== 'string'
        || !Number.isFinite(Date.parse(b.timestamp)) || !Array.isArray(b.changes)
        || ![b.userId, b.actionTypeRid, b.operationId].every(v => typeof v === 'string' && v.length))) {
      throw new Error('Invalid Action history');
    }
    this.#history = blocks;
  }
  readonly actionKeys = new ActionKeys();
  #journalLines = 0;
  #seq = 0;
  #pairs = new LinkPairs();
  #revisions = new ObjectRevisions();
  version = 0;

  constructor(model: OntologyModel, dataDir?: string) {
    this.model = model;
    this.dir = dataDir ? path.join(dataDir, model.id) : undefined;
    for (const name of Object.keys(model.objectTypes)) this.#rows.set(name, new Map());
  }

  type(name: string): ObjectTypeModel {
    if (!Object.hasOwn(this.model.objectTypes, name)) throw new StoreError(404, 'NOT_FOUND', 'ObjectTypeNotFound', { objectType: name });
    return this.model.objectTypes[name];
  }

  /** Normalize a primary key given as a path segment or wire value. */
  primaryKey(typeName: string, raw: unknown): PrimaryKey {
    const type = this.type(typeName);
    const dataType = type.properties[type.primaryKey].dataType;
    try {
      const key = dataType.type === 'boolean' && (raw === 'true' || raw === 'false') ? raw === 'true' : raw;
      const value = coerceValue(dataType, key);
      if (value === undefined) throw new Error('missing');
      return value as PrimaryKey;
    } catch {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPrimaryKey', { objectType: typeName, primaryKey: raw });
    }
  }

  all(typeName: string): Row[] {
    this.type(typeName);
    return [...this.#rows.get(typeName)!.values()];
  }

  get(typeName: string, pk: PrimaryKey): Row | undefined {
    this.type(typeName);
    return this.#rows.get(typeName)!.get(pkKey(pk));
  }

  /** Sequence number of the last committed edit batch. */
  get seq(): number {
    return this.#seq;
  }

  editedSince(type: string, id: PrimaryKey, seq: number): boolean {
    return this.#revisions.editedSince(type, id, seq);
  }

  linkPairs(): LinkPair[] {
    return this.#pairs.rows();
  }

  linkTargets(link: OntologyModel['links'][number], source: PrimaryKey) {
    return this.#pairs.targets(link, source);
  }

  #restorePairs(rows: LinkPair[], data = this.#rows) {
    if (!Array.isArray(rows)) throw new Error('Invalid link pairs');
    const next = new LinkPairs();
    for (const pair of rows) next.apply(this.model, { ...pair, type: 'addLink' }, (type, key) => data.get(type)?.get(pkKey(key)));
    this.#pairs = next;
  }

  count(): number {
    let n = 0;
    for (const rows of this.#rows.values()) n += rows.size;
    return n;
  }

  onChange(listener: (changes: Change[], links: readonly PairEdit[]) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Validate a full row for `typeName`; returns the stored form (nulls dropped). */
  normalizeRow(typeName: string, row: Row, { partial = false } = {}): Row {
    const type = this.type(typeName);
    const out: Row = {};
    for (const [name, value] of Object.entries(row)) {
      const prop = type.properties[name];
      if (!prop) throw new StoreError(400, 'INVALID_ARGUMENT', 'PropertyNotFound', { objectType: typeName, property: name });
      try {
        const coerced = coerceValue(prop.dataType, value);
        if (coerced !== undefined) out[name] = coerced;
        else if (partial) out[name] = null;
      } catch (error) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPropertyValue', { objectType: typeName, property: name, reason: (error as Error).message });
      }
    }
    if (!partial && out[type.primaryKey] === undefined) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'MissingPrimaryKey', { objectType: typeName, property: type.primaryKey });
    }
    return out;
  }

  actionStatus(id: string) {
    return this.#receipts.find(item => item.id === id)?.status;
  }

  beginAction(): string {
    const id = crypto.randomUUID();
    const started = Date.now();
    const next = admitAction(this.#receipts, id, started);
    if (!next) throw new StoreError(429, 'RESOURCE_EXHAUSTED', 'ActionOperationCapacityExceeded');
    if (this.dir) this.#appendJournal(this.#seq + 1, [], { id, status: 'running', started });
    this.#seq++;
    this.#receipts = next;
    return id;
  }

  failAction(id: string) {
    const next = finishAction(this.#receipts, id, 'failed');
    if (!next) return;
    if (this.dir) this.#appendJournal(this.#seq + 1, [], next.find(item => item.id === id));
    this.#seq++;
    this.#receipts = next;
  }

  /** Apply edits atomically. Returns the changes, in order. */
  commit(edits: GraphEdit[] | GraphPlan, { persist = true, writeSnapshot, beforePersist, validateOnly = false, operationId, claim, linkChanges, actor }: {
    actor?: ActionIdentity;
    claim?: ActionClaim;
    operationId?: string;
    persist?: boolean;
    validateOnly?: boolean;
    /** Replace the journal write with a snapshot of the staged rows. */
    linkChanges?: PairEdit[];
    beforePersist?: () => void;
    writeSnapshot?: (objects: Rows, links: LinkPair[], history: HistoryBlock[]) => void;
  } = {}): Change[] {
    const completed = operationId === undefined ? undefined : finishAction(this.#receipts, operationId, 'succeeded');
    if (operationId !== undefined && (!completed || !persist || validateOnly || writeSnapshot)) {
      throw new StoreError(409, 'CONFLICT', 'ActionOperationNotRunning');
    }
    const staged = new Map<string, Map<string, Row | undefined>>();
    const read = (typeName: string, key: string) => {
      const pending = staged.get(typeName);
      if (pending?.has(key)) return pending.get(key);
      return this.#rows.get(typeName)!.get(key);
    };
    const write = (typeName: string, key: string, row: Row | undefined) => {
      if (!staged.has(typeName)) staged.set(typeName, new Map());
      staged.get(typeName)!.set(key, row);
    };
    const changes: Change[] = [];
    const journal = Array.isArray(edits) ? edits : [];
    let pendingPairs: LinkPairs | undefined;
    const pairs = () => pendingPairs ??= new LinkPairs(this.#pairs.rows());
    const planned = typeof edits === 'function' ? edits((typeName, pk) => read(typeName, pkKey(pk))) : edits;
    for (const edit of planned) {
      if (journal !== edits) journal.push(edit);
      if ('relationRid' in edit) {
        pairs().apply(this.model, edit, (name, id) => read(name, pkKey(id)));
        continue;
      }
      const type = this.type(edit.objectType);
      if (edit.type === 'addObject') {
        const row = this.normalizeRow(edit.objectType, edit.row);
        const pk = row[type.primaryKey] as PrimaryKey;
        const key = pkKey(pk);
        if (read(edit.objectType, key)) {
          throw new StoreError(409, 'CONFLICT', 'ObjectAlreadyExists', { objectType: edit.objectType, primaryKey: pk });
        }
        write(edit.objectType, key, row);
        changes.push({ objectType: edit.objectType, primaryKey: pk, before: undefined, after: row });
      } else {
        const key = pkKey(edit.primaryKey);
        const before = read(edit.objectType, key);
        if (!before) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', { objectType: edit.objectType, primaryKey: edit.primaryKey });
        if (edit.type === 'deleteObject') {
          if (this.model.links.some(side => side.pairSide && side.sourceType === edit.objectType)) {
            pairs().removeIncident(this.model, edit.objectType, edit.primaryKey);
          }
          write(edit.objectType, key, undefined);
          changes.push({ objectType: edit.objectType, primaryKey: edit.primaryKey, before, after: undefined });
        } else {
          const values = this.normalizeRow(edit.objectType, edit.values, { partial: true });
          if (type.primaryKey in values && pkKey(values[type.primaryKey]) !== key) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'PrimaryKeyImmutable', { objectType: edit.objectType, primaryKey: edit.primaryKey });
          }
          const after: Row = { ...before };
          for (const [name, value] of Object.entries(values)) {
            if (value === null) delete after[name];
            else after[name] = value;
          }
          write(edit.objectType, key, after);
          changes.push({ objectType: edit.objectType, primaryKey: edit.primaryKey, before, after });
        }
      }
    }
    if (validateOnly) return changes;
    const pairChanges = pendingPairs ? this.#pairs.changesTo(pendingPairs) : [];
    if (persist) {
      const record = actor && changes.length ? { ...actor, operationId: operationId ?? claim?.id ?? crypto.randomUUID(),
        timestamp: new Date().toISOString(), changes: structuredClone(changes) } : undefined;
      beforePersist?.();
      if (writeSnapshot) {
        const objects = Object.fromEntries([...this.#rows].map(([type, rows]) => {
          const pending = staged.get(type);
          if (!pending) return [type, [...rows.values()]];
          const next = new Map(rows);
          applyChanges(next, pending);
          return [type, [...next.values()]];
        }));
        writeSnapshot(objects, (pendingPairs ?? this.#pairs).rows(), record ? [...this.#history, record] : this.#history);
      } else if (this.dir) {
        this.#appendJournal(this.#seq + 1, journal, completed?.find(item => item.id === operationId), claim, record);
      }
      if (record) this.#history.push(record);
      if (claim) this.actionKeys.complete(claim);
      if (completed) this.#receipts = completed;
      this.#seq += 1;
      if (!writeSnapshot) this.#revisions.record(changes, this.#seq);
    }
    for (const [type, pending] of staged) applyChanges(this.#rows.get(type)!, pending);
    if (pendingPairs && pairChanges.length) {
      this.#pairs = pendingPairs;
      if (linkChanges) for (const edit of pairChanges) linkChanges.push(edit);
    }
    if (changes.length || pairChanges.length) {
      this.version += 1;
      for (const listener of this.#listeners) {
        try { listener(changes, pairChanges); } catch { /* a listener failure must not undo a commit */ }
      }
    }
    return changes;
  }

  /**
   * Offline edit of a stopped store: apply the edits as one commit, advance
   * the sequence and persist through a single snapshot rename (no journal
   * line), so a crash leaves either the old or the new snapshot.
   */
  commitSnapshot(edits: Edit[]): Change[] {
    const changes = this.commit(edits, { persist: false });
    this.#seq += 1;
    this.#revisions.record(changes, this.#seq);
    this.snapshot();
    return changes;
  }

  /** Replace all rows (seeding / import). Persists a fresh snapshot. */
  replaceAll(rowsByType: Rows, links: LinkPair[] = []): void {
    const data = new Map<string, Map<string, Row>>();
    for (const name of Object.keys(this.model.objectTypes)) data.set(name, new Map());
    for (const [typeName, rows] of Object.entries(rowsByType)) {
      const type = this.type(typeName);
      const target = data.get(typeName)!;
      for (const raw of rows) {
        const row = this.normalizeRow(typeName, raw);
        target.set(pkKey(row[type.primaryKey]), row);
      }
    }
    this.#restorePairs(links, data);
    this.#rows = data;
    this.#history = [];
    this.version += 1;
    this.#revisions = new ObjectRevisions();
    this.#seq += 1;
    if (this.dir) this.snapshot();
  }

  snapshotData(): Rows {
    return Object.fromEntries([...this.#rows].map(([name, rows]) => [name, [...rows.values()]]));
  }

  /** Write the snapshot atomically and truncate the journal. */
  snapshot(): void {
    if (!this.dir) return;
    mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, 'objects.json');
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify({ ontology: this.model.id, source: this.model.source?.sha256 ?? null, seq: this.#seq, objects: this.snapshotData(),
      objectRevisions: this.#revisions.snapshot(), actionKeys: this.actionKeys.snapshot(),
      ...(this.model.links.some(link => link.pairSide) ? { linkPairs: this.linkPairs() } : {}),
      ...(this.#history.length ? { editHistory: this.#history } : {}),
      ...(this.#receipts.length ? { actionReceipts: this.#receipts } : {}) }));
    renameSync(temp, file);
    writeFileSync(path.join(this.dir, 'edits.jsonl'), '');
    this.#journalLines = 0;
  }

  /**
   * Load snapshot + journal. Returns false when the directory holds no snapshot.
   *
   * Journal lines at or below the snapshot's sequence are skipped. A torn
   * final line (a crash mid-append) ends the replay; unless `readOnly`, the
   * store then rewrites the snapshot so later appends do not land behind the
   * torn bytes. A snapshot written before sequence numbers existed is
   * rewritten the same way.
   */
  load({ readOnly = false } = {}): boolean {
    if (!this.dir) return false;
    const file = path.join(this.dir, 'objects.json');
    if (!existsSync(file)) return false;
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (saved.ontology !== this.model.id) throw new Error(`${file} belongs to ${saved.ontology}`);
    for (const name of Object.keys(this.model.objectTypes)) this.#rows.set(name, new Map());
    for (const [typeName, rows] of Object.entries<Row[]>(saved.objects ?? {})) {
      if (!this.model.objectTypes[typeName]) continue; // type removed from the model since the snapshot
      const type = this.type(typeName);
      const target = this.#rows.get(typeName)!;
      for (const row of rows) target.set(pkKey(row[type.primaryKey]), row);
    }
    this.#restorePairs(saved.linkPairs ?? []);
    this.restoreHistory(saved.editHistory);
    this.#receipts = saved.actionReceipts ?? [];
    this.actionKeys.restore(saved.actionKeys);
    const legacy = typeof saved.seq !== 'number';
    this.#seq = legacy ? 0 : saved.seq;
    this.#revisions.restore(saved.objectRevisions, this.#seq);
    let rewrite = legacy;
    const journal = path.join(this.dir, 'edits.jsonl');
    if (existsSync(journal)) {
      const text = readFileSync(journal, 'utf8');
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim()) continue;
        // Only the unterminated tail can be an interrupted append. Never compact
        // through a damaged complete record and discard later edits or receipts.
        if (i === lines.length - 1) { rewrite = true; break; }
        let entry;
        try { entry = JSON.parse(line); } catch { entry = undefined; }
        if (!entry || !Array.isArray(entry.edits) ||
            (entry.seq === undefined ? !legacy : !Number.isSafeInteger(entry.seq) || entry.seq < 1)) {
          throw new Error(`${journal}: invalid journal record at line ${i + 1}`);
        }
        if (entry.seq !== undefined) {
          if (!legacy && entry.seq <= saved.seq) { rewrite = true; continue; } // already in the snapshot
          if (entry.seq !== this.#seq + 1) throw new Error(`${journal}: sequence gap, expected ${this.#seq + 1} but found ${entry.seq}`);
        }
        if (entry.claim !== undefined) this.actionKeys.restore([entry.claim]);
        if (entry.receipt) {
          const { id, status, started } = entry.receipt;
          const next = status === 'running' ? admitAction(this.#receipts, id, started)
            : (status === 'succeeded' || status === 'failed') && finishAction(this.#receipts, id, status);
          if (!next) throw new Error('Invalid Action receipt transition');
          this.#receipts = next;
        }
        const changes = this.commit(entry.edits, { persist: false });
        if (entry.history !== undefined) {
          const { timestamp, userId, actionTypeRid, operationId } = entry.history;
          if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp)) || !changes.length
              || ![userId, actionTypeRid, operationId].every(v => typeof v === 'string' && v.length)) throw new Error('Invalid journal history');
          this.#history.push({ timestamp, userId, actionTypeRid, operationId, changes: structuredClone(changes) });
        }
        this.#seq = typeof entry.seq === 'number' ? entry.seq : this.#seq + 1;
        const at = Date.parse(entry.at);
        this.#revisions.record(changes, this.#seq, Number.isFinite(at) ? at : undefined);
        this.#journalLines += 1;
      }
    }
    if (this.#receipts.some(item => item.status === 'running')) {
      this.#receipts = interruptActions(this.#receipts, Infinity);
      rewrite = true;
    }
    if (rewrite && !readOnly) this.snapshot();
    return true;
  }

  #appendJournal(seq: number, edits: GraphEdit[], receipt?: ActionReceipt, claim?: ActionClaim, record?: HistoryBlock): void {
    // Replay already reconstructs before/after images from the ordered edits.
    const history = record && { ...record, changes: undefined };
    mkdirSync(this.dir!, { recursive: true });
    appendFileSync(path.join(this.dir!, 'edits.jsonl'), JSON.stringify({ seq, at: new Date().toISOString(), edits, receipt, claim, history }) + '\n');
    this.#journalLines += 1;
    if (this.#journalLines >= JOURNAL_COMPACT_LINES) queueMicrotask(() => this.snapshot());
  }
}
