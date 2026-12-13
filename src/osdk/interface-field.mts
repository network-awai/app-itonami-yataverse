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
