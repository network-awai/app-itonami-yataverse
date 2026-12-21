// AWAI-4649: YataversePlatformAdapter — the single platform boundary of the
// shared @osdk/react SPA. Pure and deterministic so node --test can exercise
// web, tauri-android and tauri-desktop detection without a DOM.

export type YataversePlatformKind = 'web' | 'tauri-android' | 'tauri-desktop';
export type YataverseRoutingMode = 'history' | 'hash';

export interface YataverseStorageCapabilities {
  readonly hasNativeKeystore: boolean;
  readonly hasWnfsSync: boolean;
  readonly hasPrivateOntology: boolean;
}

export interface YataverseConsentBridge {
  /** Broker-compatible consent request. Denied consent must make 0 network calls. */
  requestConsent: (operation: string) => Promise<boolean>;
  fetchWithConsent: (input: string, init?: RequestInit) => Promise<Response>;
}

export interface YataverseFileBridge {
  readonly supported: boolean;
  pickFile: () => Promise<{ name: string; bytes: Uint8Array } | null>;
  saveFile: (name: string, bytes: Uint8Array) => Promise<boolean>;
}

export interface YataversePlatformAdapter {
  readonly kind: YataversePlatformKind;
  readonly label: string;
  readonly apiBaseUrl: string;
  readonly routingMode: YataverseRoutingMode;
  readonly storage: YataverseStorageCapabilities;
  readonly consent: YataverseConsentBridge;
  readonly files: YataverseFileBridge;
}

export interface PlatformDetectionEnv {
  readonly protocol?: string;
  readonly hostname?: string;
  readonly userAgent?: string;
  readonly hasTauriInternals?: boolean;
  readonly hasTauriCore?: boolean;
  readonly androidWindow?: boolean;
}

export const DEFAULT_TAURI_API_BASE_URL = 'https://yataverse.com' as const;

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]); const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  if (host.includes(':')) {
    const lower = host.toLowerCase();
    if (lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
  }
  return false;
}

/** SSRF fail-closed validation of an apiBaseUrl. Same-origin empty string is allowed. */
export function validateApiBaseUrl(apiBaseUrl: string): string {
  const trimmed = apiBaseUrl.trim();
  if (trimmed === '') return '';
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { throw new Error('apiBaseUrl must be a valid URL'); }
  if (parsed.protocol !== 'https:') throw new Error('apiBaseUrl must use https: (SSRF fail-closed)');
  if (parsed.username || parsed.password) throw new Error('apiBaseUrl must not embed credentials');
  if (parsed.search || parsed.hash) throw new Error('apiBaseUrl must not carry query or fragment');
  if (isPrivateOrLoopbackHost(parsed.hostname)) throw new Error('apiBaseUrl host is private or loopback (SSRF fail-closed)');
  if (!parsed.hostname.includes('.')) throw new Error('apiBaseUrl host must be a public FQDN');
  return parsed.origin;
}

export function detectPlatformKind(env: PlatformDetectionEnv = {}): YataversePlatformKind {
  const protocol = (env.protocol ?? '').toLowerCase();
  const ua = (env.userAgent ?? '').toLowerCase();
  const tauri = env.hasTauriInternals === true || env.hasTauriCore === true;
  const customProtocol = protocol === 'tauri:' || protocol === 'file:' || protocol === 'ipc:';
  const localhostTauri = (env.hostname ?? '') === 'tauri.localhost' || (env.hostname ?? '') === 'localhost';
  if (tauri || customProtocol || localhostTauri) {
    if (env.androidWindow === true || ua.includes('android')) return 'tauri-android';
    return 'tauri-desktop';
  }
  return 'web';
}

function unsupportedFiles(): YataverseFileBridge {
  return {
    supported: false,
    pickFile: async () => { throw new Error('file picking is not supported on this platform'); },
    saveFile: async () => { throw new Error('file saving is not supported on this platform'); },
  };
}

function deniedConsent(): YataverseConsentBridge {
  return {
    requestConsent: async () => false,
    fetchWithConsent: async () => { throw new Error('consent denied: 0 network requests made'); },
  };
}

export function createFailClosedAdapter(kind: YataversePlatformKind): YataversePlatformAdapter {
  if (kind === 'web') {
    return {
      kind, label: 'Web', apiBaseUrl: '', routingMode: 'history',
      storage: { hasNativeKeystore: false, hasWnfsSync: false, hasPrivateOntology: false },
      consent: deniedConsent(), files: unsupportedFiles(),
    };
  }
  return {
    kind,
    label: kind === 'tauri-android' ? 'Awai OS Tauri' : 'Desktop Tauri',
    apiBaseUrl: DEFAULT_TAURI_API_BASE_URL, routingMode: 'hash',
    storage: { hasNativeKeystore: true, hasWnfsSync: true, hasPrivateOntology: true },
    consent: deniedConsent(), files: unsupportedFiles(),
  };
}

export function detectPlatformAdapter(envInput?: PlatformDetectionEnv, apiBaseUrlOverride?: string): YataversePlatformAdapter {
  let env = envInput;
  if (env === undefined) {
    const w = globalThis as unknown as { window?: Record<string, unknown>; navigator?: { userAgent?: string } } | undefined;
    const win = w?.window as Record<string, unknown> | undefined;
    const loc = win?.location as { protocol?: string; hostname?: string } | undefined;
    env = {
      protocol: loc?.protocol,
      hostname: loc?.hostname,
      userAgent: w?.navigator?.userAgent,
      hasTauriInternals: !!(win && '__TAURI_INTERNALS__' in win),
      hasTauriCore: !!(win && '__TAURI__' in win),
    };
  }
  const kind = detectPlatformKind(env);
  const adapter = createFailClosedAdapter(kind);
  if (apiBaseUrlOverride !== undefined) {
    return { ...adapter, apiBaseUrl: validateApiBaseUrl(apiBaseUrlOverride) };
  }
  return { ...adapter, apiBaseUrl: validateApiBaseUrl(adapter.apiBaseUrl) };
}

export function readApiBaseUrl(adapter: YataversePlatformAdapter, path = ''): string {
  const base = adapter.apiBaseUrl;
  const suffix = path.startsWith('/') ? path : path ? '/' + path : '';
  return base + suffix;
}
