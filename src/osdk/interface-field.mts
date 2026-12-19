// The generator removes the interface namespace once. A relative property
// can still contain dots, e.g. ops.test.child.code becomes child.code.
export function interfaceFieldName(name: string, type: { apiName: string; properties: object }): string {
  if (Object.hasOwn(type.properties, name)) return name;
  const prefix = type.apiName.slice(0, type.apiName.lastIndexOf('.') + 1);
  if (!prefix) return name;
  const qualified = prefix + name;
  if (Object.hasOwn(type.properties, qualified)) return qualified;
  // Older schemas may declare an unqualified key. Do not strip a prefix
  // to match a different qualified namespace, or match by leaf alone.
  if (name.startsWith(prefix)) {
    const local = name.slice(prefix.length);
    if (local && !local.includes('.') && Object.hasOwn(type.properties, local)) return local;
  }
  return name;
}

export interface InterfaceSchema {
  interfaceTypes: Record<string, {
    apiName: string;
    rid?: string;
    allPropertiesV2?: object;
    allProperties?: object;
    properties?: object;
  }>;
}

export interface InterfaceKeyConflict {
  interfaceType: string;
  key: string;
  properties: string[];
  reason: 'duplicate-generated-key' | 'shadows-declaration' | 'runtime-strips-namespace';
}

export function interfaceProperties(iface: InterfaceSchema['interfaceTypes'][string]): object {
  const interfaceType = iface.apiName;
  // Match the generator converter's preference for inherited V2 properties.
  const properties = iface.allPropertiesV2 && Object.keys(iface.allPropertiesV2).length
    ? iface.allPropertiesV2 : iface.allProperties ?? iface.properties;
  if (typeof interfaceType !== 'string' || !interfaceType || !properties
      || typeof properties !== 'object' || Array.isArray(properties)) {
    throw new TypeError('Invalid interface metadata');
  }
  return properties;
}

// Only apply to generated SDK keys. CARs and Platform API clients use the
// original property names and may legitimately distinguish the same fields.
export function interfaceKeyConflicts(metadata: InterfaceSchema): InterfaceKeyConflict[] {
  const conflicts: InterfaceKeyConflict[] = [];
  for (const iface of Object.values(metadata.interfaceTypes)) {
    const interfaceType = iface.apiName;
    const properties = interfaceProperties(iface);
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
