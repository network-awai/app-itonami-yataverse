import { StoreError } from '../../src/osdk/store.mts';
import { registeredMediaSet, type MediaSetEntry } from '../../src/osdk/media-catalog.mts';
import { sealedR2 } from './foundry-r2-envelope.mts';

type Principal = { subject: string; clientId?: string; ontologyRid: string };
type Branch = MediaSetEntry['branches'][number];
type Entry = { id: string; address?: string };
type Batch = { tx: string; owner: Principal; branch: string; view: string; branchRid: string; pending: Entry[]; aborting: boolean };
type Manifest = {
  revision?: string; set: string; ontology: string; batches: Batch[];
  published: Record<string, string>; paths: Record<string, string>;
};
type Route = RegExpExecArray;
type Charge = (size: number) => Promise<void>;
type Read = (request: Request, cap: number) => Promise<Uint8Array | null>;
export type SetStorage = {
  stage: (set: MediaSetEntry, branch: Branch, request: Request, read: Read, charge: Charge, path: string | null,
    supplied: string | null, tx: string | undefined) => Promise<string>;
  discard: (set: string, id: string, tx?: string) => Promise<void>;
  address: (set: string, view: string, branch: string, path: string) => Promise<string>;
};

const missing = () => new StoreError(404, 'NOT_FOUND', 'MediaSetTransactionNotFound');
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'MediaUploadStorageUnavailable');
const bad = (name: string, parameters = {}) => new StoreError(400, 'INVALID_ARGUMENT', name, parameters);
const denied = () => new StoreError(403, 'PERMISSION_DENIED', 'UploadMediaPermissionDenied');

// The only publication point is a conditional replacement of one encrypted
// manifest. Readers never infer availability from the presence of file bytes.
export function mediaSetTransactions(bucket: Parameters<typeof sealedR2>[0], key: unknown,
  principal: Principal, catalog: readonly MediaSetEntry[] | string | undefined, storage: SetStorage) {
  function writable(set: string) {
    if (!catalog) return;
    try {
      const entry = registeredMediaSet(catalog, set);
      return entry.writable === true ? entry : undefined;
    } catch (error) {
      if (error instanceof StoreError && error.status === 404) return;
      throw error;
    }
  }

  async function open(set: string) {
    const id = await storage.address(set, '', '', 'manifest-v1');
    const store = sealedR2<Manifest>(bucket, key, {
      prefix: 'media/set-manifests/', type: 'yataverse-media-set-manifest-v1', limit: 4 * 1024 * 1024,
      unavailable: 'MediaUploadStorageUnavailable', tooLarge: 'MediaSetManifestTooLarge',
    });
    const load = async () => {
      const row = await store.get(id);
      if (row && (row.value.set !== set || row.value.ontology !== principal.ontologyRid)) throw unavailable();
      return row;
    };
    async function change(edit: (value: Manifest) => void, confirmed?: (value: Manifest) => boolean,
      uncertain?: () => void) {
      const revision = crypto.randomUUID();
      for (let attempt = 0; attempt < 8; attempt++) {
        const prior = await load();
        const value: Manifest = prior?.value ?? { set, ontology: principal.ontologyRid, batches: [], published: {}, paths: {} };
        edit(value);
        value.revision = revision;
        // Leave room for all pending entries to expand into published
        // pointers and for the abort marker even when the set is full.
        const growth = value.batches.reduce((bytes, batch) => bytes + 256 * batch.pending.length, 0);
        if (new TextEncoder().encode(JSON.stringify(value)).length + growth > 4 * 1024 * 1024) {
          throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'MediaSetManifestTooLarge');
        }
        try {
          if (await store.save(id, value, prior?.etag)) return;
        } catch (failure) {
          uncertain?.();
          // A lost acknowledgement can follow a durable write.
          const check = await load().catch(() => undefined);
          if (check && (check.value.revision === revision || confirmed?.(check.value))) return;
          throw failure;
        }
      }
      throw unavailable();
    }
    return { load, change };
  }

  function owns(batch: Batch) {
    return batch.owner.ontologyRid === principal.ontologyRid && batch.owner.subject === principal.subject
      && batch.owner.clientId === principal.clientId;
  }
  function batchFor(value: Manifest | undefined, tx: string, set: MediaSetEntry, abort = false) {
    const batch = value?.batches.find(b => b.tx === tx);
    if (!batch || !owns(batch) || (!abort && (batch.aborting || !set.branches.some(b =>
      b.rid === batch.branchRid && b.name === batch.branch && b.viewRid === batch.view)))) throw missing();
    return batch;
  }
  function publish(state: Manifest, entry: Entry, view: string) {
    state.published[entry.id] = view;
    if (entry.address) state.paths[entry.address] = entry.id;
  }
  async function indexProperty(set: string, branch: string, view: string, address: string, id: string, uncertain: () => void) {
    const target = writable(set);
    if (!target) return false;
    if (!target.branches.some(b => b.name === branch && b.viewRid === view)) throw unavailable();
    const manifest = await open(set);
    await manifest.change(state => { state.paths[address] = id; }, state => state.paths[address] === id, uncertain);
    return true;
  }
  async function lookup(set: string, address: string) {
    if (!writable(set)) return;
    const paths = (await (await open(set)).load())?.value.paths;
    return paths && Object.hasOwn(paths, address) ? paths[address] : undefined;
  }
  async function published(set: string, branch: string, view: string, id: string) {
    if (!writable(set)?.branches.some(b => b.name === branch && b.viewRid === view)) return false;
    return (await (await open(set)).load())?.value.published[id] === view;
  }

  async function write(route: Route, url: URL, request: Request, read: Read, charge: Charge) {
    const [, rid, resource, tx, close] = route;
    const upload = resource === 'items';
    const params = url.searchParams;
    const allowed = ['preview', 'sdkPackageRid', 'sdkVersion', ...(close ? [] : ['branchName']),
      ...(upload ? ['mediaItemPath', 'branchRid', 'viewRid', 'transactionId', 'mediaItemRid'] : [])];
    for (const [name, value] of params) {
      if (!allowed.includes(name) || !value || params.getAll(name).length !== 1) {
        throw bad('UnsupportedQueryParameter', { parameter: name });
      }
    }
    if (params.get('preview') !== 'true') throw bad('PreviewModeRequired');
    const set = registeredMediaSet(catalog, rid);
    if (set.writable !== true) throw denied();
    const batchMode = set.transactionPolicy.type === 'batchTransactions';
    const manifest = await open(rid);
    if (close) {
      if (close === 'commit') {
        if (!batchMode) throw missing();
        await manifest.change(state => {
          const batch = batchFor(state, tx, set);
          for (const entry of batch.pending) publish(state, entry, batch.view);
          state.batches = state.batches.filter(b => b.tx !== tx);
        });
      } else {
        // Claim the abort before erasing anything. A concurrent commit can
        // no longer win. A failed erase leaves a retryable abort in place.
        await manifest.change(state => { batchFor(state, tx, set, true).aborting = true; },
          state => state.batches.some(b => b.tx === tx && b.aborting));
        const batch = batchFor((await manifest.load())?.value, tx, set, true);
        for (const entry of batch.pending) await storage.discard(rid, entry.id, tx);
        await manifest.change(state => {
          if (!batchFor(state, tx, set, true).aborting) throw missing();
          state.batches = state.batches.filter(b => b.tx !== tx);
        });
      }
      return new Response(null, { status: 204 });
    }

    const selectors = ['branchName', 'branchRid', 'viewRid'].filter(name => params.has(name));
    if (selectors.length > 1) throw bad('ConflictingMediaSetIdentifiers');
    const branch = set.branches.find(b => params.has('branchRid') ? b.rid === params.get('branchRid')
      : params.has('viewRid') ? b.viewRid === params.get('viewRid')
      : b.name === (params.get('branchName') ?? set.defaultBranchName));
    if (!branch) throw new StoreError(404, 'NOT_FOUND', 'MediaSetBranchNotFound');
    if (!upload) {
      if (!batchMode) throw bad('MediaSetTransactionsNotSupported');
      const created = crypto.randomUUID();
      await manifest.change(state => {
        if (state.batches.some(b => b.branch === branch.name || b.branchRid === branch.rid || b.view === branch.viewRid)) {
          throw new StoreError(409, 'CONFLICT', 'MediaSetOpenTransactionAlreadyExists', { mediaSetRid: rid });
        }
        state.batches.push({ tx: created, owner: principal, branch: branch.name, view: branch.viewRid,
          branchRid: branch.rid, pending: [], aborting: false });
      }, state => state.batches.some(b => b.tx === created));
      return Response.json(created);
    }
    const transaction = params.get('transactionId') ?? undefined;
    if (batchMode && !transaction) throw bad('MediaSetTransactionRequired');
    if (!batchMode && transaction) throw bad('MediaSetTransactionsNotSupported');
    const requireBatch = (state?: Manifest) => {
      const batch = batchFor(state, transaction!, set);
      if (batch.view !== branch.viewRid) throw missing();
      return batch;
    };
    if (transaction) requireBatch((await manifest.load())?.value);
    const path = params.get('mediaItemPath');
    if (!path && set.pathsRequired) throw bad('MissingMediaItemPath', { mediaSetRid: rid });
    const address = path ? await storage.address(rid, branch.viewRid, branch.name, path) : undefined;
    const id = await storage.stage(set, branch, request, read, charge, path, params.get('mediaItemRid'), transaction);
    let uncertain = false;
    try {
      await manifest.change(state => {
        if (transaction) requireBatch(state).pending.push({ address, id });
        else publish(state, { address, id }, branch.viewRid);
      }, state => Boolean(state.published[id] || state.batches.some(b => b.pending.some(e => e.id === id))),
        () => { uncertain = true; });
    } catch (error) {
      // A commit or abort may have raced with the upload. Do not erase a
      // file on an ambiguous storage failure.
      if (!uncertain) {
        await storage.discard(rid, id, transaction).catch(() => {});
      }
      throw error;
    }
    return Response.json({ mediaItemRid: id, mediaSetViewRid: branch.viewRid });
  }
  return { lookup, published, indexProperty, write, writable };
}
