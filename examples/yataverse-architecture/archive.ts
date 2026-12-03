import { createClient } from '@osdk/client';
import archive from '@yataverse/architecture-data';

const virtualOrigin = 'https://catalog.invalid';
const api = `/api/v2/ontologies/${archive.ontology.rid}`;

async function fetchArchive(input: RequestInfo | URL, init?: RequestInit) {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.origin !== virtualOrigin || !url.pathname.startsWith(api + '/')) {
    return Response.json({ errorCode: 'NOT_FOUND' }, { status: 404 });
  }

  const suffix = url.pathname.slice(api.length);
  const metadataRoute = /^\/objectTypes\/([a-zA-Z]+)\/fullMetadata$/.exec(suffix);
  if (request.method === 'GET' && metadataRoute && (!url.search || url.search === '?preview=true')) {
    const metadata = Object.hasOwn(archive.objectTypes, metadataRoute[1]) && archive.objectTypes[metadataRoute[1]];
    if (metadata) return Response.json(metadata);
  }
  if (request.method === 'POST' && !url.search && suffix === '/objectSets/loadObjects') {
    const { objectSet, orderBy, pageToken } = await request.json();
    // useOsdkObjects expresses an unfiltered set as an empty conjunction.
    const all = objectSet?.type === 'filter' && objectSet.where?.type === 'and'
      && Array.isArray(objectSet.where.value) && objectSet.where.value.length === 0;
    const base = all ? objectSet.objectSet : objectSet;
    const name = base?.objectType;
    if (base?.type === 'base' && !orderBy && !pageToken && Object.hasOwn(archive.objects, name)) {
      return Response.json(archive.objects[name]);
    }
  }
  return Response.json({ errorCode: 'NOT_FOUND' }, { status: 404 });
}

export const client = createClient(virtualOrigin, archive.ontology.rid, async () => 'embedded-catalog', undefined, fetchArchive);
export const revision = archive.revision;
export const basisCid = archive.basisCid;
export const readback = archive.readback;
