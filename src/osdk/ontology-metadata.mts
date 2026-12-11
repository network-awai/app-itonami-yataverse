import { actionTypeFullMetadata, actionTypeV2 } from './actions.mts';
import { interfaceMetadata, type InterfaceScope } from './interface-sets.mts';
import type { OntologyModel } from './model.mts';
import { fullMetadata } from './object-wire.mts';
import { StoreError } from './store.mts';

export function metadataOptions(url: URL) {
  function flag(name: string) {
    const values = url.searchParams.getAll(name);
    if (!values.length || (values.length === 1 && values[0] === 'false')) return false;
    if (values.length === 1 && values[0] === 'true') return true;
    throw new StoreError(400, 'INVALID_ARGUMENT', 'UnsupportedQueryParameter', { parameter: name });
  }
  return { actions: flag('includeActionTypeFullMetadata'), datasources: flag('includeDatasources') };
}

export function ontologyFullMetadata(
  ontology: Record<string, unknown>, model: OntologyModel, interfaces: readonly InterfaceScope[],
  options: ReturnType<typeof metadataOptions>,
  extras: {
    objects?: Record<string, ReturnType<typeof fullMetadata>>;
    actions?: Record<string, ReturnType<typeof actionTypeV2>>;
    queries?: Record<string, unknown>;
  } = {},
) {
  const actions = Object.values(model.actionTypes);
  const objectTypes = {
    ...Object.fromEntries(Object.values(model.objectTypes).map(type => [type.apiName, fullMetadata(model, type, interfaces)])),
    ...extras.objects,
  };
  if (options.datasources) {
    for (const entry of Object.values(objectTypes)) entry.objectType.datasources ??= [];
  }
  return {
    ontology, objectTypes,
    actionTypes: { ...Object.fromEntries(actions.map(action => [action.apiName, actionTypeV2(model, action)])), ...extras.actions },
    actionTypesFullMetadata: options.actions ? Object.fromEntries(actions
      .filter(action => action.execution !== 'staged')
      .map(action => [action.apiName, actionTypeFullMetadata(model, action)])) : {},
    queryTypes: extras.queries ?? {},
    interfaceTypes: Object.fromEntries(interfaces.map(scope => [scope.type.apiName, interfaceMetadata(scope)])),
    sharedPropertyTypes: {},
    valueTypes: {},
  };
}
