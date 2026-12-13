import * as fs from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { generateClientSdkVersionTwoPointZero, type WireOntologyDefinition } from '@osdk/generator';

import { interfaceKeyConflicts, interfaceProperties } from './interface-field.mts';

export { interfaceKeyConflicts, type InterfaceKeyConflict } from './interface-field.mts';
export type { WireOntologyDefinition };

// Interface properties become relative keys in generated types. The official
// object converter copies implementation keys literally, so a fully qualified
// map can make $as infer all properties when no selected key matches it.
function forGeneratedCasts(metadata: WireOntologyDefinition): WireOntologyDefinition {
  const aliases = new Map<string, Map<string, string>>();
  for (const type of Object.values(metadata.interfaceTypes)) {
    const prefix = type.apiName.slice(0, type.apiName.lastIndexOf('.') + 1);
    if (!prefix) continue;
    const fields = new Map<string, string>();
    for (const name of Object.keys(interfaceProperties(type))) {
      if (name.startsWith(prefix)) fields.set(name, name.slice(prefix.length));
    }
    if (fields.size) aliases.set(type.apiName, fields);
  }
  if (!aliases.size) return metadata;

  // Work on copies only. Do not rename concrete properties, link types,
  // foreign namespaces, or keys not declared by this interface.
  function remap<T>(values: Record<string, T>, fields: Map<string, string>, apiName: string, acceptAlias = false) {
    return Object.fromEntries(Object.entries(values).map(([name, value]) => {
      const key = fields.get(name) ?? name;
      if (key === name) return [name, value];
      // Bulk metadata can carry both names for the same V2 implementation.
      // Only an identical local mapping may share a key after normalization.
      const same = acceptAlias && value != null && typeof value === 'object' && 'type' in value
        && value.type === 'localPropertyImplementation' && 'propertyApiName' in value
        && typeof value.propertyApiName === 'string' && isDeepStrictEqual(value, values[key]);
      if (key === '__proto__' || (Object.hasOwn(values, key) && !same)) {
        throw new Error('Unsafe interface implementation key: ' + apiName + '.' + key);
      }
      return [key, value];
    }));
  }
  const objectTypes = { ...metadata.objectTypes };
  for (const [name, type] of Object.entries(objectTypes)) {
    if (!type.implementsInterfaces2) continue;
    const implementations = { ...type.implementsInterfaces2 };
    for (const [apiName, impl] of Object.entries(implementations)) {
      const fields = aliases.get(apiName);
      if (!fields) continue;
      // The SDK converter prefers nonempty V2 implementations and falls
      // back to legacy shared property mappings.
      if (impl.propertiesV2 && Object.keys(impl.propertiesV2).length) {
        implementations[apiName] = { ...impl, propertiesV2: remap(impl.propertiesV2, fields, apiName, true) };
      } else if (impl.properties) {
        implementations[apiName] = { ...impl, properties: remap(impl.properties, fields, apiName) };
      }
    }
    objectTypes[name] = { ...type, implementsInterfaces2: implementations };
  }
  return { ...metadata, objectTypes };
}

export async function generateCheckedSdk(metadata: WireOntologyDefinition, userAgent: string, directory: string) {
  const conflicts = interfaceKeyConflicts(metadata);
  if (conflicts.length) {
    throw new Error('Cannot generate TypeScript OSDK with ambiguous interface keys: ' + JSON.stringify(conflicts));
  }
  await generateClientSdkVersionTwoPointZero(forGeneratedCasts(metadata), userAgent, {
    writeFile: fs.writeFile, readdir: fs.readdir,
    async mkdir(path, options) { await fs.mkdir(path, options); },
  }, directory, 'module');
}
