import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { StoreError, type OntologyStore, type Change } from './store.mts';
import { localSealedBucket } from './local-sealed-bucket.mts';
import { isPublicMediaReference, referencedMediaItem } from './media-references.mts';
import { MEDIA_CATALOG_ROUTE, mediaSetWriteRoute, readMediaCatalog, resolveMediaPath, type MediaSetEntry } from './media-catalog.mts';
import { MEDIA_PROPERTY_UPLOAD_ROUTE, mediaPathSegments, requireMediaItem, type MediaRecords } from './media-read.mts';
import { invalidMediaReadToken, mediaReadTokens } from '../../worker/src/foundry-media-read-token.mts';
import type { EvalContext } from './query.mts';
import { installMediaAssetLoader } from '../../worker/src/foundry-media-assets.mts';
import { loadLocalMediaAsset } from './local-media-assets.mts';
import { mediaItemResponse } from '../../worker/src/foundry-media.mts';
import { localImages } from './local-media-images.mts';
import { MEDIA_UPLOAD_ROUTE, type MediaPropertyBacking, workerMediaUploads, mediaNotFound, mediaReferenceKey, rowMediaReferences,
  visibleMediaReference } from '../../worker/src/foundry-media-uploads.mts';
import { mediaTransformRoute, serveMediaThumbnail, serveMediaTransform } from '../../worker/src/foundry-media-transforms.mts';
import type { MediaTransformJobStorage } from '../../worker/src/foundry-media-transform-jobs.mts';

export type LocalMedia = {
  directory: string;
  ontologyRid: string;
  subject: string;
  clientId: string;
  scopes: readonly ('api:mediasets-read' | 'api:mediasets-write' | 'api:mediasets-transform' | 'api:ontologies-read' | 'api:ontologies-write')[];
  uploadKey?: string;
  propertyBackings?: readonly MediaPropertyBacking[];
  setCatalog?: readonly MediaSetEntry[];
  federatedStore?: Parameters<typeof workerMediaUploads>[7];
  transformKey?: string;
  signing?: { issuer: string; key: string };
  images?: Parameters<typeof serveMediaTransform>[8];
  now?: () => Date;
};

function jobStore(bucket: ReturnType<typeof localSealedBucket>): MediaTransformJobStorage {
  const key = (id: string) => 'media/jobs/' + id;
  return {
    async putMediaTransformJob(id, bytes, sha) {
      if (createHash('sha256').update(bytes).digest('hex') !== sha) throw new Error('Corrupt media result');
      const saved = await bucket.put(key(id), new TextDecoder('utf-8', { fatal: true }).decode(bytes),
        { onlyIf: { etagDoesNotMatch: '*' } });
      return new Response(null, { status: saved ? 201 : 409 });
    },
    async getMediaTransformJob(id) {
      const result = await bucket.get(key(id));
      if (!result) return new Response(null, { status: 404 });
      return new Response(result.body, { headers: { 'content-length': String(result.size) } });
    },
  };
}

async function readLimited(source: Request | Response, cap: number) {
  if (Number(source.headers.get('content-length')) > cap) return null;
  const reader = source.body?.getReader();
  if (!reader) return new Uint8Array();
  let length = 0;
  const parts: Uint8Array[] = [];
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return Uint8Array.from(Buffer.concat(parts, length));
    if ((length += chunk.value.length) > cap) { await reader.cancel(); return null; }
    parts.push(chunk.value);
  }
}

export function localMedia(config: LocalMedia, store: OntologyStore, items: MediaRecords, grants: ReadonlySet<string> | undefined,
  current: (branch?: string, scenarioRid?: string) => EvalContext['store']) {
  const { ontologyRid, clientId, subject, now = () => new Date(), transformKey, images = localImages } = config;
  if (!config.directory || !subject.trim() || !clientId.trim() || ontologyRid !== store.model.rid) throw new Error('Invalid media binding');
  installMediaAssetLoader(loadLocalMediaAsset);
  const reader = { ontologyRid, subject, clientId };
  const scopes = new Set(config.scopes);
  const bucket = localSealedBucket(config.directory);
  const uploads = workerMediaUploads(bucket, config.uploadKey, reader, now, bucket.mediaExpiry(ontologyRid), config.propertyBackings, config.setCatalog, config.federatedStore);
  const jobs = jobStore(bucket);
  const signer = config.signing && mediaReadTokens(config.signing.key, { ...reader, issuer: config.signing.issuer }, now);
  if (config.signing && (!config.signing.issuer?.trim() || !signer)) throw new Error('Invalid media signing configuration');
  const sets = new Set(grants);
  const denied = (name: string) => new StoreError(403, 'PERMISSION_DENIED', name);

  async function redeem(path: string[], capability: string) {
    if (!signer || !scopes.has('api:ontologies-read')) throw invalidMediaReadToken();
    const grant = await signer.open(capability);
    const [set, id] = mediaPathSegments(path);
    const target = grant.reference.reference.mediaSetViewItem;
    if (target.mediaSetRid !== set || target.mediaItemRid !== id) throw invalidMediaReadToken();
    const ref = grant.reference;
    const snapshot = referencedMediaItem(ref, items);
    if (snapshot && !await uploads.visible(snapshot, target.mediaSetViewRid)) throw invalidMediaReadToken();
    const item = snapshot ?? await uploads.fromReference(ref).catch(error => {
      if (error instanceof StoreError && error.status === 404) throw invalidMediaReadToken();
      throw error;
    });
    if (!item || ('reader' in item && item.reader.ontologyRid !== ontologyRid)) throw invalidMediaReadToken();
    // Re-open the cell after asynchronous storage reads. A token cannot outlive
    // a link, branch, scenario, published value or its five-minute lifetime.
    try {
      const view = current(grant.branch, grant.scenarioRid);
      const value = view.get(grant.type, grant.key)?.[grant.property];
      if (view.model.objectTypes[grant.type]?.properties[grant.property]?.dataType.type !== 'mediaReference'
          || !isPublicMediaReference(value) || mediaReferenceKey(value) !== mediaReferenceKey(ref)
          || grant.expires <= now().getTime()) throw invalidMediaReadToken();
    } catch { throw invalidMediaReadToken(); }
    return { ...item, viewRid: target.mediaSetViewRid };
  }
  async function direct(path: string[], capability?: string, requireRead = true) {
    if (capability !== undefined) return redeem(path, capability);
    if (requireRead && !scopes.has('api:mediasets-read')) throw denied('PermissionDenied');
    const [set, id] = mediaPathSegments(path);
    const item = await uploads.get(set, id);
    if (!item && set !== uploads.mediaSetRid) {
      if (!sets.has(set)) {
        // A local managed set has no implied access to CAR contents.
        // Unknown, aborted and still-pending RIDs must look identical.
        if (uploads.managedSet(set)) throw mediaNotFound();
        throw denied('PermissionDenied');
      }
      const snapshot = requireMediaItem(items, path);
      if (!await uploads.visible(snapshot)) throw mediaNotFound();
      return snapshot;
    }
    if (!item || item.reader.ontologyRid !== ontologyRid
        || (!uploads.pendingForCaller(item) && !visibleMediaReference(store, item))) throw mediaNotFound();
    return item;
  }

  return {
    thumbnail: (item: Parameters<typeof serveMediaThumbnail>[1], operation: string) =>
      serveMediaThumbnail(operation, item, reader, readLimited, bucket, transformKey, images),
    direct, visible: uploads.visible, mediaItemResponse, sweep: uploads.sweep, protectChanges: uploads.protectChanges,
    canReadProperty: scopes.has('api:ontologies-read'),
    async sign(result: unknown, branch?: string, scenarioRid?: string, options?: unknown) {
      if (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options)
          || Object.entries(options).some(([key, value]) => key !== 'signMediaReferences' || typeof value !== 'boolean'))) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedParameter', { parameter: 'referenceSigningOptions' });
      }
      const requested = (options as { signMediaReferences?: boolean } | undefined)?.signMediaReferences;
      if (requested === false) return result;
      if (requested && !signer) throw new StoreError(503, 'UNAVAILABLE', 'MediaReferenceSigningUnavailable');
      if (!signer || !scopes.has('api:ontologies-read')) return result;
      return signer.attach(result, { branch, scenarioRid }, async () => current(branch, scenarioRid));
    },
    async linked(reference: unknown) {
      if (!isPublicMediaReference(reference)) return;
      const item = await uploads.fromReference(reference);
      return item?.reader.ontologyRid === ontologyRid ? item : undefined;
    },
    // Resolve durable references before entering the synchronous graph commit.
    // Only references in the checked plan may be introduced by the real commit.
    async authorize(current: OntologyStore, changes: Change[]) {
      const allowed = new Map<string, number>();
      for (const change of changes) {
        const type = current.type(change.objectType);
        if (!scopes.has('api:ontologies-write') && ((change.before && rowMediaReferences(type, change.before).length)
            || (change.after && rowMediaReferences(type, change.after).length))) throw denied('PermissionDenied');
        if (!change.after) continue;
        for (const ref of rowMediaReferences(type, change.after)) {
          const key = mediaReferenceKey(ref);
          if (allowed.has(key)) continue;
          const snapshot = referencedMediaItem(ref, items);
          if (snapshot) {
            if (!await uploads.visible(snapshot, ref.reference.mediaSetViewItem.mediaSetViewRid)) throw mediaNotFound();
            allowed.set(key, Infinity);
            continue;
          }
          const item = await uploads.fromReference(ref);
          if (!item || item.reader.ontologyRid !== ontologyRid) throw mediaNotFound();
          if (visibleMediaReference(current, item)) allowed.set(key, Infinity);
          else if (uploads.pendingForCaller(item)) allowed.set(key, item.pendingUntil);
          else throw mediaNotFound();
        }
      }
      return (name: string, properties: Record<string, unknown>) => {
        for (const ref of rowMediaReferences(current.type(name), properties)) {
          if (!scopes.has('api:ontologies-write')) throw denied('PermissionDenied');
          const expires = allowed.get(mediaReferenceKey(ref));
          if (expires === undefined || expires <= now().getTime()) throw mediaNotFound();
        }
      };
    },
    async route(request: IncomingMessage, url: URL): Promise<Response | undefined> {
      const catalog = MEDIA_CATALOG_ROUTE.exec(url.pathname);
      if (catalog) {
        if (request.method !== 'GET') throw new StoreError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
        if (!scopes.has('api:mediasets-read') || request.headers.token !== undefined || request.headers.readtoken !== undefined) {
          throw denied('PermissionDenied');
        }
        return readMediaCatalog(catalog, url, config.setCatalog, (set, view, branch, path) =>
          resolveMediaPath(set, view, branch, path, uploads.lookup, async () => sets.has(set) ? items : undefined, direct));
      }
      const property = MEDIA_PROPERTY_UPLOAD_ROUTE.exec(url.pathname);
      const managed = mediaSetWriteRoute(url.pathname);
      const upload = !!managed || !!property || url.pathname === MEDIA_UPLOAD_ROUTE;
      const transform = mediaTransformRoute(url.pathname);
      if (!upload && !transform) return;
      const start = transform && !transform.jobId;
      const method = managed?.[2] === 'items/clearAtPath' ? 'DELETE' : managed || property || start ? 'POST' : upload ? 'PUT' : 'GET';
      if (request.method !== method) throw new StoreError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      const capability = request.headers.token;
      if ((upload && capability !== undefined) || Array.isArray(capability) || request.headers.readtoken !== undefined) throw denied('PermissionDenied');
      const input = new Request(url, { method, headers: { 'content-type': request.headers['content-type'] ?? '' } });
      const read = async (source: Request | Response, limit: number) => {
        if (source !== input) return readLimited(source, limit);
        if (Number(request.headers['content-length']) > limit) return null;
        const chunks: Buffer[] = [];
        let length = 0;
        for await (const chunk of request.iterator({ destroyOnReturn: false })) {
          if ((length += chunk.length) > limit) { request.resume(); return null; }
          chunks.push(chunk);
        }
        return Uint8Array.from(Buffer.concat(chunks, length));
      };
      if (managed) {
        if (!scopes.has('api:mediasets-write')) throw denied('UploadMediaPermissionDenied');
        const supplied = managed[2] === 'items' ? url.searchParams.get('mediaItemRid')?.toLowerCase() : undefined;
        if (supplied && items?.has(managed[1] + '/' + supplied)) {
          throw new StoreError(409, 'CONFLICT', 'MediaItemRidAlreadyExists', { mediaItemRid: supplied });
        }
        return uploads.writeSet(managed, url, input, read, async () => {});
      }
      if (upload) {
        if (!scopes.has('api:ontologies-read') || !scopes.has('api:ontologies-write')) throw denied('UploadMediaPermissionDenied');
        if (property) {
          const target = uploads.propertyTarget(store, property, url);
          return Response.json(await uploads.upload(url, input, read, async () => {}, target));
        }
        for (const [key, value] of url.searchParams) {
          if (!['filename', 'mediaItemRid', 'preview', 'sdkPackageRid', 'sdkVersion'].includes(key)
              || url.searchParams.getAll(key).length !== 1 || (key === 'preview' && !['true','false'].includes(value))) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
          }
        }
        return Response.json(await uploads.upload(url, input, read, async () => {}));
      }
      if (!transform) return;
      if (!scopes.has('api:mediasets-transform') || (capability !== undefined
          ? !scopes.has('api:ontologies-read') : start && !scopes.has('api:mediasets-read'))) {
        throw denied(start ? 'TransformMediaItemPermissionDenied' : transform.result
          ? 'GetTransformationJobResultPermissionDenied' : 'GetTransformationJobStatusPermissionDenied');
      }
      const item = await direct(transform.item, capability, !!start);
      return serveMediaTransform(transform, input, url, item, reader, read, () => jobs, transformKey,
        images, async () => {}, capability !== undefined ? 'token' : scopes.has('api:mediasets-read') ? 'full' : 'existing');
    },
  };
}
