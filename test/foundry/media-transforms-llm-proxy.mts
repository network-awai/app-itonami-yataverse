import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { TestContext } from 'node:test';
import { encode as encodePng } from 'fast-png';
import { PDFDocument } from 'pdf-lib';
import {
  CHAT_COMPLETIONS_PATH,
  EMBEDDINGS_PATH,
  type LlmProxyRouteEntry,
} from '../../src/osdk/llm-openai-proxy.mts';
import type { PublicMediaItem } from '../../src/osdk/media-references.mts';

const require = createRequire(import.meta.url);

const implementations = [
  ['2.96.0', '@osdk/client'],
  ['2.95.0', 'osdk-client-295'],
  ['2.105.0', 'osdk-client-2105'],
] as const;

const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

export const PARITY_ONTOLOGY_RID = 'ri.ontology.main.ontology.77776666-5555-4444-3333-222211110000';
export const PARITY_MEDIA_SET_RID = 'ri.mio.main.media-set.parity-transform-fixture';
export const PARITY_MEDIA_VIEW_RID = 'ri.mio.main.view.parity-transform-fixture';
export const PARITY_PNG_ITEM_RID = 'ri.mio.main.media-item.parity-png';
export const PARITY_CORRUPT_PNG_ITEM_RID = 'ri.mio.main.media-item.parity-corrupt';
export const PARITY_EMAIL_ITEM_RID = 'ri.mio.main.media-item.parity-email';
export const PARITY_CSV_ITEM_RID = 'ri.mio.main.media-item.parity-csv';
export const PARITY_PDF_ITEM_RID = 'ri.mio.main.media-item.parity-pdf';
export const PARITY_MISSING_ITEM_RID = 'ri.mio.main.media-item.parity-missing';

export const PROXY_ISSUER = 'https://auth.awai.network';
export const PROXY_CLIENT_ID = 'media-llm-proxy-parity';
export const PROXY_ATTRIBUTION_RID = 'ri.compass.main.project.proxy-parity';
export const PROXY_CHAT_MODEL = 'ri.language-model-service..language-model.proxy-chat-parity';
export const PROXY_CHAT_UPSTREAM_MODEL = 'offline-proxy-chat-v1';
export const PROXY_EMBEDDING_MODEL = 'ri.language-model-service..language-model.proxy-embed-parity';
export const PROXY_EMBEDDING_UPSTREAM_MODEL = 'offline-proxy-embed-v1';
export const PROXY_UPSTREAM_BEARER = 'offline-proxy-service-secret';

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function buildMediaTransformFixtureItems(): Promise<PublicMediaItem[]> {
  return (async () => {
    const pixels = [
      [255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255],
      [0, 255, 255, 255], [255, 0, 255, 255], [100, 120, 140, 255], [20, 40, 60, 255],
    ];
    const pngBytes = Uint8Array.from(encodePng({
      width: 4,
      height: 2,
      data: Uint8Array.from(pixels.flat()),
      channels: 4,
    }));
    const emailBytes = new TextEncoder().encode(
      'From: Alice <alice@example.com>\r\n'
      + 'To: Bob <bob@example.com>\r\n'
      + 'Subject: Parity Test\r\n'
      + 'MIME-Version: 1.0\r\n'
      + 'Content-Type: text/plain; charset=utf-8\r\n'
      + '\r\n'
      + 'Hello from deterministic parity email.\r\n',
    );
    const csvBytes = new TextEncoder().encode('item,qty\r\napple,3\r\npear,7\r\n');

    const pdf = await PDFDocument.create({ updateMetadata: false });
    pdf.setCreationDate(new Date('2026-01-01T00:00:00.000Z'));
    pdf.setModificationDate(new Date('2026-01-01T00:00:00.000Z'));
    pdf.addPage([200, 300]);
    pdf.addPage([400, 500]);
    const pdfBytes = Uint8Array.from(await pdf.save({ addDefaultPage: false }));

    return [
      {
        mediaSetRid: PARITY_MEDIA_SET_RID,
        mediaItemRid: PARITY_PNG_ITEM_RID,
        mediaSetViewRids: [PARITY_MEDIA_VIEW_RID],
        mediaType: 'image/png',
        bytes: pngBytes,
      },
      {
        mediaSetRid: PARITY_MEDIA_SET_RID,
        mediaItemRid: PARITY_CORRUPT_PNG_ITEM_RID,
        mediaSetViewRids: [PARITY_MEDIA_VIEW_RID],
        mediaType: 'image/png',
        bytes: Uint8Array.of(1, 2, 3, 4),
      },
      {
        mediaSetRid: PARITY_MEDIA_SET_RID,
        mediaItemRid: PARITY_EMAIL_ITEM_RID,
        mediaSetViewRids: [PARITY_MEDIA_VIEW_RID],
        mediaType: 'message/rfc822',
        bytes: emailBytes,
      },
      {
        mediaSetRid: PARITY_MEDIA_SET_RID,
        mediaItemRid: PARITY_CSV_ITEM_RID,
        mediaSetViewRids: [PARITY_MEDIA_VIEW_RID],
        mediaType: 'text/csv',
        bytes: csvBytes,
      },
      {
        mediaSetRid: PARITY_MEDIA_SET_RID,
        mediaItemRid: PARITY_PDF_ITEM_RID,
        mediaSetViewRids: [PARITY_MEDIA_VIEW_RID],
        mediaType: 'application/pdf',
        bytes: pdfBytes,
      },
    ];
  })();
}

export function mediaReferenceFor(mediaItemRid: string, mimeType = 'image/png') {
  return {
    mimeType,
    reference: {
      type: 'mediaSetViewItem' as const,
      mediaSetViewItem: {
        mediaSetRid: PARITY_MEDIA_SET_RID,
        mediaSetViewRid: PARITY_MEDIA_VIEW_RID,
        mediaItemRid,
      },
    },
  };
}

export function buildLlmProxyRoutesForSubjects(subjects: readonly string[]): {
  chatRoutes: LlmProxyRouteEntry[];
  embeddingRoutes: LlmProxyRouteEntry[];
} {
  const grants = subjects.map(subject => ({
    issuer: PROXY_ISSUER,
    subject,
    clientId: PROXY_CLIENT_ID,
    attribution: [PROXY_ATTRIBUTION_RID],
  }));
  return {
    chatRoutes: [{ model: PROXY_CHAT_MODEL, upstreamModel: PROXY_CHAT_UPSTREAM_MODEL, grants }],
    embeddingRoutes: [{ model: PROXY_EMBEDDING_MODEL, upstreamModel: PROXY_EMBEDDING_UPSTREAM_MODEL, grants }],
  };
}

function createParityObserver(base: string, transport: typeof fetch) {
  const origin = new URL(base).origin;
  const observations: string[] = [];
  const counts: Record<string, number> = {};
  const jobTags = new Map<string, string>();
  let calls = 0;

  const tagJobId = (value: string): string => {
    let tag = jobTags.get(value);
    if (!tag) {
      tag = `<job-${jobTags.size + 1}>`;
      jobTags.set(value, tag);
    }
    return tag;
  };

  const normalizeJobString = (value: string): string => {
    if (jobTags.has(value)) return jobTags.get(value)!;
    return value;
  };

  const normalizePath = (pathname: string) =>
    pathname.split('/').map(segment => {
      try {
        const decoded = decodeURIComponent(segment);
        const mapped = normalizeJobString(decoded);
        return mapped === decoded ? segment : mapped;
      } catch {
        return segment;
      }
    }).join('/');

  const normalizeSearch = (url: URL) => {
    const entries = [...url.searchParams.entries()];
    entries.sort(([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb));
    return entries;
  };

  const normalizeValue = (value: unknown): unknown => {
    if (typeof value === 'string') return normalizeJobString(value);
    if (Array.isArray(value)) return value.map(item => normalizeValue(item));
    if (value && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>);
      entries.sort(([a], [b]) => a.localeCompare(b));
      const out: Record<string, unknown> = {};
      for (const [k, v] of entries) {
        if (k === 'errorInstanceId') {
          assert.equal(typeof v, 'string');
          assert.ok((v as string).length > 0);
          continue;
        }
        if (k === 'errorDescription') continue;
        if (k === 'jobId' && typeof v === 'string' && UUID_PATTERN.test(v)) {
          out[k] = tagJobId(v);
          continue;
        }
        out[k] = normalizeValue(v);
      }
      return out;
    }
    return value;
  };

  const observe: typeof fetch = async (input, init) => {
    const req = new Request(input instanceof Request ? input.clone() : input, init);
    const url = new URL(req.url);
    assert.equal(url.origin, origin, 'unexpected outbound host: ' + url.origin);
    const reqBytes = new Uint8Array(await req.clone().arrayBuffer());
    const reqType = req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    let reqSummary: unknown = null;
    if (reqBytes.byteLength > 0) {
      if (reqType === 'application/json') {
        try {
          reqSummary = normalizeValue(JSON.parse(new TextDecoder().decode(reqBytes)));
        } catch {
          reqSummary = { rawText: new TextDecoder().decode(reqBytes) };
        }
      } else {
        reqSummary = { bytes: reqBytes.byteLength, sha256: digest(reqBytes) };
      }
    }

    const res = await transport(input, init);
    const resBytes = new Uint8Array(await res.clone().arrayBuffer());
    const resType = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
    let resSummary: unknown = null;
    if (res.status !== 204 && resBytes.byteLength > 0) {
      if (resType === 'application/json') {
        resSummary = normalizeValue(JSON.parse(new TextDecoder().decode(resBytes)));
      } else if (resType === 'text/event-stream' || resType === 'text/plain' || resType === 'text/html') {
        resSummary = { text: new TextDecoder().decode(resBytes) };
      } else {
        resSummary = { bytes: resBytes.byteLength, sha256: digest(resBytes) };
      }
    }

    const normPath = normalizePath(url.pathname);
    const signature = `${req.method} ${normPath.replace(/<job-\d+>/g, '{transformationJobId}')}`;
    calls++;
    counts[signature] = (counts[signature] ?? 0) + 1;
    observations.push(JSON.stringify({
      method: req.method,
      path: normPath,
      search: normalizeSearch(url),
      reqType: reqBytes.byteLength > 0 ? reqType : '',
      req: reqSummary,
      status: res.status,
      resType,
      allow: res.status === 405 ? (res.headers.get('allow') ?? '') : undefined,
      retryAfter: res.status === 429 ? (res.headers.get('retry-after') ?? '') : undefined,
      res: resSummary,
    }));
    return res;
  };

  return {
    observe,
    summary: () => ({ calls, counts, observations, digest: digest(observations.join('\n')) }),
  };
}

export interface MediaTransformsLlmProxyTarget {
  base: string;
  token: string;
  ontologyRid: string;
  transport: typeof fetch;
  close?: () => void | Promise<void>;
}

/**
 * Verifies the 5 Node-parity Worker app-layer operations across all 3 official
 * @osdk/client versions (2.95.0 / 2.96.0 / 2.105.0):
 *   Media Transforms (3):
 *     1. POST /api/v2/mediasets/{mediaSetRid}/items/{mediaItemRid}/transform
 *     2. GET  /api/v2/mediasets/{mediaSetRid}/items/{mediaItemRid}/transformationJobs/{transformationJobId}
 *     3. GET  /api/v2/mediasets/{mediaSetRid}/items/{mediaItemRid}/transformationJobs/{transformationJobId}/result
 *   LLM OpenAI Proxy (2):
 *     4. POST /api/v2/llm/proxy/openai/v1/chat/completions
 *     5. POST /api/v2/llm/proxy/openai/v1/embeddings
 */
export async function assertMediaTransformsLlmProxyClients(
  t: TestContext,
  createTarget: (version: string) => Promise<MediaTransformsLlmProxyTarget>,
) {
  const reference: string[] = [];
  for (const [version, specifier] of implementations) {
    await t.test('Media Transforms (3) + LLM OpenAI Proxy (2) contract with OSDK ' + version, async sub => {
      const target = await createTarget(version);
      sub.after(() => target.close?.());
      const { base, token, ontologyRid, transport } = target;
      const clientPkg = await import(specifier);
      const internalPkg = await import(`${specifier}/internal`);
      const fromClient = createRequire(require.resolve(specifier));
      const { MediaSets } = fromClient('@osdk/foundry.mediasets') as {
        MediaSets: {
          transform(
            client: unknown,
            mediaSetRid: string,
            mediaItemRid: string,
            body: unknown,
            query?: { preview?: boolean },
            headers?: { Token?: string },
          ): Promise<{ jobId: string; status: string }>;
          getStatus(
            client: unknown,
            mediaSetRid: string,
            mediaItemRid: string,
            jobId: string,
            query?: { preview?: boolean },
            headers?: { Token?: string },
          ): Promise<{ jobId: string; status: string }>;
          getResult(
            client: unknown,
            mediaSetRid: string,
            mediaItemRid: string,
            jobId: string,
            query?: { preview?: boolean },
            headers?: { Token?: string },
          ): Promise<Response>;
        };
      };
      const { transformAndWait, MediaTransformationFailedError } = fromClient('@osdk/api/unstable') as typeof import('@osdk/api/unstable');

      const { observe, summary } = createParityObserver(base, transport);
      const client = clientPkg.createClient(base, ontologyRid, async () => token, undefined, observe);
      const platform = clientPkg.createPlatformClient(base, async () => token, undefined, observe);
      const raw = (path: string, init: RequestInit = {}) =>
        observe(new URL(path, base).toString(), init);
      const authed = (path: string, init: RequestInit = {}) =>
        raw(path, { ...init, headers: { authorization: 'Bearer ' + token, ...init.headers } });

      // =========================================================================
      // 1. Media Transforms (3 operations)
      // =========================================================================

      // 1a. Image PNG crop + grayscale via official MediaSets.{transform, getStatus, getResult}
      const cropJob = await MediaSets.transform(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_PNG_ITEM_RID,
        {
          transformation: {
            type: 'image',
            encoding: { type: 'png' },
            operations: [
              { type: 'crop', xOffset: 1, yOffset: 0, width: 2, height: 2 },
              { type: 'grayscale' },
            ],
          },
        },
        { preview: true },
      );
      assert.match(cropJob.jobId, UUID_PATTERN);
      assert.equal(cropJob.status, 'SUCCESSFUL');

      const cropStatus = await MediaSets.getStatus(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_PNG_ITEM_RID,
        cropJob.jobId,
        { preview: true },
      );
      assert.deepEqual(cropStatus, { jobId: cropJob.jobId, status: 'SUCCESSFUL' });

      const cropResult = await MediaSets.getResult(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_PNG_ITEM_RID,
        cropJob.jobId,
        { preview: true },
      );
      assert.equal(cropResult.headers.get('content-type'), 'image/png');
      assert.equal(cropResult.headers.get('content-disposition'), 'attachment');
      assert.equal(cropResult.headers.get('content-security-policy'), 'sandbox');
      assert.equal(cropResult.headers.get('x-content-type-options'), 'nosniff');
      assert.match(cropResult.headers.get('cache-control') ?? '', /no-store/);
      const cropPng = Buffer.from(await cropResult.arrayBuffer());
      assert.equal(cropPng.readUInt32BE(16), 2);
      assert.equal(cropPng.readUInt32BE(20), 2);

      // 1b. Official high-level transformAndWait (uses MediaSets.transform + getResult)
      const awaited = await client(transformAndWait).transformAndWait({
        media: internalPkg.createMediaFromReference(client, mediaReferenceFor(PARITY_PNG_ITEM_RID)),
        transformation: {
          $image: {
            $encoding: 'png',
            $operations: [
              { $crop: { $xOffset: 0, $yOffset: 0, $width: 2, $height: 1 } },
              { $grayscale: {} },
            ],
          },
        },
      });
      assert.equal(awaited.headers.get('content-type'), 'image/png');
      const awaitedPng = Buffer.from(await awaited.arrayBuffer());
      assert.equal(awaitedPng.readUInt32BE(16), 2);
      assert.equal(awaitedPng.readUInt32BE(20), 1);

      // 1c. Email -> text transform
      const emailJob = await MediaSets.transform(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_EMAIL_ITEM_RID,
        {
          transformation: {
            type: 'emailToText',
            operation: { type: 'getEmailBody', outputFormat: 'TEXT' },
          },
        },
        { preview: true },
      );
      assert.equal(emailJob.status, 'SUCCESSFUL');
      const emailResult = await MediaSets.getResult(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_EMAIL_ITEM_RID,
        emailJob.jobId,
        { preview: true },
      );
      assert.equal(emailResult.headers.get('content-type'), 'text/plain; charset=utf-8');
      assert.match(await emailResult.text(), /Hello from deterministic parity email\./);

      // 1d. Spreadsheet CSV -> JSON transform
      const csvJob = await MediaSets.transform(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_CSV_ITEM_RID,
        {
          transformation: {
            type: 'spreadsheetToText',
            operation: { type: 'convertSheetToJson', sheetName: 'Sheet1' },
          },
        },
        { preview: true },
      );
      assert.equal(csvJob.status, 'SUCCESSFUL');
      const csvResult = await MediaSets.getResult(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_CSV_ITEM_RID,
        csvJob.jobId,
        { preview: true },
      );
      assert.equal(csvResult.headers.get('content-type'), 'application/json');
      const csvPayload = await csvResult.json();
      assert.deepEqual(csvPayload, {
        table: [['item', 'qty'], ['apple', '3'], ['pear', '7']],
        merged_cells: [],
      });

      // 1e. PDF -> documentToText (getPdfPageDimensions) & documentToDocument (slicePdfRange)
      const pdfDimsJob = await MediaSets.transform(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_PDF_ITEM_RID,
        {
          transformation: {
            type: 'documentToText',
            operation: { type: 'getPdfPageDimensions' },
          },
        },
        { preview: true },
      );
      assert.equal(pdfDimsJob.status, 'SUCCESSFUL');
      const pdfDimsRes = await MediaSets.getResult(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_PDF_ITEM_RID,
        pdfDimsJob.jobId,
        { preview: true },
      );
      assert.equal(pdfDimsRes.headers.get('content-type'), 'application/json');
      const pdfDims = await pdfDimsRes.json();
      assert.deepEqual(pdfDims, [{ width: 200, height: 300 }, { width: 400, height: 500 }]);

      const pdfSliceJob = await MediaSets.transform(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_PDF_ITEM_RID,
        {
          transformation: {
            type: 'documentToDocument',
            encoding: { type: 'pdf' },
            operation: { type: 'slicePdfRange', startPageInclusive: 1, endPageExclusive: 2 },
          },
        },
        { preview: true },
      );
      assert.equal(pdfSliceJob.status, 'SUCCESSFUL');
      const pdfSliceRes = await MediaSets.getResult(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_PDF_ITEM_RID,
        pdfSliceJob.jobId,
        { preview: true },
      );
      assert.equal(pdfSliceRes.headers.get('content-type'), 'application/pdf');
      const slicedPdf = await PDFDocument.load(new Uint8Array(await pdfSliceRes.arrayBuffer()));
      assert.equal(slicedPdf.getPageCount(), 1);
      assert.deepEqual(slicedPdf.getPage(0).getSize(), { width: 400, height: 500 });

      // 1f. Failed transformation job lifecycle (corrupt PNG -> FAILED -> getStatus=FAILED -> getResult=400)
      const failedJob = await MediaSets.transform(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_CORRUPT_PNG_ITEM_RID,
        {
          transformation: {
            type: 'image',
            encoding: { type: 'png' },
            operations: [{ type: 'grayscale' }],
          },
        },
        { preview: true },
      );
      assert.equal(failedJob.status, 'FAILED');
      const failedStatus = await MediaSets.getStatus(
        platform,
        PARITY_MEDIA_SET_RID,
        PARITY_CORRUPT_PNG_ITEM_RID,
        failedJob.jobId,
        { preview: true },
      );
      assert.deepEqual(failedStatus, { jobId: failedJob.jobId, status: 'FAILED' });
      await assert.rejects(
        MediaSets.getResult(
          platform,
          PARITY_MEDIA_SET_RID,
          PARITY_CORRUPT_PNG_ITEM_RID,
          failedJob.jobId,
          { preview: true },
        ),
        {
          statusCode: 400,
          errorName: 'TransformationJobNotSuccessful',
          parameters: { transformationJobId: failedJob.jobId },
        },
      );
      await assert.rejects(
        client(transformAndWait).transformAndWait({
          media: internalPkg.createMediaFromReference(client, mediaReferenceFor(PARITY_CORRUPT_PNG_ITEM_RID)),
          transformation: { $image: { $encoding: 'png', $operations: [{ $grayscale: {} }] } },
        }),
        (err: unknown) => err instanceof Error && err.name === 'MediaTransformationFailedError',
      );

      // 1g. Media Transforms error contracts: preview required, unknown query, bad JSON, unsupported, cross-item & missing jobId
      const pngTransformPath = `/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transform`;
      const missingPreviewStart = await authed(pngTransformPath, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transformation: { type: 'image', encoding: { type: 'png' }, operations: [{ type: 'grayscale' }] } }),
      });
      assert.equal(missingPreviewStart.status, 400);
      assert.equal((await missingPreviewStart.json()).errorName, 'PreviewModeRequired');

      const previewFalseStart = await authed(pngTransformPath + '?preview=false', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transformation: { type: 'image', encoding: { type: 'png' }, operations: [{ type: 'grayscale' }] } }),
      });
      assert.equal(previewFalseStart.status, 400);
      assert.equal((await previewFalseStart.json()).errorName, 'PreviewModeRequired');

      const extraQueryStart = await authed(pngTransformPath + '?preview=true&bogus=1', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transformation: { type: 'image', encoding: { type: 'png' }, operations: [{ type: 'grayscale' }] } }),
      });
      assert.equal(extraQueryStart.status, 400);
      assert.equal((await extraQueryStart.json()).errorName, 'InvalidStreamingExecuteQueryRequest');

      const badJsonStart = await authed(pngTransformPath + '?preview=true', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not-json',
      });
      assert.equal(badJsonStart.status, 400);
      assert.equal((await badJsonStart.json()).errorName, 'InvalidArgument');

      const unsupportedStart = await authed(pngTransformPath + '?preview=true', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transformation: { type: 'audioToText', operation: { type: 'transcribe' } } }),
      });
      assert.equal(unsupportedStart.status, 400);
      assert.equal((await unsupportedStart.json()).errorName, 'UnsupportedMediaTransformation');

      const wrongMediaTypeStart = await authed(pngTransformPath + '?preview=true', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ transformation: { type: 'emailToText', operation: { type: 'getEmailBody', outputFormat: 'TEXT' } } }),
      });
      assert.equal(wrongMediaTypeStart.status, 400);
      assert.equal((await wrongMediaTypeStart.json()).errorName, 'UnsupportedMediaTransformation');

      const missingItemStart = await authed(
        `/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_MISSING_ITEM_RID}/transform?preview=true`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ transformation: { type: 'image', encoding: { type: 'png' }, operations: [{ type: 'grayscale' }] } }),
        },
      );
      assert.equal(missingItemStart.status, 404);
      assert.equal((await missingItemStart.json()).errorName, 'MediaItemNotFound');

      const missingJobId = '00000000-0000-0000-0000-000000000000';
      await assert.rejects(
        MediaSets.getStatus(platform, PARITY_MEDIA_SET_RID, PARITY_PNG_ITEM_RID, missingJobId, { preview: true }),
        { statusCode: 404, errorName: 'TransformationJobNotFound', parameters: { transformationJobId: missingJobId } },
      );
      await assert.rejects(
        MediaSets.getStatus(platform, PARITY_MEDIA_SET_RID, PARITY_PNG_ITEM_RID, 'not-a-uuid', { preview: true }),
        { statusCode: 404, errorName: 'TransformationJobNotFound', parameters: { transformationJobId: 'not-a-uuid' } },
      );
      // Cross-item isolation: job created for PNG item cannot be read via EMAIL item
      await assert.rejects(
        MediaSets.getStatus(platform, PARITY_MEDIA_SET_RID, PARITY_EMAIL_ITEM_RID, cropJob.jobId, { preview: true }),
        { statusCode: 404, errorName: 'TransformationJobNotFound', parameters: { transformationJobId: cropJob.jobId } },
      );
      await assert.rejects(
        MediaSets.getResult(platform, PARITY_MEDIA_SET_RID, PARITY_EMAIL_ITEM_RID, cropJob.jobId, { preview: true }),
        { statusCode: 404, errorName: 'TransformationJobNotFound', parameters: { transformationJobId: cropJob.jobId } },
      );
      const missingPreviewStatus = await authed(
        `/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transformationJobs/${cropJob.jobId}`,
      );
      assert.equal(missingPreviewStatus.status, 400);
      assert.equal((await missingPreviewStatus.json()).errorName, 'PreviewModeRequired');

      const missingPreviewResult = await authed(
        `/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transformationJobs/${cropJob.jobId}/result`,
      );
      assert.equal(missingPreviewResult.status, 400);
      assert.equal((await missingPreviewResult.json()).errorName, 'PreviewModeRequired');

      // ReadToken header must be rejected on transform routes (only Token is valid)
      const readTokenRejected = await authed(pngTransformPath + '?preview=true', {
        method: 'POST',
        headers: { 'content-type': 'application/json', readtoken: 'unexpected-read-token' },
        body: JSON.stringify({ transformation: { type: 'image', encoding: { type: 'png' }, operations: [{ type: 'grayscale' }] } }),
      });
      assert.equal(readTokenRejected.status, 403);
      assert.equal((await readTokenRejected.json()).errorName, 'PermissionDenied');

      // =========================================================================
      // 2. LLM OpenAI Proxy (2 operations: chat/completions & embeddings)
      // =========================================================================

      const postJson = (path: string, body: unknown, extraHeaders: Record<string, string> = {}) =>
        authed(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...extraHeaders },
          body: JSON.stringify(body),
        });

      // 2a. POST /api/v2/llm/proxy/openai/v1/chat/completions (non-streaming JSON)
      const chatRes = await postJson(
        CHAT_COMPLETIONS_PATH,
        {
          model: PROXY_CHAT_MODEL,
          messages: [{ role: 'user', content: 'deterministic parity hello' }],
          temperature: 0,
        },
        {
          attribution: PROXY_ATTRIBUTION_RID,
          traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
          tracestate: 'congo=t61rcWkgMzE',
          'x-palantir-session-id': 'parity-session-1',
          cookie: 'client-only=strip-me',
        },
      );
      assert.equal(chatRes.status, 200);
      assert.equal(chatRes.headers.get('content-type'), 'application/json');
      assert.match(chatRes.headers.get('cache-control') ?? '', /no-store/);
      const chatBody = await chatRes.json();
      assert.equal(chatBody.object, 'chat.completion');
      assert.equal(chatBody.model, PROXY_CHAT_UPSTREAM_MODEL);
      assert.equal(chatBody.choices[0].message.role, 'assistant');
      assert.equal(
        chatBody.choices[0].message.content,
        `Offline proxy reply (${PROXY_CHAT_UPSTREAM_MODEL}): deterministic parity hello`,
      );
      assert.equal(chatBody.usage.total_tokens, chatBody.usage.prompt_tokens + chatBody.usage.completion_tokens);

      // 2b. POST /api/v2/llm/proxy/openai/v1/chat/completions (streaming SSE + tools + usage)
      const streamRes = await postJson(
        CHAT_COMPLETIONS_PATH,
        {
          model: PROXY_CHAT_MODEL,
          messages: [{ role: 'user', content: 'stream parity' }],
          tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }],
          stream: true,
          stream_options: { include_usage: true },
        },
        { attribution: PROXY_ATTRIBUTION_RID },
      );
      assert.equal(streamRes.status, 200);
      assert.equal(streamRes.headers.get('content-type'), 'text/event-stream');
      assert.match(streamRes.headers.get('cache-control') ?? '', /no-store/);
      const sseText = await streamRes.text();
      assert.match(sseText, /"object":"chat\.completion\.chunk"/);
      assert.match(sseText, /"total_tokens":/);
      assert.ok(sseText.endsWith('data: [DONE]\n\n'));

      // 2c. Chat Completions upstream status/error forwarding & validation contracts
      const chatThrottle = await postJson(CHAT_COMPLETIONS_PATH, {
        model: PROXY_CHAT_MODEL,
        messages: [{ role: 'user', content: 'fixture-throttle' }],
      });
      assert.equal(chatThrottle.status, 429);
      assert.equal(chatThrottle.headers.get('retry-after'), '17');
      assert.equal(chatThrottle.headers.get('set-cookie'), null);
      assert.equal(chatThrottle.headers.get('x-upstream-internal'), null);
      assert.equal((await chatThrottle.json()).error.type, 'rate_limit_error');

      const chatRedirect = await postJson(CHAT_COMPLETIONS_PATH, {
        model: PROXY_CHAT_MODEL,
        messages: [{ role: 'user', content: 'fixture-redirect' }],
      });
      assert.equal(chatRedirect.status, 502);
      assert.equal(chatRedirect.headers.get('location'), null);
      assert.equal((await chatRedirect.json()).errorName, 'LanguageModelServiceUnavailable');

      const chatWrongType = await postJson(CHAT_COMPLETIONS_PATH, {
        model: PROXY_CHAT_MODEL,
        messages: [{ role: 'user', content: 'fixture-wrong-type' }],
      });
      assert.equal(chatWrongType.status, 502);
      assert.equal((await chatWrongType.json()).errorName, 'LanguageModelServiceUnavailable');

      const chatMissingModel = await postJson(CHAT_COMPLETIONS_PATH, {
        model: 'missing-model',
        messages: [{ role: 'user', content: 'hi' }],
      });
      assert.equal(chatMissingModel.status, 404);
      assert.equal((await chatMissingModel.json()).errorName, 'LanguageModelNotFound');

      const chatBadAttribution = await postJson(
        CHAT_COMPLETIONS_PATH,
        { model: PROXY_CHAT_MODEL, messages: [{ role: 'user', content: 'hi' }] },
        { attribution: 'ri.compass.main.project.unauthorized' },
      );
      assert.equal(chatBadAttribution.status, 403);
      assert.equal((await chatBadAttribution.json()).errorName, 'ChatCompletionPermissionDenied');

      const chatLongSession = await postJson(
        CHAT_COMPLETIONS_PATH,
        { model: PROXY_CHAT_MODEL, messages: [{ role: 'user', content: 'hi' }] },
        { 'x-palantir-session-id': 'x'.repeat(256) },
      );
      assert.equal(chatLongSession.status, 400);
      assert.equal((await chatLongSession.json()).errorName, 'InvalidLanguageModelSessionId');

      const chatQueryParam = await postJson(CHAT_COMPLETIONS_PATH + '?preview=true', {
        model: PROXY_CHAT_MODEL,
        messages: [{ role: 'user', content: 'hi' }],
      });
      assert.equal(chatQueryParam.status, 400);
      assert.equal((await chatQueryParam.json()).errorName, 'InvalidChatCompletionRequest');

      const chatWrongCt = await authed(CHAT_COMPLETIONS_PATH, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: '{}',
      });
      assert.equal(chatWrongCt.status, 415);
      assert.equal((await chatWrongCt.json()).errorName, 'InvalidChatCompletionContentType');

      const chatBadStream = await postJson(CHAT_COMPLETIONS_PATH, {
        model: PROXY_CHAT_MODEL,
        messages: [{ role: 'user', content: 'hi' }],
        stream: 'true',
      });
      assert.equal(chatBadStream.status, 400);
      assert.equal((await chatBadStream.json()).errorName, 'InvalidChatCompletionRequest');

      // 2d. POST /api/v2/llm/proxy/openai/v1/embeddings (single string + batch float + base64)
      const embedSingle = await postJson(
        EMBEDDINGS_PATH,
        { model: PROXY_EMBEDDING_MODEL, input: 'deterministic vector input' },
        {
          attribution: PROXY_ATTRIBUTION_RID,
          'x-palantir-session-id': 'parity-embed-session',
          cookie: 'client-only=strip-me',
        },
      );
      assert.equal(embedSingle.status, 200);
      assert.equal(embedSingle.headers.get('content-type'), 'application/json');
      assert.match(embedSingle.headers.get('cache-control') ?? '', /no-store/);
      const embedSingleBody = await embedSingle.json();
      assert.equal(embedSingleBody.object, 'list');
      assert.equal(embedSingleBody.model, PROXY_EMBEDDING_UPSTREAM_MODEL);
      assert.equal(embedSingleBody.data.length, 1);
      assert.equal(embedSingleBody.data[0].object, 'embedding');
      assert.equal(embedSingleBody.data[0].index, 0);
      assert.equal(embedSingleBody.data[0].embedding.length, 16);

      const embedBatch = await postJson(EMBEDDINGS_PATH, {
        model: PROXY_EMBEDDING_MODEL,
        input: ['alpha item', 'beta item'],
        dimensions: 8,
      });
      assert.equal(embedBatch.status, 200);
      const embedBatchBody = await embedBatch.json();
      assert.equal(embedBatchBody.data.length, 2);
      assert.equal(embedBatchBody.data[0].embedding.length, 8);
      assert.equal(embedBatchBody.data[1].embedding.length, 8);
      assert.notDeepEqual(embedBatchBody.data[0].embedding, embedBatchBody.data[1].embedding);

      const embedBase64 = await postJson(EMBEDDINGS_PATH, {
        model: PROXY_EMBEDDING_MODEL,
        input: 'base64 vector input',
        dimensions: 4,
        encoding_format: 'base64',
      });
      assert.equal(embedBase64.status, 200);
      const embedBase64Body = await embedBase64.json();
      assert.equal(typeof embedBase64Body.data[0].embedding, 'string');
      assert.equal(Buffer.from(embedBase64Body.data[0].embedding, 'base64').byteLength, 16);

      // 2e. Embeddings upstream forwarding & validation contracts
      const embedThrottle = await postJson(EMBEDDINGS_PATH, {
        model: PROXY_EMBEDDING_MODEL,
        input: 'fixture-throttle',
      });
      assert.equal(embedThrottle.status, 429);
      assert.equal(embedThrottle.headers.get('retry-after'), '17');
      assert.equal(embedThrottle.headers.get('set-cookie'), null);
      assert.equal((await embedThrottle.json()).error.type, 'rate_limit_error');

      const embedRedirect = await postJson(EMBEDDINGS_PATH, {
        model: PROXY_EMBEDDING_MODEL,
        input: 'fixture-redirect',
      });
      assert.equal(embedRedirect.status, 502);
      assert.equal(embedRedirect.headers.get('location'), null);
      assert.equal((await embedRedirect.json()).errorName, 'LanguageModelServiceUnavailable');

      const embedWrongType = await postJson(EMBEDDINGS_PATH, {
        model: PROXY_EMBEDDING_MODEL,
        input: 'fixture-wrong-type',
      });
      assert.equal(embedWrongType.status, 502);
      assert.equal((await embedWrongType.json()).errorName, 'LanguageModelServiceUnavailable');

      const embedMissingModel = await postJson(EMBEDDINGS_PATH, {
        model: 'missing-embedding-model',
        input: 'hello',
      });
      assert.equal(embedMissingModel.status, 404);
      assert.equal((await embedMissingModel.json()).errorName, 'LanguageModelNotFound');

      const embedBadAttribution = await postJson(
        EMBEDDINGS_PATH,
        { model: PROXY_EMBEDDING_MODEL, input: 'hello' },
        { attribution: 'ri.compass.main.project.unauthorized' },
      );
      assert.equal(embedBadAttribution.status, 403);
      assert.equal((await embedBadAttribution.json()).errorName, 'PermissionDenied');

      const embedLongSession = await postJson(
        EMBEDDINGS_PATH,
        { model: PROXY_EMBEDDING_MODEL, input: 'hello' },
        { 'x-palantir-session-id': 'y'.repeat(256) },
      );
      assert.equal(embedLongSession.status, 400);
      assert.equal((await embedLongSession.json()).errorName, 'InvalidLanguageModelSessionId');

      const embedQueryParam = await postJson(EMBEDDINGS_PATH + '?preview=true', {
        model: PROXY_EMBEDDING_MODEL,
        input: 'hello',
      });
      assert.equal(embedQueryParam.status, 400);
      assert.equal((await embedQueryParam.json()).errorName, 'InvalidEmbeddingRequest');

      const embedWrongCt = await authed(EMBEDDINGS_PATH, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: '{}',
      });
      assert.equal(embedWrongCt.status, 415);
      assert.equal((await embedWrongCt.json()).errorName, 'InvalidEmbeddingContentType');

      const embedStreamRejected = await postJson(EMBEDDINGS_PATH, {
        model: PROXY_EMBEDDING_MODEL,
        input: 'hello',
        stream: true,
      });
      assert.equal(embedStreamRejected.status, 400);
      assert.equal((await embedStreamRejected.json()).errorName, 'InvalidEmbeddingRequest');

      const embedBadInput = await postJson(EMBEDDINGS_PATH, {
        model: PROXY_EMBEDDING_MODEL,
        input: 12345,
      });
      assert.equal(embedBadInput.status, 400);
      assert.equal((await embedBadInput.json()).errorName, 'InvalidEmbeddingRequest');

      // =========================================================================
      // 3. Method Validation (405 + Allow) & Auth (401) across all 5 endpoints
      // =========================================================================
      const statusPath = `/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transformationJobs/${cropJob.jobId}?preview=true`;
      const resultPath = `/api/v2/mediasets/${PARITY_MEDIA_SET_RID}/items/${PARITY_PNG_ITEM_RID}/transformationJobs/${cropJob.jobId}/result?preview=true`;

      for (const [method, path, expectedAllow] of [
        ['GET', pngTransformPath + '?preview=true', 'POST'],
        ['POST', statusPath, 'GET'],
        ['POST', resultPath, 'GET'],
        ['GET', CHAT_COMPLETIONS_PATH, 'POST'],
        ['GET', EMBEDDINGS_PATH, 'POST'],
      ] as const) {
        const res = await authed(path, { method });
        assert.equal(res.status, 405, `${method} ${path}`);
        assert.equal(res.headers.get('allow'), expectedAllow, `Allow header for ${method} ${path}`);
        assert.equal((await res.json()).errorName, 'MethodNotAllowed');
      }

      for (const [method, path] of [
        ['POST', pngTransformPath + '?preview=true'],
        ['GET', statusPath],
        ['GET', resultPath],
        ['POST', CHAT_COMPLETIONS_PATH],
        ['POST', EMBEDDINGS_PATH],
      ] as const) {
        const missingAuth = await raw(path, { method });
        assert.equal(missingAuth.status, 401, `missing auth ${method} ${path}`);
        assert.equal((await missingAuth.json()).errorName, 'MissingCredentials');

        const badAuth = await raw(path, {
          method,
          headers: { authorization: 'Bearer invalid-token' },
        });
        assert.equal(badAuth.status, 401, `bad auth ${method} ${path}`);
        assert.equal((await badAuth.json()).errorName, 'Default:Unauthorized');
      }

      const result = summary();
      assert.ok(result.calls >= 65, `expected >= 65 calls, got ${result.calls}`);
      if (reference.length) {
        assert.equal(result.observations.length, reference.length);
        result.observations.forEach((entry, i) => assert.equal(entry, reference[i], `request ${i}`));
      } else {
        reference.push(...result.observations);
      }
      sub.diagnostic('OSDK_PLATFORM_OBSERVED ' + JSON.stringify({
        version,
        suite: 'media_transforms_llm_proxy',
        calls: result.calls,
        counts: result.counts,
        digest: result.digest,
      }));
    });
  }
}
