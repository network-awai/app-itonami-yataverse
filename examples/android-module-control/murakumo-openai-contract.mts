const reference = 'https://developers.openai.com/api/reference/resources/';
const baseUrl = 'https://api.murakumo.cloud/v1';

const routes = [
  { routeId: 'models.list', method: 'GET', path: '/models', status: 'public-route-unverified',
    semantics: 'Return an OpenAI list object containing the actual model IDs available to the caller.',
    kinetics: 'Return one JSON response.',
    dynamic: 'Model visibility follows token scope, the registry, and the enabled backends.',
    referenceUrl: reference + 'models/methods/list' },
  { routeId: 'chat.create', method: 'POST', path: '/chat/completions', status: 'gateway-source-observed',
    semantics: 'Preserve existing text chat clients and validate the requested model and messages.',
    kinetics: 'Return a chat completion or stream chat.completion.chunk events and terminate with [DONE].',
    dynamic: 'Expose backend-reported usage only and verify SSE behavior against the gateway.',
    referenceUrl: reference + 'chat/subresources/completions/methods/create' },
  { routeId: 'responses.create', method: 'POST', path: '/responses', status: 'proposed',
    semantics: 'Accept stateless text input and return a Responses object. Reject unsupported tools, state, and modalities.',
    kinetics: 'Start with synchronous JSON. Qualify typed lifecycle and text delta SSE events separately.',
    dynamic: 'Use the same text model registry as Chat Completions.',
    referenceUrl: reference + 'responses/methods/create' },
  { routeId: 'images.generate', method: 'POST', path: '/images/generations', status: 'gateway-source-observed',
    semantics: 'Generate one PNG with a compatible model and return created and data[].b64_json.',
    kinetics: 'Return a synchronous result. Keep asynchronous jobs on their existing API.',
    dynamic: 'Allow sizes and models from the registry and reject unsupported options explicitly.',
    referenceUrl: reference + 'images/methods/generate' },
  { routeId: 'videos.create', method: 'POST', path: '/videos', status: 'proposed',
    semantics: 'Accept SDK multipart form fields model, prompt, size and seconds and return a video job.',
    kinetics: 'Create once and return its server-issued video ID with a queued or in-progress status.',
    dynamic: 'Resolve model limits at submission and scope the resulting job to the caller.',
    referenceUrl: reference + 'videos/methods/create' },
  { routeId: 'videos.retrieve', method: 'GET', path: '/videos/{video_id}', status: 'proposed',
    semantics: 'Return the authorized video job and its status.',
    kinetics: 'Expose queued, in_progress, completed, and failed. Clients use bounded polling.',
    dynamic: 'Report backend progress when available and stable failure codes for failed jobs.',
    referenceUrl: reference + 'videos/methods/retrieve' },
  { routeId: 'videos.download', method: 'GET', path: '/videos/{video_id}/content', status: 'proposed',
    semantics: 'Return the completed video as binary video/mp4.',
    kinetics: 'Serve a completed artifact and expose errors for unavailable or expired content.',
    dynamic: 'Check the caller’s access to the job and record the verified artifact digest in acceptance.',
    referenceUrl: reference + 'videos/methods/download_content' },
];

export const murakumoOpenAiApiCatalog = {
  MurakumoOpenAiApiRoute: routes.map(route => ({ ...route, baseUrl })),
};
