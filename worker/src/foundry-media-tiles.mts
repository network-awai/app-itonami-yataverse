import type { PublicMediaItem } from '../../src/osdk/media-references.mts';
import { StoreError } from '../../src/osdk/store.mts';
import { decodeMapImage, TIFF_MEDIA_TYPE } from './foundry-media-image-pdf.mts';
import { encodeRaster } from './foundry-media-raster.mts';

const extent = Math.PI * 6378137;
const size = 256;
const maxzoom = 22;
const latitude = (y: number) => Math.atan(Math.sinh(y * Math.PI)) * 180 / Math.PI;

// Classic GeoTIFF, north-up PixelIsArea with one scale and tie point.
// Never infer a location from a file name or assume an untagged image covers the world.
async function geoRaster(item: PublicMediaItem) {
  if (item.mediaType !== TIFF_MEDIA_TYPE || item.bytes.length > 20_000_000) return;
  const page = await decodeMapImage(item.bytes);
  const fields = page.fields;
  const values = (tag: number) => {
    const raw: unknown = fields.get(tag);
    return raw instanceof Uint16Array || raw instanceof Float64Array || Array.isArray(raw) ? Array.from<number>(raw) : [];
  };
  const keys = values(34735), scale = values(33550), tie = values(33922);
  if (fields.has(34264) || fields.has(42113) || (fields.get(274) ?? 1) !== 1
      || keys[0] !== 1 || keys[1] !== 1 || keys.length !== 4 + 4 * keys[3]
      || scale.length !== 3 || tie.length !== 6 || ![...scale, ...tie].every(Number.isFinite)
      || scale[0] <= 0 || scale[1] <= 0) return;
  const codes = new Map<number, number>();
  for (let i = 4; i < keys.length; i += 4) {
    if (![1024, 1025, 2048, 3072, 3076, 2054].includes(keys[i])) continue;
    if (keys[i + 1] !== 0 || keys[i + 2] !== 1 || codes.has(keys[i])) return;
    codes.set(keys[i], keys[i + 3]);
  }
  if (codes.get(1025) !== 1) return;
  const projected = codes.get(1024) === 1 && codes.get(3072) === 3857 && (codes.get(3076) ?? 9001) === 9001;
  const geographic = codes.get(1024) === 2 && codes.get(2048) === 4326 && (codes.get(2054) ?? 9102) === 9102;
  if (!projected && !geographic) return;
  const west = tie[3] - tie[0] * scale[0], north = tie[4] + tie[1] * scale[1];
  const east = west + page.width * scale[0], south = north - page.height * scale[1];
  const xLimit = projected ? extent : 180, yLimit = projected ? extent : 90;
  if (!(west < east && south < north) || west < -xLimit - 1e-7 || east > xLimit + 1e-7
      || south < -yLimit - 1e-7 || north > yLimit + 1e-7) return;
  const lat = (v: number) => projected ? latitude(v / extent) : Math.min(latitude(1), Math.max(latitude(-1), v));
  if (lat(south) >= lat(north)) return;
  const bounds = [Math.max(-180, west / xLimit * 180), lat(south), Math.min(180, east / xLimit * 180), lat(north)];
  return { page, bounds, column: (x: number) => Math.floor((x * xLimit - west) / scale[0]),
    row: (y: number) => Math.floor((north - (projected ? y * extent : latitude(y))) / scale[1]) };
}

export async function serveMediaTiles(item: PublicMediaItem, representation: string, request: Request) {
  const url = new URL(request.url);
  if (url.searchParams.get('preview') !== 'true') throw new StoreError(400, 'INVALID_ARGUMENT', 'PreviewModeRequired');
  const manifest = representation === 'tiles.json';
  const parts = representation.split('/').slice(1);
  const [z, x, y] = parts.map(Number);
  if (!manifest && (parts.length !== 3 || !parts.every(v => /^(0|[1-9][0-9]{0,7})$/.test(v))
      || z > maxzoom || x >= 2 ** z || y >= 2 ** z)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidTilePath', {
      zoom: parts[0] ?? '', xCoordinate: parts[1] ?? '', yCoordinate: parts[2] ?? '',
    });
  }
  const source = await geoRaster(item).catch(() => undefined);
  if (!source) {
    if (manifest) throw new StoreError(404, 'NOT_FOUND', 'TileJsonUnavailable', {
      mediaSetRid: item.mediaSetRid, mediaItemRid: item.mediaItemRid,
    });
    throw new StoreError(400, 'INVALID_ARGUMENT', 'TransformationUnavailable');
  }
  const headers = { 'cache-control': 'private, no-store' };
  if (manifest) {
    const template = url.origin + url.pathname.slice(0, -'tiles.json'.length) + 'tiles/{z}/{x}/{y}?preview=true';
    return Response.json({ tilejson: '3.0.0', scheme: 'xyz', tiles: [template],
      bounds: source.bounds, minzoom: 0, maxzoom }, { headers });
  }
  const { page, column, row } = source;
  const { width, height, samplesPerPixel: channels } = page;
  const pixels = new Uint8Array(size * size * 4);
  const span = 2 / (2 ** z * size);
  const cols = Array.from({ length: size }, (_, i) => column((x * size + i + 0.5) * span - 1));
  let visible = false;
  for (let v = 0; v < size; v++) {
    const j = row(1 - (y * size + v + 0.5) * span);
    if (j < 0 || j >= height) continue;
    for (let u = 0; u < size; u++) {
      const i = cols[u];
      if (i < 0 || i >= width) continue;
      const src = (j * width + i) * channels, dst = (v * size + u) * 4;
      for (let c = 0; c < 3; c++) pixels[dst + c] = page.data[src + (channels < 3 ? 0 : c)];
      pixels[dst + 3] = channels % 2 ? 255 : page.data[src + channels - 1];
      if (pixels[dst + 3]) visible = true;
    }
  }
  if (!visible) return new Response(null, { status: 204, headers });
  return new Response(encodeRaster({ width: size, height: size, channels: 4, data: pixels }, 'png'),
    { headers: { ...headers, 'content-type': 'image/png' } });
}
