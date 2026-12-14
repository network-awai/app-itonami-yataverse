import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { StoreError, type OntologyStore, type Change } from './store.mts';
import { localSealedBucket } from './local-sealed-bucket.mts';
import { isPublicMediaReference, referencedMediaItem } from './media-references.mts';
import { mediaPathSegments, requireMediaItem, type MediaRecords } from './media-read.mts';
import { localImages } from './local-media-images.mts';
import { MEDIA_UPLOAD_ROUTE, workerMediaUploads, mediaNotFound, mediaReferenceKey, rowMediaReferences,
  visibleMediaReference } from '../../worker/src/foundry-media-uploads.mts';
import { mediaTransformRoute, serveMediaTransform } from '../../worker/src/foundry-media-transforms.mts';
import type { MediaTransformJobStorage } from '../../worker/src/foundry-media-transform-jobs.mts';

export type LocalMedia = {
  directory: string;
  ontologyRid: string;
  subject: string;
  clientId: string;
  scopes: readonly ('api:mediasets-read' | 'api:mediasets-transform' | 'api:ontologies-read' | 'api:ontologies-write')[];
  uploadKey?: string;
  transformKey?: string;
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

export function localMedia(config: LocalMedia, store: OntologyStore, items: MediaRecords, grants?: ReadonlySet<string>) {
  const { ontologyRid, clientId, subject, now = () => new Date(), transformKey, images = localImages } = config;
  if (!config.directory || !subject.trim() || !clientId.trim() || ontologyRid !== store.model.rid) throw new Error('Invalid media binding');
  const reader = { ontologyRid, subject, clientId };
  const scopes = new Set(config.scopes);
  const bucket = localSealedBucket(config.directory);
  const uploads = workerMediaUploads(bucket, config.uploadKey, reader, now);
  const jobs = jobStore(bucket);
  const sets = new Set(grants);
  const denied = (name: string) => new StoreError(403, 'PERMISSION_DENIED', name);

  async function direct(path: string[], requireRead = true) {
    if (requireRead && !scopes.has('api:mediasets-read')) throw denied('PermissionDenied');
    const [set, id] = mediaPathSegments(path);
    if (set !== uploads.mediaSetRid) {
      if (!sets.has(set)) throw denied('PermissionDenied');
      return requireMediaItem(items, path);
    }
    const item = await uploads.get(set, id);
    if (!item || item.reader.ontologyRid !== ontologyRid
        || (!uploads.pendingForCaller(item) && !visibleMediaReference(store, item))) throw mediaNotFound();
    return item;
  }

  return {
    direct,
    canReadProperty: scopes.has('api:ontologies-read'),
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
        if (!change.after) continue;
        const type = current.type(change.objectType);
        for (const ref of rowMediaReferences(type, change.after)) {
          const key = mediaReferenceKey(ref);
          if (allowed.has(key)) continue;
          if (!uploads.ownsReference(ref)) {
            if (!referencedMediaItem(ref, items)) throw mediaNotFound();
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
      const upload = url.pathname === MEDIA_UPLOAD_ROUTE;
      const transform = mediaTransformRoute(url.pathname);
      if (!upload && !transform) return;
      const start = transform && !transform.jobId;
      const method = upload ? 'PUT' : start ? 'POST' : 'GET';
      if (request.method !== method) throw new StoreError(405, 'METHOD_NOT_ALLOWED', 'MethodNotAllowed');
      if (request.headers.token !== undefined || request.headers.readtoken !== undefined) throw denied('PermissionDenied');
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
      if (upload) {
        if (!scopes.has('api:ontologies-read') || !scopes.has('api:ontologies-write')) throw denied('UploadMediaPermissionDenied');
        for (const [key, value] of url.searchParams) {
          if (!['filename', 'mediaItemRid', 'preview', 'sdkPackageRid', 'sdkVersion'].includes(key)
              || url.searchParams.getAll(key).length !== 1 || (key === 'preview' && !['true','false'].includes(value))) {
            throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter');
          }
        }
        return Response.json(await uploads.upload(url, input, read, async () => {}));
      }
      if (!transform) return;
      if (!scopes.has('api:mediasets-transform') || (start && !scopes.has('api:mediasets-read'))) {
        throw denied(start ? 'TransformMediaItemPermissionDenied' : transform.result
          ? 'GetTransformationJobResultPermissionDenied' : 'GetTransformationJobStatusPermissionDenied');
      }
      const item = await direct(transform.item, !!start);
      return serveMediaTransform(transform, input, url, item, reader, read, () => jobs, transformKey,
        images, async () => {}, start ? 'full' : 'existing');
    },
  };
}
