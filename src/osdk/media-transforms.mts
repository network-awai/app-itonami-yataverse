// Foundry Media Transforms v2 (/api/v2/mediasets/{mediaSetRid}/items/{mediaItemRid}/transform,
// .../transformationJobs/{transformationJobId}, and .../transformationJobs/{transformationJobId}/result)
// pure route and contract helpers shared by Node and workerd (zero worker/src imports).

export const MEDIA_TRANSFORM_SCOPE = 'api:mediasets-transform';

const transformPath = /^\/api\/v2\/mediasets\/([^/]+)\/items\/([^/]+)\/(?:transform|transformationJobs\/([^/]+)(?:\/(result))?)$/;

export type MediaTransformRoute = {
  item: string[];
  jobId?: string;
  result: boolean;
};

export function mediaTransformRoute(path: string): MediaTransformRoute | undefined {
  const match = transformPath.exec(path);
  if (match) return { item: [match[1], match[2]], jobId: match[3], result: match[4] === 'result' };
}

export function mediaTransformAllowedMethods(route: MediaTransformRoute): readonly ['POST'] | readonly ['GET'] {
  return route.jobId === undefined ? ['POST'] : ['GET'];
}

export function mediaTransformPermissionErrorName(
  route: MediaTransformRoute,
): 'TransformMediaItemPermissionDenied' | 'GetTransformationJobStatusPermissionDenied' | 'GetTransformationJobResultPermissionDenied' {
  if (route.jobId === undefined) return 'TransformMediaItemPermissionDenied';
  return route.result ? 'GetTransformationJobResultPermissionDenied' : 'GetTransformationJobStatusPermissionDenied';
}
