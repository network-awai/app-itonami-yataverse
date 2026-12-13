import * as fs from 'node:fs/promises';
import { generateClientSdkVersionTwoPointZero, type WireOntologyDefinition } from '@osdk/generator';

export type { WireOntologyDefinition };

export interface InterfaceKeyConflict {
  interfaceType: string;
  key: string;
  properties: string[];
  reason: 'duplicate-generated-key' | 'shadows-declaration' | 'runtime-strips-namespace';
}

// Keep this check at generation time. CARs and Platform API clients use the
// original property names and may legitimately distinguish the same fields.
export function interfaceKeyConflicts(metadata: Pick<WireOntologyDefinition, 'interfaceTypes'>): InterfaceKeyConflict[] {
  const conflicts: InterfaceKeyConflict[] = [];
  for (const iface of Object.values(metadata.interfaceTypes)) {
    const interfaceType = iface.apiName;
    // Match the generator converter's preference for inherited V2 properties.
    const properties = iface.allPropertiesV2 && Object.keys(iface.allPropertiesV2).length
      ? iface.allPropertiesV2 : iface.allProperties ?? iface.properties;
    if (typeof interfaceType !== 'string' || !interfaceType || !properties
        || typeof properties !== 'object' || Array.isArray(properties)) {
      throw new TypeError('Invalid interface metadata');
    }
    const prefix = interfaceType.slice(0, interfaceType.lastIndexOf('.') + 1);
    if (!prefix) continue;

    const byKey = new Map<string, string[]>();
    for (const property of Object.keys(properties).sort()) {
      const key = property.startsWith(prefix) ? property.slice(prefix.length) : property;
      const sources = byKey.get(key) ?? [];
      sources.push(property);
      byKey.set(key, sources);
    }
    for (const [key, sources] of byKey) {
      if (sources.length > 1) {
        conflicts.push({ interfaceType, key, properties: sources, reason: 'duplicate-generated-key' });
      } else if (sources[0] !== key && Object.hasOwn(properties, key)) {
        // A generated relative key is also the exact wire name of another field.
        conflicts.push({ interfaceType, key, properties: [sources[0], key], reason: 'shadows-declaration' });
      } else if (key.startsWith(prefix) && key.lastIndexOf('.') === prefix.length - 1) {
        // createOsdkInterface strips the same namespace again when exposing
        // this runtime alias. The resulting object lacks its generated key.
        conflicts.push({ interfaceType, key, properties: sources, reason: 'runtime-strips-namespace' });
      }
    }
  }
  return conflicts;
}

export async function generateCheckedSdk(metadata: WireOntologyDefinition, userAgent: string, directory: string) {
  const conflicts = interfaceKeyConflicts(metadata);
  if (conflicts.length) {
    throw new Error('Cannot generate TypeScript OSDK with ambiguous interface keys: ' + JSON.stringify(conflicts));
  }
  await generateClientSdkVersionTwoPointZero(metadata, userAgent, {
    writeFile: fs.writeFile, readdir: fs.readdir,
    async mkdir(path, options) { await fs.mkdir(path, options); },
  }, directory, 'module');
}
