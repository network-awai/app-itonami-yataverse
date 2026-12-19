import type { DatasetFieldSchema, DatasetSchema } from '@osdk/foundry.core/v2';
import {
  isDatasetBranch, isDatasetRid, looksLikeDatasetResourceId,
} from './foundry-dataset-reference.mts';
import { StoreError } from './osdk/store.mts';

export const FOUNDRY_DATASET_VIEWS_PATH = '/api/v2/datasets/views';
export const DATASET_VIEW_BODY_LIMIT = 64 * 1024;
export const DEFAULT_VIEW_BRANCH = 'master';

const folderRidPattern = /^ri\.compass\.[a-zA-Z0-9_-]*\.folder\.[a-zA-Z0-9_-]+$/;
const VALID_PRIMARY_KEY_FIELD_TYPES = new Set<DatasetFieldSchema['type']>([
  'BYTE', 'SHORT', 'DECIMAL', 'INTEGER', 'LONG', 'STRING', 'BOOLEAN', 'TIMESTAMP', 'DATE',
]);

export interface FoundryViewBackingDatasetWire {
  branch?: string;
  datasetRid: string;
  stopPropagatingMarkingIds: string[];
}

export interface FoundryViewPrimaryKeyResolutionUnique {
  type: 'unique';
}

export interface FoundryViewPrimaryKeyResolutionDuplicate {
  type: 'duplicate';
  deletionColumn?: string;
  resolutionStrategy: {
    type: 'latestWins';
    columns: string[];
  };
}

export type FoundryViewPrimaryKeyResolutionWire =
  | FoundryViewPrimaryKeyResolutionUnique
  | FoundryViewPrimaryKeyResolutionDuplicate;

export interface FoundryViewPrimaryKeyWire {
  columns: string[];
  resolution: FoundryViewPrimaryKeyResolutionWire;
}

export interface FoundryViewWire {
  viewName: string;
  datasetRid: string;
  parentFolderRid: string;
  branch?: string;
  backingDatasets: FoundryViewBackingDatasetWire[];
  primaryKey?: FoundryViewPrimaryKeyWire;
}

const viewCreateRoute = /^\/api\/v2\/datasets\/views$/;
const viewItemRoute = /^\/api\/v2\/datasets\/views\/([^/]+)$/;
const viewActionRoute = /^\/api\/v2\/datasets\/views\/([^/]+)\/(addBackingDatasets|replaceBackingDatasets|removeBackingDatasets|addPrimaryKey)$/;

export type DatasetViewRoute =
  | { kind: 'view.create' }
  | { kind: 'view.get'; view: string }
  | { kind: 'view.addBackingDatasets'; view: string }
  | { kind: 'view.replaceBackingDatasets'; view: string }
  | { kind: 'view.removeBackingDatasets'; view: string }
  | { kind: 'view.addPrimaryKey'; view: string };

export function matchDatasetViewRoute(pathname: string): DatasetViewRoute | undefined {
  if (viewCreateRoute.test(pathname)) return { kind: 'view.create' };
  const action = viewActionRoute.exec(pathname);
  if (action) {
    return { kind: `view.${action[2]}` as Exclude<DatasetViewRoute['kind'], 'view.create' | 'view.get'>, view: action[1] };
  }
  const item = viewItemRoute.exec(pathname);
  if (item) return { kind: 'view.get', view: item[1] };
  return undefined;
}

export function allowedDatasetViewMethods(route: DatasetViewRoute): readonly string[] {
  switch (route.kind) {
    case 'view.create': return ['POST'];
    case 'view.get': return ['GET'];
    case 'view.addBackingDatasets': return ['POST'];
    case 'view.replaceBackingDatasets': return ['PUT'];
    case 'view.removeBackingDatasets': return ['POST'];
    case 'view.addPrimaryKey': return ['POST'];
  }
}

export function isDatasetViewWriteRoute(route: DatasetViewRoute): boolean {
  return route.kind !== 'view.get';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidBranchName(value: unknown): value is string {
  return isDatasetBranch(value) && !looksLikeDatasetResourceId.test(value);
}

function isFolderRid(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && folderRidPattern.test(value);
}

function isViewName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
    && value.isWellFormed() && !/[/\\\x00-\x1f\x7f]/.test(value)
    && value !== '.' && value !== '..';
}

function isMarkingId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && value.isWellFormed();
}

function parseBackingDatasetsList(value: unknown, requireValidDatasetRid: boolean): FoundryViewBackingDatasetWire[] {
  if (!Array.isArray(value) || value.length > 1000) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['backingDatasets (array)'],
      providedParameters: ['backingDatasets'],
    });
  }
  return value.map(entry => {
    if (!isPlainObject(entry)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
        validCombinations: ['datasetRid, stopPropagatingMarkingIds, branch?'],
        providedParameters: ['backingDatasets'],
      });
    }
    const { datasetRid, branch, stopPropagatingMarkingIds, ...unknown } = entry;
    if (Object.keys(unknown).length) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
        validCombinations: ['datasetRid, stopPropagatingMarkingIds, branch?'],
        providedParameters: Object.keys(entry),
      });
    }
    if (typeof datasetRid !== 'string' || !datasetRid) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidViewBackingDataset', {});
    }
    if (requireValidDatasetRid && !isDatasetRid(datasetRid)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidViewBackingDataset', {});
    }
    if (branch !== undefined && !isValidBranchName(branch)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', {
        branchName: typeof branch === 'string' ? branch.slice(0, 128) : undefined,
      });
    }
    if (!Array.isArray(stopPropagatingMarkingIds) || stopPropagatingMarkingIds.length > 1000
        || !stopPropagatingMarkingIds.every(isMarkingId)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
        validCombinations: ['datasetRid, stopPropagatingMarkingIds, branch?'],
        providedParameters: Object.keys(entry),
      });
    }
    return {
      datasetRid,
      ...(branch !== undefined ? { branch } : {}),
      stopPropagatingMarkingIds: [...stopPropagatingMarkingIds],
    };
  });
}

export function parseViewPrimaryKey(value: unknown): FoundryViewPrimaryKeyWire {
  if (!isPlainObject(value)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['columns, resolution'],
      providedParameters: ['primaryKey'],
    });
  }
  const { columns, resolution, ...unknown } = value;
  if (Object.keys(unknown).length) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['columns, resolution'],
      providedParameters: Object.keys(value),
    });
  }
  if (!Array.isArray(columns)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['columns, resolution'],
      providedParameters: Object.keys(value),
    });
  }
  if (columns.length === 0) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'ViewPrimaryKeyMustContainAtLeastOneColumn', {});
  }
  const seen = new Set<string>();
  const normalizedColumns: string[] = [];
  for (const col of columns) {
    if (typeof col !== 'string' || !col.length || !col.isWellFormed() || seen.has(col)) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
        validCombinations: ['columns (non-empty unique strings), resolution'],
        providedParameters: Object.keys(value),
      });
    }
    seen.add(col);
    normalizedColumns.push(col);
  }

  if (!isPlainObject(resolution) || typeof resolution.type !== 'string') {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['resolution.type = unique | duplicate'],
      providedParameters: ['resolution'],
    });
  }
  if (resolution.type === 'unique') {
    if (Object.keys(resolution).length !== 1) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
        validCombinations: ['type: unique'],
        providedParameters: Object.keys(resolution),
      });
    }
    return { columns: normalizedColumns, resolution: { type: 'unique' } };
  }
  if (resolution.type === 'duplicate') {
    const { type: _type, deletionColumn, resolutionStrategy, ...unknownRes } = resolution;
    if (Object.keys(unknownRes).length) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
        validCombinations: ['type: duplicate, resolutionStrategy, deletionColumn?'],
        providedParameters: Object.keys(resolution),
      });
    }
    if (deletionColumn !== undefined && (typeof deletionColumn !== 'string' || !deletionColumn.length || !deletionColumn.isWellFormed())) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
        validCombinations: ['deletionColumn (non-empty string)'],
        providedParameters: ['deletionColumn'],
      });
    }
    if (!isPlainObject(resolutionStrategy) || resolutionStrategy.type !== 'latestWins'
        || Object.keys(resolutionStrategy).some(k => k !== 'type' && k !== 'columns')
        || !Array.isArray(resolutionStrategy.columns) || resolutionStrategy.columns.length === 0
        || !resolutionStrategy.columns.every(c => typeof c === 'string' && c.length > 0 && c.isWellFormed())) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
        validCombinations: ['resolutionStrategy: { type: latestWins, columns }'],
        providedParameters: ['resolutionStrategy'],
      });
    }
    return {
      columns: normalizedColumns,
      resolution: {
        type: 'duplicate',
        ...(deletionColumn !== undefined ? { deletionColumn } : {}),
        resolutionStrategy: { type: 'latestWins', columns: [...resolutionStrategy.columns] },
      },
    };
  }
  throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
    validCombinations: ['resolution.type = unique | duplicate'],
    providedParameters: ['resolution'],
  });
}

export function parseCreateViewRequest(body: unknown): {
  parentFolderRid: string;
  viewName: string;
  backingDatasets: FoundryViewBackingDatasetWire[];
  branch?: string;
  primaryKey?: FoundryViewPrimaryKeyWire;
} {
  if (!isPlainObject(body)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  const { parentFolderRid, viewName, backingDatasets, branch, primaryKey, ...unknown } = body;
  if (Object.keys(unknown).length) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['parentFolderRid, viewName, backingDatasets, branch?, primaryKey?'],
      providedParameters: Object.keys(body),
    });
  }
  if (!isFolderRid(parentFolderRid)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidFolderRid',
      typeof parentFolderRid === 'string' ? { folderRid: parentFolderRid.slice(0, 128) } : {});
  }
  if (!isViewName(viewName)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidDatasetName',
      typeof viewName === 'string' ? { name: viewName.slice(0, 128) } : {});
  }
  if (branch !== undefined && !isValidBranchName(branch)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', {
      branchName: typeof branch === 'string' ? branch.slice(0, 128) : undefined,
    });
  }
  const parsedBacking = parseBackingDatasetsList(backingDatasets, true);
  const parsedPk = primaryKey !== undefined ? parseViewPrimaryKey(primaryKey) : undefined;
  return {
    parentFolderRid,
    viewName,
    backingDatasets: parsedBacking,
    ...(branch !== undefined ? { branch } : {}),
    ...(parsedPk !== undefined ? { primaryKey: parsedPk } : {}),
  };
}

export function parseBackingDatasetsMutationRequest(body: unknown, requireValidDatasetRid: boolean): {
  branch?: string;
  backingDatasets: FoundryViewBackingDatasetWire[];
} {
  if (!isPlainObject(body)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  const { branch, backingDatasets, ...unknown } = body;
  if (Object.keys(unknown).length) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['backingDatasets, branch?'],
      providedParameters: Object.keys(body),
    });
  }
  if (branch !== undefined && !isValidBranchName(branch)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', {
      branchName: typeof branch === 'string' ? branch.slice(0, 128) : undefined,
    });
  }
  return {
    ...(branch !== undefined ? { branch } : {}),
    backingDatasets: parseBackingDatasetsList(backingDatasets, requireValidDatasetRid),
  };
}

export function parseAddPrimaryKeyRequest(body: unknown): {
  branch?: string;
  primaryKey: FoundryViewPrimaryKeyWire;
} {
  if (!isPlainObject(body)) throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidJsonBody');
  const { branch, primaryKey, ...unknown } = body;
  if (Object.keys(unknown).length) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidParameterCombination', {
      validCombinations: ['primaryKey, branch?'],
      providedParameters: Object.keys(body),
    });
  }
  if (branch !== undefined && !isValidBranchName(branch)) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidBranchName', {
      branchName: typeof branch === 'string' ? branch.slice(0, 128) : undefined,
    });
  }
  return {
    ...(branch !== undefined ? { branch } : {}),
    primaryKey: parseViewPrimaryKey(primaryKey),
  };
}

function backingKey(entry: FoundryViewBackingDatasetWire): string {
  return JSON.stringify([entry.datasetRid, entry.branch ?? DEFAULT_VIEW_BRANCH]);
}

export function deduplicateViewBackingDatasets(
  existing: readonly FoundryViewBackingDatasetWire[],
  incoming: readonly FoundryViewBackingDatasetWire[],
): FoundryViewBackingDatasetWire[] {
  const result: FoundryViewBackingDatasetWire[] = existing.map(item => ({
    datasetRid: item.datasetRid,
    branch: item.branch ?? DEFAULT_VIEW_BRANCH,
    stopPropagatingMarkingIds: [...item.stopPropagatingMarkingIds],
  }));
  const seen = new Set(result.map(backingKey));
  for (const item of incoming) {
    const normalized: FoundryViewBackingDatasetWire = {
      datasetRid: item.datasetRid,
      branch: item.branch ?? DEFAULT_VIEW_BRANCH,
      stopPropagatingMarkingIds: [...item.stopPropagatingMarkingIds],
    };
    const key = backingKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

export function removeViewBackingDatasets(
  existing: readonly FoundryViewBackingDatasetWire[],
  targets: readonly FoundryViewBackingDatasetWire[],
): FoundryViewBackingDatasetWire[] {
  const toRemove = new Set(targets.map(backingKey));
  return existing
    .filter(item => !toRemove.has(backingKey(item)))
    .map(item => ({
      datasetRid: item.datasetRid,
      branch: item.branch ?? DEFAULT_VIEW_BRANCH,
      stopPropagatingMarkingIds: [...item.stopPropagatingMarkingIds],
    }));
}

export function validateViewPrimaryKeyAgainstSchemas(
  primaryKey: FoundryViewPrimaryKeyWire,
  schemas: readonly DatasetSchema[],
): void {
  if (!schemas.length) return;
  const fieldMaps = schemas.map(schema => new Map(
    schema.fieldSchemaList.map(field => [field.name!, field]),
  ));

  const missingColumns = primaryKey.columns.filter(col => fieldMaps.some(map => !map.has(col)));
  if (missingColumns.length) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'NotAllColumnsInPrimaryKeyArePresent', {
      primaryKeyColumns: primaryKey.columns,
      missingColumns,
    });
  }

  const invalidColumns = primaryKey.columns.filter(col =>
    fieldMaps.some(map => !VALID_PRIMARY_KEY_FIELD_TYPES.has(map.get(col)!.type)),
  );
  if (invalidColumns.length) {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidViewPrimaryKeyColumnType', {
      primaryKeyColumns: primaryKey.columns,
      invalidColumns,
    });
  }

  if (primaryKey.resolution.type === 'duplicate') {
    const { deletionColumn, resolutionStrategy } = primaryKey.resolution;
    if (deletionColumn !== undefined) {
      for (const map of fieldMaps) {
        const field = map.get(deletionColumn);
        if (!field) {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'ViewPrimaryKeyDeletionColumnNotInDatasetSchema', {
            deletionColumn,
          });
        }
        if (field.type !== 'BOOLEAN') {
          throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidViewPrimaryKeyDeletionColumn', {
            deletionColumn,
            deletionColumnType: field.type,
          });
        }
      }
    }
    const missingStrategyColumns = resolutionStrategy.columns.filter(col => fieldMaps.some(map => !map.has(col)));
    if (missingStrategyColumns.length) {
      throw new StoreError(400, 'INVALID_ARGUMENT', 'NotAllColumnsInPrimaryKeyArePresent', {
        primaryKeyColumns: resolutionStrategy.columns,
        missingColumns: missingStrategyColumns,
      });
    }
  }
}
