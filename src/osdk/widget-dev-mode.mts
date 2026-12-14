// Foundry Widgets DevModeSettings (v1 & v2) contract shared by Node and workerd.
// Uses existing WebsiteStore persistence when available, or a caller-provided
// in-memory store (zero new Durable Objects).
import { StoreError } from './store.mts';
import type { WebsiteIO, WebsiteStore } from './website-versions.mts';
import type { WidgetSet } from './widget-releases.mts';

export type DevModeStatus = 'ENABLED' | 'PAUSED' | 'DISABLED';
export type ScriptType = 'DEFAULT' | 'MODULE';

export interface ScriptEntrypoint {
  filePath: string;
  scriptType: ScriptType;
}

export interface StylesheetEntrypoint {
  filePath: string;
}

export interface WidgetDevModeSettings {
  scriptEntrypoints: ScriptEntrypoint[];
  stylesheetEntrypoints: StylesheetEntrypoint[];
}

export interface WidgetSetDevModeSettings {
  baseHref: string;
  widgetSettings: Record<string, WidgetDevModeSettings>;
}

export interface DevModeSettings {
  status: DevModeStatus;
  widgetSetSettings: Record<string, WidgetSetDevModeSettings>;
}

export interface OntologySdkInputSpec {
  sdkPackageRid: string;
  sdkVersion: string;
}

export interface WidgetSetInputSpec {
  sdks: OntologySdkInputSpec[];
}

export interface WidgetDevModeSettingsV2 {
  name?: string;
  description?: string;
  scriptEntrypoints: ScriptEntrypoint[];
  stylesheetEntrypoints: StylesheetEntrypoint[];
}

export interface WidgetSetDevModeSettingsV2 {
  baseHref: string;
  inputSpec?: WidgetSetInputSpec;
  widgetSettings: Record<string, WidgetDevModeSettingsV2>;
}

export interface DevModeSnapshot {
  snapshotId: string;
  widgetSetSettings: Record<string, WidgetSetDevModeSettingsV2>;
}

export interface DevModeSettingsV2 {
  status: DevModeStatus;
  snapshot?: DevModeSnapshot;
}

export type DevModeRouteKind =
  | 'devModeEnable'
  | 'devModeSetWidgetSetById'
  | 'devModeV2Enable'
  | 'devModeV2SetWidgetSetManifest';

export type DevModeState = {
  v1?: DevModeSettings;
  v2?: DevModeSettingsV2;
};

const MAX_DEV_MODE_BODY_BYTES = 512 * 1024;
const MAX_WIDGET_SETTINGS_COUNT = 100;
const MAX_ENTRYPOINT_JS_COUNT = 20;
const MAX_ENTRYPOINT_CSS_COUNT = 20;
const WIDGET_ID_RE = /^[a-z][a-zA-Z0-9]{0,99}$/;
const RID_RE = /^ri\.[\w.-]+$/;
const SEMVER_CORE_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(value);
}

function validateBaseHref(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeBaseHref', {
      baseHref: typeof value === 'string' && value.length <= 256 ? value : null,
    });
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeBaseHref', { baseHref: value });
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
      || !LOCALHOST_HOSTS.has(parsed.hostname)
      || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeBaseHref', { baseHref: value });
  }
  return value;
}

function validateDevModeFilePath(value: unknown): string {
  const safeValue = typeof value === 'string' && value.length <= 256 ? value : null;
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeFilePath', {
      reason: 'File path must be a non-empty localhost URL with a file path',
      filePath: safeValue,
    });
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeFilePath', {
      reason: 'File path must be a valid localhost URL with an optional port and a file path',
      filePath: safeValue,
    });
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
      || !LOCALHOST_HOSTS.has(parsed.hostname)
      || parsed.username || parsed.password
      || !parsed.pathname || parsed.pathname === '/') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeFilePath', {
      reason: 'File path must be a valid localhost URL with an optional port and a file path',
      filePath: safeValue,
    });
  }
  return value;
}

function validateWidgetId(widgetId: string): void {
  if (!WIDGET_ID_RE.test(widgetId)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidWidgetId', {
      reason: 'Widget ID must be camelCase ASCII alphanumeric, not starting with a number, max 100 chars',
      widgetId: widgetId.length <= 128 ? widgetId : widgetId.slice(0, 128),
    });
  }
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

function formatUuidFromHex(hex: string): string {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function deriveWidgetRid(widgetSetRid: string, widgetId: string): Promise<string> {
  const hex = await sha256Hex(`widget-rid-v1\0${widgetSetRid}\0${widgetId}`);
  return `ri.widget.main.widget.${formatUuidFromHex(hex)}`;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + canonicalJson(v)).join(',') + '}';
  }
  return JSON.stringify(value);
}

async function computeSnapshotId(widgetSetSettings: Record<string, WidgetSetDevModeSettingsV2>): Promise<string> {
  const hex = await sha256Hex('dev-mode-snapshot-v2\0' + canonicalJson(widgetSetSettings));
  return `snapshot-${hex.slice(0, 32)}`;
}

export function createMemoryWebsiteStore<S>(): WebsiteStore<S> {
  const rows = new Map<string, { revision: string; payload: string }>();
  let seq = 0;
  return {
    async get(id) {
      const row = rows.get(id);
      if (!row) return undefined;
      return { revision: row.revision, state: JSON.parse(row.payload) as S };
    },
    async save(id, revision, state) {
      const current = rows.get(id);
      if (revision === null ? current !== undefined : current?.revision !== revision) return false;
      rows.set(id, { revision: `mem-${++seq}`, payload: JSON.stringify(state) });
      return true;
    },
  };
}

function parseScriptEntrypointsV1(raw: unknown): ScriptEntrypoint[] {
  if (!Array.isArray(raw)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  if (raw.length > MAX_ENTRYPOINT_JS_COUNT) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeEntrypointJsCount', {
      reason: `At most ${MAX_ENTRYPOINT_JS_COUNT} JavaScript entrypoints are allowed`,
      entrypointJsCount: raw.length,
    });
  }
  return raw.map(item => {
    if (!isPlainObject(item)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    const keys = Object.keys(item);
    if (keys.some(k => k !== 'filePath' && k !== 'scriptType')) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    if (item.scriptType !== 'DEFAULT' && item.scriptType !== 'MODULE') {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    return {
      filePath: validateDevModeFilePath(item.filePath),
      scriptType: item.scriptType,
    };
  });
}

function parseStylesheetEntrypointsV1(raw: unknown): StylesheetEntrypoint[] {
  if (!Array.isArray(raw)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  if (raw.length > MAX_ENTRYPOINT_CSS_COUNT) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeEntrypointCssCount', {
      reason: `At most ${MAX_ENTRYPOINT_CSS_COUNT} CSS entrypoints are allowed`,
      entrypointCssCount: raw.length,
    });
  }
  return raw.map(item => {
    if (!isPlainObject(item)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    const keys = Object.keys(item);
    if (keys.some(k => k !== 'filePath')) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    return { filePath: validateDevModeFilePath(item.filePath) };
  });
}

function invalidManifest(reason: string): never {
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidManifest', { reason, value: null });
}

function parseInputSpecV2(raw: unknown): WidgetSetInputSpec | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) invalidManifest('inputSpec must be an object');
  let rawSdks: unknown;
  if (raw.discovered !== undefined) {
    if (!isPlainObject(raw.discovered)) invalidManifest('inputSpec.discovered must be an object');
    rawSdks = raw.discovered.sdks;
  } else if (raw.sdks !== undefined) {
    rawSdks = raw.sdks;
  } else {
    return undefined;
  }
  if (!Array.isArray(rawSdks)) invalidManifest('inputSpec sdks must be an array');
  const sdks: OntologySdkInputSpec[] = rawSdks.map(entry => {
    if (!isPlainObject(entry)) invalidManifest('Invalid SDK entry in inputSpec');
    const sdkPackageRid = entry.sdkPackageRid ?? entry.rid;
    const sdkVersion = entry.sdkVersion ?? entry.version;
    if (typeof sdkPackageRid !== 'string' || !RID_RE.test(sdkPackageRid)) {
      invalidManifest('Invalid Ontology SDK package RID');
    }
    if (typeof sdkVersion !== 'string' || !SEMVER_CORE_RE.test(sdkVersion)) {
      invalidManifest('Invalid Ontology SDK version');
    }
    return { sdkPackageRid, sdkVersion };
  });
  return { sdks };
}

function parseManifestV2(raw: unknown): WidgetSetDevModeSettingsV2 {
  if (!isPlainObject(raw)) invalidManifest('Manifest must be a JSON object');
  if (raw.manifestVersion !== '1.0.0' || !isPlainObject(raw.devSettings)) {
    invalidManifest('Manifest requires manifestVersion "1.0.0" and devSettings object');
  }
  const { devSettings } = raw;
  const baseHref = validateBaseHref(devSettings.baseHref);
  if (!isPlainObject(devSettings.widgets)) {
    invalidManifest('devSettings.widgets must be an object');
  }
  const widgetEntries = Object.entries(devSettings.widgets);
  if (widgetEntries.length > MAX_WIDGET_SETTINGS_COUNT) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeWidgetSettingsCount', {
      reason: `At most ${MAX_WIDGET_SETTINGS_COUNT} widget settings are allowed`,
      widgetSettingsCount: widgetEntries.length,
    });
  }
  const widgetSettings: Record<string, WidgetDevModeSettingsV2> = {};
  for (const [key, entry] of widgetEntries) {
    validateWidgetId(key);
    if (!isPlainObject(entry)) invalidManifest(`Widget "${key}" configuration must be an object`);
    if (entry.id !== undefined) {
      if (typeof entry.id !== 'string') invalidManifest(`Widget "${key}" id must be a string`);
      validateWidgetId(entry.id);
      if (entry.id !== key) invalidManifest(`Widget "${key}" id does not match map key`);
    }
    if (entry.type !== undefined && entry.type !== 'workshopWidgetV1') {
      invalidManifest(`Widget "${key}" has unsupported type`);
    }
    let name: string | undefined;
    if (entry.name !== undefined) {
      if (!nonEmptyString(entry.name) || entry.name.length > 200) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidWidgetName', {
          reason: 'Widget name must be a non-empty string up to 200 characters',
          widgetName: typeof entry.name === 'string' ? entry.name.slice(0, 128) : null,
        });
      }
      name = entry.name;
    }
    let description: string | undefined;
    if (entry.description !== undefined) {
      if (typeof entry.description !== 'string' || entry.description.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(entry.description)) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidWidgetDescription', {
          reason: 'Widget description must be a string up to 2000 characters',
          widgetDescription: typeof entry.description === 'string' ? entry.description.slice(0, 128) : null,
        });
      }
      description = entry.description;
    }
    let scriptEntrypoints: ScriptEntrypoint[];
    if (entry.entrypointJs !== undefined) {
      if (!Array.isArray(entry.entrypointJs)) invalidManifest(`Widget "${key}" entrypointJs must be an array`);
      if (entry.entrypointJs.length > MAX_ENTRYPOINT_JS_COUNT) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeEntrypointJsCount', {
          reason: `At most ${MAX_ENTRYPOINT_JS_COUNT} JavaScript entrypoints are allowed`,
          entrypointJsCount: entry.entrypointJs.length,
        });
      }
      scriptEntrypoints = entry.entrypointJs.map(item => {
        if (!isPlainObject(item) || (item.type !== 'module' && item.type !== 'text/javascript')) {
          invalidManifest(`Widget "${key}" has invalid entrypointJs item`);
        }
        return {
          filePath: validateDevModeFilePath(item.path),
          scriptType: item.type === 'module' ? 'MODULE' : 'DEFAULT',
        };
      });
    } else if (entry.scriptEntrypoints !== undefined) {
      scriptEntrypoints = parseScriptEntrypointsV1(entry.scriptEntrypoints);
    } else {
      invalidManifest(`Widget "${key}" must specify entrypointJs or scriptEntrypoints`);
    }

    let stylesheetEntrypoints: StylesheetEntrypoint[];
    if (entry.entrypointCss !== undefined) {
      if (!Array.isArray(entry.entrypointCss)) invalidManifest(`Widget "${key}" entrypointCss must be an array`);
      if (entry.entrypointCss.length > MAX_ENTRYPOINT_CSS_COUNT) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeEntrypointCssCount', {
          reason: `At most ${MAX_ENTRYPOINT_CSS_COUNT} CSS entrypoints are allowed`,
          entrypointCssCount: entry.entrypointCss.length,
        });
      }
      stylesheetEntrypoints = entry.entrypointCss.map(item => {
        if (!isPlainObject(item)) invalidManifest(`Widget "${key}" has invalid entrypointCss item`);
        return { filePath: validateDevModeFilePath(item.path) };
      });
    } else if (entry.stylesheetEntrypoints !== undefined) {
      stylesheetEntrypoints = parseStylesheetEntrypointsV1(entry.stylesheetEntrypoints);
    } else {
      stylesheetEntrypoints = [];
    }

    widgetSettings[key] = {
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      scriptEntrypoints,
      stylesheetEntrypoints,
    };
  }

  const inputSpec = parseInputSpecV2(devSettings.inputSpec);
  return {
    baseHref,
    ...(inputSpec !== undefined ? { inputSpec } : {}),
    widgetSettings,
  };
}

async function readJsonBody(io: WebsiteIO): Promise<Record<string, unknown>> {
  const media = io.contentType?.split(';')[0].trim().toLowerCase();
  if (media !== 'application/json') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidContentType');
  }
  const bytes = await io.body(MAX_DEV_MODE_BODY_BYTES);
  if (!bytes) throw new StoreError(413, 'REQUEST_ENTITY_TOO_LARGE', 'RequestBodyTooLarge');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  if (!isPlainObject(parsed)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  }
  return parsed;
}

export async function devModeOperation(
  kind: DevModeRouteKind,
  sets: Map<string, WidgetSet>,
  principal: readonly string[],
  io: WebsiteIO | undefined,
  writableSets?: ReadonlySet<string>,
): Promise<DevModeSettings | DevModeSettingsV2> {
  if (!io) throw new StoreError(503, 'UNAVAILABLE', 'WidgetStorageUnavailable');
  const store: WebsiteStore<DevModeState> = io.devMode
    ? io.devMode()
    : io.widgets
      ? (io.widgets() as unknown as WebsiteStore<DevModeState>)
      : (() => { throw new StoreError(503, 'UNAVAILABLE', 'WidgetStorageUnavailable'); })();
  const principalKey = 'devmode:' + (principal.length ? principal.join('\0') : 'local');

  const isEnable = kind === 'devModeEnable' || kind === 'devModeV2Enable';
  if (isEnable) {
    const bytes = await io.body(1);
    if (bytes === null || bytes.byteLength > 0) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidRequestBody');
    }
  }

  let apply: (state: DevModeState) => Promise<DevModeSettings | DevModeSettingsV2>;

  if (kind === 'devModeEnable') {
    apply = async state => {
      const current: DevModeSettings = state.v1 ?? { status: 'DISABLED', widgetSetSettings: {} };
      const updated: DevModeSettings = {
        status: 'ENABLED',
        widgetSetSettings: { ...current.widgetSetSettings },
      };
      state.v1 = updated;
      return updated;
    };
  } else if (kind === 'devModeV2Enable') {
    apply = async state => {
      const current: DevModeSettingsV2 = state.v2 ?? { status: 'DISABLED' };
      const updated: DevModeSettingsV2 = {
        status: 'ENABLED',
        ...(current.snapshot ? { snapshot: current.snapshot } : {}),
      };
      state.v2 = updated;
      return updated;
    };
  } else if (kind === 'devModeSetWidgetSetById') {
    const body = await readJsonBody(io);
    const bodyKeys = Object.keys(body);
    if (bodyKeys.length !== 2 || !('widgetSetRid' in body) || !('settings' in body)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    const { widgetSetRid, settings } = body;
    if (typeof widgetSetRid !== 'string' || !RID_RE.test(widgetSetRid) || !isPlainObject(settings)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    if (writableSets !== undefined && !writableSets.has(widgetSetRid)) {
      throw new StoreError(403, 'PERMISSION_DENIED', 'SetWidgetSetDevModeSettingsByIdPermissionDenied');
    }
    const set = sets.get(widgetSetRid);
    if (!set) {
      throw new StoreError(404, 'NOT_FOUND', 'WidgetSetNotFound', { widgetSetRid });
    }
    const settingsKeys = Object.keys(settings);
    if (settingsKeys.length !== 2 || !('baseHref' in settings) || !('widgetSettings' in settings)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    const baseHref = validateBaseHref(settings.baseHref);
    if (!isPlainObject(settings.widgetSettings)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    const entries = Object.entries(settings.widgetSettings);
    if (entries.length > MAX_WIDGET_SETTINGS_COUNT) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDevModeWidgetSettingsCount', {
        reason: `At most ${MAX_WIDGET_SETTINGS_COUNT} widget settings are allowed`,
        widgetSettingsCount: entries.length,
      });
    }
    const resolvedWidgets: Record<string, WidgetDevModeSettings> = {};
    for (const [widgetId, rawWidget] of entries) {
      validateWidgetId(widgetId);
      if (set.widgets && !set.widgets.has(widgetId)) {
        throw new StoreError(404, 'NOT_FOUND', 'WidgetIdNotFound', { widgetSetRid, widgetId });
      }
      if (!isPlainObject(rawWidget)) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
      }
      const wKeys = Object.keys(rawWidget);
      if (wKeys.length !== 2 || !('scriptEntrypoints' in rawWidget) || !('stylesheetEntrypoints' in rawWidget)) {
        throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
      }
      const scriptEntrypoints = parseScriptEntrypointsV1(rawWidget.scriptEntrypoints);
      const stylesheetEntrypoints = parseStylesheetEntrypointsV1(rawWidget.stylesheetEntrypoints);
      const widgetRid = set.widgets?.get(widgetId) ?? await deriveWidgetRid(widgetSetRid, widgetId);
      resolvedWidgets[widgetRid] = { scriptEntrypoints, stylesheetEntrypoints };
    }
    apply = async state => {
      const current: DevModeSettings = state.v1 ?? { status: 'DISABLED', widgetSetSettings: {} };
      const updated: DevModeSettings = {
        status: current.status,
        widgetSetSettings: {
          ...current.widgetSetSettings,
          [widgetSetRid]: { baseHref, widgetSettings: resolvedWidgets },
        },
      };
      state.v1 = updated;
      return updated;
    };
  } else {
    const body = await readJsonBody(io);
    const bodyKeys = Object.keys(body);
    if (bodyKeys.length !== 2 || !('widgetSetRid' in body) || !('manifest' in body)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    const { widgetSetRid, manifest } = body;
    if (typeof widgetSetRid !== 'string' || !RID_RE.test(widgetSetRid)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
    }
    if (writableSets !== undefined && !writableSets.has(widgetSetRid)) {
      throw new StoreError(403, 'PERMISSION_DENIED', 'SetWidgetSetManifestDevModeSettingsV2PermissionDenied');
    }
    const set = sets.get(widgetSetRid);
    if (!set) {
      throw new StoreError(404, 'NOT_FOUND', 'WidgetSetNotFound', { widgetSetRid });
    }
    const parsedSet = parseManifestV2(manifest);
    apply = async state => {
      const current: DevModeSettingsV2 = state.v2 ?? { status: 'DISABLED' };
      const nextWidgetSetSettings: Record<string, WidgetSetDevModeSettingsV2> = {
        ...(current.snapshot?.widgetSetSettings ?? {}),
        [widgetSetRid]: parsedSet,
      };
      const snapshotId = await computeSnapshotId(nextWidgetSetSettings);
      const updated: DevModeSettingsV2 = {
        status: current.status,
        snapshot: {
          snapshotId,
          widgetSetSettings: nextWidgetSetSettings,
        },
      };
      state.v2 = updated;
      return updated;
    };
  }

  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await store.get(principalKey);
    const state: DevModeState = current?.state && isPlainObject(current.state)
      ? { ...current.state }
      : {};
    const result = await apply(state);
    if (await store.save(principalKey, current?.revision ?? null, state)) {
      return result;
    }
  }
  throw new StoreError(409, 'CONFLICT', 'WidgetRevisionConflict');
}
